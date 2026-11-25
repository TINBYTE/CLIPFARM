"""Import d'une transcription faite ailleurs (site web, autre logiciel).

Formats acceptés (détection automatique) :
- SRT / VTT (``00:00:01,000 --> 00:00:04,000``) ;
- JSON : liste de segments, ou objet avec ``segments`` / ``utterances`` /
  ``transcription`` (whisper.cpp) / ``results.utterances`` (Deepgram) ;
  clés ``start``/``end``, ``start_time``/``end_time``, ``from``/``to``,
  ``offsets`` (ms) ; secondes, millisecondes ou ``HH:MM:SS`` ;
- texte horodaté : ``[00:01:02] texte``, ``0:05 texte``, ``00:01 - 00:04 texte``,
  ou un horodatage seul sur une ligne suivi du texte ;
- texte brut sans horodatage : le temps est réparti sur la durée de la vidéo
  au prorata du nombre de caractères (``estimated_timing=True``).

Le module ne dépend pas de Django : ``parse_transcript`` est testable seul.
"""
from __future__ import annotations

import json
import re

MAX_IMPORT_BYTES = 20 * 1024 * 1024

_TS = r'(?:\d{1,2}:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?'
_CUE_RE = re.compile(rf'^\s*({_TS})\s*-->\s*({_TS})')
_LINE_RANGE_RE = re.compile(rf'^\s*[\[(]?\s*({_TS})\s*[\])]?\s*(?:-->|–|—|-)\s*[\[(]?\s*({_TS})\s*[\])]?\s*[:\-–—]?\s*(.*)$')
_LINE_TS_RE = re.compile(rf'^\s*[\[(]?\s*({_TS})\s*[\])]?\s*[:\-–—|]?\s*(.*)$')
_TAG_RE = re.compile(r'<[^>]+>|\{\\[^}]*\}')
_SPEAKER_ONLY_RE = re.compile(r'^\s*(?:speaker|locuteur|intervenant)\s*\d*\s*:?\s*$', re.I)


class TranscriptImportError(ValueError):
    """Contenu illisible ou vide ; le message est affiché tel quel à l'utilisateur."""


def parse_timestamp(value) -> float:
    if isinstance(value, (int, float)):
        return float(value)
    text = str(value).strip().replace(',', '.')
    if not text:
        raise ValueError('horodatage vide')
    if ':' not in text:
        return float(text)
    parts = [float(p) for p in text.split(':')]
    seconds = 0.0
    for part in parts:
        seconds = seconds * 60 + part
    return seconds


def _clean_text(text: str) -> str:
    text = _TAG_RE.sub('', text or '')
    return re.sub(r'\s+', ' ', text).strip()


# --------------------------------------------------------------------------- SRT / VTT

def _parse_cues(content: str) -> list[dict]:
    segments: list[dict] = []
    current = None
    for raw_line in content.splitlines():
        line = raw_line.strip('﻿').rstrip()
        match = _CUE_RE.match(line)
        if match:
            if current and current['text']:
                segments.append(current)
            current = {'start': parse_timestamp(match.group(1)), 'end': parse_timestamp(match.group(2)), 'text': ''}
            continue
        if current is None:
            continue
        if not line.strip():
            if current['text']:
                segments.append(current)
            current = None
            continue
        if line.strip().isdigit() and not current['text']:
            continue
        current['text'] = (current['text'] + ' ' + _clean_text(line)).strip()
    if current and current['text']:
        segments.append(current)
    return segments


# --------------------------------------------------------------------------- JSON

def _pick(item: dict, *keys):
    for key in keys:
        if key in item and item[key] not in (None, ''):
            return item[key]
    return None


def _json_items(data):
    if isinstance(data, list):
        return data
    if not isinstance(data, dict):
        return None
    for key in ('segments', 'utterances', 'transcription', 'chunks', 'cues', 'items'):
        if isinstance(data.get(key), list):
            return data[key]
    results = data.get('results')
    if isinstance(results, dict) and isinstance(results.get('utterances'), list):
        return results['utterances']
    if isinstance(results, list):
        return results
    return None


