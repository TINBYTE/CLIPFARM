"""
CLI Module 3 - Montage vertical 9:16.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from config import BACKGROUND_MODE, DEFAULT_MUSIC_VOLUME, DEFAULT_SPEED, OUTPUT_DIR
from utils.logger import get_logger
from vertical_editor import render_vertical_clip

logger = get_logger("clip_farming.module3.main")

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".m4v", ".avi"}


def _collect_videos(input_path: str | Path) -> list[Path]:
    p = Path(input_path)
    if p.is_file():
        return [p]
    if not p.exists():
        raise FileNotFoundError(f"Chemin introuvable: {p}")
    return sorted([f for f in p.glob("*") if f.suffix.lower() in VIDEO_EXTS])


def cmd_render(args):
    videos = _collect_videos(args.input)
    if not videos:
        raise RuntimeError("Aucune video trouvee.")

    out_dir = Path(args.output_dir or OUTPUT_DIR / "vertical")
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"\nTraitement de {len(videos)} video(s)...")
    done = 0
    errors = 0

    for video in videos:
        try:
            out_name = f"{video.stem}_vertical.mp4"
            out_path = out_dir / out_name
            render_vertical_clip(
                input_video=video,
                output_video=out_path,
                background_mode=args.background,
                speed=args.speed,
                music_path=args.music,
                music_volume=args.music_volume,
            )
            done += 1
            print(f"OK - {out_path.name}")
        except Exception as exc:
            errors += 1
            logger.error("Echec %s: %s", video.name, exc)
            print(f"ERROR - {video.name}: {exc}")

    print("\nTermine.")
    print(f"  Succes: {done}")
    print(f"  Echecs: {errors}")
    print(f"  Dossier sortie: {out_dir}")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="clip-farming-m3",
        description="Module 3 - Montage vertical 9:16 sans perte d'image",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_render = sub.add_parser("render", help="Convertir en format vertical")
    p_render.add_argument("--input", required=True, help="Fichier video ou dossier de clips")
    p_render.add_argument("--output-dir", help="Dossier de sortie")
    p_render.add_argument(
        "--background",
        choices=["blur", "bars"],
        default=BACKGROUND_MODE,
        help="Mode de fond vertical (defaut: blur)",
    )
    p_render.add_argument(
        "--speed",
        type=float,
        default=DEFAULT_SPEED,
        help="Acceleration legere (defaut: 1.08)",
    )
    p_render.add_argument("--music", help="Fichier audio de fond optionnel")
    p_render.add_argument(
        "--music-volume",
        type=float,
        default=DEFAULT_MUSIC_VOLUME,
        help="Volume musique 0.0..1.0 (defaut: 0.10)",
    )
    p_render.set_defaults(func=cmd_render)

    return parser


def main():
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()

