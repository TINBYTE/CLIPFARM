"""
Decoupage automatique des moments en clips via ffmpeg.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path


def _run_ffmpeg(input_video: Path, start: float, duration: float, output_path: Path) -> None:
    cmd = [
        "ffmpeg",
        "-y",
        "-ss",
        f"{start:.3f}",
        "-i",
        str(input_video),
        "-t",
        f"{duration:.3f}",
        "-c:v",
        "libx264",
        "-preset",
        "fast",
        "-crf",
        "22",
        "-c:a",
        "aac",
        "-b:a",
        "128k",
        str(output_path),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def load_moments(path: str | Path) -> list[dict]:
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"Fichier moments introuvable: {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def cut_moments_to_clips(
    input_video: str | Path,
    moments: list[dict],
    output_dir: str | Path,
    prefix: str = "clip",
) -> list[Path]:
    input_video = Path(input_video)
    if not input_video.exists():
        raise FileNotFoundError(f"Video introuvable: {input_video}")

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    produced: list[Path] = []
    for i, moment in enumerate(moments, 1):
        start = float(moment.get("start", 0.0))
        end = float(moment.get("end", start))
        duration = max(end - start, 0.1)
        output_path = output_dir / f"{prefix}_{i:02d}_{int(start)}s_{int(end)}s.mp4"
        _run_ffmpeg(input_video=input_video, start=start, duration=duration, output_path=output_path)
        produced.append(output_path)

    return produced

