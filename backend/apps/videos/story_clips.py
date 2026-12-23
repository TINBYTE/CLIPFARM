"""Stories téléchargées -> vidéos de la bibliothèque, pour les éditer comme des clips.

Une story (media/stories/<jour>/<compte>/<fichier>) devient une fiche Video rangée dans le
dossier STORIES/<compte>, avec son propre dossier media/videos/raw/story_<id>/. Le fichier y est
un lien vers la story (même fichier sur le disque, pas de place en plus) ; si le lien est
impossible, une copie. Supprimer la vidéo ne supprime donc jamais la story elle-même.

Une photo devient une vidéo fixe de PHOTO_SECONDS secondes (l'éditeur de clips ne prend que
des vidéos).
"""
import os
import re
import shutil
import subprocess
from pathlib import Path

from . import storage
from .montage import IMAGE_EXT, probe, resolve_media

PHOTO_SECONDS = 5
_NAME = re.compile(r'^(?P<user>.+)_(?P<date>\d{8})_(?P<time>\d{6})_(?P<id>\d+)$')


def _folder(username):
    from .folders import ensure_folder
    return ensure_folder(['STORIES', username[:120]])[0]


def _link_or_copy(source: Path, target: Path):
    try:
        os.link(source, target)
    except OSError:
        shutil.copy2(source, target)


def _photo_to_video(source: Path, target: Path):
    from .tasks import resolve_ffmpeg_binary
    subprocess.run([
        resolve_ffmpeg_binary(), '-v', 'error', '-y', '-loop', '1', '-framerate', '30', '-t', str(PHOTO_SECONDS),
        '-i', str(source), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-movflags', '+faststart', str(target),
    ], check=True, capture_output=True)


def story_video(rel_path):
    """Video de cette story (créée au premier appel). ValueError si le fichier n'est pas une story."""
    from .models import Video

    path = resolve_media(rel_path)
    stories = storage.stories_root().resolve()
    if path is None or stories not in path.parents:
        raise ValueError('Story introuvable.')
    match = _NAME.match(path.stem)
    username = match['user'] if match else path.parent.name
    key = f"story_{match['id'] if match else re.sub(r'[^A-Za-z0-9_-]', '_', path.stem)[:60]}"
    existing = Video.objects.filter(video_id=key).first()
    if existing:
        return existing
    folder = storage.raw_root() / key
    folder.mkdir(parents=True, exist_ok=True)
    is_photo = path.suffix.lower() in IMAGE_EXT
    target = folder / f'{key}.mp4'  # .mov compris : l'extension sert seulement à le retrouver
    try:
        if not target.exists():
            (_photo_to_video if is_photo else _link_or_copy)(path, target)
        info = probe(target)
    except Exception:
        shutil.rmtree(folder, ignore_errors=True)
        raise
    when = f"{match['date'][6:]}/{match['date'][4:6]} {match['time'][:2]}:{match['time'][2:4]}" if match else ''
    return Video.objects.create(
        source_url=f"https://www.instagram.com/stories/{username}/{match['id'] if match else ''}",
        title=f'Story @{username} {when}'.strip(),
        video_id=key,
        platform='instagram',
        status='downloaded',
        downloads_path=str(folder),
        folder=_folder(username),
        metadata={'duration': info.get('duration'), 'story': {'username': username, 'file': rel_path, 'photo': is_photo}},
    )


def stories_to_clips(paths) -> dict:
    """{clips: [ids dans l'ordre], skipped: [{path, error}]} : un clip « vidéo entière » par story."""
    from .whole_clips import make_whole_clip
    clips, skipped = [], []
    for rel in dict.fromkeys(paths):
        try:
            clip, _ = make_whole_clip(story_video(rel))
            clips.append(clip.pk)
        except Exception as exc:  # une story illisible ne bloque pas les autres
            skipped.append({'path': rel, 'error': str(exc)[:200]})
    return {'clips': clips, 'skipped': skipped}


def converted_paths() -> set:
    """Stories déjà transformées en vidéo (chemins relatifs)."""
    from .models import Video
    return {(m or {}).get('story', {}).get('file') for m in Video.objects.filter(video_id__startswith='story_').values_list('metadata', flat=True)}


def delete_stories(paths) -> dict:
    """Supprime du disque les stories choisies (media/stories/...).

    Une story déjà transformée en clip reste utilisable : sa vidéo est un lien
    physique (ou une copie) du même fichier. Une story utilisée dans un montage
    est gardée, sinon le montage casserait. L'archive gallery-dl empêche qu'elle
    revienne au prochain téléchargement.
    """
    from .deletion import _retry_if_locked
    from .media_refs import montages_using
    root = storage.stories_root().resolve()
    deleted, skipped = [], []
    for rel in paths:
        path = resolve_media(rel)
        try:
            if path is None:
                raise ValueError('Story introuvable.')
            path.relative_to(root)
        except ValueError:
            skipped.append({'path': rel, 'error': 'Story introuvable.'})
            continue
        used = montages_using(path)
        if used:
            skipped.append({'path': rel, 'error': f'utilisée dans le montage « {used[0]} »'})
            continue
        try:
            _retry_if_locked(path.unlink)
        except OSError:
            skipped.append({'path': rel, 'error': 'fichier ouvert dans un autre programme'})
            continue
        deleted.append(rel)
        for folder in (path.parent, path.parent.parent):  # dossiers compte puis jour, s'ils sont vides
            try:
                if folder != root and not any(folder.iterdir()):
                    folder.rmdir()
            except OSError:
                break
    return {'deleted': deleted, 'skipped': skipped}
