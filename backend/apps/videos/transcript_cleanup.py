"""Post-traitement des transcriptions Whisper (darija / arabe).

- normalisation légère pour l'affichage (lettres persanes/ourdoues -> arabes, tatwil),
- filtre des hallucinations connues de Whisper sur l'arabe (« ترجمة نانسي قنقر »…),
- découpe des segments longs en lignes de sous-titres à partir des mots horodatés.

Voir reports/Transcription darija marocaine.md pour les sources.
"""
import re
import unicodedata

# Lettres que le modèle darija emprunte parfois à l'ourdou / au persan.
_LETTER_MAP = str.maketrans({
    'ی': 'ي',  # U+06CC farsi yeh
    'ک': 'ك',  # U+06A9 keheh
    'ہ': 'ه',  # U+06C1 heh goal
    'ە': 'ه',  # U+06D5 ae
    'ۀ': 'ه',
    'ھ': 'ه',  # U+06BE heh doachashmee
    'ۍ': 'ي',
    'ې': 'ي',
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
    '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
})
_TATWEEL = 'ـ'

# Phrases que Whisper « entend » sur les silences, la musique et les fins de vidéo
# (héritées des sous-titres YouTube de son entraînement).
HALLUCINATION_PATTERNS = [
    r'ترجمة\s+نانسي\s+قنقر',
    r'نانسي\s+قنقر',
    r'اشتركوا?\s+(?:في|ف)\s+(?:ال)?قناة',
    r'لا\s+تنس(?:وا|ى)?\s+(?:ال)?اشتراك',
    r'شكرا\s+(?:لكم\s+)?(?:على|ع)\s+(?:ال)?مشاهدة',
    r'(?:ال)?سلام\s+عليكم\s+ورحمة\s+الله\s+وبركاته\s*$',
    r'تفعيل\s+(?:زر\s+)?(?:ال)?جرس',
    r'ترجمة\s+(?:و\s*)?(?:تدقيق|تعديل)',
    r'merci\s+d.avoir\s+regard',
    r'abonnez[- ]vous',
    r'sous-titr(?:es|age)\s+(?:réalisés?\s+)?par',
    r'thanks?\s+for\s+watching',
    r'subscribe\s+to\s+(?:my|the|our)\s+channel',
]
_HALLUCINATION_RE = re.compile('|'.join(HALLUCINATION_PATTERNS), re.IGNORECASE)


def normalize_text(text: str) -> str:
    """Normalisation d'affichage : pas les normalisations « d'évaluation » (ة→ه, ى→ي)."""
    if not text:
        return ''
    text = unicodedata.normalize('NFKC', text).translate(_LETTER_MAP).replace(_TATWEEL, '')
    return re.sub(r'\s+', ' ', text).strip()


def is_hallucination(text: str, no_speech_prob: float = 0.0, avg_logprob: float = 0.0) -> bool:
    """Segment à jeter : phrase parasite connue, boucle de répétition, ou « parole » improbable."""
    clean = normalize_text(text)
    if not clean or not re.search(r'\w', clean):
        return True
    if _HALLUCINATION_RE.search(clean):
        # Phrase parasite : on ne jette que si elle constitue l'essentiel du segment.
        rest = _HALLUCINATION_RE.sub(' ', clean)
        if len(re.sub(r'\W', '', rest)) < 8:
            return True
    words = clean.split()
    if len(words) >= 6:
        # « كبيرا كبيرا كبيرا… » : un même mot qui occupe la majorité du segment.
        most = max(words.count(w) for w in set(words))
        if most / len(words) > 0.5:
            return True
    if no_speech_prob > 0.6 and avg_logprob < -1.0:
        return True
    return False


def split_into_subtitles(words, max_chars=42, max_duration=5.0, max_gap=0.5):
    """Regroupe des mots horodatés [{start, end, word}] en segments courts de sous-titres.

    Coupe sur une pause > max_gap, ou quand la ligne dépasserait max_chars / max_duration.
    """
    segments, current = [], []

    def flush():
        if current:
            text = normalize_text(' '.join(w['word'].strip() for w in current))
            if text:
                segments.append({'start': current[0]['start'], 'end': current[-1]['end'], 'text': text})
            current.clear()

    for w in words:
        token = (w.get('word') or '').strip()
        if not token:
            continue
        if current:
            gap = w['start'] - current[-1]['end']
            length = sum(len(x['word'].strip()) + 1 for x in current) + len(token)
            if gap > max_gap or length > max_chars or w['end'] - current[0]['start'] > max_duration:
                flush()
        current.append({'start': float(w['start']), 'end': float(w['end']), 'word': token})
        if token[-1] in '.!?؟':
            flush()
    flush()
    return segments


def clean_whisper_segment(seg):
    """Segment faster-whisper -> liste de segments {start, end, text} nettoyés (vide si hallucination)."""
    text = getattr(seg, 'text', '') or ''
    if is_hallucination(text, float(getattr(seg, 'no_speech_prob', 0) or 0), float(getattr(seg, 'avg_logprob', 0) or 0)):
        return []
    words = getattr(seg, 'words', None)
    if words:
        parts = split_into_subtitles([{'start': w.start, 'end': w.end, 'word': w.word} for w in words])
        return [p for p in parts if not is_hallucination(p['text'])]
    text = normalize_text(text)
    return [{'start': float(seg.start), 'end': float(seg.end), 'text': text}] if text else []
