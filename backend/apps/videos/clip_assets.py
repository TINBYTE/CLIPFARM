"""Médias de l'éditeur de clips (musiques, images, emojis) et réglages avancés du rendu.

Les fichiers importés vont dans media/assets/<music|images>/ ; les réglages des clips
ne stockent que des chemins relatifs à MEDIA_ROOT, résolus et vérifiés au rendu.
Les emojis sont dessinés en PNG couleur (police Segoe UI Emoji) : ffmpeg/drawtext
ne sait pas les afficher.
"""
import re
import uuid
from pathlib import Path

from django.conf import settings

from .storage import assets_root, media_root

ASSET_KINDS = {
    'music': {'.mp3', '.m4a', '.aac', '.wav', '.ogg', '.flac'},
    'images': {'.png', '.jpg', '.jpeg', '.webp', '.gif'},
    # Page Montage : vidéos et photos importées depuis l'ordinateur.
    'media': {'.mp4', '.mov', '.m4v', '.webm', '.mkv', '.jpg', '.jpeg', '.png', '.webp'},
}
MAX_ASSET_BYTES = 60 * 1024 * 1024
MAX_BYTES_BY_KIND = {'media': 4 * 1024 * 1024 * 1024}
EMOJI_FONT = Path(r'C:\Windows\Fonts\seguiemj.ttf')

# Formats de sortie proposés dans l'éditeur (recherche nov. 2026 : 9:16 1080x1920 pour
# TikTok, Reels, Shorts, Snapchat Spotlight et Facebook Reels ; 4:5 pour les fils).
OUTPUT_PRESETS = {
    '9x16': (1080, 1920),
    '4x5': (1080, 1350),
    '1x1': (1080, 1080),
    '16x9': (1920, 1080),
}


# Options de style des textes (cf. text_style() dans Scripts/MODULE3/vertical_editor.py).
STYLE_KEYS = ('font', 'bold', 'stroke_width', 'stroke_color', 'shadow', 'radius', 'align', 'uppercase',
              'anim_in', 'anim_out', 'anim_duration')
TEXT_KEYS = ('text', 'font_size', 'color', 'bg_color') + STYLE_KEYS
TITLE_STYLE_KEYS = STYLE_KEYS + ('start', 'end')


def _safe_name(name: str) -> str:
    stem = re.sub(r'[^\w\-]+', '-', Path(name).stem, flags=re.UNICODE).strip('-')[:60] or 'fichier'
    return f'{stem}-{uuid.uuid4().hex[:6]}{Path(name).suffix.lower()}'


def save_asset(kind: str, upload) -> dict:
    if kind not in ASSET_KINDS:
        raise ValueError('Type de média inconnu.')
    suffix = Path(upload.name or '').suffix.lower()
    if suffix not in ASSET_KINDS[kind]:
        raise ValueError(f"Format non pris en charge ({suffix or '?'}) : {', '.join(sorted(ASSET_KINDS[kind]))}")
    limit = MAX_BYTES_BY_KIND.get(kind, MAX_ASSET_BYTES)
    if upload.size and upload.size > limit:
        raise ValueError(f'Fichier trop lourd ({limit // (1024 * 1024)} Mo max).')
    folder = assets_root() / kind
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / _safe_name(upload.name)
    with target.open('wb') as out:
        for chunk in upload.chunks():
            out.write(chunk)
    return describe_asset(kind, target)


def describe_asset(kind: str, path: Path) -> dict:
    rel = path.relative_to(media_root()).as_posix()
    name = re.sub(r'-[0-9a-f]{6}$', '', path.stem)
    return {'kind': kind, 'name': name, 'path': rel, 'url': f'{settings.MEDIA_URL}{rel}', 'size': path.stat().st_size}


def list_assets(kind: str) -> list[dict]:
    folder = assets_root() / kind
    if kind not in ASSET_KINDS or not folder.exists():
        return []
    files = [p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in ASSET_KINDS[kind]]
    return [describe_asset(kind, p) for p in sorted(files, key=lambda p: p.stat().st_mtime, reverse=True)]