def _parse_json(content: str, duration: float | None) -> list[dict]:
    try:
        data = json.loads(content)
    except json.JSONDecodeError as exc:
        raise TranscriptImportError(f'JSON invalide : {exc}') from exc
    items = _json_items(data)
    if not items:
        if isinstance(data, dict) and isinstance(data.get('text'), str):
            return [{'start': None, 'end': None, 'text': data['text']}]
        raise TranscriptImportError('JSON reconnu mais aucune liste de segments trouvée (clés attendues : segments, utterances…).')

    segments: list[dict] = []
    millis = False
    for item in items:
        if not isinstance(item, dict):
            continue
        text = _pick(item, 'text', 'transcript', 'content', 'sentence')
        if text is None:
            continue
        start = end = None
        if isinstance(item.get('offsets'), dict):
            start, end = item['offsets'].get('from'), item['offsets'].get('to')
            millis = True
        elif isinstance(item.get('timestamp'), (list, tuple)) and len(item['timestamp']) == 2:
            start, end = item['timestamp']
        elif isinstance(item.get('timestamps'), dict):
            start, end = item['timestamps'].get('from'), item['timestamps'].get('to')
        else:
            start = _pick(item, 'start', 'start_time', 'startTime', 'begin', 'from', 'start_ms')
            end = _pick(item, 'end', 'end_time', 'endTime', 'stop', 'to', 'end_ms')
            if 'start_ms' in item:
                millis = True
        segments.append({
            'start': None if start is None else parse_timestamp(start),
            'end': None if end is None else parse_timestamp(end),
            'text': _clean_text(str(text)),
        })

    if not millis:
        ends = [s['end'] or s['start'] or 0 for s in segments]
        max_end = max(ends) if ends else 0
        all_int = all(float(s['start'] or 0).is_integer() for s in segments)
        if max_end > 0 and all_int and (
            (duration and max_end > duration * 3) or (not duration and max_end > 36000)
        ):
            millis = True
    if millis:
        for s in segments:
            s['start'] = None if s['start'] is None else s['start'] / 1000.0
            s['end'] = None if s['end'] is None else s['end'] / 1000.0
    return segments


# --------------------------------------------------------------------------- texte

def _parse_timestamped_text(content: str) -> list[dict] | None:
    lines = [l.strip('﻿').strip() for l in content.splitlines()]
    stamped = 0
    segments: list[dict] = []
    current = None
    for line in lines:
        if not line:
            continue
        range_match = _LINE_RANGE_RE.match(line)
        ts_match = None if range_match else _LINE_TS_RE.match(line)
        if range_match or ts_match:
            stamped += 1
            if current and current['text']:
                segments.append(current)
            if range_match:
                current = {'start': parse_timestamp(range_match.group(1)), 'end': parse_timestamp(range_match.group(2)), 'text': _clean_text(range_match.group(3))}
            else:
                current = {'start': parse_timestamp(ts_match.group(1)), 'end': None, 'text': _clean_text(ts_match.group(2))}
            continue
        if _SPEAKER_ONLY_RE.match(line):
            continue
        if current is None:
            current = {'start': 0.0, 'end': None, 'text': ''}
        current['text'] = (current['text'] + ' ' + _clean_text(line)).strip()
    if current and current['text']:
        segments.append(current)
    if stamped < 2:
        return None
    return segments


