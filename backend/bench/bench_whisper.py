"""Compare des réglages faster-whisper sur un extrait audio.

Usage (depuis backend/) :
    python bench/bench_whisper.py chemin/source.webm [--start 300] [--duration 120]

Mesure, pour chaque variante : temps de chargement du modèle, temps de
transcription (générateur entièrement consommé), facteur temps réel (RTF =
temps de calcul / durée audio ; < 1 = plus rapide que le temps réel).
"""
from __future__ import annotations

import argparse
import json
import subprocess
import time
from pathlib import Path

from faster_whisper import BatchedInferencePipeline, WhisperModel

ROOT = Path(__file__).resolve().parent.parent.parent


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('source')
    ap.add_argument('--start', type=float, default=300.0)
    ap.add_argument('--duration', type=float, default=120.0)
    ap.add_argument('--label', default='whisper-variants')
    ap.add_argument('--only', default='', help='liste de noms de variantes séparés par des virgules')
    args = ap.parse_args()

    work = ROOT / '.bench' / 'whisper'
    work.mkdir(parents=True, exist_ok=True)
    wav = work / 'sample.wav'
    t0 = time.perf_counter()
    subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-ss', str(args.start), '-t', str(args.duration),
                    '-i', args.source, '-vn', '-ac', '1', '-ar', '16000', str(wav)], check=True)
    t_extract = time.perf_counter() - t0
    print(f'extraction audio wav 16 kHz : {t_extract:.2f}s', flush=True)

    # (nom, modèle, kwargs modèle, mode, kwargs transcribe)
    variants = [
        ('A_actuel_small_int8_beam1', 'small', {}, 'seq', {'beam_size': 1}),
        ('B_small_vad', 'small', {}, 'seq', {'beam_size': 1, 'vad_filter': True}),
        ('C_small_vad_sans_contexte', 'small', {}, 'seq',
         {'beam_size': 1, 'vad_filter': True, 'condition_on_previous_text': False}),
        ('D_small_8_threads', 'small', {'cpu_threads': 8}, 'seq', {'beam_size': 1, 'vad_filter': True}),
        ('E_small_batch8', 'small', {}, 'batch', {'beam_size': 1, 'batch_size': 8}),
        ('F_base_vad', 'base', {}, 'seq', {'beam_size': 1, 'vad_filter': True}),
        ('G_base_batch8', 'base', {}, 'batch', {'beam_size': 1, 'batch_size': 8}),
        ('H_tiny_vad', 'tiny', {}, 'seq', {'beam_size': 1, 'vad_filter': True}),
        # Par défaut le mode batch ne renvoie qu'un segment par bloc VAD (~30 s) :
        # inutilisable pour des sous-titres. On réactive les horodatages.
        ('I_small_batch8_horodate', 'small', {}, 'batch',
         {'beam_size': 1, 'batch_size': 8, 'without_timestamps': False}),
        ('J_small_batch8_mots', 'small', {}, 'batch',
         {'beam_size': 1, 'batch_size': 8, 'without_timestamps': False, 'word_timestamps': True}),
        ('K_small_batch4_horodate', 'small', {}, 'batch',
         {'beam_size': 1, 'batch_size': 4, 'without_timestamps': False}),
        ('L_base_batch8_horodate', 'base', {}, 'batch',
         {'beam_size': 1, 'batch_size': 8, 'without_timestamps': False}),
    ]
    only = {x.strip() for x in args.only.split(',') if x.strip()}
    results = []
    for name, size, mkw, mode, tkw in variants:
        if only and name not in only:
            continue
        t0 = time.perf_counter()
        model = WhisperModel(size, device='cpu', compute_type='int8', **mkw)
        t_load = time.perf_counter() - t0
        runner = BatchedInferencePipeline(model=model) if mode == 'batch' else model
        t0 = time.perf_counter()
        segments, info = runner.transcribe(str(wav), **tkw)
        segs = list(segments)  # le générateur est paresseux : c'est ici que le calcul a lieu
        dt = time.perf_counter() - t0
        text = ' '.join(s.text.strip() for s in segs)
        entry = {
            'variant': name, 'model': size, 'mode': mode, 'options': {**mkw, **tkw},
            'load_s': round(t_load, 2), 'transcribe_s': round(dt, 2),
            'rtf': round(dt / args.duration, 3), 'segments': len(segs),
            'language': info.language, 'language_probability': round(info.language_probability, 2),
            'chars': len(text), 'text_start': text[:160],
        }
        results.append(entry)
        print({k: v for k, v in entry.items() if k != 'text_start'}, flush=True)
        del runner, model

    dest = ROOT / 'docs' / 'bench-results' / f'{args.label}.json'
    dest.write_text(json.dumps({'source': args.source, 'start': args.start, 'duration': args.duration,
                                'extract_s': round(t_extract, 2), 'results': results},
                               ensure_ascii=False, indent=2), encoding='utf-8')
    print('->', dest)


if __name__ == '__main__':
    main()
