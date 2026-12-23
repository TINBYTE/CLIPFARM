"""Traitement d'une vidéo : lancement, étapes, état, annulation."""
import re
import threading
import time

from celery.result import AsyncResult
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import Clip, Moment, Video
from ..pipeline_steps import (
    STEP_MESSAGES,
    STEP_PROGRESS,
    _get_pipeline_steps,
    _mark_video_cancelled,
    _run_video_step,
    _set_video_runtime_state,
)
from ..serializers import PipelineTriggerSerializer
from ..tasks import (
    analyze_moments_task,
    broker_is_available,
    cut_clips_task,
    full_pipeline_task,
    generate_metadata_task,
    render_vertical_task,
    transcribe_video_task,
)


@method_decorator(csrf_exempt, name='dispatch')
class VideoPipelineView(APIView):
    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        serializer = PipelineTriggerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        options = serializer.validated_data.get('options') or {}

        _set_video_runtime_state(video, step='pipeline', progress=5, status_value='processing', message='Préparation du pipeline')

        if broker_is_available():
            task = full_pipeline_task.delay(str(video.pk), options)
            video.metadata['pipeline_task_id'] = task.id
            video.save(update_fields=['metadata', 'updated_at'])
            return Response({'task_id': task.id}, status=status.HTTP_202_ACCEPTED)

        def run_pipeline():
            try:
                pipeline_steps = _get_pipeline_steps(video)
                if not pipeline_steps:
                    _set_video_runtime_state(video, step='pipeline', progress=100, status_value='done', message='Pipeline déjà terminé')
                    return

                total_steps = max(1, len(pipeline_steps))
                for index, step_name in enumerate(pipeline_steps, start=1):
                    base_progress = int(((index - 1) / total_steps) * 100)
                    target_progress = int((index / total_steps) * 100)
                    _set_video_runtime_state(
                        video,
                        step=step_name,
                        progress=max(STEP_PROGRESS.get(step_name, base_progress), base_progress),
                        status_value='processing',
                        message=f'Exécution de l’étape: {step_name}',
                    )
                    _run_video_step(video, step_name, options)
                    video.refresh_from_db()
                    if video.status == 'cancelled' or video.cancel_requested:
                        _mark_video_cancelled(video, step_name)
                        return
                    _set_video_runtime_state(
                        video,
                        step=step_name,
                        progress=target_progress,
                        status_value=video.status if video.status != 'error' else 'error',
                        message=f'Étape terminée: {step_name}',
                    )
                    if video.status == 'error':
                        return

                _set_video_runtime_state(video, step='pipeline', progress=100, status_value='done', message='Pipeline terminé')
            except Exception as exc:
                video.refresh_from_db()
                video.metadata = video.metadata or {}
                video.metadata['pipeline_exception'] = str(exc)
                video.status = 'error'
                video.save(update_fields=['metadata', 'status', 'updated_at'])

        threading.Thread(target=run_pipeline, daemon=True).start()
        return Response({'task_id': None, 'mode': 'thread'}, status=status.HTTP_202_ACCEPTED)


