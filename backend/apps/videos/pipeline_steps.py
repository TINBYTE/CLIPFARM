"""Étapes du traitement d'une vidéo (télécharger, transcrire, analyser, découper, rendre) et leur état affiché."""
import time

from .models import Clip
from .tasks import (
    TRANSCRIPT_IMPORT_REQUIRED_MESSAGE,
    analyze_moments_task,
    cut_clips_task,
    download_video_or_playlist_task,
    full_pipeline_task,
    generate_metadata_task,
    render_vertical_task,
    transcribe_video_task,
    transcription_engine,
)


STEP_PROGRESS = {
    'download': 15,
    'transcribe': 35,
    'analyze': 55,
    'cut': 75,
    'render': 90,
    'metadata': 98,
    'pipeline': 5,
}


STEP_MESSAGES = {
    'download': 'Téléchargement de la source',
    'transcribe': 'Transcription audio en cours',
    'analyze': 'Analyse des meilleurs moments',
    'cut': 'Découpe des clips',
    'render': 'Rendu vertical des clips',
    'metadata': 'Génération des titres et hashtags',
    'pipeline': 'Préparation du pipeline',
}


ERROR_KEYS = (
    'pipeline_exception', 'download_exception', 'transcribe_error', 'transcribe_exception',
    'clip_generation_error', 'analyze_error', 'cut_error',
)


def _set_video_runtime_state(video, *, step=None, progress=None, status_value=None, message=None):
    video.metadata = video.metadata or {}
    if step is not None:
        video.metadata['current_step'] = step
    if message is not None:
        video.metadata['current_message'] = message
    if progress is not None:
        video.progress_percentage = max(0, min(100, int(progress)))
        video.metadata['current_progress'] = video.progress_percentage
    if status_value is not None:
        video.status = status_value
        if status_value == 'processing':
            # A3-10 : un nouveau lancement efface les erreurs des essais précédents.
            for key in ERROR_KEYS:
                video.metadata.pop(key, None)
            # A2-05 : sans cela, une vidéo arrêtée une fois l'était à chaque relance.
            video.cancel_requested = False
    video.save(update_fields=['metadata', 'progress_percentage', 'status', 'cancel_requested', 'updated_at'])


def _mark_video_cancelled(video, step=None):
    video.metadata = video.metadata or {}
    if step:
        video.metadata['current_step'] = step
    video.metadata['current_message'] = 'Arrêt demandé par l’utilisateur'
    video.status = 'cancelled'
    video.cancel_requested = True
    video.save(update_fields=['metadata', 'status', 'cancel_requested', 'updated_at'])


def _get_pipeline_steps(video):
    steps = []
    if not video.downloads_path:
        steps.append('download')
    if not video.segments.exists():
        steps.append('transcribe')
    if not video.moments.exists():
        steps.append('analyze')
    if not video.clips.exists():
        steps.append('cut')

    clips = list(Clip.objects.filter(video=video))
    if clips and any(not clip.file_path or clip.status not in ['rendered', 'done'] for clip in clips):
        steps.append('render')
    if clips and any(not clip.ai_title for clip in clips):
        steps.append('metadata')

    return steps


def _run_video_step(video, step, options):
    if step == 'download':
        is_playlist = bool(options.get('is_playlist', video.is_playlist))
        return download_video_or_playlist_task.apply(args=(str(video.pk), is_playlist)).result
    if step == 'transcribe':
        if options.get('transcription_mode') == 'import':
            if video.segments.exists():
                return {'status': 'transcribed', 'source': 'import'}
            video.refresh_from_db()
            video.status = 'error'
            video.metadata = video.metadata or {}
            video.metadata['transcribe_error'] = TRANSCRIPT_IMPORT_REQUIRED_MESSAGE
            video.save(update_fields=['status', 'metadata', 'updated_at'])
            return {'error': TRANSCRIPT_IMPORT_REQUIRED_MESSAGE}
        return transcribe_video_task.apply(args=(str(video.pk), transcription_engine(options))).result
    if step == 'analyze':
        return analyze_moments_task.apply(
            args=(str(video.pk), int(options.get('window_size', 5)), int(options.get('top_k', 5)))
        ).result
    if step == 'cut':
        return cut_clips_task.apply(
            args=(str(video.pk), int(options.get('clip_count', 5)), int(options.get('clip_duration', 30)), float(options.get('speed', 1.0)))
        ).result
    if step == 'render':
        result = []
        queued_at = time.time()
        for clip in Clip.objects.filter(video=video).order_by('id'):
            result.append(render_vertical_task.apply(
                args=(
                    clip.pk,
                    options.get('render_mode', 'blur'),
                    float(options.get('speed', 1.0)),
                    options.get('music_path'),
                    float(options.get('music_volume', 0.5)),
                ),
                kwargs={'queued_at': queued_at},
            ).result)
        return {'status': 'rendered', 'clips': len(result), 'results': result}
    if step == 'metadata':
        result = []
        for clip in Clip.objects.filter(video=video).order_by('id'):
            result.append(generate_metadata_task.apply(args=(clip.pk,)).result)
        return {'status': 'metadata_generated', 'clips': len(result), 'results': result}
    if step == 'pipeline':
        return full_pipeline_task.apply(args=(str(video.pk), options)).result
    raise ValueError(f'Unknown step: {step}')
