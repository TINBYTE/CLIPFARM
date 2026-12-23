import json
import re
import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlparse
from celery import shared_task
from django.conf import settings
from django.utils import timezone

from . import storage
from .models import Video

import yt_dlp
import logging
from django.db import transaction
import time

try:
    from faster_whisper import WhisperModel
    FASTER_WHISPER_AVAILABLE = True
except Exception:
    FASTER_WHISPER_AVAILABLE = False

# Detect GPU availability for faster-whisper
def detect_device():
    """Auto-detect best device for transcription: cuda > cpu"""
    try:
        import torch
        if torch.cuda.is_available():
            return 'cuda'
    except Exception:
        pass
    return 'cpu'

from .models import Segment

logger = logging.getLogger(__name__)
try:
    import spacy
except Exception:
    spacy = None
import ffmpeg
from .models import Moment, Clip
from celery import chain, group
import socket

import redis
from redis.backoff import NoBackoff
from redis.retry import Retry

# Import MODULE3 vertical editor if available
MODULE3_DIR = Path(__file__).resolve().parent.parent.parent.parent / 'Scripts' / 'MODULE3'
VERTICAL_EDITOR_AVAILABLE = False
render_vertical_clip = None
probe_media = None
output_dimensions = None
render_text_image = None
has_emoji = lambda text: False  # noqa: E731 — remplacés par MODULE3 s'il est présent
strip_emoji = lambda text: text  # noqa: E731
if MODULE3_DIR.exists():
    try:
        import importlib.util
        import sys

        # Load config.py manually to avoid conflict with backend/config package
        _config_path = MODULE3_DIR / 'config.py'
        _ve_path = MODULE3_DIR / 'vertical_editor.py'

        spec_cfg = importlib.util.spec_from_file_location("module3_config", _config_path)
        module3_config = importlib.util.module_from_spec(spec_cfg)
        sys.modules["module3_config"] = module3_config
        spec_cfg.loader.exec_module(module3_config)

        # Temporarily shadow 'config' so vertical_editor imports the right one
        _old_config = sys.modules.get('config')
        sys.modules['config'] = module3_config

        spec_ve = importlib.util.spec_from_file_location("module3_vertical_editor", _ve_path)
        module3_ve = importlib.util.module_from_spec(spec_ve)
        spec_ve.loader.exec_module(module3_ve)

        # Restore original config module
        if _old_config is not None:
            sys.modules['config'] = _old_config
        else:
            del sys.modules['config']

        render_vertical_clip = module3_ve.render_vertical_clip
        probe_media = module3_ve.probe_media
        output_dimensions = module3_ve.output_dimensions
        render_text_image = module3_ve.render_text_image
        has_emoji = module3_ve.has_emoji
        strip_emoji = module3_ve.strip_emoji
        VERTICAL_EDITOR_AVAILABLE = True
        logger.info('MODULE3 vertical_editor loaded from %s', MODULE3_DIR)
    except Exception as exc:
        logger.warning('Could not import MODULE3 vertical_editor: %s', exc)
else:
    logger.warning('MODULE3 directory not found: %s', MODULE3_DIR)

try:
    import anthropic
    ANTHROPIC_AVAILABLE = True
except Exception:
    ANTHROPIC_AVAILABLE = False

try:
    import webvtt
    WEBVTT_AVAILABLE = True
except Exception:
    WEBVTT_AVAILABLE = False

try:
    import imageio_ffmpeg
    IMAGEIO_FFMPEG_AVAILABLE = True
except Exception:
    IMAGEIO_FFMPEG_AVAILABLE = False


TRANSCRIPT_IMPORT_REQUIRED_MESSAGE = (
    'Mode « transcription externe » : importe d’abord la transcription '
    '(fichier SRT/VTT/TXT/JSON ou texte collé), puis relance.'
)


_BROKER_CHECK = {'at': -1e9, 'ok': False}
_BROKER_CHECK_TTL = 10.0


def _probe_broker():
    broker_url = getattr(settings, 'CELERY_BROKER_URL', '')
    if not broker_url:
        return False

    parsed = urlparse(broker_url)
    if not parsed.scheme.startswith('redis'):
        return False
    # « localhost » essaie d'abord ::1 puis 127.0.0.1, et Windows réessaie chaque
    # connexion refusée : sans Redis, le ping prenait 10 à 20 s.
    host = parsed.hostname or 'localhost'
    if host == 'localhost':
        host = '127.0.0.1'
    port = parsed.port or 6379
    try:
        socket.create_connection((host, port), timeout=0.5).close()
    except OSError:
        return False
    try:
        client = redis.Redis(
            host=host,
            port=port,
            db=int((parsed.path or '/0').strip('/') or 0),
            password=parsed.password,
            socket_connect_timeout=1,
            socket_timeout=1,
            retry_on_timeout=False,
            retry=Retry(NoBackoff(), 0),
        )
        return bool(client.ping())
    except Exception:
        return False


def broker_is_available():
    """True si Redis répond. Résultat gardé 10 s : appelé par clip dans les traitements en lot."""
    now = time.monotonic()
    if now - _BROKER_CHECK['at'] > _BROKER_CHECK_TTL:
        _BROKER_CHECK['ok'] = _probe_broker()
        _BROKER_CHECK['at'] = now
    return _BROKER_CHECK['ok']


def resolve_ffmpeg_binary():
    configured = os.environ.get('FFMPEG_BINARY')
    if configured and Path(configured).exists():
        return configured

    system_binary = shutil.which('ffmpeg')
    if system_binary:
        return system_binary

    if IMAGEIO_FFMPEG_AVAILABLE:
        try:
            return imageio_ffmpeg.get_ffmpeg_exe()
        except Exception:
            pass

    raise RuntimeError(
        'ffmpeg binary not found. Install ffmpeg or add imageio-ffmpeg to the environment.'
    )


def build_fallback_metadata(text_source, video_language):
    clean_lines = [line.strip() for line in text_source.splitlines() if line.strip()]
    excerpt = ' '.join(clean_lines)[:220].strip()
    title_prefix = 'Clip' if (video_language or '').lower() != 'fr' else 'Extrait'
    description_prefix = 'Auto-generated summary' if (video_language or '').lower() != 'fr' else 'Résumé auto'
    words = []
    for token in excerpt.replace('\n', ' ').split():
        normalized = ''.join(ch for ch in token if ch.isalnum())
        if len(normalized) >= 5:
            words.append(normalized.lower())
    hashtags = []
    for word in words:
        tag = f'#{word[:24]}'
        if tag not in hashtags:
            hashtags.append(tag)
        if len(hashtags) >= 5:
            break
    return {
        'title': f'{title_prefix}: {excerpt[:60] or "moment fort"}',
        'description': f'{description_prefix}: {excerpt or text_source[:160]}',
        'hashtags': hashtags or ['#clip', '#shorts'],
    }


def build_ydl_options(outtmpl=None, allow_subtitles=True, quiet=True):
    options = {
        'quiet': quiet,
        'no_warnings': quiet,
    }
    if outtmpl is not None:
        options['outtmpl'] = {'default': outtmpl}
    if allow_subtitles:
        options.update({
            'writesubtitles': True,
            'writeautomaticsub': True,
            'subtitlesformat': 'vtt/best',
        })
    return options


MEDIA_PATTERNS = ('*.mp4', '*.mkv', '*.webm')

# Preset de la découpe intermédiaire (aperçu avant rendu). Le rendu final relit
# la source d'origine : ce fichier n'est donc jamais ré-encodé une 2e fois.
CUT_PRESET = os.environ.get('CLIPFARM_CUT_PRESET', 'ultrafast')
CUT_CRF = os.environ.get('CLIPFARM_CUT_CRF', '18')


def media_has_audio(path) -> bool:
    """False seulement si l'analyse a réussi sans trouver de son (jamais de musique laissée par erreur)."""
    from .montage import probe
    info = probe(Path(path))
    return bool(info.get('has_audio')) or 'duration' not in info


def find_media_file(directory):
    """Premier fichier vidéo d'un dossier de téléchargement, ou None."""
    if not directory:
        return None
    directory = Path(directory)
    for pattern in MEDIA_PATTERNS:
        found = sorted(directory.glob(pattern))
        if found:
            return found[0]
    return None


def retry_or_fail(task, exc, payload=None):
    """Relance différée sous un vrai worker Celery, échec simple sinon.

    Sans broker les tâches sont exécutées avec ``.apply()`` : ``self.retry``
    rejouerait alors la tâche immédiatement, jusqu'à 3 fois de suite (17 min de
    transcription perdues à chaque fois sur un portable).
    """
    request = task.request
    if getattr(request, 'is_eager', False) or getattr(request, 'called_directly', True):
        result = {'error': str(exc)}
        result.update(payload or {})
        return result
    raise task.retry(exc=exc, countdown=60, max_retries=3)


def check_cancel_requested(video, step_name=None):
    video.refresh_from_db(fields=['cancel_requested', 'status', 'metadata', 'updated_at'])
    if video.cancel_requested or video.status == 'cancelled':
        video.status = 'cancelled'
        video.metadata = video.metadata or {}
        if step_name:
            video.metadata['current_step'] = step_name
            video.metadata['current_message'] = f'Arrêt demandé pendant {step_name}'
        video.save(update_fields=['status', 'metadata', 'updated_at'])
        return True
    return False


