"""Suppression des vidéos et des clips, avec leurs fichiers.

- delete_clip_file : le clip et son rendu, la vidéo d'origine est gardée ;
- delete_video_files : la vidéo, ses clips et tous leurs fichiers ;
- delete_from_disk / delete_many : le clip « à la racine », vidéo d'origine comprise si elle ne sert qu'à lui.

Un fichier utilisé dans un montage n'est jamais effacé : MediaInUse, avant toute suppression.
"""
import logging
import shutil
import time
from pathlib import Path

from django.db.models import Q

from . import storage
from .media_refs import montages_using
from .models import Video
from .rendered_paths import cleanup_empty_dirs

logger = logging.getLogger(__name__)


class MediaInUse(Exception):
    """Suppression refusée : le fichier sert dans un montage."""

    def __init__(self, montages):
        self.montages = montages
        names = ', '.join(f'« {name} »' for name in montages)
        super().__init__(f"Utilisé dans {'le montage' if len(montages) == 1 else 'les montages'} {names} : retire-le d'abord du montage.")


def _refuse_if_used(paths):
    montages = montages_using(*paths)
    if montages:
        raise MediaInUse(montages)


def _retry_if_locked(action):
    """Windows refuse de toucher un fichier ouvert (aperçu en lecture) : on insiste 3 s."""
    for attempt in range(10):
        try:
            return action()
        except PermissionError:
            if attempt == 9:
                raise
            time.sleep(0.3)


def _cleanup_empty_parent(path):
    if path.exists() and path.is_dir() and not any(path.iterdir()):
        path.rmdir()


def _video_targets(video):
    """(fichiers des clips, dossier source, transcription, rendus) à effacer avec la vidéo."""
    downloads_path = Path(video.downloads_path) if video.downloads_path else None
    # Clip « vidéo entière » pas encore rendu : son fichier EST la vidéo source. Elle part avec
    # son dossier (plus bas), sauf si une autre fiche s'en sert.
    clip_paths = [
        Path(clip.file_path) for clip in video.clips.exclude(file_path='')
        if (clip.metadata or {}).get('source_file') != clip.file_path
    ]
    transcript_path = None
    if video.metadata and video.metadata.get('transcript_path'):
        transcript_path = Path(video.metadata['transcript_path'])
    rendered_dir = storage.rendered_root() / storage.video_key(video) if video.downloads_path else None
    # A2-26 : dossiers partagés avec une autre fiche de la même vidéo -> on les garde.
    if video.video_id and Video.objects.filter(video_id=video.video_id).exclude(pk=video.pk).exists():
        downloads_path = transcript_path = rendered_dir = None
    return clip_paths, downloads_path, transcript_path, rendered_dir


def _refuse_if_video_used(video):
    clip_paths, *folders = _video_targets(video)
    _refuse_if_used([*clip_paths, *folders])


def delete_video_files(video):
    """Supprime la vidéo, ses clips et leurs fichiers. MediaInUse si un montage s'en sert."""
    _refuse_if_video_used(video)
    clip_paths, downloads_path, transcript_path, rendered_dir = _video_targets(video)
    for clip_path in clip_paths:
        if clip_path.exists():
            clip_path.unlink()
            cleanup_empty_dirs(clip_path.parent)
            _cleanup_empty_parent(clip_path.parent)  # découpes : media/videos/clips/<id>

    if rendered_dir and rendered_dir.exists():
        shutil.rmtree(rendered_dir, ignore_errors=True)
    if transcript_path and transcript_path.exists():
        shutil.rmtree(transcript_path, ignore_errors=True)
    if downloads_path and downloads_path.exists():
        shutil.rmtree(downloads_path, ignore_errors=True)

    video.delete()


def _clip_target(clip):
    """Fichier à effacer avec le clip, ou None."""
    clip_path = Path(clip.file_path) if clip.file_path else None
    # Clip « vidéo entière » pas encore rendu : son fichier EST la vidéo source.
    source_file = (clip.metadata or {}).get('source_file')
    if clip_path and source_file and Path(source_file) == clip_path:
        return None
    return clip_path


