"""Page « Montage » : assemble vidéos, clips, stories et imports en une seule vidéo.

Rendu en trois passes ffmpeg (fichiers de travail dans media/montages/<id>/work/) :

1. un segment par élément de la timeline, tous au même format (taille de sortie,
   30 i/s, AAC stéréo 48 kHz) : découpe, vitesse, inversion / boomerang, arrêt sur
   image, recadrage, rotation, miroir, cadrage (flou / bandes / remplir), filtre
   couleur, réglages (luminosité, contraste…), vignette, netteté, grain, Ken Burns,
   texte propre au clip, volume et fondus du son ;
2. assemblage : coupe franche (concat) ou transition (xfade + acrossfade) entre
   chaque segment ;
3. habillage du montage complet avec le moteur des clips (render_vertical_clip) :
   titre, textes / emojis / images, musique, barre de progression, zoom, fondu,
   normalisation du son, vitesse et miroir globaux.

Les rendus passent l'un après l'autre dans un fil dédié du processus Django.
"""
import hashlib
import json
import logging
import os
import queue
import re
import shutil
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from django.conf import settings
from django.db import close_old_connections
from django.utils import timezone

from .storage import media_root, montages_root, relative, stories_root

logger = logging.getLogger(__name__)

FPS = 30
VIDEO_EXT = {'.mp4', '.mov', '.m4v', '.webm', '.mkv'}
IMAGE_EXT = {'.jpg', '.jpeg', '.png', '.webp'}
MAX_ITEMS = 200
REVERSE_MAX_SECONDS = 6.0  # le filtre reverse garde tout l'extrait en mémoire
OUTPUT_PRESETS = {'9x16': (1080, 1920), '4x5': (1080, 1350), '1x1': (1080, 1080), '16x9': (1920, 1080)}

# Filtres couleur (même liste que l'interface ; l'aperçu les imite en CSS).
COLOR_FILTERS = {
    'none': '',
    'bw': 'hue=s=0',
    'noir': 'hue=s=0,eq=contrast=1.35:brightness=-0.03',
    'sepia': 'colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131',
    'vintage': 'curves=preset=vintage',
    'retro': 'curves=preset=vintage,noise=alls=14:allf=t',
    'warm': 'colorbalance=rs=.12:gs=.02:bs=-.12',
    'cool': 'colorbalance=rs=-.1:gs=0:bs=.14',
    'vivid': 'eq=saturation=1.55:contrast=1.08',
    'dramatic': 'curves=preset=strong_contrast,eq=saturation=0.85',
    'matte': 'eq=contrast=0.85:brightness=0.04:saturation=0.8',
    'cinema': 'curves=preset=cross_process,eq=saturation=0.9',
    'invert': 'negate',
}

# Transitions xfade proposées (ffmpeg >= 4.3 ; toutes présentes en 6+).
TRANSITIONS = {
    'cut', 'fade', 'fadeblack', 'fadewhite', 'dissolve', 'wipeleft', 'wiperight', 'wipeup', 'wipedown',
    'slideleft', 'slideright', 'slideup', 'slidedown', 'smoothleft', 'smoothright', 'smoothup', 'smoothdown',
    'circleopen', 'circleclose', 'circlecrop', 'radial', 'pixelize', 'zoomin', 'distance', 'hblur',
    'squeezeh', 'squeezev', 'diagtl', 'diagbr', 'hlslice', 'vertopen', 'horzopen', 'rectcrop', 'coverleft',
    'coverright', 'revealleft', 'revealright',
}


class MontageCancelled(Exception):
    pass


# --------------------------------------------------------------------------- outils

def _ffmpeg() -> str:
    from .tasks import resolve_ffmpeg_binary
    return resolve_ffmpeg_binary()


def _ffprobe() -> str:
    exe = Path(_ffmpeg())
    candidate = exe.with_name(exe.name.lower().replace('ffmpeg', 'ffprobe'))
    if candidate.exists():
        return str(candidate)
    return shutil.which('ffprobe') or 'ffprobe'


def _num(value, default, low=None, high=None) -> float:
    try:
        value = float(value)
    except (TypeError, ValueError):
        value = float(default)
    if value != value:  # NaN
        value = float(default)
    if low is not None:
        value = max(low, value)
    if high is not None:
        value = min(high, value)
    return value


def _even(value: float) -> int:
    return max(2, int(round(value / 2)) * 2)


