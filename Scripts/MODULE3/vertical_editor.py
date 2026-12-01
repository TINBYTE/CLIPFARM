"""
Montage vertical (9:16 par défaut) et habillage des clips avec ffmpeg.

Réglages pris dans ``edit_settings`` (tous optionnels, valeurs par défaut = ancien rendu) :
- output_width / output_height : taille de sortie (1080x1920, 1080x1350, 1080x1080, 1920x1080…)
- fit : blur (fond flou) | bars (bandes) | crop (remplir en recadrant) | original (taille source)
- quality : high | standard | light (CRF 18 / 20 / 23)
- overlays : images et emojis ({path, x, y, w, opacity, start, end}) et textes
  ({text, x, y, font_size, color, bg_color, bold, start, end}) ; x/y = centre en fraction
  de l'image (0-1), w = largeur en fraction, start/end en secondes du clip rendu
- progress_bar : {enabled, color, height, position: top|bottom}
- zoom : {enabled, amount} (zoom lent sur toute la durée, ex. 0.08 = +8 %)
- fade : {enabled} (fondu d'entrée et de sortie, image et son)
- voice_volume, music_fade_in, music_fade_out, music_ducking, loudnorm
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from config import (
    AUDIO_CODEC,
    BACKGROUND_MODE,
    BLUR_DOWNSCALE,
    BLUR_SIGMA,
    CRF,
    DEFAULT_MUSIC_VOLUME,
    DEFAULT_SPEED,
    PRESET,
    TARGET_FPS,
    TARGET_HEIGHT,
    TARGET_WIDTH,
    VIDEO_CODEC,
)

FIT_MODES = ('blur', 'bars', 'crop', 'original')
# Emojis : drawtext (Arial) les affiche en carrés ; ils passent par des images PNG (outil Emojis).
_EMOJI_RE = re.compile('[🀀-🫿☀-➿️‍🇦-🇿]+')


def strip_emoji(text: str) -> str:
    return re.sub(r'[ 	]{2,}', ' ', _EMOJI_RE.sub('', text or '')).strip()
QUALITY_CRF = {'high': 18, 'standard': CRF, 'light': 23}


def _ass_color(color: str) -> str:
    """#RRGGBB -> &H00BBGGRR (format couleur ASS)."""
    value = (color or '#FFFFFF').strip().lstrip('#')
    if len(value) != 6:
        value = 'FFFFFF'
    red, green, blue = value[0:2], value[2:4], value[4:6]
    return f"&H00{blue}{green}{red}"


def _drawtext_color(color, default: str) -> str:
    """#RRGGBB ou #RRGGBBAA -> 0xRRGGBB@alpha (format drawtext)."""
    value = str(color or default).strip().lstrip('#')
    if len(value) not in (6, 8) or any(c not in '0123456789abcdefABCDEF' for c in value):
        value = default.lstrip('#')
    alpha = int(value[6:8], 16) / 255 if len(value) == 8 else 1.0
    return f"0x{value[:6]}@{alpha:.2f}"


def _escape_filter_path(path_value: str | Path) -> str:
    """Chemin utilisable dans un filtre ffmpeg (deux-points échappés)."""
    return Path(path_value).resolve().as_posix().replace(':', '\\:')


def _atempo_chain(speed: float) -> str:
    speed = max(0.5, min(speed, 2.0))
    return f"atempo={speed:.5f}"


def _video_speed_chain(speed: float) -> str:
    speed = max(0.5, min(speed, 2.0))
    return f"setpts=PTS/{speed:.5f}"


def _even(value: float) -> int:
    return max(2, int(round(value / 2)) * 2)


def _num(value, default, low=None, high=None) -> float:
    try:
        value = float(value)
    except (TypeError, ValueError):
        value = float(default)
    if low is not None:
        value = max(low, value)
    if high is not None:
        value = min(high, value)
    return value


def _enable_expr(item: dict, duration: float) -> str:
    """enable='between(t,a,b)' pour un élément limité dans le temps ('' = tout le clip)."""
    start = _num(item.get('start'), 0, 0)
    end = item.get('end')
    end = _num(end, duration, 0) if end not in (None, '') else None
    if start <= 0 and (end is None or end >= duration - 1e-3):
        return ''
    if end is None:
        return f":enable='gte(t,{start:.3f})'"
    return f":enable='between(t,{start:.3f},{end:.3f})'"


TITLE_SIDE_MARGIN = 60
TITLE_MAX_LINES = 3