def delete_clip_file(clip):
    """Supprime le clip et son fichier. MediaInUse si un montage s'en sert."""
    clip_path = _clip_target(clip)
    _refuse_if_used([clip_path])
    if clip_path and clip_path.exists():
        clip_path.unlink()
        _cleanup_empty_parent(clip_path.parent)
    clip.delete()


def _source_folder(clip):
    """Dossier de la vidéo d'origine si elle ne sert qu'à ce clip, sinon None (on la garde)."""
    video = clip.video
    if not (clip.metadata or {}).get('whole_video') or video.is_playlist or not video.downloads_path:
        return None
    if video.clips.exclude(pk=clip.pk).exists():
        return None
    same = Q(downloads_path=video.downloads_path)
    if video.video_id:
        same |= Q(video_id=video.video_id)
    if Video.objects.filter(same).exclude(pk=video.pk).exists():
        return None
    folder = Path(video.downloads_path).resolve()
    raw_root = storage.raw_root().resolve()
    return folder if raw_root in folder.parents else None


def delete_from_disk(clip) -> bool:
    """Supprime le clip et tout ce qui ne sert qu'à lui. True si la vidéo d'origine est partie aussi.

    PermissionError : fichier ouvert dans un autre programme ; la vidéo et sa fiche sont gardées.
    MediaInUse : utilisé dans un montage ; rien n'est touché.
    """
    from . import vocal_queue
    from .vocal_isolation import cache_path, clip_window

    folder = _source_folder(clip)
    if folder is None:
        _refuse_if_used([_clip_target(clip)])
    else:
        _refuse_if_video_used(clip.video)

    window = clip_window(clip)
    voice = cache_path(*window) if window else None
    if window:
        vocal_queue.stop([window])

    if folder is None:
        _retry_if_locked(lambda: delete_clip_file(clip))
    else:
        # Renommer d'abord : échoue d'un bloc si un fichier est ouvert, jamais de vidéo à moitié effacée.
        trash = folder.with_name(f'_suppr_{folder.name}')
        if folder.exists():
            _retry_if_locked(lambda: folder.rename(trash))
        try:
            _retry_if_locked(lambda: delete_video_files(clip.video))
        except Exception:
            if trash.exists():
                trash.rename(folder)
            raise
        shutil.rmtree(trash, ignore_errors=True)
        if trash.exists():
            logger.warning('Dossier à effacer à la main : %s', trash)
    if voice:
        try:
            voice.unlink(missing_ok=True)
        except OSError:
            pass  # encore en lecture : le nettoyage du cache s'en chargera
    return folder is not None


def delete_each(items, delete) -> dict:
    """delete(item) sur chacun : {done, in_use, montages}. Ceux qu'un montage utilise sont gardés."""
    done, in_use, montages = 0, 0, []
    for item in items:
        try:
            delete(item)
            done += 1
        except MediaInUse as exc:
            in_use += 1
            montages += exc.montages
    return {'done': done, 'in_use': in_use, 'montages': list(dict.fromkeys(montages))}


def delete_many(clips) -> dict:
    """{deleted: [ids], sources, busy, locked, in_use, montages}.

    Un clip en rendu, en envoi, ouvert ailleurs ou utilisé dans un montage est gardé.
    """
    result = {'deleted': [], 'sources': 0, 'busy': 0, 'locked': 0, 'in_use': 0, 'montages': []}
    # Clips découpés d'abord : la vidéo entière de la même source peut alors partir.
    for clip in sorted(clips, key=lambda c: bool((c.metadata or {}).get('whole_video'))):
        pk = clip.pk
        sending = clip.youtube_uploads.filter(status__in=('queued', 'uploading')).exists()
        if clip.status == 'rendering' or sending or clip.video.status in ('downloading', 'processing'):
            result['busy'] += 1
            continue
        try:
            result['sources'] += delete_from_disk(clip)
            result['deleted'].append(pk)
        except MediaInUse as exc:
            result['in_use'] += 1
            result['montages'] = list(dict.fromkeys(result['montages'] + exc.montages))
        except PermissionError as exc:
            logger.warning('Clip %s non supprimé, fichier ouvert : %s', pk, exc)
            result['locked'] += 1
    return result
