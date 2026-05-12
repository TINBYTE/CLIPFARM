"""
Montage vertical 9:16 en conservant toute l'image.
"""

from __future__ import annotations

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
) -> str:
    mode = background_mode or BACKGROUND_MODE
    music_volume = max(0.0, min(music_volume, 1.0))

    # v0 = foreground scaled to fit 1080x1920 while keeping full frame
    fg = (
        f"[0:v]fps={TARGET_FPS},"
        f"{_video_speed_chain(speed)},"
        f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=decrease,"
        "setsar=1[v0]"
    )

    if mode == "bars":
        bg = f"[v0]pad={TARGET_WIDTH}:{TARGET_HEIGHT}:(ow-iw)/2:(oh-ih)/2:black[vout]"
    else:
        # background blur using duplicated source
        bg = (
            f"[0:v]fps={TARGET_FPS},"
            f"{_video_speed_chain(speed)},"
            f"scale={TARGET_WIDTH}:{TARGET_HEIGHT}:force_original_aspect_ratio=increase,"
            f"crop={TARGET_WIDTH}:{TARGET_HEIGHT},gblur=sigma=28[bg];"
            "[bg][v0]overlay=(W-w)/2:(H-h)/2[vout]"
        )

    # Audio
    base_audio = f"[0:a]{_atempo_chain(speed)}[a0]"
    if music:
        # loop short music to match duration
        music_audio = f"[1:a]aloop=loop=-1:size=2147483647,volume={music_volume:.3f}[a1]"
        mix = "[a0][a1]amix=inputs=2:duration=first:dropout_transition=2[aout]"
        return ";".join([fg, bg, base_audio, music_audio, mix])
    return ";".join([fg, bg, base_audio, "[a0]anull[aout]"])


def render_vertical_clip(
    input_video: str | Path,
    output_video: str | Path,
    background_mode: str = BACKGROUND_MODE,
    speed: float = DEFAULT_SPEED,
    music_path: str | Path | None = None,
    music_volume: float = DEFAULT_MUSIC_VOLUME,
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

