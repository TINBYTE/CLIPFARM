"""Compare des variantes de découpe + rendu vertical pour UN clip de 30 s.

Usage (depuis backend/) :
    python bench/bench_ffmpeg.py chemin/source.webm [--start 300] [--out ../.bench/ffmpeg]

Chaque variante est chronométrée ; la taille du fichier et, quand c'est
pertinent, le SSIM par rapport à la variante de référence sont relevés.
"""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import time
from pathlib import Path

W, H, FPS = 1080, 1920, 30

# Graphe actuel (Scripts/MODULE3/vertical_editor.py) : deux chaînes complètes
# sur la même entrée + flou gaussien sigma=28 en 1080x1920.
FILTER_CURRENT = (
    f"[0:v]fps={FPS},setpts=PTS/1.00000,scale={W}:{H}:force_original_aspect_ratio=decrease,setsar=1[v0];"
    f"[0:v]fps={FPS},setpts=PTS/1.00000,scale={W}:{H}:force_original_aspect_ratio=increase,"
    f"crop={W}:{H},gblur=sigma=28[bg];"
    "[bg][v0]overlay=(W-w)/2:(H-h)/2[vbase];[vbase]copy[vout];"
    "[0:a]atempo=1.00000[a0];[a0]anull[aout]"
)

# Graphe optimisé : une seule chaîne fps + split, fond flouté en 1/4 de
# résolution (270x480) puis agrandi. Le flou masque la perte de définition.
FILTER_FAST = (
    f"[0:v]fps={FPS},split=2[fgsrc][bgsrc];"
    f"[fgsrc]scale={W}:{H}:force_original_aspect_ratio=decrease:flags=bicubic,setsar=1[v0];"
    f"[bgsrc]scale={W // 4}:{H // 4}:force_original_aspect_ratio=increase:flags=fast_bilinear,"
    f"crop={W // 4}:{H // 4},gblur=sigma=7,scale={W}:{H}:flags=bilinear,setsar=1[bg];"
    "[bg][v0]overlay=(W-w)/2:(H-h)/2,format=yuv420p[vout]"
)


def run(cmd: list[str]) -> float:
    t0 = time.perf_counter()
    p = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    dt = time.perf_counter() - t0
    if p.returncode != 0:
        raise RuntimeError(p.stderr[-1500:])
    return dt


def ssim(a: Path, b: Path) -> float | None:
    p = subprocess.run(['ffmpeg', '-hide_banner', '-i', str(a), '-i', str(b), '-lavfi', 'ssim', '-f', 'null', '-'],
                       capture_output=True, text=True, encoding='utf-8', errors='replace')
    m = re.search(r'All:([0-9.]+)', p.stderr)
    return float(m.group(1)) if m else None


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('source')
    ap.add_argument('--start', type=float, default=300.0)
    ap.add_argument('--duration', type=float, default=30.0)
    ap.add_argument('--out', default=str(Path(__file__).resolve().parent.parent.parent / '.bench' / 'ffmpeg'))
    ap.add_argument('--label', default='ffmpeg-variants')
    args = ap.parse_args()

    src, out = args.source, Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    ss, t = f'{args.start}', f'{args.duration}'
    base = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y']
    enc = lambda preset, crf=20: ['-c:v', 'libx264', '-preset', preset, '-crf', str(crf),  # noqa: E731
                                  '-c:a', 'aac', '-movflags', '+faststart']
    results = []

    def record(name, seconds, path, note='', ref=None):
        size = round(path.stat().st_size / 1e6, 2) if path.exists() else None
        entry = {'variant': name, 'seconds': round(seconds, 2), 'size_mb': size, 'note': note}
        if ref is not None and path.exists():
            entry['ssim_vs_ref'] = ssim(path, ref)
        results.append(entry)
        print(entry, flush=True)

    # A. Actuel : découpe ré-encodée (preset fast) PUIS rendu (preset medium)
    cut = out / 'a_cut.mp4'
    a = out / 'a_current.mp4'
    t_cut = run(base + ['-ss', ss, '-i', src, '-t', t, '-vcodec', 'libx264', '-acodec', 'aac', '-preset', 'fast', str(cut)])
    t_render = run(base + ['-i', str(cut), '-filter_complex', FILTER_CURRENT, '-map', '[vout]', '-map', '[aout]']
                   + enc('medium') + [str(a)])
    record('A_actuel_2_passes', t_cut + t_render, a, f'découpe {t_cut:.1f}s + rendu {t_render:.1f}s')

    # B. Une seule passe depuis la source, même graphe, même preset
    b = out / 'b_single_pass.mp4'
    record('B_1_passe_meme_graphe', run(
        base + ['-ss', ss, '-t', t, '-i', src, '-filter_complex', FILTER_CURRENT, '-map', '[vout]', '-map', '[aout]']
        + enc('medium') + [str(b)]), b, 'supprime le double encodage')

    # C. Une passe + graphe optimisé (flou en basse résolution), preset medium
    c = out / 'c_fast_graph_medium.mp4'
    record('C_1_passe_flou_basse_res_medium', run(
        base + ['-ss', ss, '-t', t, '-i', src, '-filter_complex', FILTER_FAST, '-map', '[vout]', '-map', '0:a']
        + enc('medium') + [str(c)]), c, 'référence qualité pour D/E/F')

    # D/E/F. Même graphe optimisé, presets plus rapides
    for name, preset, crf in (('D_idem_preset_fast', 'fast', 20),
                              ('E_idem_preset_veryfast', 'veryfast', 20),
                              ('F_apercu_ultrafast_540p', 'ultrafast', 26)):
        p = out / f'{name.lower()}.mp4'
        if name.startswith('F'):
            graph = FILTER_FAST.replace('format=yuv420p[vout]', 'scale=540:960:flags=fast_bilinear,format=yuv420p[vout]')
        else:
            graph = FILTER_FAST
        record(name, run(base + ['-ss', ss, '-t', t, '-i', src, '-filter_complex', graph, '-map', '[vout]', '-map', '0:a']
                         + enc(preset, crf) + [str(p)]), p, f'preset {preset} crf {crf}',
               ref=None if name.startswith('F') else c)

    # G. Découpe seule sans ré-encodage (stream copy) : coût d'un extrait brut
    g = out / 'g_stream_copy.mkv'
    record('G_decoupe_stream_copy', run(base + ['-ss', ss, '-i', src, '-t', t, '-c', 'copy', str(g)]), g,
           'coupe sur image-clé, pas de ré-encodage')

    report = {'source': src, 'start': args.start, 'duration': args.duration, 'results': results}
    dest = Path(__file__).resolve().parent.parent.parent / 'docs' / 'bench-results' / f'{args.label}.json'
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print('->', dest)


if __name__ == '__main__':
    main()
