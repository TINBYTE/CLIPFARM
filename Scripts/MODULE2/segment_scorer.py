"""
Scoring NLP heuristique des segments.
"""

from __future__ import annotations

import re

from config import (
    KEYWORDS,
    WEIGHT_ENTITIES,
    WEIGHT_EXCLAMATION,
    WEIGHT_KEYWORDS,
    WEIGHT_QUESTION,
    WEIGHT_WORD_DENSITY,
)

WORD_RE = re.compile(r"\b[\w'-]+\b", flags=re.UNICODE)
ENTITY_RE = re.compile(r"\b[A-Z][a-z]{2,}\b")
QUESTION_WORDS = {
    "pourquoi",
    "comment",
    "quand",
    "where",
    "why",
    "how",
    "what",
    "who",
}


def _safe_lower(text: str) -> str:
    return (text or "").lower()


def score_text(text: str, duration: float) -> tuple[float, dict]:
    tokens = WORD_RE.findall(text or "")
    wc = len(tokens)
    duration = max(duration, 1.0)
    words_per_sec = wc / duration

    lower = _safe_lower(text)
    q_marks = (text or "").count("?")
    e_marks = (text or "").count("!")
    question_hits = sum(1 for w in QUESTION_WORDS if f" {w} " in f" {lower} ")
    keyword_hits = sum(1 for w in KEYWORDS if f" {w} " in f" {lower} ")
    entity_hits = len(ENTITY_RE.findall(text or ""))

    details = {
        "word_count": wc,
        "words_per_sec": round(words_per_sec, 3),
        "question_marks": q_marks,
        "question_words": question_hits,
        "exclamation_marks": e_marks,
        "entity_hits": entity_hits,
        "keyword_hits": keyword_hits,
    }

    score = (
        WEIGHT_WORD_DENSITY * min(words_per_sec, 5.0)
        + WEIGHT_QUESTION * (q_marks + question_hits)
        + WEIGHT_EXCLAMATION * e_marks
        + WEIGHT_ENTITIES * entity_hits
        + WEIGHT_KEYWORDS * keyword_hits
    )
    return round(score, 4), details


def score_segments(segments: list[dict]) -> list[dict]:
    out = []
    for seg in segments:
        start = float(seg.get("start", 0))
        end = float(seg.get("end", start))
        text = str(seg.get("text", ""))
        duration = max(end - start, 0.0)
        score, details = score_text(text=text, duration=duration)
        out.append(
            {
                **seg,
                "duration": round(duration, 3),
                "score": score,
                "score_details": details,
            }
        )
    return out

