"""Page « Transcrire » : préparation de l'audio (ffmpeg) puis transcription Whisper.

Whisper n'améliore pas le son : il le convertit en 16 kHz mono et transcrit ce
qu'il entend. Il résiste bien au bruit modéré, mais un volume faible, un souffle
ou un grondement font baisser la précision. D'où une étape de préparation
avant la transcription (filtres ffmpeg, sans dépendance de plus) :

    none    conversion 16 kHz mono seulement (ce que Whisper ferait de toute façon)
    light   coupe grondement et aigus inutiles + volume homogène (recommandé)
    clean   light + débruitage doux (souffle, ventilation, bruit de fond constant)
    strong  débruitage fort : enregistrement très bruité ; peut abîmer la voix

Un débruitage trop fort crée des artefacts que Whisper comprend moins bien que
le bruit d'origine : on garde « light » par défaut et on écoute le résultat.

Les tâches passent une par une dans un fil dédié (Whisper occupe tout le
processeur), dans le processus Django.
"""
import logging
import os
import queue
import shutil
import subprocess
import threading
import time
from pathlib import Path

from django.conf import settings
from django.db import close_old_connections
from django.utils import timezone

from .models import TranscriptionJob

logger = logging.getLogger(__name__)

LANGUAGES = {'ar': 'Arabe', 'fr': 'Français', 'en': 'Anglais'}
ENGINES = {
    'darija': 'Arabe marocain (darija)',
    'turbo': 'Whisper large-v3-turbo (multilingue)',
}
ENHANCE_FILTERS = {
    'none': [],
    'light': ['highpass=f=80', 'lowpass=f=8000', 'loudnorm=I=-16:TP=-1.5:LRA=11'],
    'clean': ['highpass=f=80', 'lowpass=f=8000', 'afftdn=nr=12:nf=-35:tn=1', 'loudnorm=I=-16:TP=-1.5:LRA=11'],
    'strong': ['highpass=f=120', 'lowpass=f=7000', 'afftdn=nr=24:nf=-30:tn=1', 'loudnorm=I=-16:TP=-1.5:LRA=9'],
}
RUNNING = ('queued', 'preparing', 'transcribing')

_queue: 'queue.Queue[int]' = queue.Queue()
_pending: set = set()  # tâches en file ou en cours dans ce processus
_worker = None
_worker_lock = threading.Lock()
_models = {}


def jobs_root() -> Path:
    return Path(settings.MEDIA_ROOT) / 'transcriptions'


def job_dir(job) -> Path:
    path = jobs_root() / str(job.pk)
    path.mkdir(parents=True, exist_ok=True)
    return path


def media_url(path) -> str:
    if not path:
        return ''
    try:
        rel = Path(path).resolve().relative_to(Path(settings.MEDIA_ROOT).resolve())
    except ValueError:
        return ''
    return settings.MEDIA_URL + rel.as_posix()


def darija_available() -> bool:
    from .tasks import resolve_whisper_model

    try:
        resolve_whisper_model('darija')
        return True
    except RuntimeError:
        return False


def default_engine(language: str) -> str:
    return 'darija' if language == 'ar' and darija_available() else 'turbo'


# --------------------------------------------------------------------------- file d'attente

def enqueue(job) -> None:
    global _worker
    _pending.add(job.pk)
    _queue.put(job.pk)
    with _worker_lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_work, name='transcribe-jobs', daemon=True)
            _worker.start()


def mark_orphans() -> None:
    """Tâches « en cours » qui n'existent plus dans ce processus (serveur relancé)."""
    stale = TranscriptionJob.objects.filter(status__in=RUNNING).exclude(pk__in=list(_pending))
    stale.update(status='error', message='Interrompue : le serveur a redémarré. Relance la transcription.')


def _work():
    while True:
        pk = _queue.get()
        try:
            close_old_connections()
            run_job(pk)
        except Exception:
            logger.exception('Transcription %s : échec inattendu', pk)
        finally:
            _pending.discard(pk)
            close_old_connections()
            _queue.task_done()


class Cancelled(Exception):
    pass


def _update(job, **fields):
    for key, value in fields.items():
        setattr(job, key, value)
    job.save(update_fields=list(fields))


def _check_cancel(job):
    job.refresh_from_db(fields=['cancel_requested'])
    if job.cancel_requested:
        raise Cancelled()


