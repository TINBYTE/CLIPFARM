"""Emplacement des clips rendus : il suit l'arborescence des dossiers de vidéos.

    media/videos/rendered/<dossier>/<sous-dossier>/<titre du clip>.mp4
    (sans titre : <video_id>.mp4 pour la vidéo entière, <video_id>_clip03.mp4 pour un clip découpé)

Le fichier porte le titre du clip (YouTube en fait le titre par défaut) ; changer le
titre renomme le rendu (relocate_rendered).

Tous les rendus d'un même dossier sont donc rangés ensemble. Une vidéo hors dossier
garde un dossier à son nom : media/videos/rendered/<video_id>/.
Déplacer une vidéo ou renommer un dossier déplace ses rendus (relocate_rendered).
"""
import re
import unicodedata
from pathlib import Path

from django.conf import settings

_BAD_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


def rendered_root() -> Path:
    return Path(settings.MEDIA_ROOT) / 'videos' / 'rendered'


def _safe(part: str) -> str:
    part = _BAD_CHARS.sub('-', str(part or '')).strip().rstrip('. ')
    return part[:80] or 'sans-nom'


def _video_key(video) -> str:
    return _safe(video.video_id or str(video.pk))


def rendered_dir(video) -> Path:
    folder = getattr(video, 'folder', None)
    if folder is None:
        return rendered_root() / _video_key(video)
    return rendered_root().joinpath(*[_safe(p) for p in folder.path.split('/')])


_TITLE_BAD_CHARS = re.compile(r'[<>"/\\|?*\x00-\x1f]+')


def title_stem(title: str) -> str:
    """Titre du clip utilisable comme nom de fichier Windows (vide si rien d'utilisable)."""
    # Caractères invisibles (isolats bidi U+2066-2069, ZWJ…) : illisibles dans un nom de fichier.
    title = ''.join(c for c in str(title or '') if unicodedata.category(c) != 'Cf').replace(':', ' -')
    title = ' '.join(_TITLE_BAD_CHARS.sub(' ', title).split()).rstrip('. ')
    return title[:100].rstrip('. ')


def rendered_path(clip) -> Path:
    """Chemin cible du rendu de ce clip : son titre, suffixé « (2) », « (3) »… en cas de doublon."""
    from .models import Clip

    video = clip.video
    meta = clip.metadata or {}
    folder_dir = rendered_dir(video)
    base = title_stem(clip.ai_title)
    if not base:
        base = _video_key(video)
        if not meta.get('whole_video'):
            rank = getattr(getattr(clip, 'moment', None), 'rank', None)
            base = f'{base}_clip{int(rank):02d}' if rank else f'{base}_c{clip.pk}'
            if video.folder is None:
                base = f'clip{int(rank):02d}' if rank else f'c{clip.pk}'
    current = str(Path(clip.file_path).resolve()).lower() if clip.file_path else ''
    others = Clip.objects.exclude(pk=clip.pk)
    n = 1
    while True:
        target = folder_dir / (f'{base}.mp4' if n == 1 else f'{base} ({n}).mp4')
        mine = current and str(target.resolve()).lower() == current
        taken = not mine and (others.filter(file_path__iexact=str(target)).exists() or target.exists())
        if not taken:
            return target
        n += 1


def is_rendered_file(path) -> bool:
    try:
        Path(path).resolve().relative_to(rendered_root().resolve())
        return True
    except (ValueError, OSError):
        return False


def cleanup_empty_dirs(directory: Path) -> None:
    """Supprime les dossiers de rendu devenus vides (sans remonter au-dessus de rendered/)."""
    root = rendered_root().resolve()
    current = Path(directory)
    while True:
        try:
            resolved = current.resolve()
        except OSError:
            return
        if resolved == root or root not in resolved.parents:
            return
        try:
            current.rmdir()
        except OSError:
            return
        current = current.parent


def relocate_rendered(clips) -> int:
    """Range les fichiers rendus de ces clips à leur emplacement attendu. Renvoie le nombre déplacé."""
    moved = 0
    for clip in clips:
        if clip.status == 'rendering' or not clip.file_path or not is_rendered_file(clip.file_path):
            continue
        current = Path(clip.file_path)
        if not current.exists():
            continue
        target = rendered_path(clip)
        if current.resolve() == target.resolve():
            continue
        target.parent.mkdir(parents=True, exist_ok=True)
        if target.exists():
            target.unlink()  # ancien rendu orphelin du même clip
        current.replace(target)
        clip.file_path = str(target)
        clip.save(update_fields=['file_path'])
        cleanup_empty_dirs(current.parent)
        moved += 1
    return moved


def relocate_videos(videos) -> int:
    from .models import Clip

    ids = [v.pk for v in videos]
    clips = Clip.objects.filter(video_id__in=ids).select_related('video__folder', 'moment')
    return relocate_rendered(clips)