def _split_plain_text(content: str, duration: float | None) -> list[dict]:
    if not duration or duration <= 0:
        raise TranscriptImportError(
            "Texte sans horodatage : impossible de placer les phrases car la durée de la vidéo est inconnue. "
            'Exporte plutôt en SRT ou VTT depuis le site de transcription.'
        )
    text = _clean_text(content)
    sentences = [s.strip() for s in re.split(r'(?<=[.!?؟…])\s+', text) if s.strip()]
    chunks: list[str] = []
    buffer = ''
    for sentence in sentences:
        words = sentence.split()
        # découpe les phrases très longues (texte sans ponctuation)
        while len(words) > 25:
            chunks.append(' '.join(words[:20]))
            words = words[20:]
        sentence = ' '.join(words)
        if buffer and len(buffer) + len(sentence) > 160:
            chunks.append(buffer)
            buffer = sentence
        else:
            buffer = f'{buffer} {sentence}'.strip()
    if buffer:
        chunks.append(buffer)
    total_chars = sum(len(c) for c in chunks) or 1
    position = 0.0
    segments = []
    for chunk in chunks:
        length = duration * len(chunk) / total_chars
        segments.append({'start': position, 'end': position + length, 'text': chunk})
        position += length
    return segments


# --------------------------------------------------------------------------- normalisation

def _normalize(segments: list[dict], duration: float | None) -> list[dict]:
    segments = [s for s in segments if s.get('text')]
    if any(s['start'] is None for s in segments):
        return []
    segments.sort(key=lambda s: s['start'])
    for index, seg in enumerate(segments):
        next_start = segments[index + 1]['start'] if index + 1 < len(segments) else None
        if seg['end'] is None or seg['end'] <= seg['start']:
            if next_start is not None and next_start > seg['start']:
                seg['end'] = next_start
            elif duration and duration > seg['start']:
                seg['end'] = min(duration, seg['start'] + max(2.0, len(seg['text']) / 15))
            else:
                seg['end'] = seg['start'] + max(2.0, len(seg['text']) / 15)
        elif next_start is not None and next_start > seg['start'] and seg['end'] > next_start:
            # Blocs qui se chevauchent (ex. NoteGPT : un bloc toutes les ~32 s,
            # chacun marqué ~66 s). Le texte d'un bloc s'arrête où commence le
            # suivant : sans cette coupe, les sous-titres dérivent et se superposent.
            seg['end'] = next_start
        seg['start'] = round(max(0.0, float(seg['start'])), 3)
        seg['end'] = round(max(seg['start'] + 0.2, float(seg['end'])), 3)
    return segments


def detect_format(content: str, filename: str | None = None) -> str:
    name = (filename or '').lower()
    stripped = content.lstrip('﻿ \r\n\t')
    if name.endswith('.json') or stripped[:1] == '{' or re.match(r'\[\s*[{\]]', stripped):
        return 'json'
    if name.endswith('.vtt') or stripped.startswith('WEBVTT'):
        return 'vtt'
    if name.endswith('.srt') or any(_CUE_RE.match(l) for l in content.splitlines()[:40]):
        return 'srt'
    return 'txt'


def parse_transcript(content: str, filename: str | None = None, duration: float | None = None) -> dict:
    """Retourne ``{'segments': [...], 'format': str, 'estimated_timing': bool}``."""
    if content is None or not content.strip():
        raise TranscriptImportError('La transcription est vide.')
    content = content.replace('\r\n', '\n').replace('\r', '\n')
    fmt = detect_format(content, filename)
    estimated = False

    if fmt == 'json':
        segments = _parse_json(content, duration)
        if segments and all(s['start'] is None for s in segments):
            segments = _split_plain_text(' '.join(s['text'] for s in segments), duration)
            estimated = True
    elif fmt in ('srt', 'vtt'):
        segments = _parse_cues(content)
    else:
        segments = _parse_timestamped_text(content)
        if segments is None:
            fmt = 'txt-plain'
            segments = _split_plain_text(content, duration)
            estimated = True
        else:
            fmt = 'txt-timestamps'

    segments = _normalize(segments, duration)
    if not segments:
        raise TranscriptImportError("Aucun segment lisible trouvé. Formats acceptés : SRT, VTT, JSON, TXT (horodaté ou non).")
    return {'segments': segments, 'format': fmt, 'estimated_timing': estimated}