def wrap_title(text: str, font_size: int, width: int = TARGET_WIDTH) -> list[str]:
    """Coupe le titre en lignes qui tiennent dans la largeur de sortie (même règle que l'aperçu)."""
    max_chars = max(8, int((width - 2 * TITLE_SIDE_MARGIN) / (font_size * 0.56)))
    lines: list[str] = []
    current = ''
    for word in (text or '').split():
        candidate = f'{current} {word}'.strip()
        if current and len(candidate) > max_chars:
            lines.append(current)
            current = word
        else:
            current = candidate
    if current:
        lines.append(current)
    if len(lines) > TITLE_MAX_LINES:
        lines = lines[:TITLE_MAX_LINES]
        lines[-1] = lines[-1].rstrip(' .,;:') + '…'
    return lines


def _text_file(content: str) -> Path:
    """Texte passé par fichier (textfile) : pas d'échappement, multi-ligne et arabe sans souci."""
    folder = Path(tempfile.gettempdir()) / 'clipfarm'
    folder.mkdir(exist_ok=True)
    path = folder / f"text_{hashlib.sha1(content.encode('utf-8')).hexdigest()[:16]}.txt"
    path.write_text(content, encoding='utf-8')
    return path


def build_filter_complex(
    background_mode: str,
    speed: float,
    music: bool,
    music_volume: float,
    edit_settings: dict | None = None,
    allow_text_align: bool = True,
    has_audio: bool = True,
    image_inputs: list[dict] | None = None,
    duration: float | None = None,
    output_size: tuple[int, int] | None = None,
) -> str:
    """Graphe ffmpeg complet. Entrées : 0 = vidéo, 1 = musique (si music), puis images (image_inputs[i]['input'])."""
    edit_settings = edit_settings or {}
    mode = edit_settings.get('fit') or background_mode or BACKGROUND_MODE
    if mode not in FIT_MODES:
        mode = 'blur'
    out_w, out_h = output_size or (TARGET_WIDTH, TARGET_HEIGHT)
    music_volume = max(0.0, min(music_volume, 1.0))
    total = max(0.1, float(duration or 0) or 60.0)  # durée du clip rendu (après vitesse)

    title_enabled = bool(edit_settings.get('title_enabled', False))
    title_text = str(edit_settings.get('title_text') or '').strip()
    title_position_y = int(edit_settings.get('title_position_y', 50))
    title_font_size = max(16, min(160, int(edit_settings.get('title_font_size') or 52)))
    title_color = _drawtext_color(edit_settings.get('title_color'), '#FFFFFF')
    title_box_color = _drawtext_color(edit_settings.get('title_bg_color'), '#000000cc')
    caption_text = str(edit_settings.get('caption_text') or '').strip()
    captions_file = edit_settings.get('captions_file')
    fontfile = edit_settings.get('fontfile') or r'C:\Windows\Fonts\arial.ttf'
    bold_fontfile = edit_settings.get('bold_fontfile') or r'C:\Windows\Fonts\arialbd.ttf'
    if not Path(bold_fontfile).exists():
        bold_fontfile = fontfile
    # Deux niveaux d'échappement ffmpeg : guillemets + « \: ». Sans cela, le « : »
    # de « C:\ » coupait l'option et tout titre incrusté échouait sous Windows.
    fontfile_arg = _escape_filter_path(fontfile)

    def escape_drawtext(value: str) -> str:
        return (
            (value or '')
            .replace('\\', '\\\\')
            .replace(':', '\\:')
            .replace("'", r"\'")
            .replace('%', '\\%')
            .replace('\n', ' ')
        )

    steps: list[str] = []

    speed = max(0.5, min(float(speed), 2.0))
    retime = abs(speed - 1.0) > 1e-3
    # setpts avant fps : on ne filtre pas des images qui seront jetées.
    head = f"[0:v]{_video_speed_chain(speed) + ',' if retime else ''}fps={TARGET_FPS}"
    mirror = ''
    if bool(edit_settings.get('mirror_enabled')):
        vertical = str(edit_settings.get('mirror_direction') or 'horizontal').lower() == 'vertical'
        mirror = 'vflip,' if vertical else 'hflip,'

    if mode == 'crop':
        steps.append(f"{head},scale={out_w}:{out_h}:force_original_aspect_ratio=increase,crop={out_w}:{out_h},{mirror}setsar=1[vbase]")
    elif mode == 'original':
        steps.append(f"{head},scale={out_w}:{out_h},{mirror}setsar=1[vbase]")
    else:
        fg_chain = f"scale={out_w}:{out_h}:force_original_aspect_ratio=decrease,{mirror}setsar=1[v0]"
        if mode == 'bars':
            steps.append(f"{head},{fg_chain}")
            steps.append(f"[v0]pad={out_w}:{out_h}:(ow-iw)/2:(oh-ih)/2:black[vbase]")
        else:
            # Fond flou : calculé en 1/4 de résolution puis agrandi (visuellement
            # équivalent à gblur=sigma=28 en pleine résolution, pour une fraction du coût).
            bw, bh = _even(out_w / BLUR_DOWNSCALE), _even(out_h / BLUR_DOWNSCALE)
            steps.append(f"{head},split=2[fgsrc][bgsrc]")
            steps.append(f"[fgsrc]{fg_chain}")
            steps.append(
                f"[bgsrc]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
                f"crop={bw}:{bh},gblur=sigma={BLUR_SIGMA / BLUR_DOWNSCALE:.2f},"
                f"scale={out_w}:{out_h}:flags=bilinear,setsar=1[bg]"
            )
            steps.append("[bg][v0]overlay=(W-w)/2:(H-h)/2[vbase]")

    current = '[vbase]'
    counter = 0

    def nxt(prefix='v'):
        nonlocal counter
        counter += 1
        return f'[{prefix}{counter}]'

    # Zoom lent (effet « Ken Burns ») sur toute la durée.
    zoom = edit_settings.get('zoom') or {}
    if zoom.get('enabled'):
        amount = _num(zoom.get('amount'), 0.08, 0.01, 0.4)
        label = nxt()
        steps.append(
            f"{current}scale=w='trunc(iw*(1+{amount:.4f}*t/{total:.3f})/2)*2':"
            f"h='trunc(ih*(1+{amount:.4f}*t/{total:.3f})/2)*2':eval=frame,crop={out_w}:{out_h}{label}"
        )
        current = label

    # Images et emojis (sous les sous-titres pour qu'ils restent lisibles).
    for item in image_inputs or []:
        width_px = _even(_num(item.get('w'), 0.25, 0.02, 1.5) * out_w)
        opacity = _num(item.get('opacity'), 1, 0, 1)
        cx = _num(item.get('x'), 0.5, -0.5, 1.5) * out_w
        cy = _num(item.get('y'), 0.5, -0.5, 1.5) * out_h
        src_label, label = nxt('ov'), nxt()
        alpha = f",colorchannelmixer=aa={opacity:.3f}" if opacity < 0.999 else ''
        steps.append(f"[{int(item['input'])}:v]scale={width_px}:-1,format=rgba{alpha}{src_label}")
        steps.append(
            f"{current}{src_label}overlay=x={cx:.0f}-w/2:y={cy:.0f}-h/2:eof_action=repeat{_enable_expr(item, total)}{label}"
        )
        current = label

    if captions_file:
        subtitle_path = _escape_filter_path(captions_file)
        caption_style = str(edit_settings.get('captions_style') or 'bold_bottom').lower()
        font_size = int(edit_settings.get('captions_font_size') or 48)
        if caption_style == 'minimal_top':
            font_size = max(28, font_size - 8)
        elif caption_style == 'karaoke':
            font_size = max(40, font_size)
        force_style = (
            f"FontName=Arial,"
            f"FontSize={font_size},"
            f"PrimaryColour={_ass_color(str(edit_settings.get('captions_color') or '#FFFFFF'))},"
            f"BackColour={_ass_color(str(edit_settings.get('captions_bg_color') or '#000000'))},"
            # BorderStyle=3 : boîte opaque dont la couleur est OutlineColour pour libass.
            f"OutlineColour={_ass_color(str(edit_settings.get('captions_bg_color') or '#000000'))},"
            f"BorderStyle=3,Outline=8,Shadow=0"
            # Alignment et MarginV restent ceux du fichier ASS (cf. vertical_editor historique).
        )
        label = nxt()
        steps.append(f"{current}subtitles=filename='{subtitle_path}':force_style='{force_style}'{label}")
        current = label
    elif caption_text:
        label = nxt()
        steps.append(
            f"{current}drawtext=fontfile='{fontfile_arg}':text='{escape_drawtext(caption_text)}':"
            f"fontcolor=white:fontsize=42:box=1:boxcolor=black@0.6:boxborderw=14:"
            f"x=(w-text_w)/2:y=h-(text_h*2.3){label}"
        )
        current = label

    if title_enabled and title_text:
        title_lines = wrap_title(title_text, title_font_size, out_w)
        multiline = ''
        if len(title_lines) > 1:
            multiline = f":line_spacing={int(title_font_size * 0.2)}"
            if allow_text_align:
                multiline += ':text_align=C'  # ffmpeg >= 6.1 : lignes centrées
        title_file = _text_file('\n'.join(title_lines))
        label = nxt()
        steps.append(
            f"{current}drawtext=fontfile='{fontfile_arg}':textfile='{_escape_filter_path(title_file)}':expansion=none:"
            f"fontcolor={title_color}:fontsize={title_font_size}:box=1:boxcolor={title_box_color}:boxborderw=18{multiline}:"
            f"x=(w-text_w)/2:y={max(16, title_position_y)}{label}"
        )
        current = label

    # Textes libres (accroche, appel à l'action…), positionnés et limités dans le temps.
    for item in edit_settings.get('text_overlays') or []:
        text = strip_emoji(str(item.get('text') or ''))
        if not text:
            continue
        size = int(_num(item.get('font_size'), 64, 16, 220))
        font = _escape_filter_path(bold_fontfile if item.get('bold', True) else fontfile)
        bg = str(item.get('bg_color') or '#00000000')
        box = ''
        if len(bg.lstrip('#')) != 8 or not bg.lower().endswith('00'):
            box = f":box=1:boxcolor={_drawtext_color(bg, '#000000b3')}:boxborderw={max(8, size // 4)}"
        border = ':borderw=3:bordercolor=black@0.85' if not box else ''
        cx = _num(item.get('x'), 0.5, -0.5, 1.5) * out_w
        cy = _num(item.get('y'), 0.3, -0.5, 1.5) * out_h
        align = ':text_align=C' if allow_text_align and '\n' in text else ''
        label = nxt()
        steps.append(
            f"{current}drawtext=fontfile='{font}':textfile='{_escape_filter_path(_text_file(text))}':expansion=none:"
            f"fontcolor={_drawtext_color(item.get('color'), '#FFFFFF')}:fontsize={size}{box}{border}{align}:"
            f"line_spacing={int(size * 0.15)}:x={cx:.0f}-text_w/2:y={cy:.0f}-text_h/2{_enable_expr(item, total)}{label}"
        )
        current = label

    # Barre de progression : se remplit de 0 à 100 % sur la durée du clip.
    # position : bottom | top | border (fait le tour du cadre, sens horaire depuis le coin haut-gauche).
    bar = edit_settings.get('progress_bar') or {}
    if bar.get('enabled'):
        height = int(_num(bar.get('height'), 12, 4, 60))
        position = str(bar.get('position') or 'bottom')
        color = _drawtext_color(bar.get('color'), '#FACC15').split('@')[0]
        if position == 'border':
            perimeter = 2 * out_w + 2 * out_h
            done = f"{perimeter}*t/{total:.3f}"  # longueur parcourue (px)
            segments = [
                # (taille, x, y) : haut -> droite -> bas (droite à gauche) -> gauche (bas vers haut)
                (f"{out_w}x{height}", f"-w+min(w,max(0,{done}))", "0"),
                (f"{height}x{out_h}", f"{out_w - height}", f"-h+min(h,max(0,{done}-{out_w}))"),
                (f"{out_w}x{height}", f"{out_w}-min(w,max(0,{done}-{out_w + out_h}))", f"{out_h - height}"),
                (f"{height}x{out_h}", "0", f"{out_h}-min(h,max(0,{done}-{2 * out_w + out_h}))"),
            ]
        else:
            y = 0 if position == 'top' else out_h - height
            segments = [(f"{out_w}x{height}", f"-w+w*t/{total:.3f}", str(y))]
        for size, x_expr, y_expr in segments:
            src_label, label = nxt('pb'), nxt()
            steps.append(f"color=c={color}:s={size}:r={TARGET_FPS}{src_label}")
            steps.append(f"{current}{src_label}overlay=x='{x_expr}':y='{y_expr}':shortest=1{label}")
            current = label

    fade = bool((edit_settings.get('fade') or {}).get('enabled'))
    video_tail = 'format=yuv420p'
    if fade:
        out_d = min(0.5, total / 4)
        video_tail = f"fade=t=in:st=0:d={min(0.35, total / 4):.3f},fade=t=out:st={max(0, total - out_d):.3f}:d={out_d:.3f},format=yuv420p"
    steps.append(f"{current}{video_tail}[vout]")

    # ---------------------------------------------------------------- audio
    voice_volume = _num(edit_settings.get('voice_volume'), 1, 0, 3)
    if has_audio:
        steps.append(f"[0:a]{_atempo_chain(speed) if retime else 'anull'},volume={voice_volume:.3f}[a0]")
    else:
        steps.append(f"anullsrc=r=48000:cl=stereo,atrim=duration={total:.3f}[a0]")
    if music:
        fade_in = _num(edit_settings.get('music_fade_in'), 0.5, 0, 10)
        fade_out = _num(edit_settings.get('music_fade_out'), 1.0, 0, 10)
        music_chain = f"[1:a]volume={music_volume:.3f}"
        if fade_in > 0:
            music_chain += f",afade=t=in:st=0:d={fade_in:.2f}"
        if fade_out > 0:
            music_chain += f",afade=t=out:st={max(0.0, total - fade_out):.3f}:d={fade_out:.2f}"
        steps.append(f"{music_chain}[a1]")
        if edit_settings.get('music_ducking') and has_audio and voice_volume > 0:
            # La musique baisse automatiquement quand quelqu'un parle.
            steps.append("[a0]asplit=2[a0m][a0sc]")
            steps.append("[a1][a0sc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[a1d]")
            steps.append("[a0m][a1d]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amix]")
        else:
            steps.append("[a0][a1]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[amix]")
        mixed = '[amix]'
    else:
        mixed = '[a0]'
    audio_tail = []
    if fade:
        audio_tail.append(f"afade=t=in:st=0:d=0.25,afade=t=out:st={max(0, total - 0.5):.3f}:d=0.5")
    if edit_settings.get('loudnorm'):
        # Niveau des plateformes (TikTok/Reels/Shorts ~ -14 LUFS), sans saturation.
        audio_tail.append('loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000')
    else:
        audio_tail.append('alimiter=limit=0.95')
    steps.append(f"{mixed}{','.join(audio_tail)}[aout]")

    return ";".join(steps)


