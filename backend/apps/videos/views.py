from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework.pagination import PageNumberPagination
from django.shortcuts import get_object_or_404
from django.http import FileResponse, Http404, HttpResponse
from django.views.decorators.csrf import csrf_exempt
from django.utils.decorators import method_decorator
from pathlib import Path
import logging
from django.conf import settings
import re
import threading
import time
import shutil

from .models import Video, Moment, Clip, ClipEdit, ClipLot, Folder, SocialSource, Montage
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
    find_media_file,
    _clip_speed,
    clip_caption_cues,
    clip_source_window,
    clip_script_text,
    download_video_task,
    download_video_or_playlist_task,
    transcribe_video_task,
    analyze_moments_task,
    cut_clips_task,
    full_pipeline_task,
    generate_metadata_task,
    broker_is_available,
    render_vertical_task,
    save_transcript_segments,
    get_video_duration,
    extract_audio_for_upload,
    TRANSCRIPT_IMPORT_REQUIRED_MESSAGE,
    transcription_engine,
)
from .transcript_import import parse_transcript, TranscriptImportError, MAX_IMPORT_BYTES
from rest_framework.parsers import JSONParser, MultiPartParser, FormParser
from celery.result import AsyncResult


class StandardPagination(PageNumberPagination):
    page_size = 20


def _youtube_id(url):
    match = re.search(r'(?:[?&]v=|youtu\.be/|/shorts/|/embed/|/live/)([A-Za-z0-9_-]{11})', url or '')
    return match.group(1) if match else None


def _already_downloaded_payload(url, playlist=False):
    """Infos à montrer si ce lien a déjà été téléchargé (historique ou vidéo encore dans l'app), sinon None."""
    from . import download_history
    key = download_history.download_key(url, playlist)
    if not key:
        return None
    rec = download_history.find(url, playlist)
    # Vidéo encore présente dans l'app (téléchargée ou en cours) avec le même contenu.
    prefix, _, ident = key.partition(':')
    if prefix in download_history.PLATFORM_PREFIXES:
        candidates = Video.objects.filter(source_url__contains=ident)
    else:
        candidates = Video.objects.filter(source_url__icontains=key.split('?')[0])
    existing = next((v for v in candidates.order_by('-created_at')[:50]
                     if download_history.download_key(v.source_url, v.is_playlist) == key), None)
    if rec is None and existing is None:
        return None
    return {
        'already_downloaded': True,
        'key': key,
        'title': (rec.title if rec else '') or (existing.title if existing else ''),
        'url': rec.url if rec else existing.source_url,
        'download_count': rec.download_count if rec else 1,
        'first_downloaded_at': rec.first_downloaded_at if rec else existing.created_at,
        'last_downloaded_at': rec.last_downloaded_at if rec else existing.created_at,
        'video': {'id': str(existing.pk), 'title': existing.title, 'status': existing.status} if existing else None,
    }


@method_decorator(csrf_exempt, name='dispatch')
class VideoListCreateView(generics.ListCreateAPIView):
    """Liste des vidéos. Filtres : ?folder=<id> (dossier), ?folder=root (hors dossier), ?q= (titre/URL, tous dossiers)."""
    serializer_class = VideoSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        from django.db.models import Q
        qs = Video.objects.select_related('folder').order_by('-created_at')
        params = self.request.query_params
        q = (params.get('q') or '').strip()
        if q:
            return qs.filter(Q(title__icontains=q) | Q(source_url__icontains=q))
        folder = params.get('folder')
        if folder == 'root':
            qs = qs.filter(folder__isnull=True)
        elif folder:
            qs = qs.filter(folder_id=folder)
        return qs

    def create(self, request, *args, **kwargs):
        # Historique global : lien déjà téléchargé (même si la vidéo ou ses fichiers
        # ont été supprimés) -> 409, l'interface demande confirmation puis renvoie force=true.
        if str(request.data.get('force', '')).lower() not in ('1', 'true', 'yes'):
            conflict = _already_downloaded_payload(request.data.get('source_url', ''), bool(request.data.get('is_playlist')))
            if conflict:
                return Response(conflict, status=status.HTTP_409_CONFLICT)
        # A2-26 : une même vidéo YouTube partage ses dossiers sur le disque. Une
        # seconde fiche, puis sa suppression, effaçait les fichiers de la première :
        # on renvoie donc la fiche existante au lieu d'en créer une autre.
        if not request.data.get('is_playlist'):
            youtube_id = _youtube_id(request.data.get('source_url', ''))
            if youtube_id:
                existing = Video.objects.filter(video_id=youtube_id).order_by('created_at').first()
                if existing is None:
                    existing = Video.objects.filter(source_url__contains=youtube_id).order_by('created_at').first()
                if existing is not None:
                    data = self.get_serializer(existing).data
                    data['already_exists'] = True
                    return Response(data, status=status.HTTP_200_OK)
        return super().create(request, *args, **kwargs)

    def perform_create(self, serializer):
        video = serializer.save(status='pending')
        is_playlist = bool(self.request.data.get('is_playlist', False))
        video.cancel_requested = False
        video.progress_percentage = 0
        video.save()

        def launch_download():
            download_video_or_playlist_task.apply(args=(str(video.pk), is_playlist))

        threading.Thread(target=launch_download, daemon=True).start()


@method_decorator(csrf_exempt, name='dispatch')
class VideoTranscriptView(APIView):
    """Détail de la transcription : origine, fichiers (chemins relatifs au projet) et segments."""

    def get(self, request, pk):
        from django.conf import settings as dj_settings
        from .tasks import transcripts_dir_for
        from .youtube_subs import list_tracks

        video = get_object_or_404(Video, pk=pk)
        meta = video.metadata or {}
        project_root = Path(dj_settings.BASE_DIR).parent
        media_root = Path(dj_settings.MEDIA_ROOT)

        def describe(path):
            path = Path(path)
            try:
                rel = path.resolve().relative_to(project_root.resolve()).as_posix()
            except ValueError:
                rel = str(path)
            try:
                url = f"{dj_settings.MEDIA_URL}{path.resolve().relative_to(media_root.resolve()).as_posix()}"
            except ValueError:
                url = None
            return {'name': path.name, 'path': rel, 'url': url, 'size': path.stat().st_size if path.exists() else None}

        files = []
        if video.segments.exists():
            folder = transcripts_dir_for(video)
            files = [describe(folder / n) for n in ('transcript.txt', 'transcript.json', 'transcript.vtt') if (folder / n).exists()]
        tracks = []
        if video.downloads_path:
            for t in list_tracks(video.downloads_path):
                tracks.append({**describe(t['path']), 'lang': t['lang'], 'kind': t['kind']})

        segments = list(video.segments.order_by('start').values('id', 'start', 'end', 'text'))
        return Response({
            'source': meta.get('transcript_source'),
            'model': meta.get('transcript_model'),
            'track': meta.get('transcript_track'),
            'language': video.language or meta.get('language') or '',
            'captions_offset': video.captions_offset,
            'segments_count': len(segments),
            'duration': segments[-1]['end'] if segments else 0,
            'files': files,
            'subtitle_tracks': tracks,
            'segments': segments,
        })


class VideoCaptionsOffsetView(APIView):
    """Décalage de toute la transcription (s), appliqué à l'aperçu et aux rendus."""

    def patch(self, request, pk):
        from .tasks import CAPTIONS_OFFSET_LIMIT
        video = get_object_or_404(Video, pk=pk)
        try:
            offset = float(request.data.get('captions_offset'))
        except (TypeError, ValueError):
            return Response({'error': 'captions_offset doit être un nombre.'}, status=status.HTTP_400_BAD_REQUEST)
        if abs(offset) > CAPTIONS_OFFSET_LIMIT:
            return Response(
                {'error': f'Décalage limité à ±{CAPTIONS_OFFSET_LIMIT:g} s.'}, status=status.HTTP_400_BAD_REQUEST
            )
        video.captions_offset = round(offset, 2)
        video.save(update_fields=['captions_offset', 'updated_at'])
        return Response({'captions_offset': video.captions_offset})


class VideoDetailView(generics.RetrieveUpdateAPIView):
    """Lecture d'une vidéo ; PATCH {"folder": id|null} pour la ranger dans un dossier."""
    queryset = Video.objects.all()
    serializer_class = VideoSerializer
    http_method_names = ['get', 'patch', 'head', 'options']

    def get_serializer_class(self):
        if self.request.method == 'PATCH':
            from .serializers import VideoFolderSerializer
            return VideoFolderSerializer
        return VideoSerializer

    def update(self, request, *args, **kwargs):
        kwargs['partial'] = True
        super().update(request, *args, **kwargs)
        video = self.get_object()
        if 'folder' in request.data:
            from .rendered_paths import relocate_videos
            relocate_videos([video])  # les rendus suivent la vidéo dans son nouveau dossier
        return Response(VideoSerializer(video).data)