def _color(value, default='#000000') -> str:
    """#RRGGBB[AA] -> 0xRRGGBB@alpha (ffmpeg)."""
    raw = str(value or default).strip().lstrip('#')
    if len(raw) not in (6, 8) or any(c not in '0123456789abcdefABCDEF' for c in raw):
        raw = default.lstrip('#')
    alpha = int(raw[6:8], 16) / 255 if len(raw) == 8 else 1.0
    return f'0x{raw[:6]}@{alpha:.2f}'


def _escape_path(path) -> str:
    return Path(path).resolve().as_posix().replace(':', '\\:')


def _text_file(content: str) -> Path:
    folder = Path(tempfile.gettempdir()) / 'clipfarm'
    folder.mkdir(exist_ok=True)
    path = folder / f"text_{hashlib.sha1(content.encode('utf-8')).hexdigest()[:16]}.txt"
    path.write_text(content, encoding='utf-8')
    return path


_probe_cache = {}
_probe_lock = threading.Lock()


def probe(path: Path) -> dict:
    """{width, height, duration, has_audio} d'un fichier (mis en cache selon la date de modification)."""
    try:
        stat = path.stat()
    except OSError:
        return {}
    key = (str(path), stat.st_mtime, stat.st_size)
    with _probe_lock:
        if key in _probe_cache:
            return _probe_cache[key]
    info = {'has_audio': False}
    try:
        out = subprocess.run(
            [_ffprobe(), '-v', 'error', '-show_entries',
             'stream=codec_type,width,height:stream_side_data=rotation:format=duration', '-of', 'json', str(path)],
            capture_output=True, text=True, timeout=60,
        )
        data = json.loads(out.stdout or '{}')
    except Exception:
        data = {}
    for stream in data.get('streams', []):
        if stream.get('codec_type') == 'video' and 'width' not in info:
            width, height = stream.get('width'), stream.get('height')
            rotation = 0
            for side in stream.get('side_data_list') or []:
                rotation = int(side.get('rotation') or 0)
            if abs(rotation) in (90, 270):
                width, height = height, width
            info.update(width=width, height=height)
        if stream.get('codec_type') == 'audio':
            info['has_audio'] = True
    try:
        info['duration'] = round(float((data.get('format') or {}).get('duration')), 3)
    except (TypeError, ValueError):
        pass
    with _probe_lock:
        _probe_cache[key] = info
    return info


def resolve_media(rel_path) -> Path | None:
    """Chemin relatif à MEDIA_ROOT -> fichier vidéo / image existant sous MEDIA_ROOT (sinon None)."""
    if not rel_path:
        return None
    root = media_root().resolve()
    candidate = (root / str(rel_path)).resolve()
    try:
        candidate.relative_to(root)
    except ValueError:
        return None
    if candidate.suffix.lower() not in VIDEO_EXT | IMAGE_EXT or not candidate.is_file():
        return None
    return candidate


def missing_media(timeline) -> list[dict]:
    """[{path, name}] : médias de la timeline absents du disque, une fois chacun."""
    missing = {}
    for item in timeline or []:
        if not resolve_media(item.get('path')):
            missing.setdefault(item.get('path'), item.get('name') or str(item.get('path') or '').rsplit('/', 1)[-1])
    return [{'path': path, 'name': name} for path, name in missing.items()]


def missing_message(missing) -> str:
    names = ', '.join(m['name'] for m in missing[:3]) + ('…' if len(missing) > 3 else '')
    return f"{len(missing)} média(s) introuvable(s) sur le disque : {names}. Retire-les ou remplace-les avant le rendu."


# --------------------------------------------------------------------------- bibliothèque

def _entry(path: Path, name: str, group: str, extra=None) -> dict:
    root = media_root().resolve()
    rel = path.resolve().relative_to(root).as_posix()
    is_image = path.suffix.lower() in IMAGE_EXT
    return {
        'path': rel,
        'url': f'{settings.MEDIA_URL}{rel}',
        'name': name,
        'group': group,
        'kind': 'image' if is_image else 'video',
        'modified': path.stat().st_mtime,
        **(extra or {}),
    }


def _under_media(path) -> Path | None:
    if not path:
        return None
    try:
        resolved = Path(path).resolve()
        resolved.relative_to(media_root().resolve())
    except (ValueError, OSError):
        return None
    return resolved if resolved.is_file() else None