def probe_media(path: str | Path, ffmpeg_binary: str = 'ffmpeg') -> dict:
    """Largeur, hauteur, durée et présence d'audio (ffprobe)."""
    ffprobe = 'ffprobe'
    if ffmpeg_binary and Path(ffmpeg_binary).name.lower().startswith('ffmpeg'):
        candidate = Path(ffmpeg_binary).with_name(Path(ffmpeg_binary).name.lower().replace('ffmpeg', 'ffprobe'))
        if candidate.exists():
            ffprobe = str(candidate)
    if ffprobe == 'ffprobe' and not shutil.which('ffprobe'):
        return {}
    try:
        out = subprocess.run(
            [ffprobe, '-v', 'error', '-show_entries', 'stream=codec_type,width,height:stream_side_data=rotation:format=duration',
             '-of', 'json', str(path)],
            capture_output=True, text=True, timeout=60,
        )
        data = json.loads(out.stdout or '{}')
    except Exception:
        return {}
    info = {'has_audio': False}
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
        info['duration'] = float((data.get('format') or {}).get('duration'))
    except (TypeError, ValueError):
        pass
    return info


def output_dimensions(edit_settings: dict | None, source_info: dict | None) -> tuple[int, int]:
    """Taille de sortie : préréglage choisi, ou taille de la source (max 1920 px) en mode « original »."""
    edit_settings = edit_settings or {}
    if (edit_settings.get('fit') == 'original') and source_info and source_info.get('width'):
        width, height = float(source_info['width']), float(source_info['height'])
        ratio = min(1.0, 1920 / max(width, height))
        return _even(width * ratio), _even(height * ratio)
    width = int(_num(edit_settings.get('output_width'), TARGET_WIDTH, 240, 3840))
    height = int(_num(edit_settings.get('output_height'), TARGET_HEIGHT, 240, 3840))
    return _even(width), _even(height)


