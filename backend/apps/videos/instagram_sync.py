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
import sqlite3
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone as dt_timezone
from pathlib import Path
from urllib.parse import urlparse

from django.conf import settings
from django.utils import timezone

logger = logging.getLogger(__name__)

INSTAGRAM_DOMAIN = '.instagram.com'
_RESERVED_PATHS = {'p', 'reel', 'reels', 'stories', 'explore', 'accounts', 'tv', 'direct'}


# --------------------------------------------------------------------------- arrêt

class SyncStopped(Exception):
    """La synchronisation a été arrêtée à la demande de l'utilisateur."""


# Synchronisations de ce serveur : compte -> {'state': queued|running|stopping, 'proc': gallery-dl}.
_syncs = {}
_syncs_lock = threading.Lock()


def queue_sync(source_id):
    with _syncs_lock:
        _syncs[source_id] = {'state': 'queued', 'proc': None}


def begin_sync(source_id) -> bool:
    """False si le compte a été retiré de la file d'attente entre-temps."""
    with _syncs_lock:
        job = _syncs.get(source_id)
        if not job or job['state'] != 'queued':
            return False
        job['state'] = 'running'
        return True


def end_sync(source_id):
    with _syncs_lock:
        _syncs.pop(source_id, None)


def _kill_tree(proc):
    """Tue gallery-dl et ses enfants (sous Windows, gallery-dl.exe n'est qu'un lanceur de python)."""
    if proc.poll() is not None:
        return
    if os.name == 'nt':
        subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'], capture_output=True)
    if proc.poll() is None:
        proc.kill()


def stop_sync(source_id):
    """Arrête la synchronisation d'un compte (en cours ou en attente)."""
    from .models import SocialSource
    with _syncs_lock:
        job = _syncs.get(source_id)
        running = bool(job) and job['state'] != 'queued'
        if running:
            job['state'] = 'stopping'
            proc = job['proc']
        else:
            _syncs.pop(source_id, None)
    row = SocialSource.objects.filter(pk=source_id, status='syncing')
    if running:
        # Le thread de synchronisation enregistre les vidéos déjà reçues puis remet le compte au repos.
        row.update(message='Arrêt en cours…')
        if proc:
            _kill_tree(proc)
    else:
        # En file d'attente, ou resté « en cours » après un redémarrage du serveur.
        row.update(status='idle', message='Synchronisation arrêtée.')


def _stopping(source_id) -> bool:
    with _syncs_lock:
        return (_syncs.get(source_id) or {}).get('state') == 'stopping'


def _start_gallery_dl(source_id, cmd):
    with _syncs_lock:
        job = _syncs.get(source_id)
        if job and job['state'] == 'stopping':
            raise SyncStopped()
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
        if job:
            job['proc'] = proc
        return proc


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
    source_url = meta.get('post_url') or f'https://www.instagram.com/p/{shortcode}/'
    from . import download_history
    download_history.record(source_url, title=title, platform='instagram')
    return Video.objects.create(
        source_url=source_url,
        title=title,
        video_id=video_id,
        platform='instagram',
        status='downloaded',
        downloads_path=str(folder_dir),
        metadata=metadata,
        folder=source.folder,
        progress_percentage=100,
    )


def parse_max_videos(value):
    """Nombre de dernières vidéos à télécharger ; vide = toutes (None)."""
    if value in (None, ''):
        return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ValueError('Nombre de vidéos invalide.')
    if not 1 <= number <= 1000:
        raise ValueError('Le nombre de vidéos doit être entre 1 et 1000.')
    return number


def _profile_urls(source) -> list:
    """Onglets du profil à parcourir : les reels (/reels/) puis la grille (/posts/).

    Un reel n'apparaît pas toujours dans la grille (« afficher aussi dans la grille » décoché) :
    il faut lire l'onglet Reels. Les vidéos présentes dans les deux onglets ne sont téléchargées
    qu'une fois grâce à l'archive commune.
    """
    base = f'https://www.instagram.com/{source.username}'
    return [f'{base}/reels/', f'{base}/posts/']


def _is_error_line(line: str) -> bool:
    return '[error]' in line.lower() or 'error' in line.lower()[:12]


def _cutoff_from_listing(lines, count):
    """Date (UTC) de la count-ième vidéo la plus récente ; la plus ancienne s'il y en a moins ; None si aucune."""
    # Une ligne « <shortcode> <date> » par vidéo ; une même publication peut être listée
    # dans les onglets Reels et Publications : on ne la compte qu'une fois.
    by_post = {}
    for line in lines:
        parts = line.strip().rsplit(' ', 1)
        try:
            date = datetime.strptime(parts[-1], '%Y-%m-%dT%H:%M:%S')
        except ValueError:
            continue
        by_post.setdefault(parts[0] if len(parts) == 2 else line, date)
    dates = list(by_post.values())
    if not dates:
        return None
    # Tri par date : les publications épinglées, affichées en premier, peuvent être anciennes.
    dates.sort(reverse=True)
    return dates[min(count, len(dates)) - 1].replace(tzinfo=dt_timezone.utc)


def _find_cutoff(source, count):
    """Liste les dernières vidéos du profil (sans rien télécharger) et renvoie la date de départ."""
    cmd = _gallery_dl_command() + [
        '--cookies', str(cookies_path()),
        '--filter', "extension == 'mp4'",
        '--range', f'1-{count + 6}',  # marge pour les publications épinglées
        '--print', '{post_shortcode} {date:%Y-%m-%dT%H:%M:%S}',
        *_profile_urls(source),
    ]
    proc = _start_gallery_dl(source.pk, cmd)
    lines = proc.communicate()[0].splitlines()
    if _stopping(source.pk):
        raise SyncStopped()
    if proc.returncode:
        # Liste incomplète : ne pas figer une mauvaise date de départ.
        errors = [line for line in lines if _is_error_line(line)]
        raise RuntimeError(errors[-1] if errors else 'Lecture du profil impossible.')
    return _cutoff_from_listing(lines, count)