def library(kind: str) -> list[dict]:
    """Médias utilisables dans un montage : videos | clips | stories | uploads."""
    items = []
    if kind == 'videos':
        from .models import Video
        from .tasks import find_media_file
        for video in Video.objects.exclude(downloads_path='').select_related('folder').order_by('-created_at')[:600]:
            path = _under_media(find_media_file(video.downloads_path))
            if path:
                meta = video.metadata or {}
                items.append(_entry(path, video.title or path.stem, video.folder.path if video.folder_id else video.platform or 'Vidéos', {
                    'duration': meta.get('duration'), 'video_id': str(video.pk),
                }))
    elif kind == 'clips':
        from .models import Clip
        for clip in Clip.objects.exclude(file_path='').select_related('video').order_by('-created_at')[:600]:
            path = _under_media(clip.file_path)
            if path:
                items.append(_entry(path, clip.ai_title or path.stem, clip.video.title or 'Clips', {
                    'duration': (clip.metadata or {}).get('duration'), 'clip_id': clip.pk,
                }))
    elif kind == 'stories':
        root = stories_root()
        if root.exists():
            for path in sorted(root.glob('*/*/*'), reverse=True):
                if path.suffix.lower() in VIDEO_EXT | IMAGE_EXT:
                    day, user = path.parent.parent.name, path.parent.name
                    items.append(_entry(path, path.stem, f'{day} · @{user}'))
    elif kind == 'uploads':
        from .clip_assets import list_assets
        for asset in list_assets('media'):
            path = resolve_media(asset['path'])
            if path:
                items.append(_entry(path, asset['name'], 'Importés'))
    # Durées manquantes seulement : ffprobe en parallèle (mis en cache). Les autres
    # informations (taille, son) sont lues au rendu.
    missing = [i for i in items if i['kind'] == 'video' and not _num(i.get('duration'), 0)]
    if missing:
        with ThreadPoolExecutor(max_workers=8) as pool:
            infos = list(pool.map(lambda i: probe(media_root() / i['path']), missing))
        for item, info in zip(missing, infos):
            item['duration'] = info.get('duration')
    return items


# --------------------------------------------------------------------------- timeline

def clean_timeline(items) -> list[dict]:
    """Valide la timeline reçue du navigateur (chemins sous MEDIA_ROOT).

    Un média absent du disque est accepté : sinon un montage incomplet ne pourrait plus être
    enregistré, donc plus réparé. Il est signalé (missing_media) et bloque le rendu.
    """
    if not isinstance(items, list):
        raise ValueError('Timeline invalide.')
    if len(items) > MAX_ITEMS:
        raise ValueError(f'{MAX_ITEMS} éléments maximum par montage.')
    result = []
    for raw in items:
        if not isinstance(raw, dict):
            continue
        path = str(raw.get('path') or '')
        if Path(path).suffix.lower() not in VIDEO_EXT | IMAGE_EXT or relative(media_root() / path) is None:
            raise ValueError(f"Média introuvable : {raw.get('name') or raw.get('path')}")
        result.append(raw)
    return result


def _item_window(item: dict, path: Path) -> tuple[float, float]:
    """(début, durée) de l'extrait dans la source ; pour une image : (0, durée d'affichage)."""
    if path.suffix.lower() in IMAGE_EXT:
        return 0.0, _num(item.get('duration'), 4, 0.5, 60)
    info = probe(path)
    total = info.get('duration') or _num(item.get('source_duration'), 0, 0) or 3600
    start = _num(item.get('in'), 0, 0, max(0, total - 0.1))
    end = _num(item.get('out'), total, start + 0.1, total)
    return start, end - start


def item_duration(item: dict) -> float:
    """Durée du segment rendu (après vitesse, boomerang et arrêt sur image)."""
    path = resolve_media(item.get('path'))
    if not path:
        return 0.0
    _, length = _item_window(item, path)
    is_image = path.suffix.lower() in IMAGE_EXT
    if not is_image:
        if item.get('reverse') or item.get('boomerang'):
            length = min(length, REVERSE_MAX_SECONDS)
        length /= _num(item.get('speed'), 1, 0.25, 4)
        if item.get('boomerang'):
            length *= 2
    return length + (0 if is_image else _num(item.get('freeze_end'), 0, 0, 10))


def _atempo(speed: float) -> str:
    parts = []
    while speed > 2.0:
        parts.append('atempo=2.0')
        speed /= 2.0
    while speed < 0.5:
        parts.append('atempo=0.5')
        speed /= 0.5
    parts.append(f'atempo={speed:.5f}')
    return ','.join(parts)


