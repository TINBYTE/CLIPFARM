"""
Montage vertical 9:16 en conservant toute l'image.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

from config import (
    AUDIO_CODEC,
    BACKGROUND_MODE,
    CRF,
    DEFAULT_MUSIC_VOLUME,
    DEFAULT_SPEED,
    PRESET,
    TARGET_FPS,
    TARGET_HEIGHT,
    TARGET_WIDTH,
    VIDEO_CODEC,
)


def _atempo_chain(speed: float) -> str:
    speed = max(0.5, min(speed, 2.0))
    return f"atempo={speed:.5f}"


def _video_speed_chain(speed: float) -> str:
    speed = max(0.5, min(speed, 2.0))
    return f"setpts=PTS/{speed:.5f}"


def build_filter_complex(
    background_mode: str,
    speed: float,
    music: bool,
    music_volume: float,
    edit_settings: dict | None = None,
) -> str:
    mode = background_mode or BACKGROUND_MODE
    music_volume = max(0.0, min(music_volume, 1.0))
    edit_settings = edit_settings or {}

    title_enabled = bool(edit_settings.get('title_enabled', False))
    title_text = str(edit_settings.get('title_text') or '').strip()
    title_position_y = int(edit_settings.get('title_position_y', 50))
    caption_text = str(edit_settings.get('caption_text') or '').strip()
    captions_file = edit_settings.get('captions_file')
    fontfile = edit_settings.get('fontfile') or r'C:\Windows\Fonts\arial.ttf'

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

    fg = (
        f"[0:v]fps={TARGET_FPS},"
        f"{_video_speed_chain(speed)},"
        f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=decrease,"
        "setsar=1[v0]"
    )
    if bool(edit_settings.get('mirror_enabled')):
        if str(edit_settings.get('mirror_direction') or 'horizontal').lower() == 'vertical':
            fg = fg.replace('setsar=1[v0]', 'vflip,setsar=1[v0]')
        else:
            fg = fg.replace('setsar=1[v0]', 'hflip,setsar=1[v0]')
    steps.append(fg)

    if mode == 'bars':
        steps.append(f"[v0]pad={TARGET_WIDTH}:{TARGET_HEIGHT}:(ow-iw)/2:(oh-ih)/2:black[vbase]")
    else:
        steps.append(
            f"[0:v]fps={TARGET_FPS},{_video_speed_chain(speed)},"
            f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=increase,"
            f"crop={TARGET_WIDTH}:{TARGET_HEIGHT},gblur=sigma=28[bg]"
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
            f"OutlineColour=&H00000000,"
            f"BorderStyle=3,Outline=2,Shadow=1,"
            f"Alignment={alignment},MarginV={margin_v}"
        )
        steps.append(f"{current}subtitles=filename='{subtitle_path}':force_style='{force_style}'[vsub]")
        current = '[vsub]'
    elif caption_text:
        steps.append(
            f"{current}drawtext=fontfile='{fontfile}':text='{escape_drawtext(caption_text)}':"
            f"fontcolor=white:fontsize=42:box=1:boxcolor=black@0.6:boxborderw=14:"
            f"x=(w-text_w)/2:y=h-(text_h*2.3)[vsub]"
        )
        current = '[vsub]'

    if title_enabled and title_text:
        steps.append(
            f"{current}drawtext=fontfile='{fontfile}':text='{escape_drawtext(title_text)}':"
            f"fontcolor=white:fontsize=52:box=1:boxcolor=black@0.55:boxborderw=18:"
            f"x=(w-text_w)/2:y={max(16, title_position_y)}[vout]"
        )
    else:
        steps.append(f"{current}copy[vout]")

    base_audio = f"[0:a]{_atempo_chain(speed)}[a0]"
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
) -> Path:
    input_video = Path(input_video)
    output_video = Path(output_video)
    output_video.parent.mkdir(parents=True, exist_ok=True)

    if not input_video.exists():
        raise FileNotFoundError(f"Video source introuvable: {input_video}")

    music_enabled = bool(music_path)
    music_file = Path(music_path) if music_enabled else None
    if music_enabled and not music_file.exists():
        raise FileNotFoundError(f"Musique introuvable: {music_file}")

    filter_complex = build_filter_complex(
        background_mode=background_mode,
        speed=speed,
        music=music_enabled,
        music_volume=music_volume,
        edit_settings=edit_settings,
    )

    cmd = ["ffmpeg", "-y", "-i", str(input_video)]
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
        PRESET,
        "-crf",
        str(CRF),
        "-c:a",
        AUDIO_CODEC,
        "-movflags",
        "+faststart",
        str(output_video),
    ]

    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    return output_video