def render_vertical_clip(
    input_video: str | Path,
    output_video: str | Path,
    background_mode: str = BACKGROUND_MODE,
    speed: float = DEFAULT_SPEED,
    music_path: str | Path | None = None,
    music_volume: float = DEFAULT_MUSIC_VOLUME,
    edit_settings: dict | None = None,
    start: float | None = None,
    duration: float | None = None,
    ffmpeg_binary: str = "ffmpeg",
    preset: str | None = None,
    runner=None,
) -> Path:
    """Rend un clip habillé.

    Si ``start``/``duration`` sont fournis, l'extrait est lu directement dans
    ``input_video`` (seek rapide avant ``-i``) : découpe et rendu en une seule passe.
    ``edit_settings['image_overlays']`` : [{path, x, y, w, opacity, start, end}] (PNG/JPG).
    ``runner`` : remplace ``subprocess.run`` pour lancer ffmpeg (ex. rendu interruptible).
    """
    input_video = Path(input_video)
    output_video = Path(output_video)
    output_video.parent.mkdir(parents=True, exist_ok=True)
    edit_settings = dict(edit_settings or {})

    if not input_video.exists():
        raise FileNotFoundError(f"Video source introuvable: {input_video}")

    music_enabled = bool(music_path)
    music_file = Path(music_path) if music_enabled else None
    if music_enabled and not music_file.exists():
        raise FileNotFoundError(f"Musique introuvable: {music_file}")
    music_start = _num(edit_settings.get('music_start'), 0, 0)

    source_info = probe_media(input_video, ffmpeg_binary)
    has_audio = source_info.get('has_audio', True) if source_info else True
    speed = max(0.5, min(float(speed), 2.0))
    raw_duration = float(duration) if duration is not None else source_info.get('duration')
    if raw_duration is None and start is None:
        raw_duration = 60.0
    elif raw_duration is not None and duration is None and start:
        raw_duration = max(0.1, raw_duration - float(start))
    total = max(0.1, float(raw_duration or 60.0) / speed)
    out_size = output_dimensions(edit_settings, source_info)

    images = []
    for item in edit_settings.get('image_overlays') or []:
        path = Path(str(item.get('path') or ''))
        if path.is_file():
            images.append({**item, 'path': str(path)})
    first_image_input = 2 if music_enabled else 1
    for offset, item in enumerate(images):
        item['input'] = first_image_input + offset

    quality = str(edit_settings.get('quality') or 'standard')
    crf = QUALITY_CRF.get(quality, CRF)

    def _build_cmd(allow_text_align: bool) -> list[str]:
        filter_complex = build_filter_complex(
            background_mode=background_mode,
            speed=speed,
            music=music_enabled,
            music_volume=music_volume,
            edit_settings=edit_settings,
            allow_text_align=allow_text_align,
            has_audio=has_audio,
            image_inputs=images,
            duration=total,
            output_size=out_size,
        )
        return _ffmpeg_command(filter_complex)

    def _ffmpeg_command(filter_complex: str) -> list[str]:
        cmd = [ffmpeg_binary, "-hide_banner", "-loglevel", "error", "-y"]
        if start is not None:
            cmd += ["-ss", f"{max(0.0, float(start)):.3f}"]
        if duration is not None:
            cmd += ["-t", f"{float(duration):.3f}"]
        cmd += ["-i", str(input_video)]
        if music_enabled:
            if music_start > 0:
                cmd += ["-ss", f"{music_start:.3f}"]
            cmd += ["-stream_loop", "-1", "-i", str(music_file)]
        for item in images:
            cmd += ["-loop", "1", "-framerate", str(TARGET_FPS), "-i", item['path']]
        cmd += [
            "-filter_complex",
            filter_complex,
            "-map",
            "[vout]",
            "-map",
            "[aout]",
            "-t",
            f"{total:.3f}",
            "-c:v",
            VIDEO_CODEC,
            "-preset",
            preset or PRESET,
            "-crf",
            str(crf),
            "-c:a",
            AUDIO_CODEC,
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            str(output_video),
        ]
        return cmd

    def _run(cmd):
        (runner or subprocess.run)(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   text=True, encoding="utf-8", errors="replace")

    try:
        try:
            _run(_build_cmd(allow_text_align=True))
        except subprocess.CalledProcessError as exc:
            # ffmpeg < 6.1 ne connaît pas text_align : on relance sans centrer les lignes.
            if 'text_align' not in (exc.stderr or ''):
                raise
            _run(_build_cmd(allow_text_align=False))
    except subprocess.CalledProcessError as exc:
        # Ne pas laisser de fichier partiel, et remonter la vraie erreur ffmpeg.
        output_video.unlink(missing_ok=True)
        raise RuntimeError(f"ffmpeg a échoué ({exc.returncode}) : {(exc.stderr or '')[-800:]}") from exc
    return output_video
