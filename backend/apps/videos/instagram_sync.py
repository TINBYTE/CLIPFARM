"""Synchronisation des vidéos d'un profil Instagram (gallery-dl + cookies de session).

- Chaque profil (SocialSource) a une archive gallery-dl : une synchronisation ne
  télécharge que les publications nouvelles depuis la dernière fois.
- Chaque vidéo arrive dans media/videos/raw/ig_<code>/ (ig_<code>_<n>/ pour les vidéos suivantes d'un carrousel) et devient une fiche
  Video (statut « downloaded ») rangée dans le dossier du compte, prête pour la
  transcription et la découpe.
- Instagram exige une session connectée : seuls les cookies .instagram.com sont
  conservés (backend/secrets/instagram_cookies.txt, hors git).
"""
import json
import logging
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone as dt_timezone
from pathlib import Path
from urllib.parse import urlparse

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger(__name__)

INSTAGRAM_DOMAIN = '.instagram.com'
_RESERVED_PATHS = {'p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'tv', 'direct'}


# --------------------------------------------------------------------------- cookies

def cookies_path() -> Path:
    configured = os.environ.get('INSTAGRAM_COOKIES_FILE') or getattr(settings, 'INSTAGRAM_COOKIES_FILE', '')
    return Path(configured) if configured else Path(settings.BASE_DIR) / 'secrets' / 'instagram_cookies.txt'


def save_instagram_cookies(content: str) -> int:
    """Ne garde que les lignes .instagram.com d'un export cookies.txt (Netscape). Renvoie leur nombre."""
    lines = []
    for raw in (content or '').splitlines():
        line = raw.strip('\r')
        if line.startswith('#HttpOnly_'):
            line = line[len('#HttpOnly_'):]
        parts = line.split('\t')
        if len(parts) >= 7 and parts[0].lower().endswith('instagram.com'):
            lines.append('\t'.join(parts[:7]))
    if not any(l.split('\t')[5] == 'sessionid' for l in lines):
        raise ValueError('Aucun cookie « sessionid » Instagram : connecte-toi à Instagram dans le navigateur puis exporte à nouveau.')
    path = cookies_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text('# Netscape HTTP Cookie File\n' + '\n'.join(lines) + '\n', encoding='utf-8')
    return len(lines)


def cookies_status() -> dict:
    path = cookies_path()
    if not path.exists():
        return {'configured': False}
    session_expires, user_id = None, None
    for line in path.read_text(encoding='utf-8').splitlines():
        parts = line.split('\t')
        if len(parts) >= 7 and parts[5] == 'sessionid':
            session_expires = int(parts[4]) if parts[4].isdigit() and int(parts[4]) > 0 else None
        if len(parts) >= 7 and parts[5] == 'ds_user_id':
            user_id = parts[6]
    expired = bool(session_expires and session_expires < time.time())
    return {
        'configured': session_expires is not None or user_id is not None,
        'user_id': user_id,
        'expires_at': datetime.fromtimestamp(session_expires, tz=dt_timezone.utc).isoformat() if session_expires else None,
        'expired': expired,
        'updated_at': datetime.fromtimestamp(path.stat().st_mtime, tz=dt_timezone.utc).isoformat(),
    }


# --------------------------------------------------------------------------- profils

def parse_instagram_profile(url: str) -> str:
    """https://www.instagram.com/entrepreneur.fail?hvrq=… -> 'entrepreneur.fail'."""
    value = (url or '').strip()
    if value.startswith('@'):
        value = value[1:]
    if '/' not in value and re.fullmatch(r'[A-Za-z0-9._]{1,30}', value):
        return value.lower()
    parsed = urlparse(value if '://' in value else f'https://{value}')
    if 'instagram.com' not in (parsed.netloc or ''):
        raise ValueError('Ce lien n’est pas un profil Instagram.')
    parts = [p for p in parsed.path.split('/') if p]
    if not parts or parts[0].lower() in _RESERVED_PATHS or not re.fullmatch(r'[A-Za-z0-9._]{1,30}', parts[0]):
        raise ValueError('Lien de profil Instagram introuvable (attendu : instagram.com/<compte>).')
    return parts[0].lower()


def _gallery_dl_command():
    exe = Path(sys.executable).with_name('gallery-dl.exe' if os.name == 'nt' else 'gallery-dl')
    return [str(exe)] if exe.exists() else [sys.executable, '-m', 'gallery_dl']


def _probe_duration(path: Path):
    try:
        out = subprocess.run(
            ['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', str(path)],
            capture_output=True, text=True, timeout=60,
        )
        return round(float(out.stdout.strip()), 2)
    except Exception:
        return None


def _split_carousel(folder_dir: Path):
    """ig_<code>/ avec plusieurs vidéos -> ig_<code>/ (1re) + ig_<code>_<n>/ (suivantes). Renvoie les dossiers."""
    videos = sorted(folder_dir.glob('*.mp4'))
    dirs = [folder_dir]
    for media in videos[1:]:
        suffix = media.stem.rsplit('_', 1)[-1]
        target = folder_dir.with_name(f'{folder_dir.name}_{suffix}')
        target.mkdir(exist_ok=True)
        for related in (media, media.with_name(media.name + '.json')):
            if related.exists():
                shutil.move(str(related), str(target / related.name))
        dirs.append(target)
    return dirs


def _register_video(source, folder_dir: Path):
    """Crée la fiche Video d'un dossier ig_<code>[_<n>] téléchargé (si elle n'existe pas)."""
    from .models import Video
    video_id = folder_dir.name
    if Video.objects.filter(video_id=video_id).exists():
        return None
    media = next((p for p in folder_dir.glob('*.mp4')), None)
    if media is None:
        return None
    meta = {}
    meta_file = next(iter(folder_dir.glob('*.json')), None)
    if meta_file:
        try:
            meta = json.loads(meta_file.read_text(encoding='utf-8'))
        except Exception:
            meta = {}
    shortcode = meta.get('post_shortcode') or meta.get('shortcode') or video_id
    description = (meta.get('description') or '').strip()
    title = description.splitlines()[0][:200] if description else f'Instagram {shortcode}'
    metadata = {
        'duration': _probe_duration(media),
        'thumbnail': meta.get('display_url'),
        'upload_date': str(meta.get('post_date') or meta.get('date') or ''),
        'description': description,
        'instagram': {
            'username': meta.get('username') or source.username,
            'shortcode': shortcode,
            'num': meta.get('num'),
            'likes': meta.get('likes'),
            'post_url': meta.get('post_url'),
        },
        'source_id': source.pk,
    }
    return Video.objects.create(
        source_url=meta.get('post_url') or f'https://www.instagram.com/p/{shortcode}/',
        title=title,
        video_id=video_id,
        platform='instagram',
        status='downloaded',
        downloads_path=str(folder_dir),
        metadata=metadata,
        folder=source.folder,
        progress_percentage=100,
    )


def sync_source(source_id, limit=None):
    """Télécharge les nouvelles vidéos du profil et crée leurs fiches. Met à jour source.status/message."""
    from .models import SocialSource
    source = SocialSource.objects.select_related('folder').get(pk=source_id)
    raw_root = Path(settings.MEDIA_ROOT) / 'videos' / 'raw'
    archive = Path(settings.MEDIA_ROOT) / 'sources' / f'instagram-{source.pk}.sqlite3'
    archive.parent.mkdir(parents=True, exist_ok=True)
    raw_root.mkdir(parents=True, exist_ok=True)

    def update(**fields):
        for key, value in fields.items():
            setattr(source, key, value)
        source.save(update_fields=[*fields.keys(), 'updated_at'])

    if not cookies_status().get('configured'):
        update(status='error', message='Cookies Instagram manquants : importe ton fichier cookies.txt.')
        return {'error': 'cookies'}

    update(status='syncing', message='Recherche des nouvelles publications…')
    cmd = _gallery_dl_command() + [
        '--cookies', str(cookies_path()),
        '--download-archive', str(archive),
        '--write-metadata',
        '--filter', "extension == 'mp4'",
        '-d', str(raw_root),
        # Un dossier par publication ; les vidéos 2, 3… d'un carrousel sont
        # ensuite déplacées dans leur propre dossier (voir _split_carousel).
        '-o', 'directory=["ig_{post_shortcode}"]',
        '-f', '{post_shortcode}_{num}.{extension}',
        '-o', 'output.mode=pipe',  # une ligne par fichier téléchargé
    ]
    if limit:
        cmd += ['--range', f'1-{int(limit)}']
    cmd.append(f'https://www.instagram.com/{source.username}/posts/')

    created, downloaded, errors = 0, 0, []
    started = time.time()
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
        for line in proc.stdout:
            line = line.strip()
            if not line:
                continue
            if line.startswith('#'):
                continue  # fichier déjà téléchargé (archive)
            path = Path(line)
            if path.suffix == '.mp4' and path.exists():
                downloaded += 1
                for folder_dir in _split_carousel(path.parent):
                    if _register_video(source, folder_dir):
                        created += 1
                update(message=f'{created} nouvelle{"s" if created > 1 else ""} vidéo{"s" if created > 1 else ""} téléchargée{"s" if created > 1 else ""}…')
            elif '[error]' in line.lower() or 'error' in line.lower()[:12]:
                errors.append(line)
                logger.warning('gallery-dl %s : %s', source.username, line)
        proc.wait()
    except FileNotFoundError:
        update(status='error', message='gallery-dl introuvable : pip install gallery-dl')
        return {'error': 'gallery-dl'}

    # Vidéos téléchargées mais pas encore enregistrées (ex. sync interrompue).
    for folder_dir in raw_root.glob('ig_*'):
        meta_file = next(iter(folder_dir.glob('*.json')), None)
        if meta_file and source.username in meta_file.read_text(encoding='utf-8', errors='ignore')[:20000]:
            for sub in _split_carousel(folder_dir):
                if _register_video(source, sub):
                    created += 1

    elapsed = int(time.time() - started)
    login_error = next((e for e in errors if 'login' in e.lower() or '401' in e or 'checkpoint' in e.lower()), None)
    if proc.returncode not in (0, None) and created == 0 and errors:
        message = login_error and 'Session Instagram refusée : réimporte des cookies récents.' or errors[-1][:300]
        update(status='error', message=message, last_synced_at=timezone.now())
        return {'error': message}
    total = source.videos_count()
    update(
        status='idle',
        message=f'{created} nouvelle(s) vidéo(s) · {total} au total · {elapsed} s'
        + (f' · {len(errors)} avertissement(s)' if errors else ''),
        last_synced_at=timezone.now(),
    )
    return {'status': 'ok', 'created': created, 'downloaded': downloaded}
