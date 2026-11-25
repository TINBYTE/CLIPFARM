"""
Montage vertical 9:16 en conservant toute l'image.
"""

from __future__ import annotations

import hashlib
import os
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


TITLE_SIDE_MARGIN = 60
TITLE_MAX_LINES = 3


def wrap_title(text: str, font_size: int) -> list[str]:
    """Coupe le titre en lignes qui tiennent dans 1080 px (même règle que l'aperçu)."""
    max_chars = max(8, int((TARGET_WIDTH - 2 * TITLE_SIDE_MARGIN) / (font_size * 0.56)))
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


def build_filter_complex(
    background_mode: str,
    speed: float,
    music: bool,
    music_volume: float,
    edit_settings: dict | None = None,
    allow_text_align: bool = True,
) -> str:
    mode = background_mode or BACKGROUND_MODE
    music_volume = max(0.0, min(music_volume, 1.0))
    edit_settings = edit_settings or {}

    title_enabled = bool(edit_settings.get('title_enabled', False))
    title_text = str(edit_settings.get('title_text') or '').strip()
    title_position_y = int(edit_settings.get('title_position_y', 50))
    title_font_size = max(16, min(160, int(edit_settings.get('title_font_size') or 52)))
    title_color = _drawtext_color(edit_settings.get('title_color'), '#FFFFFF')
    title_box_color = _drawtext_color(edit_settings.get('title_bg_color'), '#000000cc')
    caption_text = str(edit_settings.get('caption_text') or '').strip()
    captions_file = edit_settings.get('captions_file')
    fontfile = edit_settings.get('fontfile') or r'C:\Windows\Fonts\arial.ttf'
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
    fg_chain = (
        f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=decrease,"
        f"{mirror}setsar=1[v0]"
    )

    if mode == 'bars':
        steps.append(f"{head},{fg_chain}")
        steps.append(f"[v0]pad={TARGET_WIDTH}:{TARGET_HEIGHT}:(ow-iw)/2:(oh-ih)/2:black[vbase]")
    else:
        # Fond flou : calculé en 1/4 de résolution puis agrandi. Visuellement
        # équivalent à gblur=sigma=28 en 1080x1920, pour une fraction du coût.
        bw, bh = TARGET_WIDTH // BLUR_DOWNSCALE, TARGET_HEIGHT // BLUR_DOWNSCALE
        steps.append(f"{head},split=2[fgsrc][bgsrc]")
        steps.append(f"[fgsrc]{fg_chain}")
        steps.append(
            f"[bgsrc]scale={bw}:{bh}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
            f"crop={bw}:{bh},gblur=sigma={BLUR_SIGMA / BLUR_DOWNSCALE:.2f},"
            f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:flags=bilinear,setsar=1[bg]"
        )
        steps.append("[bg][v0]overlay=(W-w)/2:(H-h)/2[vbase]")

    current = '[vbase]'

    if captions_file:
        subtitle_path = _escape_filter_path(captions_file)
        caption_style = str(edit_settings.get('captions_style') or 'bold_bottom').lower()
        font_size = int(edit_settings.get('captions_font_size') or 48)
        if caption_style == 'minimal_top':
            font_size = max(28, font_size - 8)
        elif caption_style == 'karaoke':
            font_size = max(40, font_size)

        margin_v = int(edit_settings.get('captions_position_v') or 80)
        alignment = 2 if caption_style != 'minimal_top' else 8
        if caption_style == 'minimal_top':
            margin_v = max(margin_v, 60)

        force_style = (
            f"FontName=Arial,"
            f"FontSize={font_size},"
            f"PrimaryColour={_ass_color(str(edit_settings.get('captions_color') or '#FFFFFF'))},"
            f"BackColour={_ass_color(str(edit_settings.get('captions_bg_color') or '#000000'))},"
            # BorderStyle=3 : boîte opaque dont la couleur est OutlineColour pour libass.
            f"OutlineColour={_ass_color(str(edit_settings.get('captions_bg_color') or '#000000'))},"
            f"BorderStyle=3,Outline=8,Shadow=0"
            # Alignment et MarginV restent ceux du fichier ASS : via force_style, ffmpeg
            # les lit en alignement SSA historique (sous-titres au milieu à gauche).
        )
        steps.append(f"{current}subtitles=filename='{subtitle_path}':force_style='{force_style}'[vsub]")
        current = '[vsub]'
    elif caption_text:
        steps.append(
            f"{current}drawtext=fontfile='{fontfile_arg}':text='{escape_drawtext(caption_text)}':"
            f"fontcolor=white:fontsize=42:box=1:boxcolor=black@0.6:boxborderw=14:"
            f"x=(w-text_w)/2:y=h-(text_h*2.3)[vsub]"
        )
        current = '[vsub]'

    if title_enabled and title_text:
        title_lines = wrap_title(title_text, title_font_size)
        multiline = ''
        if len(title_lines) > 1:
            multiline = f":line_spacing={int(title_font_size * 0.2)}"
            if allow_text_align:
                multiline += ':text_align=C'  # ffmpeg >= 6.1 : lignes centrées
        # Texte passé par fichier (textfile) : les retours à la ligne et caractères
        # spéciaux n'ont pas à être échappés dans le filtre (ffmpeg 7 sous Windows
        # refuse un saut de ligne écrit directement dans text=...).
        title_content = '\n'.join(title_lines)
        title_dir = Path(tempfile.gettempdir()) / 'clipfarm'
        title_dir.mkdir(exist_ok=True)
        title_file = title_dir / f"title_{hashlib.sha1(title_content.encode('utf-8')).hexdigest()[:16]}.txt"
        title_file.write_text(title_content, encoding='utf-8')
        steps.append(
            f"{current}drawtext=fontfile='{fontfile_arg}':textfile='{_escape_filter_path(title_file)}':expansion=none:"
            f"fontcolor={title_color}:fontsize={title_font_size}:box=1:boxcolor={title_box_color}:boxborderw=18{multiline}:"
            f"x=(w-text_w)/2:y={max(16, title_position_y)},format=yuv420p[vout]"
        )
    else:
        steps.append(f"{current}format=yuv420p[vout]")

    base_audio = f"[0:a]{_atempo_chain(speed) if retime else 'anull'}[a0]"
    if music:
        music_audio = f"[1:a]aloop=loop=-1:size=2147483647,volume={music_volume:.3f}[a1]"
        mix = "[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]"
        steps.extend([base_audio, music_audio, mix])
    else:
        steps.extend([base_audio, "[a0]anull[aout]"])

    return ";".join(steps)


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
) -> Path:
    """Rend un clip vertical 9:16.

    Si ``start``/``duration`` sont fournis, l'extrait est lu directement dans
    ``input_video`` (seek rapide avant ``-i``) : découpe et rendu se font en une
    seule passe, sans fichier intermédiaire ré-encodé.
    """
    input_video = Path(input_video)
    output_video = Path(output_video)
    output_video.parent.mkdir(parents=True, exist_ok=True)

    if not input_video.exists():
        raise FileNotFoundError(f"Video source introuvable: {input_video}")

    music_enabled = bool(music_path)
    music_file = Path(music_path) if music_enabled else None
    if music_enabled and not music_file.exists():
        raise FileNotFoundError(f"Musique introuvable: {music_file}")

    def _build_cmd(allow_text_align: bool) -> list[str]:
        filter_complex = build_filter_complex(
            background_mode=background_mode,
            speed=speed,
            music=music_enabled,
            music_volume=music_volume,
            edit_settings=edit_settings,
            allow_text_align=allow_text_align,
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
            cmd += ["-stream_loop", "-1", "-i", str(music_file)]
        cmd += [
            "-filter_complex",
            filter_complex,
            "-map",
            "[vout]",
            "-map",
            "[aout]",
            "-c:v",
            VIDEO_CODEC,
            "-preset",
            preset or PRESET,
            "-crf",
            str(CRF),
            "-c:a",
            AUDIO_CODEC,
            "-movflags",
            "+faststart",
            str(output_video),
        ]

        return cmd

    def _run(cmd):
        subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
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

