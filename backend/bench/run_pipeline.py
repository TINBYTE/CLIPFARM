"""Banc de mesure du pipeline ClipFarm, étape par étape.

Exécute les mêmes tâches que l'application (apps.videos.tasks), dans le même
ordre et avec les mêmes options par défaut que les vues, sur une base SQLite
et un dossier média isolés (config.settings.bench).

Exemples (depuis backend/) :
    python bench/run_pipeline.py --label baseline --url https://www.youtube.com/watch?v=...
    python bench/run_pipeline.py --label baseline-local --file chemin/video.webm --video-id abc
    python bench/run_pipeline.py --label x --file ... --transcript whisper   # force Whisper
"""
from __future__ import annotations

import argparse
import json
import os
import platform
import shutil
import subprocess
import sys
import time
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))
os.environ['DJANGO_SETTINGS_MODULE'] = 'config.settings.bench'

import django  # noqa: E402

django.setup()

from django.conf import settings  # noqa: E402
from django.core.management import call_command  # noqa: E402

from apps.videos import tasks  # noqa: E402
from apps.videos.models import Clip, Moment, Segment, Video  # noqa: E402

RESULTS_DIR = BACKEND_DIR.parent / 'docs' / 'bench-results'


def probe(path: Path) -> dict:
    out = subprocess.run(
        ['ffprobe', '-v', 'error', '-show_entries',
         'format=duration,size:stream=codec_name,codec_type,width,height,r_frame_rate',
         '-of', 'json', str(path)],
        capture_output=True, text=True, encoding='utf-8',
    )
    try:
        data = json.loads(out.stdout)
    except json.JSONDecodeError:
        return {}
    video = next((s for s in data.get('streams', []) if s.get('codec_type') == 'video'), {})
    audio = next((s for s in data.get('streams', []) if s.get('codec_type') == 'audio'), {})
    fmt = data.get('format', {})
    return {
        'duration_s': round(float(fmt.get('duration', 0) or 0), 2),
        'size_mb': round(int(fmt.get('size', 0) or 0) / 1e6, 2),
        'vcodec': video.get('codec_name'),
        'acodec': audio.get('codec_name'),
        'width': video.get('width'),
        'height': video.get('height'),
        'fps': video.get('r_frame_rate'),
    }


class Timer:
    def __init__(self):
        self.steps: list[dict] = []

    def run(self, name: str, fn, **extra):
        print(f'>>> {name} ...', flush=True)
        t0 = time.perf_counter()
        result = fn()
        dt = time.perf_counter() - t0
        entry = {'step': name, 'seconds': round(dt, 2), **extra}
        if isinstance(result, dict):
            entry['result'] = {k: v for k, v in result.items() if k != 'results'}
        self.steps.append(entry)
        print(f'<<< {name}: {dt:.1f}s {entry.get("result", "")}', flush=True)
        return result