def _fit_chain(src: str, out: str, fit: str, w: int, h: int, bar_color: str, steps: list):
    if fit == 'crop':
        steps.append(f'{src}scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1{out}')
    elif fit == 'bars':
        steps.append(
            f'{src}scale={w}:{h}:force_original_aspect_ratio=decrease,'
            f'pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color={_color(bar_color).split("@")[0]},setsar=1{out}'
        )
    else:  # blur
        bw, bh = _even(w / 4), _even(h / 4)
        steps.append(f'{src}split=2[fgs][bgs]')
        steps.append(f'[fgs]scale={w}:{h}:force_original_aspect_ratio=decrease,setsar=1[fg]')
        steps.append(
            f'[bgs]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=fast_bilinear,crop={bw}:{bh},'
            f'gblur=sigma=7,scale={w}:{h}:flags=bilinear,setsar=1[bg]'
        )
        steps.append(f'[bg][fg]overlay=(W-w)/2:(H-h)/2{out}')


def _emoji_text_png(text: str, size_px: int, font: str, text_cfg: dict, boxed: bool) -> Path | None:
    """Texte de clip contenant des emojis -> PNG (moteur des clips), sinon None (drawtext)."""
    from . import tasks
    if tasks.render_text_image is None or not tasks.has_emoji(text):
        return None
    return tasks.render_text_image(
        text.split('\n'), size_px, font,
        color=text_cfg.get('color') or '#FFFFFF',
        box_color=str(text_cfg.get('bg_color') or '#000000b3') if boxed else None,
        padding=max(8, size_px // 4) if boxed else 0,
        border=0 if boxed else 3,
        line_spacing=int(size_px * 0.15),
    )


def build_segment(item: dict, out_path: Path, size: tuple[int, int], default_fit: str, bar_color: str) -> list[str]:
    """Commande ffmpeg d'un segment normalisé."""
    path = resolve_media(item.get('path'))
    w, h = size
    is_image = path.suffix.lower() in IMAGE_EXT
    start, length = _item_window(item, path)
    speed = 1.0 if is_image else _num(item.get('speed'), 1, 0.25, 4)
    reverse = not is_image and bool(item.get('reverse'))
    boomerang = not is_image and bool(item.get('boomerang'))
    if reverse or boomerang:
        length = min(length, REVERSE_MAX_SECONDS)
    freeze = 0.0 if is_image else _num(item.get('freeze_end'), 0, 0, 10)
    seg_duration = item_duration(item)
    has_audio = (not is_image) and probe(path).get('has_audio', False)
    muted = bool(item.get('muted')) or boomerang
    volume = _num(item.get('volume'), 1, 0, 3)

    cmd = [_ffmpeg(), '-hide_banner', '-loglevel', 'error', '-y']
    if is_image:
        cmd += ['-loop', '1', '-framerate', str(FPS), '-t', f'{length:.3f}', '-i', str(path)]
    else:
        cmd += ['-ss', f'{start:.3f}', '-t', f'{length:.3f}', '-i', str(path)]

    steps = []
    chain = ['setpts=PTS-STARTPTS']
    if reverse:
        chain.append('reverse')
    if abs(speed - 1) > 1e-3:
        chain.append(f'setpts=PTS/{speed:.5f}')
    chain.append(f'fps={FPS}')
    rotate = int(_num(item.get('rotate'), 0)) % 360
    chain += {90: ['transpose=1'], 180: ['hflip', 'vflip'], 270: ['transpose=2']}.get(rotate, [])
    if item.get('flip_h'):
        chain.append('hflip')
    if item.get('flip_v'):
        chain.append('vflip')
    # Recadrage manuel : zoom fixe + position du cadre.
    crop_zoom = _num(item.get('crop_zoom'), 1, 1, 4)
    if crop_zoom > 1.001:
        px, py = _num(item.get('crop_x'), 0.5, 0, 1), _num(item.get('crop_y'), 0.5, 0, 1)
        chain.append(
            f"crop=trunc(iw/{crop_zoom:.4f}/2)*2:trunc(ih/{crop_zoom:.4f}/2)*2:"
            f"(iw-iw/{crop_zoom:.4f})*{px:.4f}:(ih-ih/{crop_zoom:.4f})*{py:.4f}"
        )
    chain.append('format=yuv420p')
    steps.append(f"[0:v]{','.join(chain)}[src]")

    if boomerang:
        steps.append('[src]split=2[bf][bb]')
        steps.append('[bb]reverse,setpts=PTS-STARTPTS[bbr]')
        steps.append('[bf][bbr]concat=n=2:v=1:a=0[src2]')
        current = '[src2]'
    else:
        current = '[src]'

    fit = item.get('fit') if item.get('fit') in ('blur', 'bars', 'crop') else default_fit
    _fit_chain(current, '[fit]', fit, w, h, bar_color, steps)
    current = '[fit]'

    look = []
    preset = COLOR_FILTERS.get(str(item.get('filter') or 'none'), '')
    if preset:
        look.append(preset)
    adjust = item.get('adjust') or {}
    brightness = _num(adjust.get('brightness'), 0, -0.5, 0.5)
    contrast = _num(adjust.get('contrast'), 1, 0.3, 2)
    saturation = _num(adjust.get('saturation'), 1, 0, 3)
    gamma = _num(adjust.get('gamma'), 1, 0.3, 3)
    if abs(brightness) > 1e-3 or abs(contrast - 1) > 1e-3 or abs(saturation - 1) > 1e-3 or abs(gamma - 1) > 1e-3:
        look.append(f'eq=brightness={brightness:.3f}:contrast={contrast:.3f}:saturation={saturation:.3f}:gamma={gamma:.3f}')
    hue = _num(adjust.get('hue'), 0, -180, 180)
    if abs(hue) > 0.5:
        look.append(f'hue=h={hue:.1f}')
    blur = _num(adjust.get('blur'), 0, 0, 30)
    if blur > 0.1:
        look.append(f'gblur=sigma={blur:.2f}')
    sharpen = _num(adjust.get('sharpen'), 0, 0, 2)
    if sharpen > 0.01:
        look.append(f'unsharp=5:5:{sharpen:.2f}')
    grain = _num(adjust.get('grain'), 0, 0, 60)
    if grain > 0.5:
        look.append(f'noise=alls={grain:.0f}:allf=t')
    vignette = _num(adjust.get('vignette'), 0, 0, 1)
    if vignette > 0.01:
        look.append(f'vignette=angle={0.2 + vignette * 0.6:.3f}')
    if look:
        steps.append(f"{current}{','.join(look)}[look]")
        current = '[look]'

    # Ken Burns : zoom progressif avant / arrière sur la durée du segment.
    kb = str(item.get('ken_burns') or 'none')
    if kb in ('in', 'out'):
        amount = _num(item.get('ken_burns_amount'), 0.12, 0.02, 0.5)
        moving = max(0.1, seg_duration - freeze)
        factor = f'(1+{amount:.4f}*min(t,{moving:.3f})/{moving:.3f})' if kb == 'in' else f'(1+{amount:.4f}-{amount:.4f}*min(t,{moving:.3f})/{moving:.3f})'
        steps.append(
            f"{current}scale=w='trunc({w}*{factor}/2)*2':h='trunc({h}*{factor}/2)*2':eval=frame,"
            f"crop={w}:{h},setsar=1[kb]"
        )
        current = '[kb]'

    if freeze > 0.01:
        steps.append(f'{current}tpad=stop_mode=clone:stop_duration={freeze:.3f}[frz]')
        current = '[frz]'

    # Texte propre à ce clip.
    text_cfg = item.get('text') or {}
    text = str(text_cfg.get('content') or '').strip()
    if text:
        size_px = int(_num(text_cfg.get('size'), 72, 16, 220))
        position = text_cfg.get('position') or 'bottom'
        y = {'top': f'{int(h * 0.12)}', 'center': '(h-text_h)/2'}.get(position, f'h-text_h-{int(h * 0.18)}')
        bg = str(text_cfg.get('bg_color') or '#00000000')
        box = ''
        if not (len(bg.lstrip('#')) == 8 and bg.lower().endswith('00')):
            box = f":box=1:boxcolor={_color(bg, '#000000b3')}:boxborderw={max(8, size_px // 4)}"
        border = ':borderw=3:bordercolor=black@0.85' if not box else ''
        font = r'C:\Windows\Fonts\arialbd.ttf' if Path(r'C:\Windows\Fonts\arialbd.ttf').exists() else r'C:\Windows\Fonts\arial.ttf'
        start_t = _num(text_cfg.get('start'), 0, 0)
        end_t = text_cfg.get('end')
        enable = f":enable='between(t,{start_t:.3f},{_num(end_t, seg_duration, 0):.3f})'" if (start_t > 0 or end_t not in (None, '')) else ''
        text_png = _emoji_text_png(text, size_px, font, text_cfg, bool(box))
        if text_png:
            # Texte avec emojis : drawtext les affiche en carrés -> PNG (Arial + emojis couleur).
            pad = max(8, size_px // 4) if box else 0
            y_png = {'top': f'{int(h * 0.12) - pad}', 'center': '(H-h)/2'}.get(position, f'H-h-{max(0, int(h * 0.18) - pad)}')
            cmd += ['-loop', '1', '-framerate', str(FPS), '-i', str(text_png)]
            steps.append(f"{current}[1:v]overlay=x=(W-w)/2:y={y_png}:eof_action=repeat{enable}[txt]")
            current = '[txt]'
            text = ''
    if text:
        steps.append(
            f"{current}drawtext=fontfile='{_escape_path(font)}':textfile='{_escape_path(_text_file(text))}':expansion=none:"
            f"fontcolor={_color(text_cfg.get('color'), '#FFFFFF')}:fontsize={size_px}{box}{border}:line_spacing={int(size_px * 0.15)}:"
            f"x=(w-text_w)/2:y={y}{enable}[txt]"
        )
        current = '[txt]'

    # Fondu au noir propre au clip (en plus des transitions).
    fade_in = _num(item.get('fade_in'), 0, 0, 3)
    fade_out = _num(item.get('fade_out'), 0, 0, 3)
    tail = []
    if fade_in > 0.01:
        tail.append(f'fade=t=in:st=0:d={fade_in:.3f}')
    if fade_out > 0.01:
        tail.append(f'fade=t=out:st={max(0, seg_duration - fade_out):.3f}:d={fade_out:.3f}')
    tail.append('format=yuv420p')
    steps.append(f"{current}{','.join(tail)}[v]")

    # Son
    if has_audio and not muted and volume > 0:
        achain = ['asetpts=PTS-STARTPTS']
        if reverse:
            achain.append('areverse')
        if abs(speed - 1) > 1e-3:
            achain.append(_atempo(speed))
        achain.append(f'volume={volume:.3f}')
        achain.append('aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo')
        if freeze > 0.01:
            achain.append(f'apad=pad_dur={freeze:.3f}')
        a_in = _num(item.get('audio_fade_in'), 0, 0, 5)
        a_out = _num(item.get('audio_fade_out'), 0, 0, 5)
        if a_in > 0.01:
            achain.append(f'afade=t=in:st=0:d={a_in:.3f}')
        if a_out > 0.01:
            achain.append(f'afade=t=out:st={max(0, seg_duration - a_out):.3f}:d={a_out:.3f}')
        steps.append(f"[0:a]{','.join(achain)}[a]")
    else:
        steps.append('anullsrc=r=48000:cl=stereo[a]')

    cmd += [
        '-filter_complex', ';'.join(steps),
        '-map', '[v]', '-map', '[a]', '-t', f'{seg_duration:.3f}',
        '-r', str(FPS), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', str(out_path),
    ]
    return cmd


def build_assembly(segments: list[Path], durations: list[float], transitions: list[dict], out_path: Path) -> tuple[list[str], float]:
    """Assemblage des segments ; transitions[i] = passage du segment i au segment i+1."""
    cmd = [_ffmpeg(), '-hide_banner', '-loglevel', 'error', '-y']
    for seg in segments:
        cmd += ['-i', str(seg)]
    steps = []
    for i in range(len(segments)):
        steps.append(f'[{i}:v]fps={FPS},settb=AVTB,format=yuv420p,setsar=1[v{i}]')
        steps.append(f'[{i}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[a{i}]')
    cur_v, cur_a, length = '[v0]', '[a0]', durations[0]
    for i in range(1, len(segments)):
        trans = transitions[i - 1] if i - 1 < len(transitions) else {}
        kind = trans.get('type') if trans.get('type') in TRANSITIONS else 'cut'
        limit = min(durations[i - 1], durations[i]) / 2 - 0.05
        dur = min(_num(trans.get('duration'), 0.5, 0.1, 3), limit)
        nv, na = f'[xv{i}]', f'[xa{i}]'
        if kind == 'cut' or dur < 0.1:
            steps.append(f'{cur_v}{cur_a}[v{i}][a{i}]concat=n=2:v=1:a=1{nv}{na}')
            length += durations[i]
        else:
            steps.append(f'{cur_v}[v{i}]xfade=transition={kind}:duration={dur:.3f}:offset={max(0, length - dur):.3f}{nv}')
            steps.append(f'{cur_a}[a{i}]acrossfade=d={dur:.3f}:c1=tri:c2=tri{na}')
            length += durations[i] - dur
        cur_v, cur_a = nv, na
    cmd += [
        '-filter_complex', ';'.join(steps), '-map', cur_v, '-map', cur_a,
        '-r', str(FPS), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', str(out_path),
    ]
    return cmd, length


def output_size(project_settings: dict, timeline: list[dict]) -> tuple[tuple[int, int], str]:
    """(taille de sortie, cadrage par défaut). « Tel quel » = taille du 1er média (max 1920 px)."""
    output = ((project_settings.get('extras') or {}).get('output') or {})
    fit = output.get('fit') if output.get('fit') in ('blur', 'bars', 'crop', 'original') else 'blur'
    if fit == 'original':
        for item in timeline:
            path = resolve_media(item.get('path'))
            info = probe(path) if path and path.suffix.lower() in VIDEO_EXT else {}
            if info.get('width'):
                ratio = min(1.0, 1920 / max(info['width'], info['height']))
                return (_even(info['width'] * ratio), _even(info['height'] * ratio)), 'blur'
        fit = 'blur'
    return OUTPUT_PRESETS.get(output.get('preset') or '9x16', OUTPUT_PRESETS['9x16']), fit


# --------------------------------------------------------------------------- rendu (file d'attente)

_queue: 'queue.Queue[int]' = queue.Queue()
_worker = None
_worker_lock = threading.Lock()
_cancelled = set()


def enqueue(montage_id: int):
    global _worker
    from .models import Montage
    Montage.objects.filter(pk=montage_id).update(status='queued', progress=0, message='En file d’attente…')
    _cancelled.discard(montage_id)
    _queue.put(montage_id)
    with _worker_lock:
        if _worker is None or not _worker.is_alive():
            _worker = threading.Thread(target=_run_worker, daemon=True, name='montage-render')
            _worker.start()


def cancel(montage_id: int):
    from .models import Montage
    _cancelled.add(montage_id)
    Montage.objects.filter(pk=montage_id, status__in=('queued', 'rendering')).update(status='draft', progress=0, message='Rendu arrêté.')


def _run_worker():
    from .models import Montage
    while True:
        montage_id = _queue.get()
        try:
            if montage_id in _cancelled:
                continue
            render(montage_id)
        except MontageCancelled:
            Montage.objects.filter(pk=montage_id).update(status='draft', progress=0, message='Rendu arrêté.')
        except Exception as exc:  # jamais de rendu bloqué « en cours »
            logger.exception('Montage %s : rendu échoué', montage_id)
            Montage.objects.filter(pk=montage_id).update(status='error', message=str(exc)[-500:])
        finally:
            _cancelled.discard(montage_id)
            close_old_connections()
            _queue.task_done()


def _runner(montage_id):
    """Lance ffmpeg ; le tue si l'arrêt du montage est demandé."""
    def run(cmd, **_kwargs):
        with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding='utf-8', errors='replace') as proc:
            result = {}
            reader = threading.Thread(target=lambda: result.update(zip(('out', 'err'), proc.communicate())), daemon=True)
            reader.start()
            while reader.is_alive():
                reader.join(0.5)
                if reader.is_alive() and montage_id in _cancelled:
                    proc.kill()
                    reader.join(5)
                    raise MontageCancelled()
            if proc.returncode:
                raise subprocess.CalledProcessError(proc.returncode, cmd, result.get('out'), result.get('err'))
            return subprocess.CompletedProcess(cmd, 0, result.get('out'), result.get('err'))
    return run


def _safe_filename(name: str) -> str:
    stem = re.sub(r'[\\/:*?"<>|\r\n\t]+', ' ', name or '').strip(' .')[:120]
    return stem or 'montage'


def render(montage_id: int):
    from .clip_assets import render_settings
    from .models import Montage
    from . import tasks

    montage = Montage.objects.get(pk=montage_id)
    timeline = montage.timeline or []
    if not timeline:
        raise ValueError('La timeline est vide.')
    missing = missing_media(timeline)
    if missing:  # jamais de vidéo incomplète sans prévenir
        raise ValueError(missing_message(missing))
    project = montage.settings or {}
    size, default_fit = output_size(project, timeline)
    bar_color = project.get('bar_color') or '#000000'
    run = _runner(montage_id)

    def update(**fields):
        Montage.objects.filter(pk=montage_id).update(**fields)

    folder = montages_root() / str(montage_id)
    work = folder / 'work'
    shutil.rmtree(work, ignore_errors=True)
    work.mkdir(parents=True, exist_ok=True)
    started = time.time()
    update(status='rendering', progress=1, message='Préparation…')

    def fail_text(exc):
        return f"ffmpeg a échoué : {(exc.stderr or '')[-400:]}"

    # 1. Segments
    segments, durations = [], []
    total = len(timeline)
    for index, item in enumerate(timeline):
        update(progress=2 + int(70 * index / total), message=f'Clip {index + 1}/{total} : {str(item.get("name") or "")[:60]}')
        seg = work / f'seg_{index:03d}.mp4'
        try:
            run(build_segment(item, seg, size, default_fit, bar_color))
        except subprocess.CalledProcessError as exc:
            raise RuntimeError(f'Clip {index + 1} : {fail_text(exc)}') from exc
        segments.append(seg)
        durations.append(probe(seg).get('duration') or item_duration(item))

    # 2. Assemblage
    transitions = [dict(item.get('transition') or {}) for item in timeline[:-1]]
    if len(segments) == 1:
        assembled = segments[0]
    else:
        update(progress=75, message='Assemblage et transitions…')
        assembled = work / 'assembled.mp4'
        cmd, _ = build_assembly(segments, durations, transitions, assembled)
        try:
            run(cmd)
        except subprocess.CalledProcessError as exc:
            raise RuntimeError(f'Assemblage : {fail_text(exc)}') from exc

    # 3. Habillage (moteur des clips)
    update(progress=88, message='Habillage : titre, textes, musique, effets…')
    advanced, music_path, music_volume = render_settings(project.get('extras') or {})
    advanced.update(fit='crop', output_width=size[0], output_height=size[1])
    title_text = str(project.get('title_text') or '').strip()
    advanced.update(
        title_enabled=bool(project.get('title_enabled')) and bool(title_text),
        title_text=title_text[:120],
        title_font_size=project.get('title_font_size') or 64,
        title_position_y=project.get('title_position_y') or 220,
        title_color=project.get('title_color') or '#ffffff',
        title_bg_color=project.get('title_bg_color') or '#000000b3',
        mirror_enabled=bool(project.get('mirror_enabled')),
        mirror_direction=project.get('mirror_direction') or 'horizontal',
    )
    speed = _num(project.get('speed_factor'), 1, 0.5, 2)
    final = folder / f'{_safe_filename(montage.name)}.mp4'
    temp_final = folder / 'rendu-en-cours.mp4'
    if tasks.render_vertical_clip is None:
        raise RuntimeError('Moteur de rendu (MODULE3) indisponible.')
    if advanced.get('remove_music') and tasks.media_has_audio(assembled):
        from .vocal_isolation import isolate_vocals
        update(progress=86, message='Suppression de la musique (voix seule)…')
        advanced['voice_track'] = str(isolate_vocals(assembled, runner=run))
        update(progress=88, message='Habillage : titre, textes, musique, effets…')
    try:
        tasks.render_vertical_clip(
            assembled, temp_final, background_mode='crop', speed=speed,
            music_path=music_path, music_volume=music_volume if music_volume is not None else 0.25,
            edit_settings=advanced, ffmpeg_binary=_ffmpeg(), runner=run,
        )
    except RuntimeError as exc:
        if isinstance(exc.__cause__, MontageCancelled):
            raise MontageCancelled() from exc
        raise

    # Ancien rendu remplacé (le nom peut avoir changé).
    for old in folder.glob('*.mp4'):
        if old != temp_final:
            old.unlink(missing_ok=True)
    temp_final.replace(final)
    shutil.rmtree(work, ignore_errors=True)
    info = probe(final)
    elapsed = int(time.time() - started)
    update(
        status='done', progress=100, output_path=str(final), duration=info.get('duration'),
        rendered_at=timezone.now(), message=f'Montage rendu en {elapsed} s.',
    )
