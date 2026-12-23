"""« Voix seule » pour tous les clips d'un lot : file d'attente en arrière-plan.

Un extrait est calculé à la fois (il occupe déjà tout le processeur). Les résultats vont dans le
cache de vocal_isolation : aperçus et rendus les réutilisent. La file vit dans le processus
Django ; s'il redémarre, relancer ne recalcule que ce qui manque.
"""
import logging
import subprocess
import threading
from collections import deque

from .vocal_isolation import _jobs, _jobs_lock, cache_path, isolate_vocals

logger = logging.getLogger(__name__)

_queue = deque()  # (nom du fichier cache, extrait)
_current = {}     # {'name', 'cancel'} de l'extrait en cours
_worker = None


class _Cancelled(Exception):
    """Préparation arrêtée par l'utilisateur."""


def _cancellable(event):
    """subprocess.run(check=True) qui tue le calcul dès que ``event`` est levé."""
    def run(cmd, check=True, **kwargs):
        if event.is_set():
            raise _Cancelled()
        with subprocess.Popen(cmd, **kwargs) as proc:
            while True:
                try:
                    out, err = proc.communicate(timeout=0.5)
                    break
                except subprocess.TimeoutExpired:
                    if event.is_set():
                        proc.kill()
                        proc.communicate()
                        raise _Cancelled() from None
        if proc.returncode:
            raise subprocess.CalledProcessError(proc.returncode, cmd, out, err)
        return subprocess.CompletedProcess(cmd, proc.returncode, out, err)
    return run


def _drain():
    global _worker
    from .tasks import media_has_audio
    while True:
        with _jobs_lock:
            if not _queue:
                _worker = None
                return
            name, window = _queue.popleft()
            cancel = threading.Event()
            _current.update(name=name, cancel=cancel)
            _jobs[name] = {'status': 'processing'}
        outcome = None
        try:
            if not media_has_audio(window[0]):
                raise RuntimeError('Cette vidéo n’a pas de son.')
            isolate_vocals(*window, runner=_cancellable(cancel))
        except _Cancelled:
            pass
        except Exception as exc:
            logger.exception('Voix seule échouée : %s', window[0])
            outcome = {'status': 'error', 'error': str(exc)[-300:]}
        with _jobs_lock:
            _current.clear()
            if outcome:
                _jobs[name] = outcome
            else:
                _jobs.pop(name, None)


def prepare(windows) -> None:
    """Met ces extraits en file. Ceux déjà prêts, en attente ou en cours sont ignorés."""
    global _worker
    with _jobs_lock:
        for window in windows:
            target = cache_path(*window)
            if target.exists() or (_jobs.get(target.name) or {}).get('status') in ('queued', 'processing'):
                continue
            _jobs[target.name] = {'status': 'queued'}
            _queue.append((target.name, window))
        if _queue and _worker is None:
            _worker = threading.Thread(target=_drain, daemon=True, name='vocal-queue')
            _worker.start()


def stop(windows) -> None:
    """Retire ces extraits de la file et interrompt celui en cours s'il en fait partie."""
    names = {cache_path(*window).name for window in windows}
    with _jobs_lock:
        for item in [i for i in _queue if i[0] in names]:
            _queue.remove(item)
            _jobs.pop(item[0], None)
        if _current.get('name') in names:
            _current['cancel'].set()
