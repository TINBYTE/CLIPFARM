"""
Transcription depuis sous-titres existants ou via Whisper.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

from config import (
    LOG_DIR,
    WHISPER_COMPUTE_TYPE,
    WHISPER_DEVICE,
    WHISPER_MODEL,
)
from utils.logger import get_logger

logger = get_logger("clip_farming.module2.transcriber", LOG_DIR)

TIMESTAMP_RE = re.compile(
    r"(?P<start>\d{2}:\d{2}:\d{2}\.\d{3}|\d{2}:\d{2}:\d{2},\d{3})\s*-->\s*"
    r"(?P<end>\d{2}:\d{2}:\d{2}\.\d{3}|\d{2}:\d{2}:\d{2},\d{3})"
)


def _to_seconds(ts: str) -> float:
    ts = ts.replace(",", ".")
    hh, mm, rest = ts.split(":")
    ss, ms = rest.split(".")
    return int(hh) * 3600 + int(mm) * 60 + int(ss) + int(ms) / 1000


def _normalize_text(lines: list[str]) -> str:
    text = " ".join(line.strip() for line in lines if line.strip())
    text = re.sub(r"\s+", " ", text).strip()
    return text


def parse_subtitle_file(path: str | Path) -> list[dict]:
    path = Path(path)
    if not path.exists():
        raise FileNotFoundError(f"Sous-titre introuvable: {path}")

    content = path.read_text(encoding="utf-8", errors="replace")
    lines = content.splitlines()

    segments: list[dict] = []
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        match = TIMESTAMP_RE.search(line)
        if not match:
            i += 1
            continue

        start = _to_seconds(match.group("start"))
        end = _to_seconds(match.group("end"))
        i += 1
        buffer: list[str] = []
        while i < len(lines) and lines[i].strip():
            if lines[i].startswith("NOTE") or lines[i].strip().isdigit():
                i += 1
                continue
            buffer.append(lines[i])
            i += 1

        text = _normalize_text(buffer)
        if text:
            segments.append({"start": start, "end": end, "text": text})
        i += 1

    logger.info(f"{len(segments)} segments extraits depuis {path.name}")
    return segments


def transcribe_with_whisper(video_path: str | Path) -> list[dict]:
    video_path = Path(video_path)
    if not video_path.exists():
        raise FileNotFoundError(f"Video introuvable: {video_path}")

    try:
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise RuntimeError(
            "faster-whisper non installe. Lancez: pip install -r requirements.txt"
        ) from exc

    logger.info(
        "Chargement Whisper (%s, device=%s, compute_type=%s)...",
        WHISPER_MODEL,
        WHISPER_DEVICE,
        WHISPER_COMPUTE_TYPE,
    )
    model = WhisperModel(
        WHISPER_MODEL,
        device=WHISPER_DEVICE,
        compute_type=WHISPER_COMPUTE_TYPE,
    )

    logger.info("Transcription en cours...")
    transcript, _info = model.transcribe(str(video_path), vad_filter=True)

    segments = []
    for seg in transcript:
        text = (seg.text or "").strip()
        if not text:
            continue
        segments.append(
            {
                "start": float(seg.start),
                "end": float(seg.end),
                "text": text,
            }
        )

    logger.info("Transcription terminee: %s segments", len(segments))
    return segments


def write_segments_json(segments: list[dict], out_path: str | Path) -> Path:
    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(segments, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return out_path