def resolve_asset(rel_path) -> Path | None:
    """Chemin relatif à MEDIA_ROOT -> fichier sous media/assets (sinon None : pas d'accès ailleurs)."""
    if not rel_path:
        return None
    root = assets_root().resolve()
    candidate = (media_root() / str(rel_path)).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def emoji_png(emoji: str, size: int = 256) -> Path | None:
    """Emoji -> PNG couleur transparent (mis en cache)."""
    emoji = (emoji or '').strip()[:16]
    if not emoji or not EMOJI_FONT.exists():
        return None
    folder = assets_root() / 'emoji'
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{'-'.join(f'{ord(c):x}' for c in emoji)}_{size}.png"
    if target.exists():
        return target
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        return None
    font = ImageFont.truetype(str(EMOJI_FONT), 109)  # taille native des glyphes couleur
    canvas = Image.new('RGBA', (400, 200), (0, 0, 0, 0))
    ImageDraw.Draw(canvas).text((20, 20), emoji, font=font, embedded_color=True)
    box = canvas.getbbox()
    if not box:
        return None
    glyph = canvas.crop(box)
    ratio = size / max(glyph.size)
    glyph = glyph.resize((max(1, int(glyph.width * ratio)), max(1, int(glyph.height * ratio))), Image.LANCZOS)
    glyph.save(target)
    return target


def render_settings(extras: dict) -> tuple[dict, str | None, float | None]:
    """extras de ClipEdit -> (réglages du moteur, chemin musique, volume musique)."""
    extras = extras or {}
    output = extras.get('output') or {}
    fit = output.get('fit') if output.get('fit') in ('blur', 'bars', 'crop', 'original') else None
    width, height = OUTPUT_PRESETS.get(output.get('preset') or '9x16', OUTPUT_PRESETS['9x16'])
    result = {
        'output_width': width,
        'output_height': height,
        'quality': output.get('quality') or 'standard',
    }
    if fit:
        result['fit'] = fit

    images, texts = [], []
    for item in extras.get('overlays') or []:
        kind = item.get('type')
        common = {k: item.get(k) for k in ('x', 'y', 'w', 'opacity', 'start', 'end')}
        if kind == 'image':
            path = resolve_asset(item.get('path'))
            if path:
                images.append({**common, 'path': str(path)})
        elif kind == 'emoji':
            path = emoji_png(item.get('emoji'))
            if path:
                images.append({**common, 'path': str(path)})
        elif kind == 'text' and str(item.get('text') or '').strip():
            texts.append({**common, **{k: item[k] for k in TEXT_KEYS if k in item}})
    result['image_overlays'] = images
    result['text_overlays'] = texts
    # Style du titre : police, contour, ombre, coins, alignement, majuscules, animations, durée.
    result['title_style'] = {k: v for k, v in (extras.get('title') or {}).items() if k in TITLE_STYLE_KEYS}

    effects = extras.get('effects') or {}
    result['progress_bar'] = effects.get('progress_bar') or {}
    result['zoom'] = effects.get('zoom') or {}
    result['fade'] = {'enabled': bool(effects.get('fade'))}
    result['loudnorm'] = bool(effects.get('loudnorm'))
    # Son d'origine : gardé, voix seule (vocal_isolation.py) ou coupé entièrement.
    mute_original = bool(effects.get('mute_original'))
    result['voice_volume'] = 0 if mute_original else effects.get('voice_volume', 1)
    result['remove_music'] = bool(effects.get('remove_music')) and not mute_original

    music = extras.get('music') or {}
    music_path, music_volume = None, None
    if music.get('enabled'):
        path = resolve_asset(music.get('path'))
        if path:
            music_path, music_volume = str(path), float(music.get('volume', 0.25))
            result.update(
                music_start=music.get('start', 0),
                music_fade_in=music.get('fade_in', 0.5),
                music_fade_out=music.get('fade_out', 1.5),
                music_ducking=bool(music.get('ducking', True)),
            )
    return result, music_path, music_volume

