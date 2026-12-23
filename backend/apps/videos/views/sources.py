"""Comptes Instagram suivis : ajout, synchronisation, cookies."""
import logging
import threading

from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import storage
from ..folders import ensure_folder
from ..models import Folder, SocialSource
from .common import _ids_from

logger = logging.getLogger(__name__)


def _source_payload(source):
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
    from ..instagram_sync import begin_sync, end_sync, queue_sync, sync_source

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
                storage.instagram_archive(source.pk).unlink(missing_ok=True)
                source.delete()
            return Response({'done': len(idle), 'skipped': len(sources) - len(idle)})
        if action == 'stop':
            from ..instagram_sync import stop_sync
            syncing = [src for src in sources if src.status == 'syncing']
            for source in syncing:
                stop_sync(source.pk)
            return Response({'done': len(syncing), 'skipped': len(sources) - len(syncing)})
        if action == 'sync':
            from ..instagram_sync import begin_sync, end_sync, queue_sync, sync_source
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
    return ensure_folder(['instagram', username])[0]


@method_decorator(csrf_exempt, name='dispatch')
class SourceListCreateView(APIView):
    """GET : comptes suivis. POST {"url", "folder"?, "max_videos"?, "sync"?} : ajoute un profil (et lance la synchro).

    max_videos : seulement les N dernières vidéos (vide = toutes).
    """

    def get(self, request):
        return Response([_source_payload(s) for s in SocialSource.objects.select_related('folder')])

    def post(self, request):
        from ..instagram_sync import parse_instagram_profile, parse_max_videos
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
        from ..instagram_sync import parse_instagram_profile, parse_max_videos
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
                storage.instagram_archive(source.pk).unlink(missing_ok=True)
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
        storage.instagram_archive(source.pk).unlink(missing_ok=True)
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
        from ..instagram_sync import cookies_status
        return Response(cookies_status())

    def post(self, request):
        from ..instagram_sync import cookies_status, save_instagram_cookies
        upload = request.FILES.get('file')
        content = upload.read().decode('utf-8', errors='replace') if upload else request.data.get('content', '')
        try:
            kept = save_instagram_cookies(content)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        return Response({**cookies_status(), 'kept': kept})
