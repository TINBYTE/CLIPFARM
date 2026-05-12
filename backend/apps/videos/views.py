from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.pagination import PageNumberPagination
from django.shortcuts import get_object_or_404
from django.http import FileResponse, Http404
from django.views.decorators.csrf import csrf_exempt
from django.utils.decorators import method_decorator
from pathlib import Path
import threading
import shutil

from .models import Video, Moment, Clip, ClipEdit
from .serializers import (
    VideoSerializer,
    MomentSerializer,
    ClipSerializer,
    ClipDetailSerializer,
    ClipUpdateSerializer,
    PipelineTriggerSerializer,
    ClipEditSerializer,
    ClipEditUpdateSerializer,
)
from .tasks import (
    download_video_task,
    download_video_or_playlist_task,
    transcribe_video_task,
    analyze_moments_task,
    cut_clips_task,
    full_pipeline_task,
    generate_metadata_task,
    broker_is_available,
    render_vertical_task,
)
from celery.result import AsyncResult


class StandardPagination(PageNumberPagination):
    page_size = 20


@method_decorator(csrf_exempt, name='dispatch')
class VideoListCreateView(generics.ListCreateAPIView):
    queryset = Video.objects.all().order_by('-created_at')
    serializer_class = VideoSerializer
    pagination_class = StandardPagination

    def perform_create(self, serializer):
        video = serializer.save(status='pending')
        is_playlist = bool(self.request.data.get('is_playlist', False))
        video.cancel_requested = False
        video.progress_percentage = 0
        video.save()

        def launch_download():
            download_video_or_playlist_task.apply(args=(str(video.pk), is_playlist))

        threading.Thread(target=launch_download, daemon=True).start()


class VideoDetailView(generics.RetrieveAPIView):
    queryset = Video.objects.all()
    serializer_class = VideoSerializer


STEP_PROGRESS = {
    'download': 15,
    'transcribe': 35,
    'analyze': 55,
    'cut': 75,
    'render': 90,
    'metadata': 98,
    'pipeline': 5,
}

STEP_MESSAGES = {
    'download': 'Téléchargement de la source',
    'transcribe': 'Transcription audio en cours',
    'analyze': 'Analyse des meilleurs moments',
    'cut': 'Découpe des clips',
    'render': 'Rendu vertical des clips',
    'metadata': 'Génération des titres et hashtags',
    'pipeline': 'Préparation du pipeline',
}


def _set_video_runtime_state(video, *, step=None, progress=None, status_value=None, message=None):
    video.metadata = video.metadata or {}
    if step is not None:
        video.metadata['current_step'] = step
    if message is not None:
        video.metadata['current_message'] = message
    if progress is not None:
        video.progress_percentage = max(0, min(100, int(progress)))
        video.metadata['current_progress'] = video.progress_percentage
    if status_value is not None:
        video.status = status_value
    video.save(update_fields=['metadata', 'progress_percentage', 'status', 'updated_at'])


def _mark_video_cancelled(video, step=None):
    video.metadata = video.metadata or {}
    if step:
        video.metadata['current_step'] = step
    video.metadata['current_message'] = 'Arrêt demandé par l’utilisateur'
    video.status = 'cancelled'
    video.cancel_requested = True
    video.save(update_fields=['metadata', 'status', 'cancel_requested', 'updated_at'])


def _get_pipeline_steps(video):
    steps = []
    if not video.downloads_path:
        steps.append('download')
    if not video.segments.exists():
        steps.append('transcribe')
    if not video.moments.exists():
        steps.append('analyze')
    if not video.clips.exists():
        steps.append('cut')

    clips = list(Clip.objects.filter(video=video))
    if clips and any(not clip.file_path or clip.status not in ['rendered', 'done'] for clip in clips):
        steps.append('render')
    if clips and any(not clip.ai_title for clip in clips):
        steps.append('metadata')

    return steps


