"""
Detection des meilleurs moments a partir des segments scores.
"""

from __future__ import annotations

import csv
import json
from pathlib import Path

from config import STEP_SECONDS, TOP_K_MOMENTS, WINDOW_SECONDS


def _join_text(segments: list[dict]) -> str:
    return " ".join((s.get("text", "") or "").strip() for s in segments).strip()


def _overlap(a_start: float, a_end: float, b_start: float, b_end: float) -> float:
    return max(0.0, min(a_end, b_end) - max(a_start, b_start))


def build_windows(scored_segments: list[dict], window_s: int = WINDOW_SECONDS, step_s: int = STEP_SECONDS) -> list[dict]:
    if not scored_segments:
        return []

    video_start = min(float(s.get("start", 0.0)) for s in scored_segments)
    video_end = max(float(s.get("end", 0.0)) for s in scored_segments)

    windows = []
    t = video_start
    while t < video_end:
        w_start, w_end = t, t + window_s
        overlapping = []
        weighted_score = 0.0

        for seg in scored_segments:
            s_start = float(seg.get("start", 0.0))
            s_end = float(seg.get("end", s_start))
            ov = _overlap(w_start, w_end, s_start, s_end)
            if ov <= 0:
                continue
            seg_duration = max(float(seg.get("duration", s_end - s_start)), 0.001)
            ratio = ov / seg_duration
            weighted_score += float(seg.get("score", 0.0)) * ratio
            overlapping.append(seg)

        if overlapping:
            windows.append(
                {
                    "start": round(w_start, 3),
                    "end": round(min(w_end, video_end), 3),
                    "duration": round(min(w_end, video_end) - w_start, 3),
                    "score": round(weighted_score, 4),
                    "segment_count": len(overlapping),
                    "text_preview": _join_text(overlapping)[:300],
                }
            )
        t += step_s

    return windows


def pick_top_moments(windows: list[dict], top_k: int = TOP_K_MOMENTS, min_gap_s: int = 8) -> list[dict]:
    if not windows:
        return []

    ranked = sorted(windows, key=lambda w: w.get("score", 0.0), reverse=True)
    selected = []

    for cand in ranked:
        c_start = float(cand["start"])
        c_end = float(cand["end"])
        too_close = False
        for s in selected:
            if _overlap(c_start, c_end, float(s["start"]) - min_gap_s, float(s["end"]) + min_gap_s) > 0:
                too_close = True
                break
        if not too_close:
            selected.append(cand)
        if len(selected) >= top_k:
            break

    return sorted(selected, key=lambda w: w["start"])


def save_moments_json(moments: list[dict], path: str | Path) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(moments, ensure_ascii=False, indent=2), encoding="utf-8")
    return path


def save_moments_csv(moments: list[dict], path: str | Path) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(
            f,
            fieldnames=["start", "end", "duration", "score", "segment_count", "text_preview"],
        )
        writer.writeheader()
        for m in moments:
            writer.writerow(m)
    return path

