"""API du déploiement YouTube (page Clips > Déployer sur YouTube)."""
from datetime import timedelta
from urllib.parse import urlencode, urlparse

from django.http import HttpResponseRedirect
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status as http
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import youtube_publish as yt
from ..models import Clip, YouTubeUpload

MAX_CLIPS = 100  # par lot ; c'est aussi le quota d'envois par jour accordé par défaut par YouTube
LOCAL_HOSTS = {'localhost', '127.0.0.1', '[::1]', '::1'}


def _ids(raw):
    if isinstance(raw, str):
        raw = raw.split(',')
    return list(dict.fromkeys(int(x) for x in (raw or []) if str(x).strip().isdigit()))[:MAX_CLIPS]


def _ordered_clips(ids):
    found = {c.pk: c for c in Clip.objects.filter(pk__in=ids).select_related('video')}
    return [found[pk] for pk in ids if pk in found]


def _safe_next(url):
    """Retour après connexion : seulement vers l'application locale (pas de redirection ouverte)."""
    parsed = urlparse(url or '')
    if parsed.scheme in ('http', 'https') and parsed.hostname in LOCAL_HOSTS:
        return url
    return '/'


def _with_param(url, key, value):
    return f"{url}{'&' if '?' in url else '?'}{urlencode({key: value})}"


class YouTubeStatusView(APIView):
    def get(self, request):
        return Response(yt.status())


class YouTubeConnectView(APIView):
    """GET ?next=<url> : envoie le navigateur sur la page d'autorisation Google."""

    def get(self, request):
        next_url = _safe_next(request.query_params.get('next'))
        try:
            return HttpResponseRedirect(yt.authorization_url(next_url))
        except yt.YouTubeNotConnected as exc:
            return HttpResponseRedirect(_with_param(next_url, 'youtube_error', str(exc)))


class YouTubeCallbackView(APIView):
    """Retour de Google : enregistre le jeton puis revient dans l'application."""

    def get(self, request):
        params = request.query_params
        saved_next = '/'
        if params.get('error'):
            return HttpResponseRedirect(_with_param(saved_next, 'youtube_error', f"Connexion refusée ({params['error']})."))
        try:
            saved_next = _safe_next(yt.finish_authorization(params.get('state'), params.get('code')))
        except Exception as exc:
            return HttpResponseRedirect(_with_param(saved_next, 'youtube_error', str(exc)[:200]))
        return HttpResponseRedirect(_with_param(saved_next, 'youtube', 'connected'))


@method_decorator(csrf_exempt, name='dispatch')
class YouTubeDisconnectView(APIView):
    def post(self, request):
        yt.disconnect()
        return Response(yt.status())


class YouTubePreviewView(APIView):
    """GET ?ids=1,2,3 : champs proposés pour chaque clip, dans l'ordre donné."""

    def get(self, request):
        clips = _ordered_clips(_ids(request.query_params.get('ids')))
        done = {}
        for upload in YouTubeUpload.objects.filter(clip__in=clips, status='done').order_by('finished_at'):
            done[upload.clip_id] = upload.youtube_url
        return Response([
            {
                'id': clip.pk,
                'video_title': clip.video.title or '',
                'rendered': bool(yt.clip_file(clip)),
                'already_url': done.get(clip.pk, ''),
                **yt.clip_metadata(clip),
            }
            for clip in clips
        ])


@method_decorator(csrf_exempt, name='dispatch')
class YouTubeDeployView(APIView):
    """POST {ids, start, interval_hours, schedule, category_id, made_for_kids, overrides: {id: {title, description, tags: []}}}."""

    def post(self, request):
        data = request.data
        clips = [c for c in _ordered_clips(_ids(data.get('ids'))) if yt.clip_file(c)]
        if not clips:
            return Response({'error': 'Aucun clip rendu dans la sélection.'}, status=http.HTTP_400_BAD_REQUEST)
        if not yt.status()['connected']:
            return Response({'error': 'Connecte d’abord la chaîne YouTube.'}, status=http.HTTP_400_BAD_REQUEST)
        start = parse_datetime(str(data.get('start') or '')) or timezone.now()
        if timezone.is_naive(start):
            start = timezone.make_aware(start)
        try:
            interval = min(48.0, max(0.0, float(data.get('interval_hours', 2))))
        except (TypeError, ValueError):
            interval = 2.0
        schedule = bool(data.get('schedule'))
        if schedule and start < timezone.now() + timedelta(minutes=15):
            return Response({'error': 'Programmation : la première publication doit être dans au moins 15 minutes.'}, status=http.HTTP_400_BAD_REQUEST)
        category = str(data.get('category_id') or '22')
        if not category.isdigit():
            category = '22'
        overrides = data.get('overrides') if isinstance(data.get('overrides'), dict) else {}
        batch = yt.create_batch(
            clips,
            start=start,
            interval_hours=interval,
            schedule=schedule,
            category_id=category,
            made_for_kids=bool(data.get('made_for_kids')),
            overrides=overrides,
        )
        uploads = YouTubeUpload.objects.filter(batch=batch).order_by('position')
        return Response({'batch': batch, 'uploads': [yt.upload_dict(u) for u in uploads]}, status=http.HTTP_202_ACCEPTED)


@method_decorator(csrf_exempt, name='dispatch')
class YouTubeUploadsView(APIView):
    """GET ?batch=<id> : suivi d'un lot ; sans batch, les 50 derniers envois. POST {batch} : annule ce qui attend."""

    def get(self, request):
        batch = request.query_params.get('batch')
        qs = YouTubeUpload.objects.all()
        qs = qs.filter(batch=batch).order_by('position') if batch else qs.order_by('-created_at')[:50]
        return Response([yt.upload_dict(u) for u in qs])

    def post(self, request):
        batch = str(request.data.get('batch') or '')
        if not batch:
            return Response({'error': 'Lot manquant.'}, status=http.HTTP_400_BAD_REQUEST)
        return Response({'cancelled': yt.cancel_batch(batch)})