def _since_filter(since) -> str:
    """Filtre gallery-dl : vidéos publiées depuis « since » ; s'arrête à la première plus ancienne (hors épinglées)."""
    d = since.astimezone(dt_timezone.utc)
    start = f'datetime({d.year}, {d.month}, {d.day}, {d.hour}, {d.minute}, {d.second})'
    return f"(date >= {start} or (not pinned and abort())) and extension == 'mp4'"


def _sync_error_message(errors) -> str:
    # « redirect to home page » : Instagram a fermé la session (cookie sessionid supprimé côté serveur).
    markers = ('login', '401', 'checkpoint', 'redirect to home', 'redirect to challenge')
    if any(marker in e.lower() for e in errors for marker in markers):
        return 'Session Instagram refusée : réimporte des cookies récents.'
    return errors[-1][:300]


def forget_missing(archive: Path, raw_root: Path) -> int:
    """Retire de l'archive gallery-dl les vidéos qui ne sont plus sur le disque. Renvoie leur nombre.

    L'archive retient tout ce qui a été téléchargé, même supprimé depuis : sans cela, une vidéo
    supprimée n'est jamais reprise.
    """
    if not archive.exists():
        return 0
    present = set()
    for media in raw_root.glob('ig_*/*.mp4'):
        try:
            meta = json.loads(media.with_name(media.name + '.json').read_text(encoding='utf-8'))
            present.add(f"instagram{meta['media_id']}")  # même clé que gallery-dl
        except (OSError, ValueError, KeyError):
            pass  # sans métadonnées : gallery-dl verra de toute façon que le fichier existe
    db = sqlite3.connect(archive)
    try:
        missing = [row for row in db.execute('SELECT entry FROM archive') if row[0] not in present]
        db.executemany('DELETE FROM archive WHERE entry = ?', missing)
        db.commit()
    finally:
        db.close()
    return len(missing)


def sync_source(source_id, limit=None, redownload=False):
    """Télécharge les nouvelles vidéos du profil et crée leurs fiches. Met à jour source.status/message.

    redownload : reprend aussi les vidéos déjà téléchargées puis supprimées.
    """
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
    if redownload:
        missing = forget_missing(archive, raw_root)
        logger.info('%s : %s vidéo(s) supprimée(s) à reprendre', source.username, missing)
        update(message=f'Reprise de {missing} vidéo(s) supprimée(s) et recherche des nouvelles…')
    if source.max_videos and not source.since:
        # « Seulement les N dernières » : date de départ fixée une fois, puis réutilisée à chaque
        # synchronisation, pour que les vidéos plus anciennes ne soient jamais téléchargées.
        update(message=f'Recherche des {source.max_videos} dernières vidéos…')
        try:
            since = _find_cutoff(source, source.max_videos)
        except FileNotFoundError:
            update(status='error', message='gallery-dl introuvable : pip install gallery-dl')
            return {'error': 'gallery-dl'}
        except SyncStopped:
            update(status='idle', message='Synchronisation arrêtée.')
            return {'status': 'stopped', 'created': 0, 'downloaded': 0}
        except RuntimeError as exc:
            message = _sync_error_message([str(exc)])
            update(status='error', message=message, last_synced_at=timezone.now())
            return {'error': message}
        if since is None:
            update(status='idle', message='Aucune vidéo sur ce profil.', last_synced_at=timezone.now())
            return {'status': 'ok', 'created': 0, 'downloaded': 0}
        update(since=since)
    cmd = _gallery_dl_command() + [
        '--cookies', str(cookies_path()),
        '--download-archive', str(archive),
        '--write-metadata',
        '--filter', _since_filter(source.since) if source.since else "extension == 'mp4'",
        '-d', str(raw_root),
        # Un dossier par publication ; les vidéos 2, 3… d'un carrousel sont
        # ensuite déplacées dans leur propre dossier (voir _split_carousel).
        '-o', 'directory=["ig_{post_shortcode}"]',
        '-f', '{post_shortcode}_{num}.{extension}',
        '-o', 'output.mode=pipe',  # une ligne par fichier téléchargé
    ]
    if limit:
        cmd += ['--range', f'1-{int(limit)}']
    cmd += _profile_urls(source)

    created, downloaded, errors = 0, 0, []
    started = time.time()
    try:
        proc = _start_gallery_dl(source.pk, cmd)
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
                if not _stopping(source.pk):
                    update(message=f'{created} nouvelle{"s" if created > 1 else ""} vidéo{"s" if created > 1 else ""} téléchargée{"s" if created > 1 else ""}…')
            elif _is_error_line(line):
                errors.append(line)
                logger.warning('gallery-dl %s : %s', source.username, line)
        proc.wait()
    except SyncStopped:
        update(status='idle', message='Synchronisation arrêtée.')
        return {'status': 'stopped', 'created': 0, 'downloaded': 0}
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

    if _stopping(source.pk):
        update(status='idle', message=f'Synchronisation arrêtée · {created} nouvelle(s) vidéo(s) gardée(s).')
        return {'status': 'stopped', 'created': created, 'downloaded': downloaded}

    elapsed = int(time.time() - started)
    if proc.returncode not in (0, None) and created == 0 and errors:
        message = _sync_error_message(errors)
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