def already_downloaded(video):
    """Vrai si la vidéo source est déjà sur le disque : pas de second téléchargement."""
    return bool(video.downloads_path) and find_media_file(Path(video.downloads_path)) is not None


def _skip_download(video):
    logger.info('[Pipeline] Step 1/5 — Download skipped for video %s (source déjà téléchargée)', video.pk)
    if video.status in ('pending', 'downloading', 'error', 'cancelled'):
        video.status = 'downloaded'
    video.save(update_fields=['status', 'updated_at'])
    return {'status': 'downloaded', 'video_id': video.video_id, 'skipped': True}


@shared_task(bind=True)
def download_video_task(self, video_pk):
    try:
        video = Video.objects.get(pk=video_pk)
    except Video.DoesNotExist:
        return {'error': 'Video not found'}

    if already_downloaded(video):
        return _skip_download(video)

    logger.info('[Pipeline] Step 1/5 — Download started for video %s', video_pk)
    video.status = 'downloading'
    video.updated_at = timezone.now()
    video.save()

    try:
        ydl_opts = build_ydl_options(allow_subtitles=False)
        ydl_opts['noplaylist'] = True

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(video.source_url, download=False)
            video_id = info.get('id') or info.get('url') or ''

            dest_dir = storage.raw_root() / video_id
            dest_dir.mkdir(parents=True, exist_ok=True)

        download_opts = build_ydl_options(
            outtmpl=str(dest_dir / '%(title)s_%(id)s.%(ext)s'),
            allow_subtitles=False,
        )
        download_opts['noplaylist'] = True

        try:
            with yt_dlp.YoutubeDL(download_opts) as download_ydl:
                download_ydl.download([video.source_url])
        except Exception as subtitle_exc:
            logger.warning('Download with subtitles failed for %s: %s', video.source_url, subtitle_exc)
            retry_opts = build_ydl_options(
                outtmpl=str(dest_dir / '%(title)s_%(id)s.%(ext)s'),
                allow_subtitles=False,
            )
            retry_opts['noplaylist'] = True
            with yt_dlp.YoutubeDL(retry_opts) as retry_ydl:
                retry_ydl.download([video.source_url])
            info = dict(info)
            info['subtitle_download_error'] = str(subtitle_exc)

        info = dict(info)
        attach_youtube_subtitles(video.source_url, dest_dir, info)

        # write metadata.json
        meta_file = dest_dir / 'metadata.json'
        with meta_file.open('w', encoding='utf-8') as f:
            json.dump(info, f, ensure_ascii=False, indent=2)

        video.video_id = video_id
        video.title = info.get('title', '')
        video.downloads_path = str(dest_dir)
        video.metadata = info
        video.status = 'downloaded'
        video.updated_at = timezone.now()
        video.save()
        from . import download_history
        download_history.record_video(video)

        logger.info('[Pipeline] Step 1/5 — Download finished for video %s (%s)', video_pk, video_id)
        return {'status': 'downloaded', 'video_id': video_id}

    except Exception as e:
        logger.error('[Pipeline] Step 1/5 — Download failed for video %s: %s', video_pk, e)
        video.status = 'error'
        video.metadata = video.metadata or {}
        video.metadata['download_exception'] = str(e)
        video.updated_at = timezone.now()
        video.save()
        return {'error': 'download failed', 'exception': str(e)}


@shared_task(bind=True)
def download_video_or_playlist_task(self, video_pk, is_playlist=False):
    """
    Download a single video or entire playlist with progress tracking
    """
    try:
        video = Video.objects.get(pk=video_pk)
    except Video.DoesNotExist:
        return {'error': 'Video not found'}

    if not is_playlist and already_downloaded(video):
        return _skip_download(video)

    # Store task ID for cancellation
    video.celery_task_id = self.request.id
    video.status = 'downloading'
    video.is_playlist = is_playlist
    video.progress_percentage = 0
    video.downloaded_count = 0
    video.updated_at = timezone.now()
    video.save()

    try:
        # Check if it's a playlist
        ydl_opts_info = build_ydl_options(allow_subtitles=False)
        ydl_opts_info['noplaylist'] = not is_playlist
        
        with yt_dlp.YoutubeDL(ydl_opts_info) as ydl:
            info = ydl.extract_info(video.source_url, download=False)
        
        # Detect playlist
        if 'entries' in info:
            entries = info['entries']
            if entries:
                video.is_playlist = True
                video.playlist_size = len(entries)
                video.save()
        else:
            entries = [info]

        # Download each entry
        downloaded_videos = []
        for idx, entry_info in enumerate(entries):
            video.refresh_from_db(fields=['cancel_requested', 'status'])
            if video.cancel_requested or video.status == 'cancelled':
                video.status = 'cancelled'
                video.celery_task_id = ''
                video.save()
                return {'status': 'cancelled'}

            video_id = entry_info.get('id', f'video_{idx}')
            dest_dir = storage.raw_root() / video_id
            dest_dir.mkdir(parents=True, exist_ok=True)

            ydl_opts = build_ydl_options(
                outtmpl=str(dest_dir / '%(title)s_%(id)s.%(ext)s'),
                allow_subtitles=False,
            )
            ydl_opts['noplaylist'] = True

            def progress_hook(data):
                if data.get('status') == 'downloading':
                    total_bytes = data.get('total_bytes') or data.get('total_bytes_estimate') or 0
                    downloaded_bytes = data.get('downloaded_bytes') or 0
                    if total_bytes > 0:
                        item_progress = int((downloaded_bytes / total_bytes) * 100)
                        item_progress = max(1, min(99, item_progress))
                        overall = int(((idx + item_progress / 100) / max(len(entries), 1)) * 100)
                        video.progress_percentage = max(video.progress_percentage, min(99, overall))
                        video.status = 'downloading'
                        video.updated_at = timezone.now()
                        video.save(update_fields=['progress_percentage', 'status', 'updated_at'])

                if data.get('status') == 'finished':
                    video.progress_percentage = max(video.progress_percentage, int(((idx + 1) / max(len(entries), 1)) * 100))
                    video.downloaded_count = idx + 1
                    video.updated_at = timezone.now()
                    video.save(update_fields=['progress_percentage', 'downloaded_count', 'updated_at'])

            source_entry_url = entry_info.get('webpage_url') or entry_info.get('url') or video.source_url
            entry_metadata = dict(entry_info)

            try:
                with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                    ydl.add_progress_hook(progress_hook)
                    ydl.download([source_entry_url])
            except Exception as subtitle_exc:
                logger.warning('Download with subtitles failed for %s: %s', source_entry_url, subtitle_exc)
                retry_opts = build_ydl_options(
                    outtmpl=str(dest_dir / '%(title)s_%(id)s.%(ext)s'),
                    allow_subtitles=False,
                )
                retry_opts['noplaylist'] = True
                with yt_dlp.YoutubeDL(retry_opts) as retry_ydl:
                    retry_ydl.add_progress_hook(progress_hook)
                    retry_ydl.download([source_entry_url])
                entry_metadata['subtitle_download_error'] = str(subtitle_exc)

            attach_youtube_subtitles(source_entry_url, dest_dir, entry_metadata)

            # Write metadata
            meta_file = dest_dir / 'metadata.json'
            with meta_file.open('w', encoding='utf-8') as f:
                json.dump(entry_metadata, f, ensure_ascii=False, indent=2)

            downloaded_videos.append({
                'id': video_id,
                'title': entry_info.get('title', ''),
                'path': str(dest_dir),
            })
            # Historique global : ce lien a été téléchargé (survit à la suppression de la vidéo).
            from . import download_history
            download_history.record(source_entry_url, title=entry_info.get('title', ''), platform=(entry_info.get('extractor_key') or '').lower())

            # Update progress
            progress = int((idx + 1) / len(entries) * 100) if entries else 0
            video.progress_percentage = progress
            video.downloaded_count = idx + 1
            video.updated_at = timezone.now()
            video.save()

        # If playlist, use first video as main record
        if len(downloaded_videos) > 0:
            first_vid = downloaded_videos[0]
            video.video_id = first_vid['id']
            video.title = first_vid['title'] if not is_playlist else f"Playlist: {video.title or first_vid['title']}"
            video.downloads_path = first_vid['path']

        video.status = 'downloaded'
        video.progress_percentage = 100
        video.celery_task_id = ''
        video.updated_at = timezone.now()
        video.save()
        if video.is_playlist:
            from . import download_history
            download_history.record_video(video)

        return {
            'status': 'downloaded',
            'video_count': len(downloaded_videos),
            'is_playlist': video.is_playlist,
        }

    except Exception as e:
        video.status = 'error'
        video.metadata = video.metadata or {}
        video.metadata['download_exception'] = str(e)
        video.celery_task_id = ''
        video.updated_at = timezone.now()
        video.save()
        return {'error': 'download failed', 'exception': str(e)}


DARIJA_MODEL_KEY = 'darija'
YOUTUBE_ENGINE_KEY = 'youtube'


