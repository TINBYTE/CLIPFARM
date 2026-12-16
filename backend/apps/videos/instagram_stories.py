"""Téléchargement des stories Instagram (gallery-dl + cookies de session des comptes).

Chaque clic crée (au besoin) le dossier du jour, puis un sous-dossier par compte :

    media/stories/<AAAA-MM-JJ>/<compte>/<compte>_<AAAAMMJJ_HHMMSS>_<id>.<ext>

Photos et vidéos sont gardées telles quelles (pas de fiche Video). Une archive commune
(media/sources/stories-archive.sqlite3) évite de retélécharger demain une story encore
en ligne qui a déjà été récupérée aujourd'hui.

Les téléchargements passent l'un après l'autre dans un fil dédié (un seul appel
Instagram à la fois, pour limiter le risque de blocage du compte connecté). L'état
des tâches est gardé en mémoire : il disparaît au redémarrage du serveur, les
fichiers restent.
"""
import itertools
import logging
import queue
import re
import subprocess
import threading
from pathlib import Path
from urllib.parse import urlparse

from django.conf import settings
from django.utils import timezone

from .instagram_sync import _gallery_dl_command, _is_error_line, _sync_error_message, cookies_path, cookies_status

logger = logging.getLogger(__name__)

_USERNAME_RE = re.compile(r'[A-Za-z0-9._]{1,30}')
_RESERVED = {'p', 'reel', 'reels', 'explore', 'accounts', 'tv', 'direct', 'highlights'}
RUNNING = ('queued', 'downloading')
MAX_JOBS_KEPT = 50

_jobs = {}  # id -> dict
_ids = itertools.count(1)
_lock = threading.Lock()
_queue: 'queue.Queue[int]' = queue.Queue()
_worker = None


def stories_root() -> Path:
    return Path(settings.MEDIA_ROOT) / 'stories'


def parse_stories_username(value: str) -> str:
    """instagram.com/stories/<compte>/[<id>/], instagram.com/<compte>, @compte ou compte -> 'compte'."""
    value = (value or '').strip()
    if value.startswith('@'):
        value = value[1:]
    if '/' not in value and _USERNAME_RE.fullmatch(value):
        return value.lower()
    parsed = urlparse(value if '://' in value else f'https://{value}')
    if 'instagram.com' not in (parsed.netloc or ''):
        raise ValueError('Ce lien n’est pas un lien Instagram.')
    parts = [p for p in parsed.path.split('/') if p]
    if parts and parts[0].lower() == 'stories':
        parts = parts[1:]
    if not parts or parts[0].lower() in _RESERVED or not _USERNAME_RE.fullmatch(parts[0]):
        raise ValueError('Compte introuvable (attendu : instagram.com/stories/<compte>/ ou instagram.com/<compte>).')
    return parts[0].lower()


def _public(job):
    return {k: v for k, v in job.items() if not k.startswith('_')}


def list_jobs():
    with _lock:
        return [_public(j) for j in sorted(_jobs.values(), key=lambda j: j['id'], reverse=True)]


def _update(job_id, **fields):
    with _lock:
        _jobs[job_id].update(fields)


def start_stories(usernames):
    """Met en file un téléchargement par compte (ignore ceux déjà en file / en cours). Renvoie les tâches créées."""
    global _worker
    created = []
    with _lock:
        busy = {j['username'] for j in _jobs.values() if j['status'] in RUNNING}
        for username in dict.fromkeys(usernames):
            if username in busy:
                continue
            job_id = next(_ids)
            _jobs[job_id] = {
                'id': job_id,
                'username': username,
                'status': 'queued',  # queued | downloading | done | error
                'message': 'En file d’attente…',
                'folder': '',
                'count': 0,
                'created_at': timezone.now().isoformat(),
                'finished_at': None,
            }
            created.append(_public(_jobs[job_id]))
            _queue.put(job_id)
        # Ne garder que les dernières tâches terminées.
        finished = sorted((j for j in _jobs.values() if j['status'] not in RUNNING), key=lambda j: j['id'])
        for old in finished[:max(0, len(_jobs) - MAX_JOBS_KEPT)]:
            _jobs.pop(old['id'], None)
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_run_worker, daemon=True, name='instagram-stories')
            _worker.start()
    return created


def _run_worker():
    while True:
        job_id = _queue.get()
        try:
            _download(job_id)
        except Exception as exc:  # jamais de tâche bloquée « en cours »
            logger.exception('Stories Instagram : tâche %s échouée', job_id)
            _update(job_id, status='error', message=str(exc)[:300], finished_at=timezone.now().isoformat())
        finally:
            _queue.task_done()


def _download(job_id):
    with _lock:
        username = _jobs[job_id]['username']
    if not cookies_status().get('configured'):
        _update(job_id, status='error', message='Cookies Instagram manquants : importe ton fichier cookies.txt.', finished_at=timezone.now().isoformat())
        return

    day = timezone.localdate().isoformat()  # AAAA-MM-JJ
    target = stories_root() / day / username
    target.mkdir(parents=True, exist_ok=True)
    archive = Path(settings.MEDIA_ROOT) / 'sources' / 'stories-archive.sqlite3'
    archive.parent.mkdir(parents=True, exist_ok=True)
    relative = target.relative_to(Path(settings.MEDIA_ROOT)).as_posix()
    _update(job_id, status='downloading', message='Recherche des stories…', folder=relative)

    cmd = _gallery_dl_command() + [
        '--cookies', str(cookies_path()),
        '--download-archive', str(archive),
        '-D', str(target),  # dossier exact, sans sous-dossiers gallery-dl
        '-f', '{username}_{date:%Y%m%d_%H%M%S}_{media_id}.{extension}',
        '-o', 'output.mode=pipe',  # une ligne par fichier téléchargé
        f'https://www.instagram.com/stories/{username}/',
    ]
    count, errors = 0, []
    try:
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace')
    except FileNotFoundError:
        _update(job_id, status='error', message='gallery-dl introuvable : pip install gallery-dl', finished_at=timezone.now().isoformat())
        return
    for line in proc.stdout:
        line = line.strip()
        if not line or line.startswith('#'):
            continue  # « # fichier » = déjà téléchargé (archive)
        if Path(line).is_file():
            count += 1
            _update(job_id, count=count, message=f'{count} {"stories" if count > 1 else "story"} téléchargée{"s" if count > 1 else ""}…')
        elif _is_error_line(line):
            errors.append(line)
            logger.warning('gallery-dl stories %s : %s', username, line)
    proc.wait()

    # Dossier vide (aucune story, ou toutes déjà récupérées) : on ne le laisse pas traîner.
    if not any(target.iterdir()):
        target.rmdir()
        if not any(target.parent.iterdir()):
            target.parent.rmdir()
        relative = ''
    done = timezone.now().isoformat()
    if proc.returncode not in (0, None) and count == 0 and errors:
        _update(job_id, status='error', message=_sync_error_message(errors), folder=relative, finished_at=done)
        return
    if count:
        message = f'{count} {"stories" if count > 1 else "story"} dans media/{relative}'
    else:
        message = 'Aucune nouvelle story (pas de story en ligne, ou déjà téléchargées).'
    if errors:
        message += f' · {len(errors)} avertissement(s)'
    _update(job_id, status='done', message=message, count=count, folder=relative, finished_at=done)
