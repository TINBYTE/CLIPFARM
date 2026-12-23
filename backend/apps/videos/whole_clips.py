"""Clip « vidéo entière » : une vidéo déjà verticale devient un clip, sans analyse ni découpe."""
from .models import Clip
from .tasks import find_media_file


def _source_duration(clip):
    meta = clip.metadata or {}
    video_meta = clip.video.metadata or {}
    for value in (video_meta.get('duration'), meta.get('source_duration')):
        try:
            if value:
                return float(value)
        except (TypeError, ValueError):
            pass
    source = meta.get('source_file') or find_media_file(clip.video.downloads_path)
    if source:
        try:
            from .tasks import probe_media, resolve_ffmpeg_binary
            return float(probe_media(source, resolve_ffmpeg_binary()).get('duration') or 0) or None
        except Exception:
            return None
    return None


def make_whole_clip(video):
    """(clip, créé ?) : le clip « vidéo entière » de cette vidéo. ValueError si impossible."""
    existing = video.clips.filter(metadata__whole_video=True).first()
    if existing:
        return existing, False
    source = find_media_file(video.downloads_path) if video.downloads_path else None
    if not source:
        raise ValueError('Vidéo pas encore téléchargée.')
    try:
        from .tasks import probe_media, resolve_ffmpeg_binary
        info = probe_media(source, resolve_ffmpeg_binary())
    except Exception:
        info = {}
    duration = float(info.get('duration') or (video.metadata or {}).get('duration') or 0)
    if duration <= 0:
        raise ValueError('Durée de la vidéo illisible.')
    width, height = info.get('width'), info.get('height')
    clip = Clip.objects.create(
        video=video,
        file_path=str(source),
        status='cut',
        ai_title=(video.title or '')[:256],
        metadata={
            'whole_video': True,
            'start_offset': 0.0,
            'cut_duration': round(duration, 3),
            'duration': round(duration, 3),
            'source_file': str(source),
            'source_duration': duration,
            'source_width': width,
            'source_height': height,
            'vertical': bool(width and height and height > width),
        },
    )
    return clip, True