def transcription_engine(options):
    """Moteur de l'étape Transcription : 'youtube' (sous-titres YouTube) ou un modèle Whisper."""
    if (options or {}).get('transcription_mode') == YOUTUBE_ENGINE_KEY:
        return YOUTUBE_ENGINE_KEY
    return (options or {}).get('model_size') or DARIJA_MODEL_KEY


def attach_youtube_subtitles(url, dest_dir, info):
    """Télécharge les pistes utiles (originale, manuelles, ar/fr/en) et les note dans info."""
    from .youtube_subs import download_subtitles
    try:
        tracks, errors = download_subtitles(url, dest_dir, info)
    except Exception as exc:
        logger.warning('Sous-titres YouTube impossibles pour %s : %s', url, exc)
        info['subtitle_download_error'] = str(exc)
        return
    info['subtitle_tracks'] = [{'lang': t['lang'], 'kind': t['kind']} for t in tracks]
    if errors:
        info['subtitle_download_error'] = '; '.join(errors)[:2000]


def load_youtube_transcript(video, dest_dir):
    """(piste, segments) depuis la transcription YouTube dans la langue parlée ; télécharge si besoin."""
    from .youtube_subs import best_transcript_track, download_subtitles, list_tracks, track_to_segments
    if video.platform and video.platform != 'youtube' and 'youtu' not in (video.source_url or ''):
        return None, []  # Instagram & co. : pas de sous-titres YouTube -> Whisper darija
    spoken = (video.metadata or {}).get('language') or video.language or 'ar'
    tracks = list_tracks(dest_dir)
    if not best_transcript_track(tracks, spoken):
        url = f'https://www.youtube.com/watch?v={video.video_id}' if video.video_id else video.source_url
        tracks, _ = download_subtitles(url, dest_dir)
    track = best_transcript_track(tracks, spoken)
    if not track:
        return None, []
    return track, track_to_segments(track['path'])


def resolve_whisper_model(model_size):
    """'darija' -> dossier CTranslate2 du Whisper darija (WHISPER_DARIJA_MODEL), sinon nom faster-whisper."""
    if model_size != DARIJA_MODEL_KEY:
        return model_size
    configured = os.environ.get('WHISPER_DARIJA_MODEL') or getattr(settings, 'WHISPER_DARIJA_MODEL', '')
    path = Path(configured) if configured else storage.models_dir() / 'whisper-darija-turbo-ct2'
    if configured and not path.exists():
        return configured  # identifiant Hugging Face d'un modèle déjà converti (ex. org/modele-ct2)
    if not (path / 'model.bin').exists():
        raise RuntimeError(
            f'Modèle Whisper darija introuvable ({path}). Lance une fois : '
            r'.venv-convert\Scripts\python backend\tools\convert_darija_whisper.py'
        )
    return str(path)


@shared_task(bind=True)
def transcribe_video_task(self, video_pk, model_size='darija'):
    """Transcribe video audio using faster-whisper.

    Args:
        video_pk: Video primary key
        model_size: 'darija' (Whisper large-v3-turbo fine-tuné sur la darija, recommandé)
                    ou un modèle faster-whisper standard ('tiny', 'base', 'small', 'medium'…)
    """
    try:
        video = Video.objects.get(pk=video_pk)
    except Video.DoesNotExist:
        return {'error': 'Video not found'}

    logger.info('[Pipeline] Step 2/5 — Transcription started for video %s (model=%s)', video_pk, model_size)
    video.status = 'processing'
    video.updated_at = timezone.now()
    video.save()

    if not video.downloads_path:
        video.status = 'error'
        video.metadata = video.metadata or {}
        video.metadata['transcribe_error'] = 'no downloads_path'
        video.save()
        return {'error': 'no downloads_path'}

    dest_dir = Path(video.downloads_path)
    media_files = list(dest_dir.glob('*.mp4')) + list(dest_dir.glob('*.mkv')) + list(dest_dir.glob('*.webm'))
    if not media_files:
        video.status = 'error'
        video.metadata = video.metadata or {}
        video.metadata['transcribe_error'] = 'no media file found'
        video.save()
        return {'error': 'no media file found'}

    audio_path = str(media_files[0])

    transcripts_dir = storage.transcripts_dir(video)
    transcripts_dir.mkdir(parents=True, exist_ok=True)

    try:
        if check_cancel_requested(video, 'transcribe'):
            return {'status': 'cancelled'}
        segments = []
        source, extra = 'whisper', {'transcript_model': model_size}
        if model_size == YOUTUBE_ENGINE_KEY:
            # Transcription automatique de YouTube dans la langue parlée (piste « -orig »),
            # jamais une traduction. Instantané ; repli sur Whisper darija si absente.
            track, segments = load_youtube_transcript(video, dest_dir)
            if segments:
                source = 'youtube'
                extra = {'transcript_model': 'youtube', 'transcript_track': f"{track['kind']}:{track['lang']}"}
                logger.info('Transcription %s : sous-titres YouTube %s (%s segments)', video_pk, extra['transcript_track'], len(segments))
            else:
                logger.warning('Transcription %s : aucun sous-titre YouTube dans la langue parlée, repli sur Whisper darija', video_pk)
                model_size = DARIJA_MODEL_KEY
                extra = {'transcript_model': model_size, 'youtube_fallback': True}
        if segments:
            pass
        elif FASTER_WHISPER_AVAILABLE:
            from .transcript_cleanup import clean_whisper_segment
            model_name = resolve_whisper_model(model_size)
            # Auto-detect device, with environment override capability
            device = getattr(settings, 'FASTER_WHISPER_DEVICE', os.environ.get('FASTER_WHISPER_DEVICE', None))
            if device is None:
                device = detect_device()  # auto-detect GPU if available
            
            # Use faster defaults: lower beam_size, choose compute type based on device
            beam_size = int(getattr(settings, 'FASTER_WHISPER_BEAM_SIZE', os.environ.get('FASTER_WHISPER_BEAM_SIZE', '1')))
            if compute_type := os.environ.get('FASTER_WHISPER_COMPUTE_TYPE') or getattr(settings, 'FASTER_WHISPER_COMPUTE_TYPE', None):
                compute_type = compute_type
            else:
                # Choose compute type based on device: float16 on GPU (faster), int8 on CPU (memory-efficient)
                compute_type = 'float16' if device == 'cuda' else 'int8'
            
            logger.info('Transcription config: model=%s device=%s beam_size=%s compute_type=%s', model_name, device, beam_size, compute_type)
            t0 = time.time()
            try:
                model = WhisperModel(model_name, device=device, compute_type=compute_type)
            except Exception as exc:
                logger.exception('Failed to load WhisperModel on device=%s: %s', device, exc)
                raise
            t1 = time.time()
            logger.info('WhisperModel (%s) loaded in %.2fs on %s', model_size, t1 - t0, device)

            t_start = time.time()
            # VAD + garde-fous anti-boucle : sans eux, Whisper peut répéter la même
            # phrase indéfiniment sur la musique ou les silences (darija surtout).
            # Horodatage au mot : sert à redécouper en lignes de sous-titres et active
            # hallucination_silence_threshold (+ ~10 % de temps seulement).
            transcribe_kwargs = dict(
                beam_size=beam_size,
                vad_filter=True,
                vad_parameters={'min_silence_duration_ms': 500},
                condition_on_previous_text=False,
                no_repeat_ngram_size=3,
                # 2.2 retient les boucles des modèles génériques ; sur le modèle darija il
                # déclenche des re-décodages inutiles (+57 % de temps mesuré), d'où 2.4.
                compression_ratio_threshold=2.4 if model_size == DARIJA_MODEL_KEY else 2.2,
                word_timestamps=True,
                hallucination_silence_threshold=2.0,
            )
            # Langue forcée (arabe par défaut) : l'auto-détection n'aide pas la darija
            # et peut basculer en traduction.
            language = (video.language or os.environ.get('TRANSCRIBE_DEFAULT_LANGUAGE', 'ar') or '')[:2]
            if language:
                transcribe_kwargs['language'] = language
            result = model.transcribe(audio_path, **transcribe_kwargs)
            t_end = time.time()
            logger.info('Transcription of %s completed in %.2fs (%.1f min) on %s', Path(audio_path).name, t_end - t_start, (t_end - t_start) / 60, device)

            whisper_segments = result[0] if isinstance(result, tuple) else result.get('segments', [])
            info = result[1] if isinstance(result, tuple) and len(result) > 1 else None
            audio_duration = float(getattr(info, 'duration', 0) or 0)
            # Le vrai travail se fait pendant l'itération (générateur) : on journalise
            # l'avancement et on coupe si cela dépasse N x la durée (boucle probable).
            # Le Whisper darija (turbo) tourne vers 0,8x le temps réel sur un i5 sans GPU.
            default_factor = '6' if model_size == DARIJA_MODEL_KEY else '4'
            time_factor = float(os.environ.get('TRANSCRIBE_TIME_LIMIT_FACTOR', default_factor))
            time_limit = max(600.0, audio_duration * time_factor)
            dropped = 0
            loop_start = time.time()
            last_log = loop_start
            for seg in whisper_segments:
                now = time.time()
                if now - last_log >= 10:
                    last_log = now
                    seg_end = float(getattr(seg, 'end', 0) or 0)
                    logger.info('Transcription %s : %.0f/%.0f s audio, %s segments, %.0f s écoulées',
                                video_pk, seg_end, audio_duration, len(segments), now - loop_start)
                    if audio_duration:
                        video.progress_percentage = min(54, 35 + int(20 * seg_end / audio_duration))
                        video.metadata = video.metadata or {}
                        video.metadata['current_progress'] = video.progress_percentage
                        video.metadata['current_message'] = f'Transcription : {int(seg_end)} s / {int(audio_duration)} s'
                        video.save(update_fields=['progress_percentage', 'metadata', 'updated_at'])
                if now - loop_start > time_limit:
                    raise RuntimeError(
                        f'Transcription interrompue après {int(now - loop_start)} s (limite {int(time_limit)} s) : '
                        'Whisper semble boucler. Essaie le modèle tiny ou l’import d’une transcription.'
                    )
                if check_cancel_requested(video, 'transcribe'):
                    return {'status': 'cancelled'}
                cleaned = clean_whisper_segment(seg)
                if not cleaned:
                    dropped += 1
                segments.extend(cleaned)
            if dropped:
                logger.info('Transcription %s : %s segments écartés (hallucinations / répétitions)', video_pk, dropped)
        else:
            raise RuntimeError('faster-whisper not available and no .vtt to parse')

        save_transcript_segments(video, segments, source=source, extra_metadata=extra)

        logger.info('[Pipeline] Step 2/5 — Transcription finished for video %s (%s segments)', video_pk, len(segments))
        return {'status': 'transcribed', 'segments': len(segments)}

    except Exception as e:
        logger.error('[Pipeline] Step 2/5 — Transcription failed for video %s: %s', video_pk, e)
        video.status = 'error'
        video.metadata = video.metadata or {}
        video.metadata['transcribe_exception'] = str(e)
        video.updated_at = timezone.now()
        video.save()
        return retry_or_fail(self, e, {'step': 'transcribe'})


