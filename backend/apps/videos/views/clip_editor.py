"""Éditeur de clips : habillage, rendu en lot, médias, voix seule, bornes."""
import logging
import threading
import time

from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import generics, status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import Clip, ClipEdit, Video
from ..serializers import ClipEditSerializer, ClipEditUpdateSerializer, ClipSerializer
from ..tasks import broker_is_available, find_media_file, render_vertical_task
from ..whole_clips import _source_duration
from .common import _ids_from


@method_decorator(csrf_exempt, name='dispatch')
class ClipRenderStopView(APIView):
    """POST : arrête tous les rendus de clips en cours ou en attente (locaux ou Celery)."""

    def post(self, request):
        from ..render_control import request_stop
        return Response({'stopped': request_stop()})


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


@method_decorator(csrf_exempt, name='dispatch')
class ClipAssetsView(APIView):
    """GET ?kind=music|images : bibliothèque. POST (multipart file, kind) : importer un média."""
    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        from ..clip_assets import list_assets
        return Response(list_assets(request.query_params.get('kind') or 'music'))

    def post(self, request):
        from ..clip_assets import save_asset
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
        from ..vocal_isolation import clip_window
        window = clip_window(get_object_or_404(Clip.objects.select_related('video'), pk=pk))
        if window is None:
            return Response({'status': 'unavailable'})
        return Response(action(window))

    def get(self, request, pk):
        from ..vocal_isolation import preview_state
        return self._respond(pk, preview_state)

    def post(self, request, pk):
        from ..vocal_isolation import start_preview
        return self._respond(pk, start_preview)


class ClipVocalsBulkView(APIView):
    """POST {ids, action: start|stop|status} : « voix seule » de tout un lot, calculée en arrière-plan.

    start active aussi l'option dans les réglages enregistrés de chaque clip.
    Réponse : {total, ready, pending, errors, unavailable, error?}.
    """

    def post(self, request):
        from .. import vocal_queue
        from ..vocal_isolation import clip_window, preview_state
        ids = [int(x) for x in _ids_from(request) if str(x).isdigit()]
        found = {c.pk: c for c in Clip.objects.filter(pk__in=ids).select_related('video')}
        clips = [found[pk] for pk in dict.fromkeys(ids) if pk in found]
        if not clips:
            return Response({'error': 'Aucun clip choisi.'}, status=status.HTTP_400_BAD_REQUEST)
        windows = [w for w in map(clip_window, clips) if w]
        action = request.data.get('action')
        if action == 'start':
            for clip in clips:
                edit, _ = ClipEdit.objects.get_or_create(clip=clip)
                extras = dict(edit.extras or {})
                extras['effects'] = {**(extras.get('effects') or {}), 'remove_music': True, 'mute_original': False}
                edit.extras = extras
                edit.save(update_fields=['extras', 'updated_at'])
            vocal_queue.prepare(windows)
        elif action == 'stop':
            vocal_queue.stop(windows)
        elif action != 'status':
            return Response({'error': 'Action inconnue.'}, status=status.HTTP_400_BAD_REQUEST)
        states = [preview_state(w) for w in windows]
        errors = [s['error'] for s in states if s['status'] == 'error']
        return Response({
            'total': len(clips),
            'ready': sum(s['status'] == 'ready' for s in states),
            'pending': sum(s['status'] in ('queued', 'processing') for s in states),
            'errors': len(errors),
            'error': errors[0] if errors else '',
            'unavailable': len(clips) - len(windows),
        })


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
