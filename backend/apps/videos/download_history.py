"""Historique global des téléchargements : chaque vidéo téléchargée une fois y reste.

Il ne dépend ni des fiches Video ni des fichiers : supprimer une vidéo, son dossier
ou ses téléchargements ne l'efface pas. Avant un nouveau téléchargement, l'app
prévient si le lien a déjà été téléchargé et demande confirmation.

Un même contenu peut avoir plusieurs liens (youtu.be/…, watch?v=…, /shorts/…,
/reel/ et /p/ sur Instagram, paramètres de suivi…) : on compare une clé normalisée.
"""
import re
from urllib.parse import parse_qsl, urlencode, urlparse

from django.utils import timezone

_YOUTUBE_ID = re.compile(r'(?:[?&]v=|youtu\.be/|/shorts/|/embed/|/live/)([A-Za-z0-9_-]{11})')
_YOUTUBE_LIST = re.compile(r'[?&]list=([A-Za-z0-9_-]+)')
_INSTAGRAM = re.compile(r'instagram\.com/(?:[A-Za-z0-9._]+/)?(?:p|reel|reels|tv)/([A-Za-z0-9_-]+)', re.I)
_TIKTOK = re.compile(r'tiktok\.com/.*?/video/(\d+)', re.I)
PLATFORM_PREFIXES = ('youtube', 'youtube-playlist', 'instagram', 'tiktok')
_TRACKING =re.compile(r'^(utm_.*|si|igsh|igshid|fbclid|gclid|feature|pp|ref|ref_src)$', re.I)


def download_key(url, playlist=False):
    """Clé stable d'un lien : 'youtube:<id>', 'instagram:<code>', 'tiktok:<id>' ou l'URL nettoyée."""
    url = (url or '').strip()
    if not url:
        return ''
    if playlist:
        match = _YOUTUBE_LIST.search(url)
        if match:
            return f'youtube-playlist:{match.group(1)}'
    for prefix, pattern in (('youtube', _YOUTUBE_ID), ('instagram', _INSTAGRAM), ('tiktok', _TIKTOK)):
        match = pattern.search(url)
        if match:
            return f'{prefix}:{match.group(1)}'
    parsed = urlparse(url if '://' in url else f'https://{url}')
    host = (parsed.netloc or '').lower()
    for prefix in ('www.', 'm.', 'mobile.'):
        if host.startswith(prefix):
            host = host[len(prefix):]
    query = urlencode(sorted((k, v) for k, v in parse_qsl(parsed.query) if not _TRACKING.match(k)))
    key = f'{host}{parsed.path.rstrip("/")}'
    return f'{key}?{query}' if query else key


def find(url, playlist=False):
    """Entrée d'historique de ce lien, ou None."""
    from .models import DownloadRecord
    key = download_key(url, playlist)
    return DownloadRecord.objects.filter(key=key).first() if key else None


def record(url, title='', platform='', playlist=False):
    """Note (ou met à jour) un téléchargement réussi. Ne lève jamais d'exception."""
    from .models import DownloadRecord
    try:
        key = download_key(url, playlist)
        if not key:
            return None
        now = timezone.now()
        rec, created = DownloadRecord.objects.get_or_create(
            key=key,
            defaults={'url': url[:1024], 'title': (title or '')[:1024], 'platform': platform or key.split(':')[0][:50],
                      'first_downloaded_at': now, 'last_downloaded_at': now},
        )
        if not created:
            rec.download_count += 1
            rec.last_downloaded_at = now
            if title and not rec.title:
                rec.title = title[:1024]
            rec.save(update_fields=['download_count', 'last_downloaded_at', 'title'])
        return rec
    except Exception:
        import logging
        logging.getLogger(__name__).exception('Historique de téléchargement non mis à jour pour %s', url)
        return None


def record_video(video):
    """Note la vidéo d'une fiche Video téléchargée (lien principal)."""
    return record(video.source_url, title=video.title, platform=video.platform, playlist=video.is_playlist)