def _run_video_step(video, step, options):
    if step == 'download':
        is_playlist = bool(options.get('is_playlist', video.is_playlist))
        return download_video_or_playlist_task.apply(args=(str(video.pk), is_playlist)).result
    if step == 'transcribe':
        return transcribe_video_task.apply(args=(str(video.pk), options.get('model_size', 'small'))).result
    if step == 'analyze':
        return analyze_moments_task.apply(
            args=(str(video.pk), int(options.get('window_size', 5)), int(options.get('top_k', 5)))
        ).result
    if step == 'cut':
        return cut_clips_task.apply(
            args=(str(video.pk), int(options.get('clip_count', 5)), int(options.get('clip_duration', 30)), float(options.get('speed', 1.0)))
        ).result
    if step == 'render':
        result = []
        for clip in Clip.objects.filter(video=video).order_by('id'):
            result.append(render_vertical_task.apply(
                args=(
                    clip.pk,
                    options.get('render_mode', 'blur'),
                    float(options.get('speed', 1.0)),
                    options.get('music_path'),
                    float(options.get('music_volume', 0.5)),
                )
            ).result)
        return {'status': 'rendered', 'clips': len(result), 'results': result}
    if step == 'metadata':
        result = []
        for clip in Clip.objects.filter(video=video).order_by('id'):
            result.append(generate_metadata_task.apply(args=(clip.pk,)).result)
        return {'status': 'metadata_generated', 'clips': len(result), 'results': result}
    if step == 'pipeline':
        return full_pipeline_task.apply(args=(str(video.pk), options)).result
    raise ValueError(f'Unknown step: {step}')


def _delete_clip_file(clip):
    if clip.file_path:
        clip_path = Path(clip.file_path)
        if clip_path.exists():
            clip_path.unlink()


def _cleanup_empty_parent(path):
    if path.exists() and path.is_dir() and not any(path.iterdir()):
        path.rmdir()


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

        for key in ['pipeline_exception', 'download_exception', 'transcribe_exception', 'clip_generation_error', 'analyze_error', 'cut_error']:
            if metadata.get(key):
                info['error'] = metadata.get(key)
                break
        return Response(info)


class VideoMomentsListView(generics.ListAPIView):
    serializer_class = MomentSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        video_pk = self.kwargs.get('pk')
        return Moment.objects.filter(video__pk=video_pk).order_by('rank')


class VideoClipsListView(generics.ListAPIView):
    serializer_class = ClipSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        video_pk = self.kwargs.get('pk')
        return Clip.objects.filter(video__pk=video_pk).order_by('created_at')


