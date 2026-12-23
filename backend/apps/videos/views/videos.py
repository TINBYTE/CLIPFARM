"""Vidéos sources : liste, ajout, détail, suppression, actions groupées, tableau de bord."""
import re
import threading

from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import generics, status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..deletion import MediaInUse, delete_each, delete_video_files
from ..models import Clip, Folder, Video
from ..serializers import VideoSerializer
from ..tasks import download_video_or_playlist_task
from .common import StandardPagination, _ids_from


def _youtube_id(url):
    match = re.search(r'(?:[?&]v=|youtu\.be/|/shorts/|/embed/|/live/)([A-Za-z0-9_-]{11})', url or '')
    return match.group(1) if match else None


def _already_downloaded_payload(url, playlist=False):
    """Infos à montrer si ce lien a déjà été téléchargé (historique ou vidéo encore dans l'app), sinon None."""
    from .. import download_history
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


class VideoDetailView(generics.RetrieveUpdateAPIView):
    """Lecture d'une vidéo ; PATCH {"folder": id|null} pour la ranger dans un dossier."""
    queryset = Video.objects.all()
    serializer_class = VideoSerializer
    http_method_names = ['get', 'patch', 'head', 'options']

    def get_serializer_class(self):
        if self.request.method == 'PATCH':
            from ..serializers import VideoFolderSerializer
            return VideoFolderSerializer
        return VideoSerializer

    def update(self, request, *args, **kwargs):
        kwargs['partial'] = True
        super().update(request, *args, **kwargs)
        video = self.get_object()
        if 'folder' in request.data:
            from ..rendered_paths import relocate_videos
            relocate_videos([video])  # les rendus suivent la vidéo dans son nouveau dossier
        return Response(VideoSerializer(video).data)


@method_decorator(csrf_exempt, name='dispatch')
class VideoDeleteView(APIView):
    def delete(self, request, pk):
        try:
            delete_video_files(get_object_or_404(Video, pk=pk))
        except MediaInUse as exc:
            return Response({'error': str(exc)}, status=status.HTTP_409_CONFLICT)
        return Response(status=status.HTTP_204_NO_CONTENT)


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
            free = [v for v in videos if v.status not in ('downloading', 'processing')]
            return Response({**delete_each(free, delete_video_files), 'skipped': len(videos) - len(free)})
        if action == 'move':
            folder_id = request.data.get('folder') or None
            folder = get_object_or_404(Folder, pk=folder_id) if folder_id else None
            pks = [v.pk for v in videos]
            Video.objects.filter(pk__in=pks).update(folder=folder)
            from ..rendered_paths import relocate_videos
            relocate_videos(Video.objects.filter(pk__in=pks))
            return Response({'done': len(pks), 'folder_path': folder.path if folder else ''})
        return Response({'error': 'Action inconnue.'}, status=status.HTTP_400_BAD_REQUEST)


class DashboardView(APIView):
    def get(self, request):
        total_videos = Video.objects.count()
        total_clips = Clip.objects.count()
        clips_ready = Clip.objects.filter(status__in=['rendered', 'done']).count()
        videos_processing = Video.objects.filter(status__in=['processing', 'downloading']).count()
        return Response({'total_videos': total_videos, 'total_clips': total_clips, 'clips_ready': clips_ready, 'videos_processing': videos_processing})
