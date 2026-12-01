"""Arrêt des rendus de clips en cours ou en attente.

Un fichier repère (``media/.render_stop``) contient l'heure du dernier arrêt
demandé. Tout rendu lancé avant cette heure s'arrête : avant de commencer s'il
attend encore, ou en tuant ffmpeg s'il tourne. Le fichier fonctionne aussi bien
pour les rendus locaux (threads de Django) que pour le worker Celery, qui
tournent dans des processus différents.
"""
import logging
import subprocess
import time
from pathlib import Path

from django.conf import settings

logger = logging.getLogger(__name__)


class RenderCancelled(Exception):
    """Le rendu a été arrêté à la demande de l'utilisateur."""


def _stop_file() -> Path:
    return Path(settings.MEDIA_ROOT) / '.render_stop'


def last_stop_time() -> float:
    try:
        return float(_stop_file().read_text(encoding='utf-8').strip() or 0)
    except (OSError, ValueError):
        return 0.0


def is_cancelled(queued_at: float) -> bool:
    """True si un arrêt a été demandé après le lancement de ce rendu."""
    return last_stop_time() >= queued_at


def request_stop() -> int:
    """Arrête tous les rendus lancés. Renvoie le nombre de clips concernés."""
    from .models import Clip
    from .rendered_paths import is_rendered_file

    path = _stop_file()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(repr(time.time()), encoding='utf-8')

    # Les clips en attente retrouvent tout de suite leur état précédent ; ceux en
    # cours de rendu le retrouvent aussi quand leur tâche voit l'arrêt.
    count = 0
    for clip in Clip.objects.filter(status='rendering').only('pk', 'file_path'):
        previous = 'rendered' if clip.file_path and is_rendered_file(clip.file_path) else 'cut'
        Clip.objects.filter(pk=clip.pk, status='rendering').update(status=previous)
        count += 1
    logger.warning('Arrêt des rendus demandé : %s clip(s) en cours ou en attente', count)
    return count


def run_cancellable(cmd, queued_at: float | None, **kwargs):
    """``subprocess.run(cmd, check=True)`` qui tue ffmpeg si un arrêt est demandé."""
    if queued_at is None:
        return subprocess.run(cmd, check=True, **kwargs)
    kwargs.pop('check', None)
    kwargs.pop('capture_output', None)
    kwargs.setdefault('stdout', subprocess.PIPE)
    kwargs.setdefault('stderr', subprocess.PIPE)
    with subprocess.Popen(cmd, **kwargs) as proc:
        # communicate() dans un thread : les tubes stdout/stderr ne doivent pas se remplir.
        import threading
        result = {}
        reader = threading.Thread(target=lambda: result.update(zip(('out', 'err'), proc.communicate())), daemon=True)
        reader.start()
        while reader.is_alive():
            reader.join(0.5)
            if reader.is_alive() and is_cancelled(queued_at):
                proc.kill()
                reader.join(5)
                raise RenderCancelled()
        if proc.returncode:
            raise subprocess.CalledProcessError(proc.returncode, cmd, result.get('out'), result.get('err'))
        return subprocess.CompletedProcess(cmd, proc.returncode, result.get('out'), result.get('err'))