class VideoStatusView(APIView):
    def get(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        metadata = video.metadata or {}
        inferred_step = metadata.get('current_step')
        inferred_progress = metadata.get('current_progress', video.progress_percentage)

        if video.status == 'processing' and not inferred_step:
            if not video.downloads_path:
                inferred_step = 'download'
            elif not video.segments.exists():
                inferred_step = 'transcribe'
            elif not video.moments.exists():
                inferred_step = 'analyze'
            elif not video.clips.exists():
                inferred_step = 'cut'
            else:
                inferred_step = 'render'
            inferred_progress = STEP_PROGRESS.get(inferred_step, inferred_progress)

        info = {
            'status': video.status,
            'progress': inferred_progress,
            'current_step': inferred_step,
            'message': metadata.get('current_message') or STEP_MESSAGES.get(inferred_step),
            'error': None,
        }
        task_id = (video.metadata or {}).get('pipeline_task_id')
        if task_id:
            res = AsyncResult(task_id)
            info['current_step'] = metadata.get('current_step') or res.state
            if res.failed():
                info['error'] = str(res.result)
            if res.successful():
                info['progress'] = 100
        clips_qs = list(Clip.objects.filter(video=video))
        if clips_qs and all(c.status in ['rendered', 'done'] for c in clips_qs):
            info['progress'] = 100
            info['current_step'] = 'done'
            info['message'] = 'Pipeline terminé'

        for key in ['pipeline_exception', 'download_exception', 'transcribe_error', 'transcribe_exception', 'clip_generation_error', 'analyze_error', 'cut_error']:
            if metadata.get(key):
                # yt-dlp colore ses messages : on retire les codes ANSI ([0;31m...).
                info['error'] = re.sub(r'\x1b\[[0-9;]*m|\[[0-9;]*m', '', str(metadata.get(key))).strip()
                break
        return Response(info)


@method_decorator(csrf_exempt, name='dispatch')
class VideoStepActionView(APIView):
    def post(self, request, pk, step):
        video = get_object_or_404(Video, pk=pk)
        options = request.data.get('options') or {}
        _set_video_runtime_state(
            video,
            step=step,
            progress=STEP_PROGRESS.get(step, 10),
            status_value='processing',
            message=f'Exécution de l’étape: {step}',
        )

        if broker_is_available() and step == 'pipeline':
            task = full_pipeline_task.delay(str(video.pk), options)
            video.metadata = video.metadata or {}
            video.metadata['pipeline_task_id'] = task.id
            video.save(update_fields=['metadata', 'updated_at'])
            return Response({'task_id': task.id, 'step': step}, status=status.HTTP_202_ACCEPTED)

        def run_step():
            try:
                _run_video_step(video, step, options)
                video.refresh_from_db()
                if video.status == 'cancelled' or video.cancel_requested:
                    _mark_video_cancelled(video, step)
                    return
                if step == 'pipeline':
                    _set_video_runtime_state(
                        video,
                        step='pipeline',
                        progress=100,
                        status_value='done',
                        message='Pipeline terminé',
                    )
                else:
                    # Certaines tâches (analyse, rendu, métadonnées) laissent le
                    # statut à « processing » : on revient à un statut de repos,
                    # sinon l'interface affiche l'étape « en cours » indéfiniment.
                    final_status = video.status
                    if final_status == 'processing':
                        final_status = 'done' if video.clips.exists() else 'downloaded'
                    _set_video_runtime_state(
                        video,
                        step=step,
                        progress=100 if step in ['render', 'metadata'] else min(100, STEP_PROGRESS.get(step, 10) + 20),
                        status_value=final_status,
                        message=f'Étape terminée: {step}',
                    )
            except Exception as exc:
                video.refresh_from_db()
                video.status = 'error'
                video.metadata = video.metadata or {}
                video.metadata[f'{step}_exception'] = str(exc)
                video.save(update_fields=['status', 'metadata', 'updated_at'])

        threading.Thread(target=run_step, daemon=True).start()
        return Response({'step': step, 'mode': 'thread'}, status=status.HTTP_202_ACCEPTED)


@method_decorator(csrf_exempt, name='dispatch')
class VideoProgressView(APIView):
    """Get download progress and details for a video"""
    def get(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        return Response({
            'id': str(video.id),
            'status': video.status,
            'progress_percentage': video.progress_percentage,
            'is_playlist': video.is_playlist,
            'playlist_size': video.playlist_size,
            'downloaded_count': video.downloaded_count,
            'title': video.title,
            'celery_task_id': video.celery_task_id,
        })


@method_decorator(csrf_exempt, name='dispatch')
class VideoCancelDownloadView(APIView):
    """Cancel an ongoing download or processing task"""
    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        if video.status not in ['pending', 'downloading', 'processing']:
            return Response({'error': 'Cannot cancel task in this status'}, status=status.HTTP_400_BAD_REQUEST)

        video.celery_task_id = ''
        _mark_video_cancelled(video, (video.metadata or {}).get('current_step'))
        video.save(update_fields=['celery_task_id'])
        return Response({'status': 'cancelled'}, status=status.HTTP_200_OK)


@method_decorator(csrf_exempt, name='dispatch')
class VideoGenerateClipsView(APIView):
    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)

        clip_count = int(request.data.get('clip_count', 5))
        clip_duration = int(request.data.get('clip_duration', 30))
        window_size = int(request.data.get('window_size', 5))
        render_mode = request.data.get('render_mode', 'blur')
        speed = float(request.data.get('speed', 1.0))

        if not video.downloads_path:
            return Response({'error': 'Video must be downloaded first'}, status=status.HTTP_400_BAD_REQUEST)

        def run_workflow():
            try:
                _set_video_runtime_state(video, step='transcribe', progress=35, status_value='processing', message='Préparation des segments')
                if not Moment.objects.filter(video=video).exists():
                    transcribe_video_task.apply(args=(str(video.pk), 'darija'))
                    video.refresh_from_db()
                    _set_video_runtime_state(video, step='analyze', progress=55, status_value='processing', message='Analyse des moments')
                    analyze_moments_task.apply(args=(str(video.pk), window_size, clip_count))

                video.refresh_from_db()
                _set_video_runtime_state(video, step='cut', progress=75, status_value='processing', message='Découpe des clips')
                cut_clips_task.apply(args=(str(video.pk), clip_count, clip_duration, speed))
                video.refresh_from_db()

                # Module 3: render vertical + metadata
                _set_video_runtime_state(video, step='render', progress=85, status_value='processing', message='Rendu vertical des clips')
                queued_at = time.time()
                for clip in Clip.objects.filter(video=video).order_by('id'):
                    render_vertical_task.apply(args=(clip.pk, render_mode, speed, None, 0.5), kwargs={'queued_at': queued_at})
                    generate_metadata_task.apply(args=(clip.pk,))

                _set_video_runtime_state(video, step='render', progress=100, status_value='done', message='Clips générés et rendus')
            except Exception as e:
                video.status = 'error'
                video.metadata = video.metadata or {}
                video.metadata['clip_generation_error'] = str(e)
                video.save()

        threading.Thread(target=run_workflow, daemon=True).start()
        _set_video_runtime_state(video, step='cut', progress=20, status_value='processing', message='Lancement de la génération des clips')
        return Response({'status': 'started', 'clip_count': clip_count, 'clip_duration': clip_duration}, status=status.HTTP_202_ACCEPTED)