@method_decorator(csrf_exempt, name='dispatch')
class VideoDeleteView(APIView):
    def delete(self, request, pk):
        video = get_object_or_404(Video, pk=pk)

        clip_paths = [Path(clip.file_path) for clip in video.clips.exclude(file_path='') if clip.file_path]
        downloads_path = Path(video.downloads_path) if video.downloads_path else None
        transcript_path = None
        if video.metadata and video.metadata.get('transcript_path'):
            transcript_path = Path(video.metadata['transcript_path'])
        rendered_dir = Path(video.downloads_path).parent.parent / 'rendered' / (video.video_id or str(video.pk)) if video.downloads_path else None

        for clip_path in clip_paths:
            if clip_path.exists():
                clip_path.unlink()

        if rendered_dir and rendered_dir.exists():
            shutil.rmtree(rendered_dir, ignore_errors=True)
        if transcript_path and transcript_path.exists():
            shutil.rmtree(transcript_path, ignore_errors=True)
        if downloads_path and downloads_path.exists():
            shutil.rmtree(downloads_path, ignore_errors=True)

        video.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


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
                    _set_video_runtime_state(
                        video,
                        step=step,
                        progress=100 if step in ['render', 'metadata'] else min(100, STEP_PROGRESS.get(step, 10) + 20),
                        status_value=video.status if video.status != 'error' else 'error',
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


class ClipDetailView(generics.RetrieveUpdateAPIView):
    queryset = Clip.objects.all()
    serializer_class = ClipDetailSerializer

    def get_serializer_class(self):
        if self.request.method in ('PATCH', 'PUT'):
            return ClipUpdateSerializer
        return ClipDetailSerializer

    def patch(self, request, *args, **kwargs):
        return super().partial_update(request, *args, **kwargs)

    def delete(self, request, *args, **kwargs):
        clip = self.get_object()
        clip_path = Path(clip.file_path) if clip.file_path else None
        if clip_path and clip_path.exists():
            clip_path.unlink()
            _cleanup_empty_parent(clip_path.parent)
        clip.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class ClipRegenerateView(APIView):
    def post(self, request, pk):
        clip = get_object_or_404(Clip, pk=pk)
        clip.metadata = clip.metadata or {}
        if broker_is_available():
            task = generate_metadata_task.delay(clip.pk)
            clip.metadata['ai_task_id'] = task.id
            clip.save(update_fields=['metadata'])
            return Response({'task_id': task.id}, status=status.HTTP_202_ACCEPTED)

        def run_metadata():
            generate_metadata_task.apply(args=(clip.pk,))

        threading.Thread(target=run_metadata, daemon=True).start()
        clip.save(update_fields=['metadata'])
        return Response({'task_id': None, 'mode': 'thread'}, status=status.HTTP_202_ACCEPTED)


class ClipDownloadView(APIView):
    def get(self, request, pk):
        clip = get_object_or_404(Clip, pk=pk)
        if not clip.file_path:
            raise Http404('File not available')
        path = Path(clip.file_path)
        if not path.exists():
            raise Http404('File not found')
        return FileResponse(open(path, 'rb'), as_attachment=True, filename=path.name)


class DashboardView(APIView):
    def get(self, request):
        total_videos = Video.objects.count()
        total_clips = Clip.objects.count()
        clips_ready = Clip.objects.filter(status__in=['rendered', 'done']).count()
        videos_processing = Video.objects.filter(status__in=['processing', 'downloading']).count()
        return Response({'total_videos': total_videos, 'total_clips': total_clips, 'clips_ready': clips_ready, 'videos_processing': videos_processing})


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
                    transcribe_video_task.apply(args=(str(video.pk), 'small'))
                    video.refresh_from_db()
                    _set_video_runtime_state(video, step='analyze', progress=55, status_value='processing', message='Analyse des moments')
                    analyze_moments_task.apply(args=(str(video.pk), window_size, clip_count))

                video.refresh_from_db()
                _set_video_runtime_state(video, step='cut', progress=75, status_value='processing', message='Découpe des clips')
                cut_clips_task.apply(args=(str(video.pk), clip_count, clip_duration, speed))
                video.refresh_from_db()

                # Module 3: render vertical + metadata
                _set_video_runtime_state(video, step='render', progress=85, status_value='processing', message='Rendu vertical des clips')
                for clip in Clip.objects.filter(video=video).order_by('id'):
                    render_vertical_task.apply(args=(clip.pk, render_mode, speed, None, 0.5))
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


@method_decorator(csrf_exempt, name='dispatch')
class ClipEditDetailView(generics.RetrieveUpdateAPIView):
    """Get or update edit settings for a single clip."""
    queryset = ClipEdit.objects.all()
    serializer_class = ClipEditUpdateSerializer
    lookup_field = 'clip__id'
    lookup_url_kwarg = 'clip_id'

    def get_object(self):
        clip_id = self.kwargs.get('clip_id')
        clip = get_object_or_404(Clip, pk=clip_id)
        clip_edit, created = ClipEdit.objects.get_or_create(clip=clip)
        return clip_edit

    def retrieve(self, request, *args, **kwargs):
        """Return ClipEdit with full serialization."""
        instance = self.get_object()
        serializer = ClipEditSerializer(instance)
        return Response(serializer.data)

    def update(self, request, *args, **kwargs):
        """Update edit settings."""
        partial = kwargs.pop('partial', True)
        instance = self.get_object()
        serializer = self.get_serializer(instance, data=request.data, partial=partial)
        serializer.is_valid(raise_exception=True)
        self.perform_update(serializer)
        return Response(ClipEditSerializer(instance).data)


@method_decorator(csrf_exempt, name='dispatch')
class ClipEditBatchUpdateView(APIView):
    """Batch update edit settings for multiple clips."""
    
    def patch(self, request, video_id):
        """Apply settings to multiple clips and trigger render.
        
        Expected request body:
        {
            "clip_ids": [id1, id2, id3],  or "all": true
            "settings": { ... }
        }
        """
        video = get_object_or_404(Video, pk=video_id)
        
        clip_ids = request.data.get('clip_ids', [])
        apply_all = request.data.get('all', False)
        settings_data = request.data.get('settings', {})
        
        if apply_all:
            clips = video.clips.all()
        else:
            clips = video.clips.filter(pk__in=clip_ids)
        
        updated_count = 0
        render_count = 0
        errors = []
        
        for clip in clips:
            try:
                clip_edit, created = ClipEdit.objects.get_or_create(clip=clip)
                serializer = ClipEditUpdateSerializer(clip_edit, data={'settings': settings_data}, partial=True)
                if serializer.is_valid():
                    serializer.save()
                    updated_count += 1
                    
                    # Trigger render task with ClipEdit settings
                    from .tasks import render_vertical_task
                    render_vertical_task.apply_async(
                        args=(clip.pk,),
                        kwargs={'clip_edit_id': clip_edit.pk}
                    )
                    render_count += 1
                else:
                    errors.append(f"Clip {clip.id}: {serializer.errors}")
            except Exception as e:
                errors.append(f"Clip {clip.id}: {str(e)}")
        
        return Response({
            'updated_count': updated_count,
            'render_triggered': render_count,
            'total_clips': clips.count(),
            'errors': errors if errors else None
        }, status=status.HTTP_200_OK)