# --------------------------------------------------------------------------- transcription : helpers partagés

TRANSCRIPT_ERROR_KEYS = ('transcribe_error', 'transcribe_exception', 'pipeline_exception')


def transcripts_dir_for(video) -> Path:
    path = storage.transcripts_dir(video)
    path.mkdir(parents=True, exist_ok=True)
    return path


def save_transcript_segments(video, segments, source='whisper', extra_metadata=None):
    """Enregistre les segments (BD + transcript.txt/json/vtt).

    Utilisé par Whisper local, par les sous-titres YouTube et par l'import
    d'une transcription faite sur un site externe.
    """
    transcripts_dir = transcripts_dir_for(video)
    with transaction.atomic():
        Segment.objects.filter(video=video).delete()
        Segment.objects.bulk_create([
            Segment(video=video, start=s['start'], end=s['end'], text=(s['text'] or '').strip(), language=video.language or '')
            for s in segments
        ], batch_size=500)

    (transcripts_dir / 'transcript.txt').write_text(
        ''.join((s['text'] or '').strip() + '\n' for s in segments), encoding='utf-8')
    (transcripts_dir / 'transcript.json').write_text(
        json.dumps(segments, ensure_ascii=False, indent=2), encoding='utf-8')
    with (transcripts_dir / 'transcript.vtt').open('w', encoding='utf-8') as f_vtt:
        f_vtt.write('WEBVTT\n\n')
        for s in segments:
            f_vtt.write(f"{_format_timestamp(s['start'])} --> {_format_timestamp(s['end'])}\n{(s['text'] or '').strip()}\n\n")

    video.refresh_from_db(fields=['metadata'])
    video.metadata = video.metadata or {}
    for key in TRANSCRIPT_ERROR_KEYS:
        video.metadata.pop(key, None)
    video.metadata['transcript_path'] = str(transcripts_dir)
    video.metadata['transcript_source'] = source
    video.metadata['transcript_segments'] = len(segments)
    if extra_metadata:
        video.metadata.update(extra_metadata)
    video.status = 'downloaded'
    video.updated_at = timezone.now()
    video.save(update_fields=['metadata', 'status', 'updated_at'])
    return transcripts_dir


def get_video_duration(video):
    """Durée en secondes : métadonnées yt-dlp, sinon lecture de l'en-tête par ffmpeg."""
    meta = video.metadata or {}
    if meta.get('duration'):
        try:
            return float(meta['duration'])
        except (TypeError, ValueError):
            pass
    media = find_media_file(Path(video.downloads_path)) if video.downloads_path else None
    if not media:
        return None
    try:
        proc = subprocess.run([resolve_ffmpeg_binary(), '-hide_banner', '-i', str(media)],
                              capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=30)
        match = re.search(r'Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)', proc.stderr or '')
        if match:
            h, m, s = match.groups()
            return int(h) * 3600 + int(m) * 60 + float(s)
    except Exception:
        logger.exception('Lecture de la durée impossible pour %s', media)
    return None


