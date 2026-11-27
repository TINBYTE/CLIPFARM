"""Sous-titres YouTube : téléchargement des bonnes pistes et conversion en segments.

YouTube propose pour une vidéo :
- des sous-titres manuels (rares) ;
- une piste automatique dans la langue parlée, nommée « <langue>-orig »
  (ex. ar-orig) : la vraie reconnaissance vocale de YouTube ;
- ~150 traductions automatiques de cette piste (en, fr, es…).

yt-dlp sans « subtitleslangs » ne prend que l'anglais, c'est-à-dire une traduction.
On télécharge donc : tous les manuels, la piste originale, la langue de la vidéo et
ar / fr / en, au format json3 (texte propre + horodatage au mot), manuels et
automatiques dans deux dossiers séparés pour savoir d'où vient chaque piste.
Seules les pistes dans la langue parlée servent de transcription ; les autres
(traductions) restent disponibles pour une traduction ou un usage manuel.
"""
import json
import logging
import os
import re
from pathlib import Path

import yt_dlp

from .transcript_cleanup import is_hallucination, normalize_text, split_into_subtitles

logger = logging.getLogger(__name__)

SUBTITLES_DIRNAME = 'subtitles'
EXTRA_LANGS = ('ar', 'fr', 'en')
SUB_FORMAT = 'json3/vtt/best'
_SUB_EXTS = ('.json3', '.vtt', '.srv3', '.srt', '.ttml')


def _base_lang(code):
    return (code or '').split('-')[0].lower()


def wanted_languages(info):
    """(manuels, automatiques) à télécharger. SUBTITLE_LANGS=all pour tout prendre."""
    manual = [k for k in (info.get('subtitles') or {}) if k != 'live_chat']
    auto_available = list((info.get('automatic_captions') or {}).keys())
    if os.environ.get('SUBTITLE_LANGS', '').strip().lower() == 'all':
        return manual, auto_available
    spoken = _base_lang(info.get('language'))
    auto = [k for k in auto_available if k.endswith('-orig')]
    for lang in (spoken, *EXTRA_LANGS):
        # « ar » = copie de « ar-orig » quand la vidéo est en arabe : inutile de la redemander.
        if lang and lang in auto_available and lang not in auto and f'{lang}-orig' not in auto:
            auto.append(lang)
    return manual, auto


