"""Bibliothèque de clips : listes, lots, clips « vidéo entière », actions groupées, téléchargements, scripts."""
import logging
import re
import threading
from pathlib import Path

from django.http import FileResponse, Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..deletion import MediaInUse, delete_clip_file, delete_each, delete_many
from ..models import Clip, ClipLot, Folder, Video
from ..serializers import ClipDetailSerializer, ClipSerializer, ClipUpdateSerializer
from ..tasks import (
    _clip_speed,
    broker_is_available,
    clip_caption_cues,
    clip_script_text,
    clip_source_window,
    generate_metadata_task,
)
from ..whole_clips import make_whole_clip
from .common import StandardPagination, _attachment_header, _clip_filename, _ids_from


class VideoClipsListView(generics.ListAPIView):
    serializer_class = ClipSerializer
    pagination_class = StandardPagination

    def get_queryset(self):
        video_pk = self.kwargs.get('pk')
        return Clip.objects.filter(video__pk=video_pk).order_by('created_at')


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
            if self.request.query_params.get('deep'):  # sous-dossiers compris
                node = Folder.objects.filter(pk=int(folder)).first()
                qs = qs.filter(video__folder_id__in=node.descendant_ids()) if node else qs.none()
            else:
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
            # Tous les id des clips filtrés (toutes pages) : édition en lot, « Tout le dossier ».
            qs = self.filter_queryset(self.get_queryset())
            ids = list(qs.order_by('video__created_at', 'moment__rank', 'pk').values_list('pk', flat=True)[:500])
            return Response({'ids': ids, 'total': qs.count()})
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
        try:
            delete_clip_file(self.get_object())
        except MediaInUse as exc:
            return Response({'error': str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class ClipBulkView(APIView):
    """POST {action: delete|delete_source|deploy|undeploy|regenerate, ids: [...]} : actions groupées.

    delete garde la vidéo d'origine ; delete_source l'efface aussi (cf. deletion.py).
    Les clips utilisés dans un montage sont gardés (in_use, montages).
    """

    def post(self, request):
        action = request.data.get('action')
        ids = [int(x) for x in _ids_from(request) if str(x).isdigit()]
        clips = list(Clip.objects.filter(pk__in=ids).select_related('video'))
        if not clips:
            return Response({'error': 'Aucun clip sélectionné.'}, status=status.HTTP_400_BAD_REQUEST)
        if action == 'delete':
            free = [c for c in clips if c.status != 'rendering']
            return Response({**delete_each(free, delete_clip_file), 'skipped': len(clips) - len(free)})
        if action == 'delete_source':
            return Response(delete_many(clips))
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
