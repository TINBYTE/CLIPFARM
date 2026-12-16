"""« Voix seule » : retire la musique d'un clip et ne garde que la voix.

Moteur : sherpa-onnx + modèle UVR-MDX-NET Voc_FT, en local sur le processeur (pas de torch).
Compter 1,5 à 2 s de calcul par seconde de son. Le résultat est gardé dans
media/cache/vocals/ : l'aperçu de l'éditeur et les rendus suivants réutilisent le même fichier.
"""
import hashlib
import logging
import os
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
from pathlib import Path

from django.conf import settings

logger = logging.getLogger(__name__)

MODEL_NAME = 'UVR-MDX-NET-Voc_FT.onnx'
MODEL_URL = f'https://github.com/k2-fsa/sherpa-onnx/releases/download/source-separation-models/{MODEL_NAME}'
MODEL_SHA256 = 'e411182ce2c53541fefdcc99a8f46f2fe03978eb22038b9497c1d9d95a00fad4'
CACHE_DAYS = 14

# Une séparation à la fois : chacune utilise déjà tout le processeur.
_lock = threading.Lock()
_jobs = {}  # fichier cache -> {'status': 'processing' | 'error', 'error': str}
_jobs_lock = threading.Lock()


def _cache_dir() -> Path:
    return Path(settings.MEDIA_ROOT) / 'cache' / 'vocals'


def ensure_model() -> Path:
    """Chemin du modèle (67 Mo), téléchargé au premier usage."""
    path = Path(settings.BASE_DIR) / 'models' / 'vocal-separation' / MODEL_NAME
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    partial = path.with_name(f'{uuid.uuid4().hex}.part')
    digest = hashlib.sha256()
    try:
        with urllib.request.urlopen(MODEL_URL, timeout=60) as response, partial.open('wb') as out:
            while block := response.read(1024 * 1024):
                digest.update(block)
                out.write(block)
        if digest.hexdigest() != MODEL_SHA256:
            raise RuntimeError('Modèle « voix seule » corrompu : relance pour le télécharger à nouveau.')
        os.replace(partial, path)
    except OSError as exc:
        raise RuntimeError(f'Téléchargement du modèle « voix seule » impossible : {exc}') from exc
    finally:
        partial.unlink(missing_ok=True)
    return path


def cache_path(source, start=None, duration=None) -> Path:
    source = Path(source)
    stat = source.stat()
    window = '/'.join('' if v is None else f'{float(v):.3f}' for v in (start, duration))
    key = f'{source.resolve()}|{stat.st_size}|{stat.st_mtime_ns}|{window}|{MODEL_NAME}'
    return _cache_dir() / f'{hashlib.sha1(key.encode("utf-8")).hexdigest()[:20]}.flac'


def _clean_cache():
    limit = time.time() - CACHE_DAYS * 86400
    for old in _cache_dir().glob('*.flac'):
        try:
            if old.stat().st_mtime < limit:
                old.unlink()
        except OSError:
            pass  # fichier en cours de lecture


def isolate_vocals(source, start=None, duration=None, runner=None) -> Path:
    """Piste voix (FLAC) de l'extrait, depuis le cache si possible.

    ``runner`` : remplace subprocess.run (rendu interruptible, cf. render_control.run_cancellable).
    """
    from .tasks import resolve_ffmpeg_binary
    target = cache_path(source, start, duration)
    with _lock:
        if target.exists():
            os.utime(target)
            return target
        model = ensure_model()
        target.parent.mkdir(parents=True, exist_ok=True)
        _clean_cache()
        partial = target.with_name(f'{target.stem}-{uuid.uuid4().hex[:6]}.partial.flac')
        cmd = [
            sys.executable, str(Path(__file__).with_name('vocal_worker.py')), str(source), str(partial),
            '--model', str(model), '--ffmpeg', resolve_ffmpeg_binary(),
            '--threads', str(max(1, min(4, os.cpu_count() or 1))),
        ]
        if start is not None:
            cmd += ['--start', f'{float(start):.3f}']
        if duration is not None:
            cmd += ['--duration', f'{float(duration):.3f}']
        started = time.time()
        try:
            (runner or subprocess.run)(
                cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                text=True, encoding='utf-8', errors='replace',
            )
            os.replace(partial, target)
        except subprocess.CalledProcessError as exc:
            raise RuntimeError(f'Suppression de la musique impossible : {(exc.stderr or "").strip()[-400:]}') from exc
        finally:
            try:
                partial.unlink(missing_ok=True)
            except OSError:
                logger.warning('Fichier temporaire non supprimé : %s', partial)
        logger.info('Voix isolée en %.0f s : %s', time.time() - started, source)
        return target


# --------------------------------------------------------------------------- aperçu dans l'éditeur

def clip_window(clip):
    """(fichier source, début, durée) d'un clip découpé dans sa vidéo d'origine, sinon None."""
    from .tasks import find_media_file
    meta = clip.metadata or {}
    if meta.get('start_offset') is None or not meta.get('cut_duration'):
        return None
    source = meta.get('source_file') or find_media_file(clip.video.downloads_path)
    if not source or not Path(source).exists():
        return None
    return Path(source), float(meta['start_offset']), float(meta['cut_duration'])


def preview_state(window) -> dict:
    """{status: idle | processing | ready | error, url?, error?}"""
    target = cache_path(*window)
    if target.exists():
        rel = target.relative_to(Path(settings.MEDIA_ROOT)).as_posix()
        return {'status': 'ready', 'url': f'{settings.MEDIA_URL}{rel}'}
    with _jobs_lock:
        return dict(_jobs.get(target.name) or {'status': 'idle'})


def start_preview(window) -> dict:
    target = cache_path(*window)
    with _jobs_lock:
        busy = (_jobs.get(target.name) or {}).get('status') == 'processing'
        if not busy and not target.exists():
            _jobs[target.name] = {'status': 'processing'}

            def run():
                try:
                    isolate_vocals(*window)
                    outcome = None
                except Exception as exc:
                    logger.exception('Aperçu « voix seule » échoué')
                    outcome = {'status': 'error', 'error': str(exc)[-300:]}
                with _jobs_lock:
                    if outcome:
                        _jobs[target.name] = outcome
                    else:
                        _jobs.pop(target.name, None)

            threading.Thread(target=run, daemon=True, name='vocal-preview').start()
    return preview_state(window)