def _fetch(url, out_dir, langs, automatic):
    if not langs:
        return
    out_dir.mkdir(parents=True, exist_ok=True)
    opts = {
        'quiet': True,
        'no_warnings': True,
        'noprogress': True,
        'skip_download': True,
        'noplaylist': True,
        'writesubtitles': not automatic,
        'writeautomaticsub': automatic,
        'subtitleslangs': langs,
        'subtitlesformat': SUB_FORMAT,
        'sleep_interval_subtitles': 1,  # évite les HTTP 429 de YouTube
        'outtmpl': {'default': str(out_dir / '%(id)s.%(ext)s')},
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        ydl.download([url])


def download_subtitles(url, dest_dir, info=None):
    """Télécharge les pistes utiles dans dest_dir/subtitles/{manual,auto}/. Renvoie la liste des pistes."""
    if info is None:
        with yt_dlp.YoutubeDL({'quiet': True, 'no_warnings': True, 'noplaylist': True}) as ydl:
            info = ydl.extract_info(url, download=False)
    manual, auto = wanted_languages(info)
    root = Path(dest_dir) / SUBTITLES_DIRNAME
    errors = []
    # Une requête par piste automatique, la piste originale d'abord : YouTube répond
    # vite « 429 Too Many Requests » sur les traductions, et une erreur ne doit pas
    # faire perdre les pistes suivantes.
    batches = [(manual, False, 'manual')] + [([lang], True, 'auto') for lang in auto]
    for langs, automatic, sub in batches:
        try:
            _fetch(url, root / sub, langs, automatic)
        except Exception as exc:  # un échec de sous-titres ne doit pas bloquer la vidéo
            logger.warning('Sous-titres %s %s indisponibles pour %s : %s', sub, ','.join(langs), url, exc)
            errors.append(f"{sub} {','.join(langs)}: {exc}")
    tracks = list_tracks(dest_dir)
    logger.info('Sous-titres YouTube pour %s : %s', url, ', '.join(f"{t['kind']}:{t['lang']}" for t in tracks) or 'aucun')
    return tracks, errors


def list_tracks(dest_dir):
    """Pistes présentes sur disque : [{lang, kind ('manual'|'auto'), path}]."""
    root = Path(dest_dir) / SUBTITLES_DIRNAME
    tracks = []
    for kind in ('manual', 'auto'):
        folder = root / kind
        if not folder.exists():
            continue
        for path in sorted(folder.iterdir()):
            if path.suffix in _SUB_EXTS:
                # <id>.<lang>.<ext>
                parts = path.name.split('.')
                lang = parts[-2] if len(parts) >= 3 else ''
                tracks.append({'lang': lang, 'kind': kind, 'path': str(path)})
    return tracks


def best_transcript_track(tracks, spoken_lang=''):
    """Piste à utiliser comme transcription : jamais une traduction automatique.

    Ordre : manuel dans la langue parlée > auto « -orig » > auto dans la langue parlée.
    """
    spoken = _base_lang(spoken_lang) or 'ar'
    formats = {'.json3': 0, '.vtt': 1}

    def rank(t):
        return formats.get(Path(t['path']).suffix, 2)

    manual = [t for t in tracks if t['kind'] == 'manual' and _base_lang(t['lang']) == spoken]
    orig = [t for t in tracks if t['kind'] == 'auto' and t['lang'].endswith('-orig')]
    orig_spoken = [t for t in orig if _base_lang(t['lang']) == spoken]
    auto_spoken = [t for t in tracks if t['kind'] == 'auto' and t['lang'] == spoken]
    for group in (manual, orig_spoken, orig, auto_spoken):
        if group:
            return sorted(group, key=rank)[0]
    return None


# --------------------------------------------------------------------------- lecture des fichiers

def _words_from_json3(path):
    data = json.loads(Path(path).read_text(encoding='utf-8'))
    words, cues = [], []
    for event in data.get('events') or []:
        segs = event.get('segs') or []
        start = event.get('tStartMs', 0) / 1000
        duration = (event.get('dDurationMs') or 0) / 1000
        text = ''.join(s.get('utf8', '') for s in segs).strip()
        if not text:
            continue
        has_offsets = any('tOffsetMs' in s for s in segs)
        if has_offsets:
            # Piste automatique : un horodatage par mot.
            items = [(start + s.get('tOffsetMs', 0) / 1000, s.get('utf8', '').strip()) for s in segs]
            items = [(t, w) for t, w in items if w]
            for i, (t, w) in enumerate(items):
                end = items[i + 1][0] if i + 1 < len(items) else start + max(duration, 0.3)
                words.append({'start': t, 'end': max(end, t + 0.05), 'word': w})
        else:
            cues.append({'start': start, 'end': start + duration, 'text': text})
    return words, cues


def _seconds(stamp):
    """'00:01:07.600' ou '01:07.600' -> 67.6 (webvtt arrondit start_in_seconds à l'entier)."""
    total = 0.0
    for part in stamp.replace(',', '.').split(':'):
        total = total * 60 + float(part)
    return total


def _cues_from_vtt(path):
    import webvtt
    cues, last = [], ''
    for cue in webvtt.read(str(path)):
        start, end = _seconds(cue.start), _seconds(cue.end)
        if end - start < 0.05:
            continue
        # Pistes auto en VTT : chaque cue répète la ligne précédente (effet « karaoké »).
        lines = [re.sub(r'<[^>]+>', '', l).strip() for l in cue.text.splitlines() if l.strip()]
        lines = [l for l in lines if l and l != last]
        if not lines:
            continue
        last = lines[-1]
        cues.append({'start': start, 'end': end, 'text': ' '.join(lines)})
    return cues


def track_to_segments(path):
    """Fichier de sous-titres -> segments {start, end, text} courts (lignes de sous-titres)."""
    path = Path(path)
    if path.suffix == '.json3':
        words, cues = _words_from_json3(path)
        if words:
            # Les mots sont parfois chevauchants : on garde l'ordre et on borne les fins.
            words.sort(key=lambda w: w['start'])
            for current, following in zip(words, words[1:]):
                if following['start'] > current['start']:
                    current['end'] = min(current['end'], following['start'])
            segments = split_into_subtitles(words)
        else:
            segments = [{'start': c['start'], 'end': c['end'], 'text': normalize_text(c['text'])} for c in cues]
    else:
        segments = [{'start': c['start'], 'end': c['end'], 'text': normalize_text(c['text'])} for c in _cues_from_vtt(path)]
    return [s for s in segments if s['text'] and s['end'] > s['start'] and not is_hallucination(s['text'])]
