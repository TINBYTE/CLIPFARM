"""Sépare la voix de la musique d'un extrait (programme lancé par vocal_isolation.py).

Processus séparé : le calcul occupe tout le processeur pendant plusieurs secondes et doit
pouvoir être tué quand l'utilisateur arrête les rendus. N'importe rien de Django.
"""
import argparse
import subprocess

import numpy as np
import sherpa_onnx

RATE = 44100
CHUNK = 60 * RATE    # morceaux d'une minute : mémoire constante, même pour une vidéo entière
OVERLAP = RATE       # raccord d'une seconde en fondu enchaîné


def read_audio(ffmpeg, source, start, duration):
    cmd = [ffmpeg, '-v', 'error']
    if start is not None:
        cmd += ['-ss', f'{start:.3f}']
    if duration is not None:
        cmd += ['-t', f'{duration:.3f}']
    # first_pts=0 : une piste son qui commence en retard reste calée sur l'image.
    cmd += ['-i', source, '-vn', '-af', f'aresample={RATE}:async=1:first_pts=0', '-ac', '2', '-f', 'f32le', '-']
    raw = subprocess.run(cmd, stdout=subprocess.PIPE, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2).T


def separate(audio, model, threads):
    config = sherpa_onnx.OfflineSourceSeparationConfig(
        model=sherpa_onnx.OfflineSourceSeparationModelConfig(
            uvr=sherpa_onnx.OfflineSourceSeparationUvrModelConfig(model=model),
            num_threads=threads, debug=False, provider='cpu',
        )
    )
    if not config.validate():
        raise SystemExit('Modèle de séparation invalide.')
    engine = sherpa_onnx.OfflineSourceSeparation(config)
    total = audio.shape[1]
    out = np.zeros_like(audio)
    ramp = np.linspace(0, 1, OVERLAP, dtype=np.float32)
    position = 0
    while True:
        end = min(total, position + CHUNK)
        if total - end < 5 * RATE:
            end = total  # pas de dernier morceau minuscule
        result = engine.process(sample_rate=RATE, samples=np.ascontiguousarray(audio[:, position:end]))
        voice = np.array(result.stems[0].data, dtype=np.float32)  # stems : voix, reste
        size = min(voice.shape[1], end - position)
        voice = voice[:, :size]
        if position:
            out[:, position:position + OVERLAP] *= 1 - ramp
            voice[:, :OVERLAP] *= ramp
        out[:, position:position + size] += voice
        if end >= total:
            return out
        position = end - OVERLAP


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('source')
    parser.add_argument('output')
    parser.add_argument('--model', required=True)
    parser.add_argument('--ffmpeg', default='ffmpeg')
    parser.add_argument('--start', type=float)
    parser.add_argument('--duration', type=float)
    parser.add_argument('--threads', type=int, default=4)
    args = parser.parse_args()
    audio = read_audio(args.ffmpeg, args.source, args.start, args.duration)
    if audio.shape[1] == 0:
        raise SystemExit('Aucune piste audio dans cet extrait.')
    voice = separate(audio, args.model, args.threads)
    subprocess.run(
        [args.ffmpeg, '-v', 'error', '-y', '-f', 'f32le', '-ar', str(RATE), '-ac', '2', '-i', '-', '-c:a', 'flac', args.output],
        input=voice.T.astype(np.float32).tobytes(), check=True,
    )


if __name__ == '__main__':
    main()