def media_file(video: Video) -> Path | None:
    d = Path(video.downloads_path)
    for pattern in ('*.mp4', '*.mkv', '*.webm'):
        found = list(d.glob(pattern))
        if found:
            return found[0]
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument('--label', required=True)
    src = ap.add_mutually_exclusive_group(required=True)
    src.add_argument('--url')
    src.add_argument('--file')
    ap.add_argument('--video-id', default='benchvideo')
    ap.add_argument('--transcript', choices=['auto', 'whisper'], default='auto',
                    help="auto = comportement de l'app (.vtt téléchargé si présent, sinon Whisper)")
    ap.add_argument('--model-size', default='small')
    ap.add_argument('--clip-count', type=int, default=5)
    ap.add_argument('--clip-duration', type=int, default=30)
    ap.add_argument('--render-mode', default='blur')
    ap.add_argument('--speed', type=float, default=1.0)
    ap.add_argument('--language', default='')
    ap.add_argument('--captions', action='store_true',
                    help='rend aussi les clips avec sous-titres + titre (chemin ClipEdit)')
    args = ap.parse_args()

    media_root = Path(settings.MEDIA_ROOT)
    if media_root.exists():
        shutil.rmtree(media_root)
    media_root.mkdir(parents=True)
    call_command('migrate', verbosity=0, interactive=False)
    Video.objects.all().delete()

    timer = Timer()
    t_total = time.perf_counter()

    video = Video.objects.create(source_url=args.url or 'https://example.invalid/local',
                                 language=args.language)
    pk = str(video.pk)

    if args.url:
        timer.run('1_download', lambda: tasks.download_video_or_playlist_task.apply(args=(pk, False)).result)
    else:
        def do_import():
            dest = media_root / 'videos' / 'raw' / args.video_id
            dest.mkdir(parents=True, exist_ok=True)
            shutil.copy2(args.file, dest / Path(args.file).name)
            video.video_id = args.video_id
            video.title = Path(args.file).stem
            video.downloads_path = str(dest)
            video.status = 'downloaded'
            video.save()
            return {'status': 'imported'}
        timer.run('1_import_local', do_import)

    video.refresh_from_db()
    source = media_file(video)
    if source is None:
        print('ECHEC : aucun fichier média après téléchargement/import', video.metadata and video.metadata.get('download_exception'))
        return 1
    source_info = probe(source)
    vtts = list(Path(video.downloads_path).glob('*.vtt'))
    if args.transcript == 'whisper':
        for v in vtts:
            v.unlink()
        vtts = []
    transcript_source = 'vtt' if vtts else f'whisper-{args.model_size}'

    timer.run('2_transcribe', lambda: tasks.transcribe_video_task.apply(args=(pk, args.model_size)).result,
              source=transcript_source)
    timer.run('3_analyze', lambda: tasks.analyze_moments_task.apply(args=(pk, 5, args.clip_count)).result)
    timer.run('4_cut', lambda: tasks.cut_clips_task.apply(
        args=(pk, args.clip_count, args.clip_duration, args.speed)).result)

    clips = list(Clip.objects.filter(video=video).order_by('id'))
    cut_sizes = [round(Path(c.file_path).stat().st_size / 1e6, 2) for c in clips if c.file_path and Path(c.file_path).exists()]

    per_clip = []

    def do_render():
        for c in clips:
            t0 = time.perf_counter()
            r = tasks.render_vertical_task.apply(
                args=(c.pk, args.render_mode, args.speed, None, 0.5),
                kwargs={'delete_source': not args.captions}).result
            per_clip.append({'clip': c.pk, 'seconds': round(time.perf_counter() - t0, 2),
                             'status': r.get('status') if isinstance(r, dict) else str(r)})
        return {'status': 'rendered', 'clips': len(per_clip)}

    timer.run('5_render', do_render, per_clip=per_clip)
    timer.run('6_metadata', lambda: {
        'status': 'ok',
        'modes': [tasks.generate_metadata_task.apply(args=(c.pk,)).result.get('mode', 'api') for c in clips],
    })

    total = time.perf_counter() - t_total

    rendered = []
    for c in Clip.objects.filter(video=video).order_by('id'):
        p = Path(c.file_path) if c.file_path else None
        rendered.append({'clip': c.pk, 'status': c.status,
                         **(probe(p) if p and p.exists() else {'missing': True})})

    report = {
        'label': args.label,
        'date': time.strftime('%Y-%m-%d %H:%M:%S'),
        'machine': {'cpu': platform.processor(), 'logical_cpus': os.cpu_count(), 'os': platform.platform()},
        'options': {k: v for k, v in vars(args).items() if k not in ('url', 'file')},
        'source': source_info,
        'transcript_source': transcript_source,
        'segments': Segment.objects.filter(video=video).count(),
        'moments': Moment.objects.filter(video=video).count(),
        'cut_clip_sizes_mb': cut_sizes,
        'steps': timer.steps,
        'rendered': rendered,
        'total_seconds': round(total, 2),
    }
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    out = RESULTS_DIR / f'{args.label}.json'
    out.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')

    print('\n=== RÉSUMÉ', args.label, '===')
    for s in timer.steps:
        print(f"{s['step']:<16} {s['seconds']:>8.1f}s")
    print(f"{'TOTAL':<16} {total:>8.1f}s")
    print('->', out)
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