def _folders_with_counts():
    from django.db.models import Count
    return Folder.objects.select_related('parent').annotate(video_count=Count('videos')).order_by('name')


@method_decorator(csrf_exempt, name='dispatch')
class FolderListCreateView(APIView):
    """GET : tous les dossiers (liste à plat, avec parent et chemin).
    POST : {"name", "parent"} ou {"path": "kharraz/reels", "parent"?} (crée les dossiers manquants)."""

    def get(self, request):
        from .serializers import FolderSerializer
        folders = _folders_with_counts()
        data = FolderSerializer(folders, many=True).data
        return Response(sorted(data, key=lambda f: f['path'].lower()))

    def post(self, request):
        from .serializers import FolderSerializer
        parent_id = request.data.get('parent') or None
        parent = get_object_or_404(Folder, pk=parent_id) if parent_id else None
        raw = request.data.get('path') or request.data.get('name') or ''
        names = [n.strip() for n in str(raw).replace('\\', '/').split('/') if n.strip()]
        if not names:
            return Response({'error': 'Nom de dossier requis.'}, status=status.HTTP_400_BAD_REQUEST)
        if any(len(n) > 120 for n in names):
            return Response({'error': 'Nom de dossier trop long (120 caractères max).'}, status=status.HTTP_400_BAD_REQUEST)
        created = False
        node = parent
        for name in names:
            existing = Folder.objects.filter(parent=node, name__iexact=name).first()
            if existing is None:
                existing = Folder.objects.create(parent=node, name=name)
                created = True
            node = existing
        folder = _folders_with_counts().get(pk=node.pk)
        return Response(FolderSerializer(folder).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


@method_decorator(csrf_exempt, name='dispatch')
class FolderDetailView(APIView):
    """PATCH : renommer / déplacer. DELETE : supprime le dossier ; ses vidéos et sous-dossiers
    remontent dans le dossier parent (aucune vidéo n'est supprimée)."""

    def patch(self, request, pk):
        from .serializers import FolderSerializer
        folder = get_object_or_404(Folder, pk=pk)
        serializer = FolderSerializer(folder, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        # Renommé / déplacé : les rendus de ses vidéos (et sous-dossiers) suivent.
        from .rendered_paths import relocate_videos
        relocate_videos(Video.objects.filter(folder_id__in=folder.descendant_ids()))
        return Response(FolderSerializer(_folders_with_counts().get(pk=pk)).data)

    def delete(self, request, pk):
        from django.db import transaction
        folder = get_object_or_404(Folder, pk=pk)
        affected = list(Video.objects.filter(folder_id__in=folder.descendant_ids()).values_list('pk', flat=True))
        with transaction.atomic():
            Video.objects.filter(folder=folder).update(folder=folder.parent)
            for child in folder.children.all():
                name = child.name
                while Folder.objects.filter(parent=folder.parent, name__iexact=name).exists():
                    name = f'{name} (2)'
                child.name, child.parent = name, folder.parent
                child.save(update_fields=['name', 'parent'])
            folder.delete()
        from .rendered_paths import relocate_videos
        relocate_videos(Video.objects.filter(pk__in=affected))
        return Response(status=status.HTTP_204_NO_CONTENT)


class FolderClipsZipView(APIView):
    """Tous les clips rendus des vidéos d'un dossier (et de ses sous-dossiers), en .zip."""

    def get(self, request, pk):
        import tempfile
        import zipfile
        from django.utils.text import slugify
        folder = get_object_or_404(Folder, pk=pk)
        root_path = folder.path
        videos = Video.objects.filter(folder_id__in=folder.descendant_ids()).select_related('folder')
        tmp = tempfile.TemporaryFile()
        count = 0
        taken = {}
        with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_STORED, allowZip64=True) as archive:
            for video in videos:
                sub = video.folder.path[len(root_path):].strip('/') if video.folder_id else ''
                video_dir = slugify(video.title or '', allow_unicode=True)[:60] or (video.video_id or str(video.pk))
                for clip in video.clips.order_by('id'):
                    path = Path(clip.file_path) if clip.file_path else None
                    rendered = bool(clip.rendered_at) or '/rendered/' in (clip.file_path or '').replace('\\', '/')
                    if not (path and rendered and path.exists()):
                        continue
                    filename = _clip_filename(clip, path, taken.setdefault((sub, video_dir), set()))
                    arcname = '/'.join(p for p in (sub, video_dir, filename) if p)
                    archive.write(path, arcname)
                    count += 1
        if not count:
            tmp.close()
            return Response({'error': 'Aucun clip rendu dans ce dossier.'}, status=status.HTTP_404_NOT_FOUND)
        tmp.seek(0)
        label = slugify(root_path.replace('/', '-'), allow_unicode=True)[:80] or f'dossier-{folder.pk}'
        response = FileResponse(tmp, content_type='application/zip')
        response['Content-Disposition'] = _attachment_header(f'clips-{label}.zip', f'clips-dossier-{folder.pk}.zip')
        return response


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


ERROR_KEYS = (
    'pipeline_exception', 'download_exception', 'transcribe_error', 'transcribe_exception',
    'clip_generation_error', 'analyze_error', 'cut_error',
)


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
        if status_value == 'processing':
            # A3-10 : un nouveau lancement efface les erreurs des essais précédents.
            for key in ERROR_KEYS:
                video.metadata.pop(key, None)
            # A2-05 : sans cela, une vidéo arrêtée une fois l'était à chaque relance.
            video.cancel_requested = False
    video.save(update_fields=['metadata', 'progress_percentage', 'status', 'cancel_requested', 'updated_at'])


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
        if options.get('transcription_mode') == 'import':
            if video.segments.exists():
                return {'status': 'transcribed', 'source': 'import'}
            video.refresh_from_db()
            video.status = 'error'
            video.metadata = video.metadata or {}
            video.metadata['transcribe_error'] = TRANSCRIPT_IMPORT_REQUIRED_MESSAGE
            video.save(update_fields=['status', 'metadata', 'updated_at'])
            return {'error': TRANSCRIPT_IMPORT_REQUIRED_MESSAGE}
        return transcribe_video_task.apply(args=(str(video.pk), transcription_engine(options))).result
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
        queued_at = time.time()
        for clip in Clip.objects.filter(video=video).order_by('id'):
            result.append(render_vertical_task.apply(
                args=(
                    clip.pk,
                    options.get('render_mode', 'blur'),
                    float(options.get('speed', 1.0)),
                    options.get('music_path'),
                    float(options.get('music_volume', 0.5)),
                ),
                kwargs={'queued_at': queued_at},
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

        for key in ['pipeline_exception', 'download_exception', 'transcribe_error', 'transcribe_exception', 'clip_generation_error', 'analyze_error', 'cut_error']:
            if metadata.get(key):
                # yt-dlp colore ses messages : on retire les codes ANSI ([0;31m...).
                info['error'] = re.sub(r'\x1b\[[0-9;]*m|\[[0-9;]*m', '', str(metadata.get(key))).strip()
                break
        return Response(info)


class MomentPagination(PageNumberPagination):
    # Moments automatiques (≤ 20) + manuels : tous sur une page pour le sélecteur.
    page_size = 200


@method_decorator(csrf_exempt, name='dispatch')
class VideoMomentsListView(generics.ListAPIView):
    serializer_class = MomentSerializer
    pagination_class = MomentPagination

    def get_queryset(self):
        video_pk = self.kwargs.get('pk')
        return Moment.objects.filter(video__pk=video_pk).prefetch_related('clips').order_by('rank')

    def post(self, request, pk):
        """Ajoute un moment manuel : {"start_time": 750.0, "end_time": 785.5}. Il est coché d'office."""
        video = get_object_or_404(Video, pk=pk)
        bounds, error = _moment_bounds(video, request.data)
        if error:
            return Response({'error': error}, status=status.HTTP_400_BAD_REQUEST)
        moment = Moment(video=video, source='manual', selected=True, score=0.0, start_time=bounds[0], end_time=bounds[1])
        moment.fill_excerpt()
        moment.save()
        Moment.renumber(video)
        moment.refresh_from_db()
        return Response(MomentSerializer(moment).data, status=status.HTTP_201_CREATED)


MAX_MOMENT_SECONDS = 600


def _moment_bounds(video, data, current=None):
    """Valide start_time / end_time (secondes). Renvoie ((start, end), None) ou (None, message)."""
    try:
        start = float(data.get('start_time', current.start_time if current else None))
        end = float(data.get('end_time', current.end_time if current else None))
    except (TypeError, ValueError):
        return None, 'Début et fin doivent être des nombres de secondes.'
    if start < 0:
        return None, 'Le début doit être positif.'
    if end - start < 1:
        return None, 'La fin doit être au moins 1 seconde après le début.'
    if end - start > MAX_MOMENT_SECONDS:
        return None, f'Un moment ne peut pas dépasser {MAX_MOMENT_SECONDS // 60} minutes.'
    try:
        duration = float((video.metadata or {}).get('duration') or 0)
    except (TypeError, ValueError):
        duration = 0
    if duration and start >= duration:
        return None, 'Le début dépasse la durée de la vidéo.'
    if duration:
        end = min(end, duration)
    return (round(start, 2), round(end, 2)), None


@method_decorator(csrf_exempt, name='dispatch')
class MomentDetailView(APIView):
    """Modifier les bornes d'un moment (il devient manuel) ou le supprimer."""

    def patch(self, request, pk):
        moment = get_object_or_404(Moment.objects.select_related('video'), pk=pk)
        bounds, error = _moment_bounds(moment.video, request.data, current=moment)
        if error:
            return Response({'error': error}, status=status.HTTP_400_BAD_REQUEST)
        if bounds != (moment.start_time, moment.end_time):
            moment.start_time, moment.end_time = bounds
            moment.source = 'manual'
            moment.fill_excerpt()
            # Le clip déjà découpé ne correspond plus : on le détache (il reste dans la liste
            # des clips) pour que « Découper » puisse refaire ce moment.
            moment.clips.update(moment=None)
        if 'selected' in request.data:
            moment.selected = bool(request.data.get('selected'))
        moment.save()
        Moment.renumber(moment.video)
        moment.refresh_from_db()
        return Response(MomentSerializer(moment).data)

    def delete(self, request, pk):
        moment = get_object_or_404(Moment, pk=pk)
        video = moment.video
        moment.delete()  # les clips associés sont conservés (moment = NULL)
        Moment.renumber(video)
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class VideoMomentSelectionView(APIView):
    """Enregistre les moments choisis pour la découpe : {"moment_ids": [1, 2, ...]}."""

    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        ids = request.data.get('moment_ids')
        if not isinstance(ids, list):
            return Response({'error': 'moment_ids doit être une liste'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            ids = {int(i) for i in ids}
        except (TypeError, ValueError):
            return Response({'error': 'moment_ids invalides'}, status=status.HTTP_400_BAD_REQUEST)
        moments = Moment.objects.filter(video=video)
        moments.filter(pk__in=ids).update(selected=True)
        moments.exclude(pk__in=ids).update(selected=False)
        selected = list(moments.filter(selected=True).order_by('rank').values_list('pk', flat=True))
        return Response({'selected': selected})


class VideoClipsListView(generics.ListAPIView):
    serializer_class = ClipSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        video_pk = self.kwargs.get('pk')
        return Clip.objects.filter(video__pk=video_pk).order_by('created_at')


@method_decorator(csrf_exempt, name='dispatch')
class VideoDeleteView(APIView):
    def delete(self, request, pk):
        delete_video_files(get_object_or_404(Video, pk=pk))
        return Response(status=status.HTTP_204_NO_CONTENT)


def delete_video_files(video):
    """Supprime la vidéo, ses clips et leurs fichiers (sources, transcription, rendus)."""
    from .rendered_paths import cleanup_empty_dirs

    clip_paths = [Path(clip.file_path) for clip in video.clips.exclude(file_path='') if clip.file_path]
    downloads_path = Path(video.downloads_path) if video.downloads_path else None
    transcript_path = None
    if video.metadata and video.metadata.get('transcript_path'):
        transcript_path = Path(video.metadata['transcript_path'])
    rendered_dir = Path(video.downloads_path).parent.parent / 'rendered' / (video.video_id or str(video.pk)) if video.downloads_path else None
    # A2-26 : dossiers partagés avec une autre fiche de la même vidéo -> on les garde.
    if video.video_id and Video.objects.filter(video_id=video.video_id).exclude(pk=video.pk).exists():
        downloads_path = transcript_path = rendered_dir = None

    for clip_path in clip_paths:
        if clip_path.exists():
            clip_path.unlink()
            cleanup_empty_dirs(clip_path.parent)

    if rendered_dir and rendered_dir.exists():
        shutil.rmtree(rendered_dir, ignore_errors=True)
    if transcript_path and transcript_path.exists():
        shutil.rmtree(transcript_path, ignore_errors=True)
    if downloads_path and downloads_path.exists():
        shutil.rmtree(downloads_path, ignore_errors=True)

    video.delete()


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


def filter_clip_state(qs, state):
    from django.db.models import Q
    rendered = Q(rendered_at__isnull=False) | Q(file_path__contains='rendered')
    if state == 'ready':
        return qs.filter(rendered)
    if state == 'pending':
        return qs.exclude(rendered)
    if state == 'to_deploy':
        return qs.filter(rendered, deployed_at__isnull=True)
    if state == 'deployed':
        return qs.filter(deployed_at__isnull=False)
    return qs


class ClipFolderCountsView(APIView):
    """GET ?state= : nombre de clips par dossier de vidéo (direct), clé 'root' = hors dossier."""

    def get(self, request):
        from django.db.models import Count
        qs = filter_clip_state(Clip.objects.all(), request.query_params.get('state'))
        rows = qs.values('video__folder_id').annotate(n=Count('id'))
        return Response({str(r['video__folder_id'] or 'root'): r['n'] for r in rows})


class ClipListView(generics.ListAPIView):
    """Bibliothèque de tous les clips (A3-14). Filtres : ?video=<uuid>, ?state=ready|pending|to_deploy|deployed."""
    serializer_class = ClipSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        from django.db.models import Q
        qs = Clip.objects.select_related('video', 'moment').prefetch_related('youtube_uploads').order_by('-created_at')
        ids = self._ids()
        if ids is not None:
            return qs.filter(pk__in=ids)
        video = self.request.query_params.get('video')
        if video:
            qs = qs.filter(video__pk=video)
        folder = self.request.query_params.get('folder')
        if folder == 'root':
            qs = qs.filter(video__folder__isnull=True)
        elif folder and folder.isdigit():
            qs = qs.filter(video__folder_id=int(folder))  # clips des vidéos rangées directement ici
        return filter_clip_state(qs, self.request.query_params.get('state'))

    def _ids(self):
        raw = self.request.query_params.get('ids')
        if raw is None:
            return None
        return [int(x) for x in raw.split(',') if x.strip().isdigit()][:500]

    def paginate_queryset(self, queryset):
        if self._ids() is not None:
            return None
        return super().paginate_queryset(queryset)

    def list(self, request, *args, **kwargs):
        if request.query_params.get('ids_only'):
            # Tous les id des clips filtrés (toutes pages) : édition en lot depuis la bibliothèque.
            ids = list(self.filter_queryset(self.get_queryset()).order_by('video__created_at', 'moment__rank', 'pk').values_list('pk', flat=True)[:500])
            return Response({'ids': ids})
        response = super().list(request, *args, **kwargs)
        if self._ids() is not None:
            response.data = {'count': len(response.data), 'results': response.data}
        return response


@method_decorator(csrf_exempt, name='dispatch')
class ClipLotCreateView(APIView):
    """POST {ids: [...], name?, back?} : enregistre une sélection de clips -> {id} (lien court /editor/<id>)."""

    def post(self, request):
        wanted = [int(x) for x in _ids_from(request) if str(x).isdigit()]
        wanted = list(dict.fromkeys(wanted))[:ClipLot.MAX_CLIPS]
        existing = set(Clip.objects.filter(pk__in=wanted).values_list('pk', flat=True))
        ids = [pk for pk in wanted if pk in existing]
        if not ids:
            return Response({'error': 'Aucun clip à éditer.'}, status=status.HTTP_400_BAD_REQUEST)
        back = str(request.data.get('back') or '')
        if not back.startswith('/') or back.startswith('//') or len(back) > 512:
            back = ''  # uniquement une page de l'application
        # Nom et page de retour absents (ancien lien) : on garde ceux déjà enregistrés.
        details = {'name': str(request.data.get('name') or '')[:255], 'back': back}
        lot, _ = ClipLot.objects.update_or_create(
            key=ClipLot.key_for(ids),
            defaults={'clip_ids': ids, **{k: v for k, v in details.items() if v}},
        )
        return Response({'id': lot.key, 'count': len(ids)}, status=status.HTTP_201_CREATED)


class ClipLotDetailView(APIView):
    """GET : les clips du lot, dans l'ordre de la sélection (les clips supprimés depuis sont ignorés)."""

    def get(self, request, key):
        lot = get_object_or_404(ClipLot, pk=key)
        found = {c.pk: c for c in Clip.objects.filter(pk__in=lot.clip_ids).select_related('video', 'moment')}
        clips = [found[pk] for pk in lot.clip_ids if pk in found]
        return Response({
            'id': lot.key,
            'name': lot.name,
            'back': lot.back,
            'count': len(clips),
            'results': ClipSerializer(clips, many=True, context={'request': request}).data,
        })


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
        delete_clip_file(self.get_object())
        return Response(status=status.HTTP_204_NO_CONTENT)


def delete_clip_file(clip):
    clip_path = Path(clip.file_path) if clip.file_path else None
    # Clip « vidéo entière » pas encore rendu : son fichier EST la vidéo source.
    source_file = (clip.metadata or {}).get('source_file')
    if clip_path and source_file and Path(source_file) == clip_path:
        clip_path = None
    if clip_path and clip_path.exists():
        clip_path.unlink()
        _cleanup_empty_parent(clip_path.parent)
    clip.delete()


def _ids_from(request, limit=1000):
    ids = request.data.get('ids') or []
    return ids[:limit] if isinstance(ids, list) else []


@method_decorator(csrf_exempt, name='dispatch')
class VideoBulkView(APIView):
    """POST {action: delete|move, ids: [...], folder?: id|null} : actions groupées sur les vidéos."""

    def post(self, request):
        import uuid
        action, ids = request.data.get('action'), []
        for raw in _ids_from(request):
            try:
                ids.append(uuid.UUID(str(raw)))
            except ValueError:
                continue
        if not ids:
            return Response({'error': 'Aucune vidéo sélectionnée.'}, status=status.HTTP_400_BAD_REQUEST)
        videos = list(Video.objects.filter(pk__in=ids).select_related('folder'))
        if action == 'delete':
            busy = [v for v in videos if v.status in ('downloading', 'processing')]
            for video in videos:
                if video not in busy:
                    delete_video_files(video)
            return Response({'done': len(videos) - len(busy), 'skipped': len(busy)})
        if action == 'move':
            folder_id = request.data.get('folder') or None
            folder = get_object_or_404(Folder, pk=folder_id) if folder_id else None
            pks = [v.pk for v in videos]
            Video.objects.filter(pk__in=pks).update(folder=folder)
            from .rendered_paths import relocate_videos
            relocate_videos(Video.objects.filter(pk__in=pks))
            return Response({'done': len(pks), 'folder_path': folder.path if folder else ''})
        return Response({'error': 'Action inconnue.'}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class ClipRenderStopView(APIView):
    """POST : arrête tous les rendus de clips en cours ou en attente (locaux ou Celery)."""

    def post(self, request):
        from .render_control import request_stop
        return Response({'stopped': request_stop()})


@method_decorator(csrf_exempt, name='dispatch')
class ClipBulkView(APIView):
    """POST {action: delete|deploy|undeploy|regenerate, ids: [...]} : actions groupées sur les clips."""

    def post(self, request):
        action = request.data.get('action')
        ids = [int(x) for x in _ids_from(request) if str(x).isdigit()]
        clips = list(Clip.objects.filter(pk__in=ids).select_related('video'))
        if not clips:
            return Response({'error': 'Aucun clip sélectionné.'}, status=status.HTTP_400_BAD_REQUEST)
        if action == 'delete':
            busy = [c for c in clips if c.status == 'rendering']
            for clip in clips:
                if clip not in busy:
                    delete_clip_file(clip)
            return Response({'done': len(clips) - len(busy), 'skipped': len(busy)})
        if action in ('deploy', 'undeploy'):
            from django.utils import timezone as dj_timezone
            value = dj_timezone.now() if action == "deploy" else None
            done = Clip.objects.filter(pk__in=[c.pk for c in clips]).update(deployed_at=value)
            return Response({'done': done})
        if action == 'regenerate':
            pks = [c.pk for c in clips]
            if broker_is_available():
                for pk in pks:
                    generate_metadata_task.delay(pk)
            else:
                def run_all(items=tuple(pks)):
                    for pk in items:
                        try:
                            generate_metadata_task.apply(args=(pk,))
                        except Exception:
                            logging.getLogger(__name__).exception('Métadonnées non régénérées pour le clip %s', pk)
                threading.Thread(target=run_all, daemon=True).start()
            return Response({'done': len(pks)}, status=status.HTTP_202_ACCEPTED)
        return Response({'error': 'Action inconnue.'}, status=status.HTTP_400_BAD_REQUEST)


class ClipsZipView(APIView):
    """GET ?ids=1,2,3 : les clips rendus choisis, en .zip (rangés par dossier de vidéo)."""

    def get(self, request):
        import tempfile
        import zipfile
        ids = [int(x) for x in (request.query_params.get('ids') or '').split(',') if x.strip().isdigit()][:1000]
        clips = Clip.objects.filter(pk__in=ids).select_related('video__folder').order_by('video__created_at', 'pk')
        tmp = tempfile.TemporaryFile()
        count = 0
        taken = {}
        with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_STORED, allowZip64=True) as archive:
            for clip in clips:
                path = Path(clip.file_path) if clip.file_path else None
                rendered = bool(clip.rendered_at) or '/rendered/' in (clip.file_path or '').replace(chr(92), '/')
                if not (path and rendered and path.exists()):
                    continue
                folder = clip.video.folder.path if clip.video.folder_id else ''
                filename = _clip_filename(clip, path, taken.setdefault(folder, set()))
                archive.write(path, '/'.join(p for p in (folder, filename) if p))
                count += 1
        if not count:
            tmp.close()
            return Response({'error': 'Aucun clip rendu dans la sélection.'}, status=status.HTTP_404_NOT_FOUND)
        tmp.seek(0)
        response = FileResponse(tmp, content_type='application/zip')
        response['Content-Disposition'] = _attachment_header(f'clips-selection-{count}.zip', f'clips-selection-{count}.zip')
        return response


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


_TITLE_BAD_CHARS = re.compile(r'[<>"/\\|?*\x00-\x1f]+')


def _clip_filename(clip, path, taken=None):
    """Nom de téléchargement = titre du clip tel quel (YouTube en fait le titre par défaut).

    Seuls les caractères interdits par Windows sont retirés (« : » devient « - »).
    Sans titre, on garde le nom du fichier rendu. ``taken`` : noms déjà utilisés
    dans une même archive, pour ajouter « (2) », « (3) »… aux doublons.
    """
    title = (clip.ai_title or '').replace(':', ' -')
    title = ' '.join(_TITLE_BAD_CHARS.sub(' ', title).split()).rstrip('. ')[:100].rstrip('. ')
    if not title:
        return path.name
    name = f'{title}{path.suffix}'
    if taken is not None:
        n = 2
        while name.lower() in taken:
            name = f'{title} ({n}){path.suffix}'
            n += 1
        taken.add(name.lower())
    return name


def _attachment_header(filename, fallback):
    """Content-Disposition avec un nom ASCII de secours (filename=) et le nom complet UTF-8 (filename*=).

    Certains navigateurs / gestionnaires de téléchargement ignorent filename* et
    retomberaient sinon sur le dernier segment de l'URL, sans extension.
    """
    from urllib.parse import quote
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename)}"


def _script_filename(clip, number):
    """Nom de fichier lisible : clip-03-premiers-mots-du-titre.txt"""
    words = re.sub(r'[^\w\s-]', '', clip.ai_title or '', flags=re.UNICODE).split()
    slug = '-'.join(words[:6])[:60].strip('-') or f'clip-{clip.pk}'
    return f'clip-{number:02d}-{slug}.txt'


def _clip_numbers(video):
    """Numéro d'affichage (1, 2, 3…) de chaque clip, dans l'ordre de l'éditeur."""
    return {pk: i for i, pk in enumerate(video.clips.order_by('id').values_list('pk', flat=True), start=1)}


class ClipScriptDataView(APIView):
    """Titre, hashtags et script du clip (JSON) pour l'affichage dans l'éditeur."""

    def get(self, request, pk):
        clip = get_object_or_404(Clip.objects.select_related('video'), pk=pk)
        number = _clip_numbers(clip.video).get(clip.pk, 1)
        edit = getattr(clip, 'edit', None)
        speed = _clip_speed(edit.to_dict() if edit else None)
        start, end = clip_source_window(clip)
        cues = [{'text': t, 'start': round(a, 2), 'end': round(b, 2)} for t, a, b in clip_caption_cues(clip, speed)]
        return Response({
            'id': clip.pk,
            'number': number,
            'title': clip.ai_title or '',
            'hashtags': [h if str(h).startswith('#') else f'#{h}' for h in (clip.ai_hashtags or []) if str(h).strip()],
            'video_title': clip.video.title or '',
            'source_start': start,
            'source_end': end,
            'captions_offset': clip.video.captions_offset or 0.0,
            'speed': speed,
            'cues': cues,
            'text': ' '.join(c['text'] for c in cues),
            'script_txt': clip_script_text(clip, number),
            'filename': _script_filename(clip, number),
        })


class ClipScriptView(APIView):
    """Script du clip en .txt (mêmes lignes et mêmes temps que les sous-titres incrustés)."""

    def get(self, request, pk):
        clip = get_object_or_404(Clip.objects.select_related('video'), pk=pk)
        number = _clip_numbers(clip.video).get(clip.pk, 1)
        # BOM : le Bloc-notes et Excel reconnaissent l'UTF-8 (texte arabe lisible).
        response = HttpResponse('\ufeff' + clip_script_text(clip, number), content_type='text/plain; charset=utf-8')
        response['Content-Disposition'] = _attachment_header(_script_filename(clip, number), f'clip-{number:02d}.txt')
        return response


class VideoScriptsZipView(APIView):
    """Scripts .txt de tous les clips d'une vidéo, dans une archive .zip."""

    def get(self, request, pk):
        import io
        import zipfile
        video = get_object_or_404(Video, pk=pk)
        numbers = _clip_numbers(video)
        if not numbers:
            return Response({'error': 'Aucun clip pour cette vidéo.'}, status=status.HTTP_404_NOT_FOUND)
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, 'w', zipfile.ZIP_DEFLATED) as archive:
            for clip in video.clips.select_related('video').order_by('id'):
                archive.writestr(
                    _script_filename(clip, numbers[clip.pk]),
                    ('\ufeff' + clip_script_text(clip, numbers[clip.pk])).encode('utf-8'),
                )
        base = re.sub(r'[^\w\s-]', '', video.title or '', flags=re.UNICODE).split()
        name = f"scripts-{'-'.join(base[:6])[:60].strip('-') or video.video_id or video.pk}.zip"
        response = HttpResponse(buffer.getvalue(), content_type='application/zip')
        response['Content-Disposition'] = _attachment_header(name, f'scripts-{video.video_id or video.pk}.zip')
        return response


class ClipDownloadView(APIView):
    def get(self, request, pk):
        clip = get_object_or_404(Clip, pk=pk)
        if not clip.file_path:
            raise Http404('File not available')
        path = Path(clip.file_path)
        if not path.exists():
            raise Http404('File not found')
        filename = _clip_filename(clip, path)
        response = FileResponse(open(path, 'rb'), content_type='video/mp4' if path.suffix.lower() == '.mp4' else None)
        response['Content-Disposition'] = _attachment_header(filename, f'clip-{clip.pk}{path.suffix}')
        return response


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
    
    def patch(self, request, video_id=None):
        """Apply settings to multiple clips and trigger render.
        
        Expected request body:
        {
            "clip_ids": [id1, id2, id3],  or "all": true
            "settings": { ... }
        }
        """
        clip_ids = request.data.get('clip_ids', [])
        apply_all = request.data.get('all', False)
        settings_data = request.data.get('settings', {})

        if video_id is None:
            # Lot multi-vidéos (vidéos habillées comme clips) : liste explicite.
            if not clip_ids:
                return Response({'error': 'Aucun clip choisi.'}, status=status.HTTP_400_BAD_REQUEST)
            clips = Clip.objects.filter(pk__in=clip_ids).select_related('video')
        else:
            video = get_object_or_404(Video, pk=video_id)
            clips = video.clips.all() if apply_all else video.clips.filter(pk__in=clip_ids)
        
        updated_count = 0
        render_count = 0
        errors = []
        local_jobs = []
        tasks = []
        use_broker = broker_is_available()  # une seule vérification pour tout le lot
        queued_at = time.time()  # « Arrêter les rendus » annule tout ce lot

        # Re-rendu sur place par défaut (A2-02 / A3-06 : la duplication créait un
        # nouveau clip à chaque application). Le rendu repart de la vidéo source.
        create_new = bool(request.data.get('create_new', False))
        settings_data = dict(settings_data or {})
        title_from_ai = bool(settings_data.pop('title_from_ai', False))
        render_mode = settings_data.pop('render_mode', None)
        if render_mode not in ('blur', 'bars', 'crop', 'original'):
            render_mode = 'blur'

        for clip in clips:
            try:
                if create_new:
                    # duplicate clip record to keep original intact
                    new_clip = Clip.objects.create(
                        video=clip.video,
                        moment=clip.moment,
                        status='processing',
                        file_path=clip.file_path,
                        ai_title=clip.ai_title,
                        ai_description=clip.ai_description,
                        ai_hashtags=clip.ai_hashtags,
                        metadata={'origin_clip': clip.pk},
                    )
                    clip_target = new_clip
                else:
                    clip_target = clip

                clip_edit, created = ClipEdit.objects.get_or_create(clip=clip_target)
                clip_settings = dict(settings_data)
                if title_from_ai:
                    clip_settings['title_text'] = (clip_target.ai_title or settings_data.get('title_text') or '')[:80]
                serializer = ClipEditUpdateSerializer(clip_edit, data={'settings': clip_settings}, partial=True)
                if serializer.is_valid():
                    serializer.save()
                    updated_count += 1

                    # Trigger render task with ClipEdit settings; avoid deleting original source when creating new clips
                    render_kwargs = {'mode': render_mode, 'clip_edit_id': clip_edit.pk, 'delete_source': False, 'queued_at': queued_at}
                    clip_target.status = 'rendering'
                    clip_target.metadata = clip_target.metadata or {}
                    clip_target.metadata.pop('render_error', None)
                    clip_target.metadata.pop('render_exception', None)
                    clip_target.metadata['render_mode'] = render_mode
                    clip_target.save(update_fields=['status', 'metadata'])
                    if use_broker:
                        task = render_vertical_task.apply_async(args=(clip_target.pk,), kwargs=render_kwargs)
                        task_id = task.id
                    else:
                        # A2-03 : sans Redis, apply_async restait bloqué ; rendu local en arrière-plan.
                        local_jobs.append((clip_target.pk, render_kwargs))
                        task_id = None
                    tasks.append({'original_clip': clip.pk, 'target_clip': clip_target.pk, 'task_id': task_id})
                    render_count += 1
                else:
                    errors.append(f"Clip {clip.id}: {serializer.errors}")
            except Exception as e:
                errors.append(f"Clip {clip.id}: {str(e)}")

        if local_jobs:
            def run_local_renders(jobs=tuple(local_jobs)):
                for clip_pk, kwargs in jobs:
                    try:
                        render_vertical_task.apply(args=(clip_pk,), kwargs=kwargs)
                    except Exception:
                        logging.getLogger(__name__).exception('Rendu local échoué pour le clip %s', clip_pk)
            threading.Thread(target=run_local_renders, daemon=True).start()

        return Response({
            'updated_count': updated_count,
            'render_triggered': render_count,
            'total_clips': clips.count(),
            'tasks': tasks,
            'errors': errors if errors else None
        }, status=status.HTTP_200_OK)


# --- Development media range serving (to enable video seeking in dev) ---
from django.http import FileResponse, HttpResponse, StreamingHttpResponse
from django.conf import settings
import mimetypes
import os


def _file_iterator(path, offset=0, length=None, chunk_size=8192):
    with open(path, 'rb') as f:
        f.seek(offset)
        remaining = length
        while True:
            read_size = chunk_size if remaining is None else min(chunk_size, remaining)
            data = f.read(read_size)
            if not data:
                break
            yield data
            if remaining is not None:
                remaining -= len(data)
                if remaining <= 0:
                    break


def serve_media_range(request, path):
    """Serve media files with HTTP Range support (use only when DEBUG).

    URL pattern should capture the file path under MEDIA_ROOT without leading '/'.
    """
    from django.utils._os import safe_join
    try:
        full_path = safe_join(settings.MEDIA_ROOT, path)  # A2-15 : bloque ../
    except Exception:
        return HttpResponse(status=404)
    if not os.path.exists(full_path) or not os.path.isfile(full_path):
        return HttpResponse(status=404)

    file_size = os.path.getsize(full_path)
    content_type, _ = mimetypes.guess_type(full_path)
    content_type = content_type or 'application/octet-stream'

    range_header = request.headers.get('Range') or request.META.get('HTTP_RANGE')
    if range_header:
        try:
            unit, range_spec = range_header.split('=', 1)
            if unit.strip() != 'bytes':
                raise ValueError('unité de range non gérée')
            start_str, end_str = range_spec.split(',', 1)[0].strip().split('-', 1)
            if not start_str:  # bytes=-500 : les 500 derniers octets
                start = max(0, file_size - int(end_str))
                end = file_size - 1
            else:
                start = int(start_str)
                end = int(end_str) if end_str else file_size - 1
            end = min(end, file_size - 1)
            if start > end or start >= file_size:
                raise ValueError('range hors fichier')
            length = end - start + 1

            response = StreamingHttpResponse(_file_iterator(full_path, offset=start, length=length), status=206, content_type=content_type)
            response['Content-Range'] = f'bytes {start}-{end}/{file_size}'
            response['Accept-Ranges'] = 'bytes'
            response['Content-Length'] = str(length)
            return response
        except Exception:
            return HttpResponse(status=416)

    # No range header: full file
    response = FileResponse(open(full_path, 'rb'), content_type=content_type)
    response['Content-Length'] = str(file_size)
    response['Accept-Ranges'] = 'bytes'
    return response


@method_decorator(csrf_exempt, name='dispatch')
class VideoTranscriptImportView(APIView):
    """Importe une transcription faite ailleurs (fichier joint ou texte collé).

    POST multipart : ``file`` (srt, vtt, txt, json) ; ou JSON/form : ``content``.
    Champ optionnel ``language`` (fr, en, ar…). Remplace les segments existants
    et invalide les moments (ils dépendent du texte).
    """
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        upload = request.FILES.get('file')
        filename = None
        if upload is not None:
            if upload.size > MAX_IMPORT_BYTES:
                return Response({'error': 'Fichier trop volumineux (20 Mo max).'}, status=status.HTTP_400_BAD_REQUEST)
            raw = upload.read()
            filename = upload.name
            for encoding in ('utf-8-sig', 'utf-16', 'cp1256', 'latin-1'):
                try:
                    content = raw.decode(encoding)
                    break
                except UnicodeDecodeError:
                    continue
        else:
            content = request.data.get('content') or ''
            if len(content.encode('utf-8')) > MAX_IMPORT_BYTES:
                return Response({'error': 'Texte trop long (20 Mo max).'}, status=status.HTTP_400_BAD_REQUEST)

        language = (request.data.get('language') or '').strip()[:10]
        if language:
            video.language = language
            video.save(update_fields=['language', 'updated_at'])

        try:
            parsed = parse_transcript(content, filename=filename, duration=get_video_duration(video))
        except TranscriptImportError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        segments = parsed['segments']
        moments_removed = video.moments.count()
        video.moments.all().delete()  # les clips gardent leur fichier (FK SET_NULL)
        save_transcript_segments(video, segments, source='import', extra_metadata={
            'transcript_import_format': parsed['format'],
            'transcript_import_filename': filename or '',
            'transcript_estimated_timing': parsed['estimated_timing'],
            'current_step': 'transcribe',
            'current_message': f"Transcription importée ({len(segments)} segments)",
        })

        warning = None
        if parsed['estimated_timing']:
            warning = ("Texte sans horodatage : les temps sont estimés. Les clips et les sous-titres "
                       "risquent d'être décalés ; préfère un export SRT ou VTT.")
        return Response({
            'status': 'imported',
            'format': parsed['format'],
            'segments': len(segments),
            'duration': round(segments[-1]['end'], 1),
            'estimated_timing': parsed['estimated_timing'],
            'moments_removed': moments_removed,
            'warning': warning,
            'preview': [s['text'] for s in segments[:3]],
        }, status=status.HTTP_201_CREATED)


class VideoTranscriptionAudioView(APIView):
    """Renvoie un MP3 mono léger à envoyer sur un site de transcription."""

    def get(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        try:
            audio_path = extract_audio_for_upload(video)
        except FileNotFoundError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except Exception as exc:
            return Response({'error': str(exc)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        safe_name = ''.join(c for c in (video.video_id or str(video.pk)) if c.isalnum() or c in '-_') or 'audio'
        return FileResponse(audio_path.open('rb'), as_attachment=True, filename=f'{safe_name}_audio.mp3', content_type='audio/mpeg')


logger = logging.getLogger(__name__)

# --------------------------------------------------------------------------- comptes Instagram

def _source_payload(source):
    from .instagram_sync import cookies_status  # noqa: F401  (import léger, garde la cohérence)
    return {
        'id': source.pk,
        'platform': source.platform,
        'url': source.url,
        'username': source.username,
        'folder': source.folder_id,
        'folder_path': source.folder.path if source.folder_id else '',
        'status': source.status,
        'message': source.message,
        'max_videos': source.max_videos,
        'since': source.since,
        'last_synced_at': source.last_synced_at,
        'videos_count': source.videos_count(),
        'created_at': source.created_at,
    }


def _start_sync(source, limit=None, redownload=False):
    from .instagram_sync import begin_sync, end_sync, queue_sync, sync_source

    def run():
        if not begin_sync(source.pk):
            return  # arrêtée avant d'avoir commencé
        try:
            sync_source(source.pk, limit=limit, redownload=redownload)
        except Exception as exc:  # jamais de statut « syncing » bloqué
            logger.exception('Synchronisation Instagram %s échouée', source.username)
            SocialSource.objects.filter(pk=source.pk).update(status='error', message=str(exc)[:500])
        finally:
            end_sync(source.pk)

    queue_sync(source.pk)
    SocialSource.objects.filter(pk=source.pk).update(status='syncing', message='Démarrage…')
    threading.Thread(target=run, daemon=True).start()


@method_decorator(csrf_exempt, name='dispatch')
class SourceBulkView(APIView):
    """POST {action: sync|stop|delete, ids: [...]} sur un ou plusieurs comptes.

    sync : les comptes passent l'un après l'autre (un seul téléchargement Instagram à la fois,
    pour limiter le risque de blocage du compte connecté).
    stop : arrête les comptes en cours ou en attente ; les vidéos déjà reçues sont gardées.
    """

    def post(self, request):
        action = request.data.get('action')
        ids = [int(x) for x in _ids_from(request) if str(x).isdigit()]
        sources = list(SocialSource.objects.filter(pk__in=ids).order_by('username'))
        if not sources:
            return Response({'error': 'Aucun compte sélectionné.'}, status=status.HTTP_400_BAD_REQUEST)
        idle = [src for src in sources if src.status != 'syncing']
        if action == 'delete':
            for source in idle:
                (Path(settings.MEDIA_ROOT) / 'sources' / f'instagram-{source.pk}.sqlite3').unlink(missing_ok=True)
                source.delete()
            return Response({'done': len(idle), 'skipped': len(sources) - len(idle)})
        if action == 'stop':
            from .instagram_sync import stop_sync
            syncing = [src for src in sources if src.status == 'syncing']
            for source in syncing:
                stop_sync(source.pk)
            return Response({'done': len(syncing), 'skipped': len(sources) - len(syncing)})
        if action == 'sync':
            from .instagram_sync import begin_sync, end_sync, queue_sync, sync_source
            pks = [src.pk for src in idle]
            for pk in pks:
                queue_sync(pk)
            SocialSource.objects.filter(pk__in=pks).update(status='syncing', message='En file d’attente…')

            def run_queue(items=tuple(pks)):
                for pk in items:
                    if not begin_sync(pk):
                        continue  # arrêté pendant l'attente
                    try:
                        SocialSource.objects.filter(pk=pk).update(message='Démarrage…')
                        sync_source(pk)
                    except Exception as exc:
                        logger.exception('Synchronisation Instagram %s échouée', pk)
                        SocialSource.objects.filter(pk=pk).update(status='error', message=str(exc)[:500])
                    finally:
                        end_sync(pk)

            threading.Thread(target=run_queue, daemon=True).start()
            return Response({'done': len(pks), 'skipped': len(sources) - len(pks)}, status=status.HTTP_202_ACCEPTED)
        return Response({'error': 'Action inconnue.'}, status=status.HTTP_400_BAD_REQUEST)


def _resolve_source_folder(data, username):
    """Dossier choisi, sinon « instagram/<compte> » créé au besoin."""
    folder_id = data.get('folder')
    if folder_id:
        return get_object_or_404(Folder, pk=folder_id)
    node = None
    for name in ('instagram', username):
        node = Folder.objects.filter(parent=node, name__iexact=name).first() or Folder.objects.create(parent=node, name=name)
    return node


@method_decorator(csrf_exempt, name='dispatch')
class SourceListCreateView(APIView):
    """GET : comptes suivis. POST {"url", "folder"?, "max_videos"?, "sync"?} : ajoute un profil (et lance la synchro).

    max_videos : seulement les N dernières vidéos (vide = toutes).
    """

    def get(self, request):
        return Response([_source_payload(s) for s in SocialSource.objects.select_related('folder')])

    def post(self, request):
        from .instagram_sync import parse_instagram_profile, parse_max_videos
        try:
            username = parse_instagram_profile(request.data.get('url', ''))
            max_videos = parse_max_videos(request.data.get('max_videos'))
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        existing = SocialSource.objects.filter(platform='instagram', username=username).first()
        if existing:
            return Response({**_source_payload(existing), 'already_exists': True}, status=status.HTTP_200_OK)
        source = SocialSource.objects.create(
            platform='instagram',
            url=f'https://www.instagram.com/{username}/',
            username=username,
            max_videos=max_videos,
            folder=_resolve_source_folder(request.data, username),
        )
        if request.data.get('sync', True):
            _start_sync(source)
        source.refresh_from_db()
        return Response(_source_payload(source), status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class SourceDetailView(APIView):
    """PATCH {"url"?, "folder"?, "max_videos"?} : changer le lien, le dossier ou le nombre de vidéos. DELETE : retire le compte (vidéos conservées)."""

    def patch(self, request, pk):
        from .instagram_sync import parse_instagram_profile, parse_max_videos
        source = get_object_or_404(SocialSource, pk=pk)
        if source.status == 'syncing':
            return Response({'error': 'Synchronisation en cours : réessaie quand elle sera terminée.'}, status=status.HTTP_409_CONFLICT)
        if 'url' in request.data:
            try:
                username = parse_instagram_profile(request.data.get('url', ''))
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            if SocialSource.objects.filter(platform=source.platform, username=username).exclude(pk=pk).exists():
                return Response({'error': 'Ce compte est déjà suivi.'}, status=status.HTTP_400_BAD_REQUEST)
            if username != source.username:
                source.username = username
                source.url = f'https://www.instagram.com/{username}/'
                source.last_synced_at = None
                source.since = None
                source.message = ''
                # Nouvelle archive : le nouveau compte repart de zéro.
                archive = Path(settings.MEDIA_ROOT) / 'sources' / f'instagram-{source.pk}.sqlite3'
                archive.unlink(missing_ok=True)
        if 'max_videos' in request.data:
            try:
                max_videos = parse_max_videos(request.data.get('max_videos'))
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            if max_videos != source.max_videos:
                source.max_videos = max_videos
                source.since = None  # date de départ recalculée à la prochaine synchronisation
        if 'folder' in request.data:
            folder_id = request.data.get('folder')
            source.folder = get_object_or_404(Folder, pk=folder_id) if folder_id else None
        source.save()
        return Response(_source_payload(source))

    def delete(self, request, pk):
        source = get_object_or_404(SocialSource, pk=pk)
        (Path(settings.MEDIA_ROOT) / 'sources' / f'instagram-{source.pk}.sqlite3').unlink(missing_ok=True)
        source.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class SourceSyncView(APIView):
    """POST : télécharge les nouvelles vidéos du compte ({"limit": n} pour un essai).

    {"redownload": true} : reprend aussi les vidéos supprimées depuis leur téléchargement.
    """

    def post(self, request, pk):
        source = get_object_or_404(SocialSource, pk=pk)
        if source.status == 'syncing':
            return Response({'error': 'Synchronisation déjà en cours.'}, status=status.HTTP_409_CONFLICT)
        limit = request.data.get('limit')
        _start_sync(source, limit=int(limit) if limit else None, redownload=bool(request.data.get('redownload')))
        source.refresh_from_db()
        return Response(_source_payload(source), status=status.HTTP_202_ACCEPTED)


@method_decorator(csrf_exempt, name='dispatch')
class InstagramCookiesView(APIView):
    """GET : état de la session Instagram. POST : fichier cookies.txt (seules les lignes .instagram.com sont gardées)."""
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def get(self, request):
        from .instagram_sync import cookies_status
        return Response(cookies_status())

    def post(self, request):
        from .instagram_sync import cookies_status, save_instagram_cookies
        upload = request.FILES.get('file')
        content = upload.read().decode('utf-8', errors='replace') if upload else request.data.get('content', '')
        try:
            kept = save_instagram_cookies(content)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({**cookies_status(), 'kept': kept})


@method_decorator(csrf_exempt, name='dispatch')
class InstagramStoriesView(APIView):
    """GET : téléchargements de stories récents. POST {"url"?, "ids"?} : télécharge les stories
    d'un lien (instagram.com/stories/<compte>/) et/ou des comptes suivis choisis, dans
    media/stories/<date du jour>/<compte>/."""

    def get(self, request):
        from .instagram_stories import list_jobs
        return Response(list_jobs())

    def post(self, request):
        from .instagram_stories import parse_stories_username, start_stories
        usernames = []
        if request.data.get('url'):
            try:
                usernames.append(parse_stories_username(request.data['url']))
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        ids = [int(x) for x in (request.data.get('ids') or []) if str(x).isdigit()]
        usernames += list(SocialSource.objects.filter(pk__in=ids).order_by('username').values_list('username', flat=True))
        if not usernames:
            return Response({'error': 'Aucun compte indiqué.'}, status=status.HTTP_400_BAD_REQUEST)
        jobs = start_stories(usernames)
        return Response({'jobs': jobs, 'skipped': len(set(usernames)) - len(jobs)}, status=status.HTTP_202_ACCEPTED)


# --------------------------------------------------------------------------- éditeur : médias, découpe, vidéo entière

@method_decorator(csrf_exempt, name='dispatch')
class ClipAssetsView(APIView):
    """GET ?kind=music|images : bibliothèque. POST (multipart file, kind) : importer un média."""
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        from .clip_assets import list_assets
        return Response(list_assets(request.query_params.get('kind') or 'music'))

    def post(self, request):
        from .clip_assets import save_asset
        upload = request.FILES.get('file')
        if not upload:
            return Response({'error': 'Aucun fichier.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            return Response(save_asset(request.data.get('kind') or 'music', upload), status=status.HTTP_201_CREATED)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)


@method_decorator(csrf_exempt, name='dispatch')
class ClipVocalsView(APIView):
    """« Voix seule » d'un clip pour l'aperçu. GET : état. POST : lance la séparation voix / musique."""

    def _respond(self, pk, action):
        from .vocal_isolation import clip_window
        window = clip_window(get_object_or_404(Clip.objects.select_related('video'), pk=pk))
        if window is None:
            return Response({'status': 'unavailable'})
        return Response(action(window))

    def get(self, request, pk):
        from .vocal_isolation import preview_state
        return self._respond(pk, preview_state)

    def post(self, request, pk):
        from .vocal_isolation import start_preview
        return self._respond(pk, start_preview)


def _source_duration(clip):
    meta = clip.metadata or {}
    video_meta = clip.video.metadata or {}
    for value in (video_meta.get('duration'), meta.get('source_duration')):
        try:
            if value:
                return float(value)
        except (TypeError, ValueError):
            pass
    source = meta.get('source_file') or find_media_file(clip.video.downloads_path)
    if source:
        try:
            from .tasks import probe_media, resolve_ffmpeg_binary
            return float(probe_media(source, resolve_ffmpeg_binary()).get('duration') or 0) or None
        except Exception:
            return None
    return None


@method_decorator(csrf_exempt, name='dispatch')
class ClipWindowView(APIView):
    """PATCH {"start", "end"} (secondes dans la vidéo source) : raccourcir ou allonger un clip."""

    def patch(self, request, pk):
        clip = get_object_or_404(Clip.objects.select_related('video'), pk=pk)
        meta = dict(clip.metadata or {})
        if meta.get('start_offset') is None:
            return Response({'error': 'Ce clip ancien ne connaît pas sa position dans la vidéo source.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            start = float(request.data.get('start'))
            end = float(request.data.get('end'))
        except (TypeError, ValueError):
            return Response({'error': 'Début et fin doivent être des nombres de secondes.'}, status=status.HTTP_400_BAD_REQUEST)
        total = _source_duration(clip)
        start = max(0.0, start)
        if total:
            end = min(end, total)
        if end - start < 1:
            return Response({'error': 'Un clip doit durer au moins 1 seconde.'}, status=status.HTTP_400_BAD_REQUEST)
        if end - start > 900:
            return Response({'error': 'Un clip ne peut pas dépasser 15 minutes.'}, status=status.HTTP_400_BAD_REQUEST)
        if not meta.get('source_file'):
            source = find_media_file(clip.video.downloads_path)
            if source:
                meta['source_file'] = str(source)
        speed = float(meta.get('clip_speed') or 1.0) or 1.0
        meta.update(start_offset=round(start, 3), cut_duration=round(end - start, 3), duration=round((end - start) / speed, 3))
        if total:
            meta['source_duration'] = total
        clip.metadata = meta
        clip.save(update_fields=['metadata'])
        return Response(ClipSerializer(clip).data)


@method_decorator(csrf_exempt, name='dispatch')
class VideoWholeClipView(APIView):
    """POST : un clip = la vidéo entière (vidéos déjà verticales : TikTok, Reels, Shorts, Snap…).

    Pas d'analyse ni de découpe : on passe directement à l'habillage dans l'éditeur.
    """

    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        try:
            clip, created = make_whole_clip(video)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        if not created:
            return Response({**ClipSerializer(clip).data, 'already_exists': True})
        return Response(ClipSerializer(clip).data, status=status.HTTP_201_CREATED)


class BulkWholeClipView(APIView):
    """POST {video_ids: [...]} : chaque vidéo devient un clip entier, à habiller en lot.

    Pour les vidéos déjà au format clip (Reels, TikTok, Facebook…) choisies à la main :
    pas d'analyse ni de découpe. Les vidéos qui ont déjà leur clip entier le gardent.
    """

    def post(self, request):
        ids = request.data.get('video_ids') or []
        folder = request.data.get('folder')
        if folder and not ids:
            # « Tout le dossier » : toutes ses vidéos, pas seulement la page affichée.
            ids = [str(pk) for pk in Video.objects.filter(folder_id=folder).order_by('-created_at').values_list('pk', flat=True)]
        if not isinstance(ids, list) or not ids:
            return Response({'error': 'Sélectionne au moins une vidéo.'}, status=status.HTTP_400_BAD_REQUEST)
        videos = {str(v.pk): v for v in Video.objects.filter(pk__in=ids[:500])}
        clips, skipped = [], []
        for vid in ids[:500]:
            video = videos.get(str(vid))
            if not video:
                skipped.append({'video': vid, 'title': '', 'error': 'Vidéo introuvable.'})
                continue
            try:
                clip, created = make_whole_clip(video)
            except ValueError as exc:
                skipped.append({'video': str(video.pk), 'title': video.title or video.source_url, 'error': str(exc)})
                continue
            clips.append({'id': clip.pk, 'video': str(video.pk), 'created': created})
        return Response({'clips': clips, 'skipped': skipped}, status=status.HTTP_200_OK)


def make_whole_clip(video):
    """(clip, créé ?) : le clip « vidéo entière » de cette vidéo. ValueError si impossible."""
    existing = video.clips.filter(metadata__whole_video=True).first()
    if existing:
        return existing, False
    source = find_media_file(video.downloads_path) if video.downloads_path else None
    if not source:
        raise ValueError('Vidéo pas encore téléchargée.')
    try:
        from .tasks import probe_media, resolve_ffmpeg_binary
        info = probe_media(source, resolve_ffmpeg_binary())
    except Exception:
        info = {}
    duration = float(info.get('duration') or (video.metadata or {}).get('duration') or 0)
    if duration <= 0:
        raise ValueError('Durée de la vidéo illisible.')
    width, height = info.get('width'), info.get('height')
    clip = Clip.objects.create(
        video=video,
        file_path=str(source),
        status='cut',
        ai_title=(video.title or '')[:256],
        metadata={
            'whole_video': True,
            'start_offset': 0.0,
            'cut_duration': round(duration, 3),
            'duration': round(duration, 3),
            'source_file': str(source),
            'source_duration': duration,
            'source_width': width,
            'source_height': height,
            'vertical': bool(width and height and height > width),
        },
    )
    return clip, True


# --------------------------------------------------------------------------- page Montage

def _montage_payload(montage, full=True):
    output = Path(montage.output_path) if montage.output_path else None
    output_url = None
    if output and output.exists():
        try:
            output_url = f"{settings.MEDIA_URL}{output.relative_to(settings.MEDIA_ROOT).as_posix()}?v={int(output.stat().st_mtime)}"
        except ValueError:
            output_url = None
    timeline = montage.timeline or []
    data = {
        'id': montage.pk,
        'name': montage.name,
        'status': montage.status,
        'message': montage.message,
        'progress': montage.progress,
        'output_url': output_url,
        'duration': montage.duration,
        'rendered_at': montage.rendered_at,
        'created_at': montage.created_at,
        'updated_at': montage.updated_at,
        'items_count': len(timeline),
        'first_item': timeline[0] if timeline else None,
    }
    if full:
        data.update(timeline=timeline, settings=montage.settings or {})
    return data


@method_decorator(csrf_exempt, name='dispatch')
class MontageLibraryView(APIView):
    """GET ?kind=videos|clips|stories|uploads : médias utilisables dans un montage."""

    def get(self, request):
        from .montage import library
        kind = request.query_params.get('kind') or 'videos'
        if kind not in ('videos', 'clips', 'stories', 'uploads'):
            return Response({'error': 'Bibliothèque inconnue.'}, status=status.HTTP_400_BAD_REQUEST)
        return Response(library(kind))


@method_decorator(csrf_exempt, name='dispatch')
class MontageListView(APIView):
    """GET : projets de montage. POST {name?, timeline?, settings?} : nouveau projet (ou copie)."""

    def get(self, request):
        return Response([_montage_payload(m, full=False) for m in Montage.objects.all()[:300]])

    def post(self, request):
        from .montage import clean_timeline
        try:
            timeline = clean_timeline(request.data.get('timeline') or [])
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        montage = Montage.objects.create(
            name=str(request.data.get('name') or 'Nouveau montage')[:200],
            timeline=timeline,
            settings=request.data.get('settings') if isinstance(request.data.get('settings'), dict) else {},
        )
        return Response(_montage_payload(montage), status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class MontageDetailView(APIView):
    """GET / PATCH {name?, timeline?, settings?} / DELETE (projet et fichier rendu)."""

    def get(self, request, pk):
        return Response(_montage_payload(get_object_or_404(Montage, pk=pk)))

    def patch(self, request, pk):
        from .montage import clean_timeline
        montage = get_object_or_404(Montage, pk=pk)
        fields = []
        if 'name' in request.data:
            montage.name = str(request.data.get('name') or 'Montage').strip()[:200] or 'Montage'
            fields.append('name')
        if 'timeline' in request.data:
            try:
                montage.timeline = clean_timeline(request.data.get('timeline'))
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            fields.append('timeline')
        if 'settings' in request.data and isinstance(request.data.get('settings'), dict):
            montage.settings = request.data['settings']
            fields.append('settings')
        if fields:
            montage.save(update_fields=[*fields, 'updated_at'])
        return Response(_montage_payload(montage))

    def delete(self, request, pk):
        from .montage import cancel, montages_root
        montage = get_object_or_404(Montage, pk=pk)
        cancel(montage.pk)
        shutil.rmtree(montages_root() / str(montage.pk), ignore_errors=True)
        montage.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class MontageRenderView(APIView):
    """POST : lance le rendu (file d'attente). DELETE : arrête le rendu."""

    def post(self, request, pk):
        from .montage import enqueue
        montage = get_object_or_404(Montage, pk=pk)
        if montage.status in ('queued', 'rendering'):
            return Response({'error': 'Rendu déjà en cours.'}, status=status.HTTP_409_CONFLICT)
        if not montage.timeline:
            return Response({'error': 'Ajoute au moins un média à la timeline.'}, status=status.HTTP_400_BAD_REQUEST)
        enqueue(montage.pk)
        montage.refresh_from_db()
        return Response(_montage_payload(montage, full=False), status=status.HTTP_202_ACCEPTED)

    def delete(self, request, pk):
        from .montage import cancel
        montage = get_object_or_404(Montage, pk=pk)
        cancel(montage.pk)
        montage.refresh_from_db()
        return Response(_montage_payload(montage, full=False))


class MontageDownloadView(APIView):
    """GET : fichier rendu, nommé d'après le projet."""

    def get(self, request, pk):
        montage = get_object_or_404(Montage, pk=pk)
        path = Path(montage.output_path) if montage.output_path else None
        if not path or not path.exists():
            raise Http404('Montage pas encore rendu.')
        response = FileResponse(path.open('rb'), content_type='video/mp4')
        response['Content-Disposition'] = _attachment_header(path.name, f'montage-{montage.pk}.mp4')
        return response