def run_job(pk):
    try:
        job = TranscriptionJob.objects.get(pk=pk)
    except TranscriptionJob.DoesNotExist:
        return
    if job.status not in RUNNING:
        return
    try:
        _check_cancel(job)
        _update(job, status='preparing', progress=2, message='Préparation de l’audio…', segments=[])
        prepared = prepare_audio(job)
        _update(job, prepared_path=str(prepared), duration=probe_duration(prepared), progress=8)
        _check_cancel(job)
        segments = transcribe(job, prepared)
        _update(job, status='done', progress=100, segments=segments, finished_at=timezone.now(),
                message=f'{len(segments)} segments' if segments else 'Aucune parole détectée.')
    except Cancelled:
        _update(job, status='cancelled', message='Annulée.', finished_at=timezone.now())
    except Exception as exc:
        logger.exception('Transcription %s échouée', pk)
        _update(job, status='error', message=str(exc)[:500], finished_at=timezone.now())


# --------------------------------------------------------------------------- audio

def prepare_audio(job) -> Path:
    """Extrait la piste audio en WAV 16 kHz mono, avec les filtres d'amélioration choisis."""
    target = job_dir(job) / f'prepared-{job.enhance}.wav'
    for old in job_dir(job).glob('prepared-*.wav'):
        if old != target:
            old.unlink(missing_ok=True)
    filters = ENHANCE_FILTERS.get(job.enhance, ENHANCE_FILTERS['light'])
    cmd = ['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', '-i', job.source_path, '-vn', '-sn', '-dn']
    if filters:
        cmd += ['-af', ','.join(filters)]
    cmd += ['-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', str(target)]
    result = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if result.returncode != 0 or not target.exists():
        detail = (result.stderr or '').strip().splitlines()[-1:] or ['']
        if 'does not contain any stream' in (result.stderr or '') or 'matches no streams' in (result.stderr or ''):
            raise RuntimeError('Ce fichier ne contient pas de piste audio.')
        raise RuntimeError(f'Lecture du fichier impossible (ffmpeg) : {detail[0]}')
    return target


def probe_duration(path) -> float:
    ffprobe = shutil.which('ffprobe') or 'ffprobe'
    try:
        out = subprocess.run([ffprobe, '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', str(path)],
                             capture_output=True, text=True, timeout=30)
        return float(out.stdout.strip() or 0)
    except (ValueError, OSError, subprocess.SubprocessError):
        return 0.0


# --------------------------------------------------------------------------- Whisper

def _load_model(engine):
    from faster_whisper import WhisperModel
    from .tasks import detect_device, resolve_whisper_model

    name = resolve_whisper_model('darija') if engine == 'darija' else 'large-v3-turbo'
    if name not in _models:
        device = os.environ.get('FASTER_WHISPER_DEVICE') or getattr(settings, 'FASTER_WHISPER_DEVICE', None) or detect_device()
        compute = os.environ.get('FASTER_WHISPER_COMPUTE_TYPE') or ('float16' if device == 'cuda' else 'int8')
        _models.clear()  # un seul modèle en mémoire (≈ 1 Go chacun)
        _models[name] = WhisperModel(name, device=device, compute_type=compute)
    return _models[name]


def transcribe(job, audio_path):
    from .transcript_cleanup import clean_whisper_segment

    engine = job.engine if job.engine in ENGINES else default_engine(job.language)
    if engine == 'darija' and job.language != 'ar':
        engine = 'turbo'
    _update(job, status='transcribing', engine=engine, message='Chargement du modèle Whisper…')
    model = _load_model(engine)
    _check_cancel(job)
    _update(job, message='Transcription…')
    segments_iter, info = model.transcribe(
        str(audio_path),
        language=job.language if job.language in LANGUAGES else None,
        task='transcribe',  # jamais de traduction
        beam_size=max(1, min(int(job.beam_size or 5), 8)),
        vad_filter=True,
        vad_parameters={'min_silence_duration_ms': 500},
        condition_on_previous_text=False,
        no_repeat_ngram_size=3,
        compression_ratio_threshold=2.4,
        word_timestamps=True,
        hallucination_silence_threshold=2.0,
    )
    duration = float(getattr(info, 'duration', 0) or job.duration or 0)
    segments, last = [], 0.0
    for seg in segments_iter:
        segments.extend(clean_whisper_segment(seg))
        now = time.time()
        if now - last >= 3:
            last = now
            _check_cancel(job)
            done = float(seg.end or 0)
            progress = 8 + int(91 * done / duration) if duration else job.progress
            _update(job, progress=min(99, progress), segments=segments,
                    message=f'Transcription : {int(done)} s / {int(duration)} s')
    return segments