def extract_audio_for_upload(video) -> Path:
    """Extrait un MP3 mono léger (~0,5 Mo/min) à envoyer sur un site de transcription.

    Le fichier est mis en cache dans le dossier des transcriptions.
    """
    media = find_media_file(Path(video.downloads_path)) if video.downloads_path else None
    if not media:
        raise FileNotFoundError('Aucune vidéo téléchargée : lance d’abord l’étape Télécharger.')
    out_path = transcripts_dir_for(video) / 'audio_for_transcription.mp3'
    if out_path.exists() and out_path.stat().st_mtime >= media.stat().st_mtime and out_path.stat().st_size > 0:
        return out_path
    tmp_path = out_path.with_suffix('.tmp.mp3')
    cmd = [resolve_ffmpeg_binary(), '-hide_banner', '-loglevel', 'error', '-y', '-i', str(media),
           '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '64k', str(tmp_path)]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=900)
    if proc.returncode != 0 or not tmp_path.exists():
        raise RuntimeError(f'Extraction audio échouée : {(proc.stderr or "").strip()[-400:]}')
    tmp_path.replace(out_path)
    return out_path


def _format_timestamp(seconds: float) -> str:
    # format seconds into HH:MM:SS.mmm
    ms = int((seconds - int(seconds)) * 1000)
    h = int(seconds // 3600)
    m = int((seconds % 3600) // 60)
    s = int(seconds % 60)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def _format_ass_timestamp(seconds: float) -> str:
    total_cs = max(0, int(round(float(seconds) * 100)))
    hours = total_cs // 360000
    minutes = (total_cs % 360000) // 6000
    secs = (total_cs % 6000) // 100
    centis = total_cs % 100
    return f"{hours}:{minutes:02d}:{secs:02d}.{centis:02d}"


def _ass_color(color: str) -> str:
    value = (color or '#FFFFFF').strip().lstrip('#')
    if len(value) != 6:
        value = 'FFFFFF'
    red, green, blue = value[0:2], value[2:4], value[4:6]
    return f"&H00{blue}{green}{red}"


def _escape_drawtext_text(value: str) -> str:
    return (
        (value or '')
        .replace('\\', '\\\\')
        .replace(':', '\\:')
        .replace("'", r"\'")
        .replace('%', '\\%')
        .replace('\n', ' ')
    )


def _escape_filter_path(path_value: str | Path) -> str:
    return Path(path_value).resolve().as_posix().replace(':', '\\:')


CAPTION_CHUNK_CHARS = 28  # même découpage que l'aperçu de l'éditeur
CAPTIONS_OFFSET_LIMIT = 60.0  # décalage max de la transcription (s), dans un sens ou l'autre


def _caption_chunks(text: str, start: float, end: float, max_len: int = CAPTION_CHUNK_CHARS):
    """Découpe un segment en lignes courtes, temps répartis au prorata des caractères."""
    words = (text or '').split()
    chunks, current = [], ''
    for word in words:
        candidate = f'{current} {word}'.strip()
        if current and len(candidate) > max_len:
            chunks.append(current)
            current = word
        else:
            current = candidate
    if current:
        chunks.append(current)
    total = sum(len(c) for c in chunks) or 1
    position = start
    for chunk in chunks:
        length = (end - start) * len(chunk) / total
        yield chunk, position, position + length
        position += length


def clip_source_window(clip) -> tuple[float, float]:
    """Fenêtre (début, fin) du clip dans la vidéo source, en secondes."""
    clip_meta = clip.metadata or {}
    if clip_meta.get('start_offset') is not None and clip_meta.get('cut_duration'):
        # Fenêtre réellement découpée dans la source (centrée sur le moment).
        start_offset = float(clip_meta['start_offset'])
        return start_offset, start_offset + float(clip_meta['cut_duration'])
    start_offset = float(getattr(getattr(clip, 'moment', None), 'start_time', 0.0) or 0.0)
    end_offset = float(getattr(getattr(clip, 'moment', None), 'end_time', 0.0) or 0.0)
    if end_offset <= start_offset:
        end_offset = start_offset + 5.0
    return start_offset, end_offset


def clip_caption_cues(clip, speed: float = 1.0) -> list[tuple[str, float, float]]:
    """Lignes de sous-titres du clip : (texte, début, fin) en secondes dans le clip final.

    Utilisé pour le rendu (fichier ASS) et pour l'export du script : les deux
    donnent donc exactement le même texte aux mêmes instants.
    """
    start_offset, end_offset = clip_source_window(clip)
    # Décalage de la transcription réglé dans l'éditeur, pour toute la vidéo
    # (> 0 : sous-titres plus tard). Même calcul que l'aperçu.
    captions_offset = max(-CAPTIONS_OFFSET_LIMIT, min(CAPTIONS_OFFSET_LIMIT, float(clip.video.captions_offset or 0.0)))
    cues = []
    # A1-25 : segments lus en base (plus de relecture du VTT pour chaque clip).
    segments = Segment.objects.filter(
        video=clip.video, start__lt=end_offset - captions_offset, end__gt=start_offset - captions_offset
    ).order_by('start')
    for segment in segments:
        for text, cue_start, cue_end in _caption_chunks(
            segment.text, float(segment.start) + captions_offset, float(segment.end) + captions_offset
        ):
            if cue_end <= start_offset or cue_start >= end_offset:
                continue
            # Temps exprimés dans le clip final (après changement de vitesse).
            local_start = max(0.0, cue_start - start_offset) / speed
            local_end = max(local_start + 0.1, (min(cue_end, end_offset) - start_offset) / speed)
            cues.append((text, local_start, local_end))
    return cues


def _clip_speed(edit_settings: dict | None) -> float:
    edit_settings = edit_settings or {}
    speed = float(edit_settings.get('speed_factor') or 1.0) if edit_settings.get('speed_enabled') else 1.0
    return max(0.5, min(speed, 2.0))


def clip_script_text(clip, number: int | None = None) -> str:
    """Script d'un clip en texte brut : en-tête, lignes horodatées, puis texte continu."""
    edit = getattr(clip, 'edit', None)  # RelatedObjectDoesNotExist hérite d'AttributeError
    speed = _clip_speed(edit.to_dict() if edit else None)
    cues = clip_caption_cues(clip, speed)
    start_offset, end_offset = clip_source_window(clip)

    def clock(seconds: float) -> str:
        seconds = max(0.0, seconds)
        return f'{int(seconds // 3600):d}:{int(seconds % 3600 // 60):02d}:{seconds % 60:04.1f}' if seconds >= 3600 \
            else f'{int(seconds // 60):02d}:{seconds % 60:04.1f}'

    hashtags = ' '.join(
        h if str(h).startswith('#') else f'#{h}' for h in (clip.ai_hashtags or []) if str(h).strip()
    )
    lines = [
        f'Titre : {clip.ai_title or "-"}',
        f'Vidéo : {clip.video.title or clip.video.source_url}',
        f'Clip {number or clip.pk} — source {clock(start_offset)} → {clock(end_offset)} ({end_offset - start_offset:.0f} s)',
    ]
    if hashtags:
        lines.append(f'Hashtags : {hashtags}')
    if clip.video.captions_offset:
        lines.append(f'Décalage de la transcription : {clip.video.captions_offset:+.1f} s')
    if speed != 1.0:
        lines.append(f'Vitesse : {speed:.2f}× (temps exprimés dans le clip accéléré)')
    lines += ['', '== Script horodaté (temps dans le clip) ==', '']
    if cues:
        lines += [f'[{clock(start)} → {clock(end)}] {text}' for text, start, end in cues]
        lines += ['', '== Texte continu ==', '', ' '.join(text for text, _, _ in cues)]
    else:
        lines.append('(aucune transcription sur la durée de ce clip)')
    return '\n'.join(lines) + '\n'


def _clip_output_size(clip, clip_edit):
    """Taille de sortie du rendu (pour caler les sous-titres ASS au pixel près)."""
    from .clip_assets import render_settings
    advanced, _, _ = render_settings(getattr(clip_edit, 'extras', None))
    if advanced.get('fit') == 'original':
        try:
            source = (clip.metadata or {}).get('source_file') or find_media_file(clip.video.downloads_path) or clip.file_path
            return output_dimensions(advanced, probe_media(source, resolve_ffmpeg_binary()))
        except Exception:
            return (1080, 1920)
    return (advanced.get('output_width') or 1080, advanced.get('output_height') or 1920)


def _build_clip_ass_captions(clip, edit_settings: dict, output_size=(1080, 1920)) -> str | None:
    speed = _clip_speed(edit_settings)
    start_offset, end_offset = clip_source_window(clip)

    caption_style = str(edit_settings.get('captions_style') or 'bold_bottom').lower()
    font_size = int(edit_settings.get('captions_font_size') or 48)
    if caption_style == 'minimal_top':
        font_size = max(28, font_size - 8)
    elif caption_style == 'karaoke':
        font_size = max(40, font_size)

    margin_v = int(edit_settings.get('captions_position_v') or 80)
    primary_color = _ass_color(edit_settings.get('captions_color') or '#FFFFFF')
    bg_color = _ass_color(edit_settings.get('captions_bg_color') or '#000000')
    bold = 1 if caption_style != 'minimal_top' else 0
    outline = 2 if caption_style != 'minimal_top' else 1
    shadow = 1 if caption_style != 'minimal_top' else 0
    alignment = 2 if caption_style != 'minimal_top' else 8

    style_line = (
        'Style: Default,Arial,'
        f'{font_size},'
        f'{primary_color},&H00000000,{bg_color},&H64000000,'
        f'{bold},0,0,0,100,100,0,0,1,{outline},{shadow},{alignment},40,40,{margin_v},1'
    )

    lines = [
        '[Script Info]',
        'ScriptType: v4.00+',
        f'PlayResX: {int(output_size[0])}',
        f'PlayResY: {int(output_size[1])}',
        '[V4+ Styles]',
        'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
        style_line,
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ]

    clip_lines = []
    for text, local_start, local_end in clip_caption_cues(clip, speed):
        # libass dessine les emojis en contour noir et blanc : on les retire des sous-titres.
        text = strip_emoji(text).replace('{', '(').replace('}', ')')
        if not text:
            continue
        clip_lines.append(
            'Dialogue: 0,'
            f'{_format_ass_timestamp(local_start)},'
            f'{_format_ass_timestamp(local_end)},'
            f'Default,,0,0,0,,{text}'
        )

    # Vidéo entière sans transcription : pas de sous-titre inventé (le titre est déjà affiché).
    if not clip_lines and not (clip.metadata or {}).get('whole_video'):
        fallback_text = (
            edit_settings.get('caption_text')
            or getattr(getattr(clip, 'moment', None), 'transcript_excerpt', '')
            or clip.ai_title
            or ''
        ).strip()
        fallback_text = strip_emoji(fallback_text).replace('{', '(').replace('}', ')')
        if fallback_text:
            clip_length = max(1.0, end_offset - start_offset)
            clip_lines.append(
                'Dialogue: 0,0:00:00.00,'
                f'{_format_ass_timestamp(clip_length)},'
                f"Default,,0,0,0,,{fallback_text.replace(chr(10), r'\\N')}"
            )

    if not clip_lines:
        return None

    ass_dir = Path(tempfile.gettempdir()) / 'clipfarm'
    ass_dir.mkdir(exist_ok=True)
    ass_path = ass_dir / f'clip_{clip.pk}_captions.ass'
    ass_path.write_text('\n'.join(lines + clip_lines), encoding='utf-8')
    return str(ass_path)


@shared_task(bind=True)
def analyze_moments_task(self, video_pk, window_size=5, top_k=5):
    try:
        video = Video.objects.get(pk=video_pk)
    except Video.DoesNotExist:
        return {'error': 'Video not found'}

    logger.info('[Pipeline] Step 3/5 — Analysis started for video %s', video_pk)
    video.status = 'processing'
    video.updated_at = timezone.now()
    video.save()

    global spacy
    if spacy is None:
        try:
            import spacy as _spacy
            spacy = _spacy
        except Exception as exc:
            logger.exception('spaCy import failed for video %s', video_pk)
            video.status = 'error'
            video.metadata = video.metadata or {}
            video.metadata['analyze_error'] = f'spaCy import failed: {exc}'
            video.updated_at = timezone.now()
            video.save(update_fields=['status', 'metadata', 'updated_at'])
            return {'error': 'spaCy import failed'}

    # load language model
    lang = (video.language or '').lower()
    model_name = 'fr_core_news_sm' if lang == 'fr' else 'en_core_web_sm'

    try:
        nlp = spacy.load(model_name)
    except Exception as e:
        logger.exception('Failed to load spaCy model %s', model_name)
        video.status = 'error'
        video.metadata = video.metadata or {}
        video.metadata['analyze_error'] = f'spaCy model {model_name}: {e}'
        video.save(update_fields=['status', 'metadata', 'updated_at'])
        return retry_or_fail(self, e, {'step': 'analyze'})

    segments = list(Segment.objects.filter(video=video).order_by('start'))
    if not segments:
        video.metadata = video.metadata or {}
        video.metadata['analyze_error'] = 'no segments to analyze'
        video.save()
        return {'error': 'no segments found'}

    # sliding window over segments
    windows = []
    limit = max(1, len(segments) - window_size + 1)
    for i in range(0, limit):
        if check_cancel_requested(video, 'analyze'):
            return {'status': 'cancelled'}
        window_segs = segments[i:i + window_size]
        text = ' '.join(s.text for s in window_segs)
        doc = nlp(text)
        ents = len(list(doc.ents))
        noun_chunks = len(list(doc.noun_chunks))
        score = ents + 0.5 * noun_chunks
        start_time = float(window_segs[0].start)
        end_time = float(window_segs[-1].end)
        excerpt = (text[:300] + '...') if len(text) > 300 else text
        windows.append({'start': start_time, 'end': end_time, 'score': float(score), 'excerpt': excerpt, 'i': i})

    windows_sorted = sorted(windows, key=lambda w: w['score'], reverse=True)
    selected = []
    for w in windows_sorted:
        overlap = False
        for s in selected:
            if not (w['end'] <= s['start'] or w['start'] >= s['end']):
                overlap = True
                break
        if not overlap:
            selected.append(w)
        if len(selected) >= top_k:
            break

    with transaction.atomic():
        # Les moments saisis à la main sont conservés : seuls les automatiques sont recalculés.
        Moment.objects.filter(video=video).exclude(source='manual').delete()
        for rank, w in enumerate(sorted(selected, key=lambda x: x['start']), start=1):
            Moment.objects.create(
                video=video,
                rank=rank,
                score=w['score'],
                start_time=w['start'],
                end_time=w['end'],
                transcript_excerpt=w['excerpt'],
            )

        Moment.renumber(video)

    video.metadata = video.metadata or {}
    video.metadata['analyzed'] = True
    video.updated_at = timezone.now()
    video.save()

    logger.info('[Pipeline] Step 3/5 — Analysis finished for video %s (%s moments)', video_pk, len(selected))
    return {'status': 'analyzed', 'moments': len(selected)}


@shared_task(bind=True)
def cut_clips_task(self, video_pk, max_clips=5, clip_duration=30, speed=1.0):
    try:
        video = Video.objects.get(pk=video_pk)
    except Video.DoesNotExist:
        return {'error': 'Video not found'}

    _speed = max(0.5, float(speed))
    cut_duration = float(clip_duration) * _speed
    logger.info('[Pipeline] Step 4/5 — Cut started for video %s (target %ss final, cut %ss at speed %s)', video_pk, clip_duration, cut_duration, _speed)
    video.status = 'processing'
    video.updated_at = timezone.now()
    video.save()

    if not video.downloads_path:
        video.metadata = video.metadata or {}
        video.metadata['cut_error'] = 'no downloads_path'
        video.save()
        return {'error': 'no downloads_path'}

    dest_dir = Path(video.downloads_path)
    media_files = list(dest_dir.glob('*.mp4')) + list(dest_dir.glob('*.mkv')) + list(dest_dir.glob('*.webm'))
    if not media_files:
        video.metadata = video.metadata or {}
        video.metadata['cut_error'] = 'no media file found'
        video.save()
        return {'error': 'no media file found'}

    source_file = str(media_files[0])
    clips_root = storage.cuts_dir(video)
    clips_root.mkdir(parents=True, exist_ok=True)

    chosen = list(Moment.objects.filter(video=video, selected=True).order_by('rank'))
    if chosen:
        # Moments choisis à la main : on découpe ceux qui n'ont pas encore de clip,
        # sans dupliquer les clips existants (les découpes en échec sont refaites).
        Clip.objects.filter(video=video, moment__in=chosen, status='error').delete()
        already_cut = set(Clip.objects.filter(video=video, moment__in=chosen).values_list('moment_id', flat=True))
        moments = [m for m in chosen if m.pk not in already_cut]
        max_clips = len(moments)
        logger.info('Cut uses %s selected moments (%s already cut)', len(chosen), len(already_cut))
    else:
        moments = list(Moment.objects.filter(video=video).order_by('rank')[:int(max_clips)])
        if not moments:
            video.metadata = video.metadata or {}
            video.metadata['cut_error'] = 'no moments to cut'
            video.save()
            return {'error': 'no moments found'}

    results = []
    for m in moments:
        if check_cancel_requested(video, 'cut'):
            return {'status': 'cancelled', 'count': len(results)}
        clip = Clip.objects.create(video=video, moment=m, status='processing')
        out_path = clips_root / f'clip_{m.pk}.mp4'
        moment_length = max(1.0, float(m.end_time - m.start_time))
        if m.source == 'manual':
            # Moment saisi à la main : on découpe exactement ses bornes.
            start = max(0.0, float(m.start_time))
            duration = moment_length
        else:
            target_duration = cut_duration if cut_duration > 0 else moment_length
            midpoint = float(m.start_time) + moment_length / 2
            half = target_duration / 2
            start = max(0.0, midpoint - half)
            duration = target_duration
        try:
            logger.info('Cutting clip for moment %s: start=%.2fs raw_duration=%.2fs (speed=%s -> final=%.2fs)', m.pk, start, duration, _speed, float(clip_duration))
            (ffmpeg
             .input(source_file, ss=start)
             .output(str(out_path), t=duration, vcodec='libx264', acodec='aac',
                     preset=CUT_PRESET, crf=CUT_CRF, movflags='+faststart')
             .overwrite_output()
             .run(cmd=resolve_ffmpeg_binary(), quiet=True)
             )

            clip.file_path = str(out_path)
            clip.status = 'cut'  # A5-06 : « done » laissait croire que le clip était rendu
            if m.source == 'manual' or float(clip_duration) <= 0:
                final_duration = duration / _speed if _speed > 0 else duration
            else:
                final_duration = float(clip_duration)
            clip.metadata = {
                'duration': final_duration,
                'score': m.score,
                'start_offset': float(start),
                'cut_duration': float(duration),
                'source_file': source_file,
                'source_start': float(m.start_time),
                'source_end': float(m.end_time),
            }
            clip.save()
            results.append({'clip_id': clip.pk, 'path': clip.file_path})
        except Exception as e:
            logger.exception('Failed to cut clip for moment %s', m.pk)
            clip.status = 'error'
            clip.metadata = {'error': str(e)}
            clip.save()

    video.metadata = video.metadata or {}
    video.metadata['clips_created'] = len(results)
    video.metadata['clips_requested'] = int(max_clips)
    video.metadata['clip_duration_seconds'] = float(clip_duration)
    video.metadata['clip_speed'] = _speed
    video.status = 'done'
    video.updated_at = timezone.now()
    video.save()

    logger.info('[Pipeline] Step 4/5 — Cut finished for video %s (%s clips, raw duration %.2fs, speed %s)', video_pk, len(results), cut_duration, _speed)
    return {'status': 'clips_created', 'count': len(results)}


def _restore_after_cancel(clip):
    """Rendu arrêté : le clip redevient « rendu » s'il a un rendu valide, sinon « découpé »."""
    from .rendered_paths import is_rendered_file
    clip.refresh_from_db(fields=['file_path'])
    rendered = bool(clip.file_path) and is_rendered_file(clip.file_path) and Path(clip.file_path).exists()
    clip.status = 'rendered' if rendered else 'cut'
    clip.save(update_fields=['status'])


@shared_task(bind=True)
def render_vertical_task(self, clip_pk, mode='blur', speed=1.0, music_path=None, music_volume=0.5, clip_edit_id=None, delete_source=True, queued_at=None):
    """Render clip with optional ClipEdit settings applied.
    
    Args:
        clip_pk: Primary key of the Clip to render
        mode: Background mode ('blur', 'bars') - can be overridden by ClipEdit
        speed: Playback speed - can be overridden by ClipEdit
        music_path: Path to music file - can be overridden by ClipEdit
        music_volume: Music volume (0-1) - can be overridden by ClipEdit
        clip_edit_id: If provided, fetch ClipEdit settings and apply them
        queued_at: heure de lancement (time.time()) ; un arrêt demandé après l'annule
    """
    from .render_control import RenderCancelled, is_cancelled, run_cancellable
    try:
        clip = Clip.objects.get(pk=clip_pk)
    except Clip.DoesNotExist:
        return {'error': 'Clip not found'}
    if queued_at and is_cancelled(queued_at):
        # Arrêté pendant qu'il attendait son tour : le clip a déjà retrouvé son état.
        logger.info('[Pipeline] Step 5/5 — Vertical render cancelled for clip %s (avant démarrage)', clip_pk)
        return {'status': 'cancelled'}
    queued_at = queued_at or time.time()
    
    # Load ClipEdit settings if provided
    clip_edit = None
    edit_settings = None
    if clip_edit_id:
        try:
            from .models import ClipEdit
            clip_edit = ClipEdit.objects.get(pk=clip_edit_id)
            edit_settings = clip_edit.to_dict()
            clip_metadata = clip.metadata or {}
            caption_source = getattr(getattr(clip, 'moment', None), 'transcript_excerpt', '') or clip.ai_title or clip_metadata.get('caption_text', '')
            if clip_metadata.get('whole_video'):
                # Vidéo entière : sous-titres = transcription seulement, jamais le titre répété en bas.
                caption_source = clip_metadata.get('caption_text', '')
            edit_settings['caption_text'] = caption_source
            edit_settings['fontfile'] = r'C:\Windows\Fonts\arial.ttf'
            captions_file = None
            if clip_edit.captions_enabled:
                captions_file = _build_clip_ass_captions(clip, edit_settings, _clip_output_size(clip, clip_edit))
            else:
                edit_settings['caption_text'] = ''
            if captions_file:
                edit_settings['captions_file'] = captions_file
            edit_settings.pop('extras', None)
            # Override parameters with ClipEdit settings if enabled
            if clip_edit.speed_enabled:
                speed = clip_edit.speed_factor
            if clip_edit.music_enabled and clip_edit.music_path:
                music_path = clip_edit.music_path
                music_volume = clip_edit.music_volume
            # Éditeur avancé : format, cadrage, musique, images/emojis/textes, effets.
            from .clip_assets import render_settings
            advanced, extra_music, extra_volume = render_settings(clip_edit.extras)
            edit_settings.update(advanced)
            if advanced.get('fit'):
                mode = advanced['fit']
            if extra_music:
                music_path, music_volume = extra_music, extra_volume

            clip.metadata = clip_metadata
            clip.metadata['clip_edit'] = edit_settings
            clip.save(update_fields=['metadata'])
        except Exception as e:
            logger.warning('Failed to load ClipEdit %s: %s', clip_edit_id, e)
    
    clip.status = 'rendering'
    clip.save()
    if is_cancelled(queued_at):
        _restore_after_cancel(clip)
        logger.info('[Pipeline] Step 5/5 — Vertical render cancelled for clip %s (avant démarrage)', clip_pk)
        return {'status': 'cancelled'}

    if not clip.file_path:
        clip.status = 'error'
        clip.metadata = clip.metadata or {}
        clip.metadata['render_error'] = 'no file_path'
        clip.save()
        return {'error': 'no file_path'}

    src = Path(clip.file_path)

    # Rendu en une passe depuis la vidéo d'origine quand on connaît la fenêtre
    # découpée : une seule génération d'encodage, et la ré-édition reste possible
    # même après suppression du fichier intermédiaire.
    clip_meta = clip.metadata or {}
    origin = None
    if clip_meta.get('start_offset') is not None and clip_meta.get('cut_duration'):
        candidate = clip_meta.get('source_file')
        candidate = Path(candidate) if candidate else find_media_file(clip.video.downloads_path)
        if candidate and Path(candidate).exists():
            origin = Path(candidate)

    if origin is None and not src.exists():
        clip.status = 'error'
        clip.metadata = clip.metadata or {}
        clip.metadata['render_error'] = 'source missing'
        clip.save()
        return {'error': 'source missing'}

    # Rendus rangés selon l'arborescence des dossiers de vidéos (un dossier par groupe).
    from .rendered_paths import cleanup_empty_dirs, is_rendered_file, rendered_path
    previous_render = Path(clip.file_path) if clip.file_path and is_rendered_file(clip.file_path) else None
    out_path = rendered_path(clip)
    out_dir = out_path.parent
    out_dir.mkdir(parents=True, exist_ok=True)

    # Déjà rendu et aucun nouveau réglage à appliquer : rien à refaire.
    if src.parent == out_dir and not clip_edit_id and src.exists():
        logger.info('[Pipeline] Step 5/5 — Clip %s already rendered at %s, skipping re-encode', clip_pk, src)
        clip.status = 'rendered'
        if not clip.rendered_at:
            clip.rendered_at = timezone.now()
        clip.save()
        return {'status': 'rendered', 'path': str(src)}

    tmp_path = None
    runner = lambda cmd, **kw: run_cancellable(cmd, queued_at, **kw)
    try:
        logger.info('[Pipeline] Step 5/5 — Vertical render started for clip %s (mode=%s, speed=%s, clip_edit_id=%s)', clip_pk, mode, speed, clip_edit_id)

        if VERTICAL_EDITOR_AVAILABLE and render_vertical_clip is not None:
            tmp_path = out_path.with_name(f'{out_path.stem}.partial.mp4')
            clip_start = float(clip_meta['start_offset']) if origin else None
            clip_duration = float(clip_meta['cut_duration']) if origin else None
            if (edit_settings or {}).get('remove_music') and media_has_audio(origin or src):
                from .vocal_isolation import isolate_vocals
                voice = isolate_vocals(origin or src, clip_start, clip_duration, runner=runner)
                edit_settings = {**edit_settings, 'voice_track': str(voice)}
            render_vertical_clip(
                input_video=origin or src,
                output_video=tmp_path,
                start=clip_start,
                duration=clip_duration,
                ffmpeg_binary=resolve_ffmpeg_binary(),
                background_mode=mode,
                speed=float(speed),
                music_path=music_path,
                music_volume=float(music_volume),
                edit_settings=edit_settings,
                runner=runner,
            )
            # Écriture atomique : jamais de fichier final à moitié écrit, et on
            # peut re-rendre un clip dont la source est son propre rendu.
            os.replace(tmp_path, out_path)
        elif (edit_settings or {}).get('remove_music'):
            raise RuntimeError('Suppression de la musique indisponible : moteur de rendu (MODULE3) absent.')
        else:
            # Fallback built-in ffmpeg command (same logic as MODULE3)
            TARGET_WIDTH = 1080
            TARGET_HEIGHT = 1920
            TARGET_FPS = 30

            _speed = max(0.5, min(float(speed), 2.0))
            _music_volume = max(0.0, min(float(music_volume), 1.0))

            fg = (
                f"[0:v]fps={TARGET_FPS},"
                f"setpts=PTS/{_speed:.5f},"
                f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=decrease,"
                "setsar=1"
            )

            # Apply mirror settings from ClipEdit if available
            if clip_edit and clip_edit.mirror_enabled:
                if clip_edit.mirror_direction == 'vertical':
                    fg += ',vflip'
                elif clip_edit.mirror_direction == 'horizontal':
                    fg += ',hflip'
            
            fg += '[v0]'

            if mode == 'bars':
                bg = f"[v0]pad={TARGET_WIDTH}:{TARGET_HEIGHT}:(ow-iw)/2:(oh-ih)/2:black[vout]"
            else:
                bg = (
                    f"[0:v]fps={TARGET_FPS},"
                    f"setpts=PTS/{_speed:.5f},"
                    f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=increase,"
                    f"crop={TARGET_WIDTH}:{TARGET_HEIGHT},"
                    f"gblur=sigma=28[bg];"
                    "[bg][v0]overlay=(W-w)/2:(H-h)/2[vout]"
                )

            base_audio = f"[0:a]atempo={_speed:.5f}[a0]"

            _music_enabled = bool(music_path) and Path(music_path).exists()
            if _music_enabled:
                music_audio = f"[1:a]aloop=loop=-1:size=2147483647,volume={_music_volume:.3f}[a1]"
                mix = "[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]"
                filter_complex = ";".join([fg, bg, base_audio, music_audio, mix])
                cmd = [resolve_ffmpeg_binary(), "-y", "-i", str(src), "-stream_loop", "-1", "-i", str(music_path)]
            else:
                filter_complex = ";".join([fg, bg, base_audio, "[a0]anull[aout]"])
                cmd = [resolve_ffmpeg_binary(), "-y", "-i", str(src)]

            cmd += [
                "-filter_complex", filter_complex,
                "-map", "[vout]",
                "-map", "[aout]",
                "-c:v", "libx264",
                "-preset", "medium",
                "-crf", "20",
                "-c:a", "aac",
                "-movflags", "+faststart",
                str(out_path),
            ]

            runner(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
            tmp_path = None

        if not out_path.exists():
            raise RuntimeError("ffmpeg completed but output file is missing")

        clip.file_path = str(out_path)
        clip.status = 'rendered'
        clip.rendered_at = timezone.now()
        clip.save()

        # Ancien rendu rangé ailleurs (ancienne convention, dossier changé) : on le retire.
        try:
            if previous_render and previous_render.resolve() != out_path.resolve():
                from .media_refs import media_moved
                media_moved(previous_render, out_path)  # les montages suivent le nouveau fichier
                if previous_render.exists():
                    previous_render.unlink()
                    cleanup_empty_dirs(previous_render.parent)
        except Exception:
            logger.warning('Ancien rendu non supprimé : %s', previous_render)

        # delete source clip to save space only if requested and it is not inside the rendered output dir
        try:
            from .media_refs import montages_using
            if delete_source and src.exists() and src.parent != out_dir and src != out_path and not montages_using(src):
                src.unlink()
        except Exception:
            pass

        logger.info('[Pipeline] Step 5/5 — Vertical render finished for clip %s -> %s', clip_pk, out_path)
        return {'status': 'rendered', 'path': str(out_path)}

    except RenderCancelled:
        partial = tmp_path or out_path
        try:
            if partial and Path(partial).exists() and (tmp_path or Path(partial) != src):
                Path(partial).unlink()
        except OSError:
            logger.warning('Fichier partiel non supprimé : %s', partial)
        _restore_after_cancel(clip)
        logger.info('[Pipeline] Step 5/5 — Vertical render cancelled for clip %s', clip_pk)
        return {'status': 'cancelled'}

    except Exception as e:
        logger.error('[Pipeline] Step 5/5 — Vertical render failed for clip %s: %s', clip_pk, e)
        clip.status = 'error'
        clip.metadata = clip.metadata or {}
        clip.metadata['render_exception'] = str(e)
        clip.save()
        return retry_or_fail(self, e, {'step': 'render'})


@shared_task(bind=True)
def generate_metadata_task(self, clip_pk):
    try:
        clip = Clip.objects.get(pk=clip_pk)
    except Clip.DoesNotExist:
        return {'error': 'Clip not found'}

    # Le statut du clip (cut / rendered) n'est plus modifié par la génération
    # des métadonnées : il reflète uniquement l'état du fichier vidéo.

    # build prompt from clip transcript_excerpt or parent moment
    text_source = clip.moment.transcript_excerpt if clip.moment and clip.moment.transcript_excerpt else ''
    if not text_source:
        # fallback to video transcript path
        tp = clip.video.metadata.get('transcript_path') if clip.video.metadata else None
        if tp:
            try:
                with open(Path(tp) / 'transcript.txt', 'r', encoding='utf-8') as f:
                    text_source = f.read()[:2000]
            except Exception:
                text_source = ''

    if not text_source:
        clip.metadata = clip.metadata or {}
        clip.metadata['ai_error'] = 'no transcript available'
        clip.save()
        return {'error': 'no transcript available'}

    # prepare prompt
    lang = (clip.video.language or '').lower()
    instruction = 'Réponds uniquement par un JSON avec les clés title, description, hashtags.' if lang == 'fr' else 'Respond only with a JSON object with keys title, description, hashtags.'
    prompt = f"{instruction}\n\nTexte du moment:\n{text_source}\n\nRetour:" 

    if not ANTHROPIC_AVAILABLE or not os.environ.get('ANTHROPIC_API_KEY') or os.environ.get('ANTHROPIC_API_KEY', '').startswith('sk-ant-...'):
        fallback = build_fallback_metadata(text_source, clip.video.language)
        clip.ai_title = fallback['title']
        clip.ai_description = fallback['description']
        clip.ai_hashtags = fallback['hashtags']
        clip.metadata = clip.metadata or {}
        clip.metadata['ai_fallback'] = 'local'
        clip.save()
        _rename_render(clip)
        return {'status': 'metadata_generated', 'mode': 'fallback'}

    try:
        client = anthropic.Client(api_key=os.environ.get('ANTHROPIC_API_KEY'))
        # try common method name, be permissive on returned field
        try:
            resp = client.completions.create(model='claude-2', prompt=prompt, max_tokens_to_sample=300)
            completion = getattr(resp, 'completion', None) or resp.get('completion') if isinstance(resp, dict) else None
        except Exception:
            resp = client.create_completion(model='claude-2', prompt=prompt, max_tokens_to_sample=300)
            completion = getattr(resp, 'completion', None) or resp.get('completion') if isinstance(resp, dict) else None

        if not completion:
            # try alternative fields
            completion = str(resp)

        # attempt to extract JSON from completion
        import re
        m = re.search(r'\{.*\}', completion, flags=re.S)
        if not m:
            raise ValueError('no JSON in completion')
        json_text = m.group(0)
        data = json.loads(json_text)

        clip.ai_title = data.get('title', '')
        clip.ai_description = data.get('description', '')
        clip.ai_hashtags = data.get('hashtags', [])
        clip.save()
        _rename_render(clip)
        return {'status': 'metadata_generated'}

    except Exception as e:
        logger.exception('generate_metadata failed for clip %s', clip_pk)
        fallback = build_fallback_metadata(text_source, clip.video.language)
        clip.ai_title = fallback['title']
        clip.ai_description = fallback['description']
        clip.ai_hashtags = fallback['hashtags']
        clip.metadata = clip.metadata or {}
        clip.metadata['ai_exception'] = str(e)
        clip.metadata['ai_fallback'] = 'exception'
        clip.save()
        _rename_render(clip)
        return {'status': 'metadata_generated', 'mode': 'fallback'}


def _rename_render(clip):
    """Le rendu porte le titre du clip : nouveau titre, nouveau nom de fichier."""
    from .rendered_paths import relocate_rendered
    try:
        relocate_rendered([clip])
    except OSError:
        logger.warning('Rendu du clip %s non renommé (fichier ouvert ?)', clip.pk)


@shared_task(bind=True)
def schedule_render_and_metadata(self, video_pk, render_mode='blur', speed=1.0, music_path=None, music_volume=0.5):
    try:
        clips = list(Clip.objects.filter(video__pk=video_pk))
        if not clips:
            return {'error': 'no clips found'}

        queued_at = time.time()  # un même lancement : « Arrêter les rendus » les annule tous
        if not broker_is_available():
            video = Video.objects.get(pk=video_pk)
            for c in clips:
                if check_cancel_requested(video, 'render'):
                    return {'status': 'cancelled'}
                render_vertical_task.apply(args=(c.pk, render_mode, speed, music_path, music_volume), kwargs={'queued_at': queued_at})
                if check_cancel_requested(video, 'metadata'):
                    return {'status': 'cancelled'}
                generate_metadata_task.apply(args=(c.pk,))
            video.status = 'done'
            video.progress_percentage = 100
            video.metadata = video.metadata or {}
            video.metadata['current_step'] = 'render'
            video.metadata['current_message'] = 'Rendu et metadata terminés'
            video.save(update_fields=['status', 'progress_percentage', 'metadata', 'updated_at'])
            return {'status': 'completed', 'clips': len(clips), 'mode': 'inline'}

        jobs = []
        for c in clips:
            jobs.append(chain(render_vertical_task.si(c.pk, mode=render_mode, speed=speed, music_path=music_path, music_volume=music_volume, queued_at=queued_at), generate_metadata_task.si(c.pk)))

        job_group = group(j for j in jobs)
        job_group.apply_async()
        return {'status': 'dispatched', 'clips': len(clips)}

    except Exception as e:
        logger.exception('schedule_render_and_metadata failed')
        raise self.retry(exc=e, countdown=60, max_retries=3)


@shared_task(bind=True)
def full_pipeline_task(self, video_pk, options=None):
    options = options or {}
    try:
        video = Video.objects.get(pk=video_pk)
    except Video.DoesNotExist:
        return {'error': 'Video not found'}

    video.status = 'processing'
    video.updated_at = timezone.now()
    video.save()

    has_segments = Segment.objects.filter(video=video).exists()
    if options.get('transcription_mode') == 'import' and not has_segments:
        message = TRANSCRIPT_IMPORT_REQUIRED_MESSAGE
        video.status = 'error'
        video.metadata = video.metadata or {}
        video.metadata['transcribe_error'] = message
        video.save(update_fields=['status', 'metadata', 'updated_at'])
        return {'error': message, 'step': 'transcribe'}

    if not broker_is_available():
        steps = [] if already_downloaded(video) else [(download_video_task, (video_pk,))]
        if not has_segments:
            steps.append((transcribe_video_task, (video_pk, transcription_engine(options))))
        steps += [
            (analyze_moments_task, (video_pk, options.get('window_size', 5), options.get('top_k', 5))),
            (cut_clips_task, (video_pk, options.get('clip_count', 5), options.get('clip_duration', 30), options.get('speed', 1.0))),
            (schedule_render_and_metadata, (video_pk, options.get('render_mode', 'blur'), options.get('speed', 1.0), options.get('music_path'), options.get('music_volume', 0.5))),
        ]
        for task, args in steps:
            if check_cancel_requested(video, 'pipeline'):
                return {'status': 'cancelled'}
            result = task.apply(args=args).result
            if isinstance(result, dict) and result.get('error'):
                return result
        video.status = 'done'
        video.progress_percentage = 100
        video.metadata = video.metadata or {}
        video.metadata['current_step'] = 'pipeline'
        video.metadata['current_message'] = 'Pipeline terminé'
        video.save(update_fields=['status', 'progress_percentage', 'metadata', 'updated_at'])
        return {'status': 'completed', 'mode': 'inline'}

    # build chain: download -> transcribe -> analyze -> cut -> schedule render+metadata
    ch = chain(
        download_video_task.s(video_pk),
        transcribe_video_task.si(video_pk, transcription_engine(options)),
        analyze_moments_task.si(video_pk, options.get('window_size', 5), options.get('top_k', 5)),
        cut_clips_task.si(video_pk, options.get('clip_count', 5), options.get('clip_duration', 30), options.get('speed', 1.0)),
        schedule_render_and_metadata.si(video_pk, options.get('render_mode', 'blur'), options.get('speed', 1.0), options.get('music_path'), options.get('music_volume', 0.5)),
    )

    res = ch.apply_async()
    return {'status': 'started', 'task_id': res.id}


# Tâche d'envoi YouTube : définie dans youtube_publish.py, importée ici pour que Celery la découvre.
from .youtube_publish import youtube_upload_batch_task  # noqa: E402,F401
