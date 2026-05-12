"""
CLI Module 2 - Transcription et detection de moments cles.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from clip_cutter import cut_moments_to_clips, load_moments
from config import OUTPUT_DIR, STEP_SECONDS, TOP_K_MOMENTS, WINDOW_SECONDS
from key_moment_detector import (
    build_windows,
    pick_top_moments,
    save_moments_csv,
    save_moments_json,
)
from segment_scorer import score_segments
from transcriber import parse_subtitle_file, transcribe_with_whisper, write_segments_json
from utils.logger import get_logger
from utils.output_manager import OutputManager, extract_video_id_from_path, get_output_manager_from_input

logger = get_logger("clip_farming.module2.main")


def _fmt_time(seconds: float) -> str:
    seconds = int(max(seconds, 0))
    h = seconds // 3600
    m = (seconds % 3600) // 60
    s = seconds % 60
    return f"{h:02d}:{m:02d}:{s:02d}"


def _resolve_segments(args) -> list[dict]:
    if args.subtitles:
        return parse_subtitle_file(args.subtitles)
    if args.video:
        return transcribe_with_whisper(args.video)
    raise ValueError("Fournir --subtitles ou --video")


def cmd_transcribe(args):
    segments = _resolve_segments(args)
    
    # Crea OutputManager desde el archivo de entrada
    try:
        manager = get_output_manager_from_input(args.subtitles or args.video, output_dir=OUTPUT_DIR)
        logger.info(f"Video ID detectado: {manager.video_id}")
    except ValueError as e:
        logger.warning(f"No se pudo extraer video_id: {e}. Usando salida por defecto.")
        out = Path(args.output or OUTPUT_DIR / "transcript_segments.json")
        path = write_segments_json(segments, out)
        print(f"\nOK - Segments sauvegardes: {path}")
        print(f"  Total segments: {len(segments)}")
        return
    
    # Guarda en la estructura organizada
    out = manager.segments_path()
    path = write_segments_json(segments, out)
    
    print(f"\nOK - Segments sauvegardes: {path}")
    print(f"  Video ID: {manager.video_id}")
    print(f"  Total segments: {len(segments)}")


def cmd_score(args):
    segments = _resolve_segments(args)
    scored = score_segments(segments)
    
    # Crea OutputManager desde el archivo de entrada
    try:
        manager = get_output_manager_from_input(args.subtitles or args.video, output_dir=OUTPUT_DIR)
        logger.info(f"Video ID detectado: {manager.video_id}")
    except ValueError as e:
        logger.warning(f"No se pudo extraer video_id: {e}. Usando salida por defecto.")
        out = Path(args.output or OUTPUT_DIR / "scored_segments.json")
        out.write_text(json.dumps(scored, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"\nOK - Segments scores: {out}")
        print(f"  Total segments: {len(scored)}")
        return
    
    # Guarda en la estructura organizada
    out = manager.segments_scored_path()
    out.write_text(json.dumps(scored, ensure_ascii=False, indent=2), encoding="utf-8")
    
    print(f"\nOK - Segments scores: {out}")
    print(f"  Video ID: {manager.video_id}")
    print(f"  Total segments: {len(scored)}")


def cmd_moments(args):
    segments = _resolve_segments(args)
    scored = score_segments(segments)
    windows = build_windows(scored, window_s=args.window, step_s=args.step)
    moments = pick_top_moments(windows, top_k=args.top)

    # Crea OutputManager desde el archivo de entrada
    try:
        manager = get_output_manager_from_input(args.subtitles or args.video, output_dir=OUTPUT_DIR)
        logger.info(f"Video ID detectado: {manager.video_id}")
    except ValueError as e:
        logger.warning(f"No se pudo extraer video_id: {e}. Usando salida por defecto.")
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        base = Path(args.output_dir or OUTPUT_DIR)
        json_path = save_moments_json(moments, base / f"moments_{stamp}.json")
        csv_path = save_moments_csv(moments, base / f"moments_{stamp}.csv")
        print(f"\nOK - Top moments generes: {len(moments)}")
        print(f"  JSON: {json_path}")
        print(f"  CSV : {csv_path}\n")
        for i, m in enumerate(moments, 1):
            print(
                f"{i:02d}. {_fmt_time(m['start'])} -> {_fmt_time(m['end'])} | "
                f"score={m['score']:.2f} | {m['text_preview'][:110]}"
            )
        return

    # Guarda en la estructura organizada
    json_path = manager.moments_json_path()
    csv_path = manager.moments_csv_path()
    
    save_moments_json(moments, json_path)
    save_moments_csv(moments, csv_path)
    
    # Guarda los parámetros usados
    config = {
        "window_seconds": args.window,
        "step_seconds": args.step,
        "top_k": args.top,
        "timestamp": datetime.now().isoformat(),
    }
    manager.save_moments_config(config)

    print(f"\nOK - Top moments generes: {len(moments)}")
    print(f"  Video ID: {manager.video_id}")
    print(f"  Dossier: {manager.get_moments_dir()}")
    print(f"  JSON: {json_path.name}")
    print(f"  CSV : {csv_path.name}\n")

    for i, m in enumerate(moments, 1):
        print(
            f"{i:02d}. {_fmt_time(m['start'])} -> {_fmt_time(m['end'])} | "
            f"score={m['score']:.2f} | {m['text_preview'][:110]}"
        )

def cmd_cut(args):
    """Corta los momentos en clips."""
    
    # Extrae video_id desde el video principal
    try:
        manager = get_output_manager_from_input(args.video, output_dir=OUTPUT_DIR)
        logger.info(f"Video ID detectado: {manager.video_id}")
    except ValueError as e:
        logger.warning(f"No se pudo extraer video_id: {e}. Usando salida por defecto.")
        manager = None
    
    # Carga o genera los moments
    if args.moments:
        moments = load_moments(args.moments)
    else:
        segments = _resolve_segments(args)
        scored = score_segments(segments)
        windows = build_windows(scored, window_s=args.window, step_s=args.step)
        moments = pick_top_moments(windows, top_k=args.top)

    # Determina el directorio de salida
    if manager:
        out_dir = manager.get_clips_dir()
    else:
        out_dir = Path(args.output_dir or OUTPUT_DIR / "clips")
    
    clips = cut_moments_to_clips(
        input_video=args.video,
        moments=moments,
        output_dir=out_dir,
        prefix=args.prefix,
    )

    # Guarda metadata de los clips
    if manager:
        clips_info = []
        for i, clip_path in enumerate(clips, 1):
            moment = moments[i-1] if i-1 < len(moments) else {}
            start_time = _fmt_time(moment.get('start', 0))
            end_time = _fmt_time(moment.get('end', 0))
            
            clips_info.append({
                "clip_number": i,
                "file": clip_path.name,
                "start": moment.get('start', 0),
                "end": moment.get('end', 0),
                "duration": moment.get('duration', 0),
                "score": moment.get('score', 0),
                "text_preview": moment.get('text_preview', ''),
            })
        
        manager.save_clips_info(clips_info)
        
        print(f"\nOK - Clips generes: {len(clips)}")
        print(f"  Video ID: {manager.video_id}")
        print(f"  Dossier: {out_dir}")
    else:
        print(f"\nOK - Clips generes: {len(clips)}")
        print(f"  Dossier: {out_dir}")
    
    for p in clips:
        print(f"  - {p.name}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="clip-farming-m2",
        description="Module 2 - Transcription + scoring + detection des moments cles",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_trans = sub.add_parser("transcribe", help="Transcrire (ou parser sous-titres)")
    p_trans.add_argument("--subtitles", help="Fichier .vtt/.srt existant")
    p_trans.add_argument("--video", help="Video source pour Whisper")
    p_trans.add_argument("--output", help="Chemin du JSON des segments")
    p_trans.set_defaults(func=cmd_transcribe)

    p_score = sub.add_parser("score", help="Scorer les segments")
    p_score.add_argument("--subtitles", help="Fichier .vtt/.srt existant")
    p_score.add_argument("--video", help="Video source pour Whisper")
    p_score.add_argument("--output", help="Chemin du JSON score")
    p_score.set_defaults(func=cmd_score)

    p_mom = sub.add_parser("moments", help="Extraire les meilleurs moments")
    p_mom.add_argument("--subtitles", help="Fichier .vtt/.srt existant")
    p_mom.add_argument("--video", help="Video source pour Whisper")
    p_mom.add_argument("--window", type=int, default=WINDOW_SECONDS, help="Taille fenetre (s)")
    p_mom.add_argument("--step", type=int, default=STEP_SECONDS, help="Pas de glissement (s)")
    p_mom.add_argument("--top", type=int, default=TOP_K_MOMENTS, help="Nombre de moments")
    p_mom.add_argument("--output-dir", help="Dossier de sortie JSON/CSV")
    p_mom.set_defaults(func=cmd_moments)

    p_cut = sub.add_parser("cut", help="Decouper les moments en clips video")
    p_cut.add_argument("--video", required=True, help="Video source pour le decoupage")
    p_cut.add_argument("--moments", help="JSON des moments deja calcule")
    p_cut.add_argument("--subtitles", help="Fichier .vtt/.srt (si --moments absent)")
    p_cut.add_argument("--window", type=int, default=WINDOW_SECONDS, help="Taille fenetre (s)")
    p_cut.add_argument("--step", type=int, default=STEP_SECONDS, help="Pas de glissement (s)")
    p_cut.add_argument("--top", type=int, default=TOP_K_MOMENTS, help="Nombre de moments")
    p_cut.add_argument("--prefix", default="clip", help="Prefixe des clips")
    p_cut.add_argument("--output-dir", help="Dossier de sortie clips")
    p_cut.set_defaults(func=cmd_cut)

    return parser


def main():
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()

