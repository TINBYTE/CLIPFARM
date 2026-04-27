"""
main.py
Point d'entrée CLI du Module 1 - Téléchargement.

Usage:
    # Télécharger une vidéo (qualité auto selon plateforme)
    python main.py download "https://www.youtube.com/watch?v=xxx"

    # Forcer une qualité
    python main.py download "https://youtu.be/xxx" --quality 720p

    # Télécharger avec sous-titres (désactivés par défaut pour éviter 429)
    python main.py download "https://youtu.be/xxx" --subtitles

    # Batch depuis un fichier
    python main.py batch --file urls.txt

    # Voir les métadonnées sans télécharger
    python main.py info "https://www.youtube.com/watch?v=xxx"

    # Lister les formats disponibles
    python main.py formats "https://www.youtube.com/watch?v=xxx"
"""

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from downloader import VideoDownloader
from batch_downloader import BatchDownloader
from config import DOWNLOAD_DIR, PLATFORM_CONFIG
from utils.logger import get_logger
from utils.platform_detector import detect_platform

logger = get_logger("clip_farming.main")


# ─────────────────────────────────────────────────────────────────────────────
# Commandes CLI
# ─────────────────────────────────────────────────────────────────────────────

def cmd_download(args):
    """Télécharge une seule vidéo."""

    # Si --subtitles est passé, on l'active temporairement dans la config
    if args.subtitles:
        platform = detect_platform(args.url)
        if platform in PLATFORM_CONFIG:
            PLATFORM_CONFIG[platform]["write_subtitles"] = True
            logger.info("Sous-titres activés pour ce téléchargement.")

    dl = VideoDownloader(output_dir=Path(args.output))
    result = dl.download(args.url, quality=args.quality)

    if result["status"] == "success":
        meta = result["metadata"]
        print("\n✓ Téléchargement réussi !")
        print(f"  Titre    : {meta.get('title')}")
        print(f"  Durée    : {meta.get('duration')}s")
        print(f"  Résol.   : {meta.get('width')}x{meta.get('height')}")
        print(f"  Dossier  : {result['output_dir']}")
        print(f"  Fichiers : {len(result['files'])}")
        for f in result["files"]:
            print(f"    → {Path(f).name}")
    else:
        print(f"\n✗ Erreur : {result['error']}", file=sys.stderr)
        sys.exit(1)


def cmd_batch(args):
    """Télécharge plusieurs vidéos depuis un fichier ou des arguments."""
    if args.subtitles:
        for plat in PLATFORM_CONFIG:
            PLATFORM_CONFIG[plat]["write_subtitles"] = True
        logger.info("Sous-titres activés pour ce batch.")

    batch = BatchDownloader(output_dir=Path(args.output))

    if args.file:
        results = batch.run_from_file(args.file, quality=args.quality)
    else:
        results = batch.run(args.urls, quality=args.quality)

    paths = batch.save_report(results)
    print(f"\nRapport JSON : {paths['json']}")
    print(f"Rapport CSV  : {paths['csv']}")


def cmd_info(args):
    """Affiche les métadonnées d'une vidéo sans la télécharger."""
    dl = VideoDownloader()

    platform = detect_platform(args.url)
    print(f"\nPlateforme : {platform.upper()}")

    meta = dl.get_info(args.url)

    skip_keys = {"_raw_formats", "description", "entries"}
    for key, value in meta.items():
        if key in skip_keys:
            continue
        if isinstance(value, list) and len(value) > 5:
            print(f"  {key:15s}: [{len(value)} éléments]")
        else:
            print(f"  {key:15s}: {value}")

    if args.json:
        out_path = Path(f"info_{meta.get('id', 'video')}.json")
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(meta, f, ensure_ascii=False, indent=2, default=str)
        print(f"\nMétadonnées sauvegardées : {out_path}")


def cmd_formats(args):
    """Liste les formats disponibles pour une vidéo."""
    dl = VideoDownloader()
    formats = dl.list_formats(args.url)

    print(f"\nFormats disponibles ({len(formats)}) :\n")
    print(f"{'ID':<15} {'EXT':<6} {'RÉSOLUTION':<15} {'FPS':<6} {'VCODEC':<12} {'ACODEC':<12} {'TAILLE'}")
    print("─" * 90)

    for f in formats:
        size = f.get("filesize")
        size_str = f"{size / 1_000_000:.1f} Mo" if size else "?"
        print(
            f"{str(f.get('format_id','')):<15} "
            f"{str(f.get('ext','')):<6} "
            f"{str(f.get('resolution','')):<15} "
            f"{str(f.get('fps','')):<6} "
            f"{str(f.get('vcodec',''))[:12]:<12} "
            f"{str(f.get('acodec',''))[:12]:<12} "
            f"{size_str}"
        )


# ─────────────────────────────────────────────────────────────────────────────
# Parser
# ─────────────────────────────────────────────────────────────────────────────

def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="clip-farming-dl",
        description="Module 1 — Téléchargement de vidéos (YouTube / Twitch / Kick)",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )

    sub = parser.add_subparsers(dest="command", required=True)

    # ── download ─────────────────────────────────────────────────────
    p_dl = sub.add_parser("download", help="Télécharger une vidéo")
    p_dl.add_argument("url", help="URL de la vidéo")
    p_dl.add_argument(
        "--quality", default=None,
        choices=["best", "1080p", "720p", "480p", "360p"],
        help="Qualité vidéo (défaut : config plateforme)",
    )
    p_dl.add_argument(
        "--subtitles", action="store_true",
        help="Télécharger les sous-titres (désactivé par défaut, peut causer des 429)",
    )
    p_dl.add_argument("--output", default=str(DOWNLOAD_DIR), help="Dossier de sortie")
    p_dl.set_defaults(func=cmd_download)

    # ── batch ────────────────────────────────────────────────────────
    p_batch = sub.add_parser("batch", help="Télécharger plusieurs vidéos")
    group = p_batch.add_mutually_exclusive_group(required=True)
    group.add_argument("--file", metavar="FICHIER.txt",
                       help="Fichier texte avec une URL par ligne")
    group.add_argument("--urls", nargs="+", metavar="URL",
                       help="URLs directement en argument")
    p_batch.add_argument("--quality", default=None,
                         choices=["best", "1080p", "720p", "480p", "360p"])
    p_batch.add_argument("--subtitles", action="store_true",
                         help="Télécharger les sous-titres (peut causer des 429)")
    p_batch.add_argument("--output", default=str(DOWNLOAD_DIR))
    p_batch.set_defaults(func=cmd_batch)

    # ── info ─────────────────────────────────────────────────────────
    p_info = sub.add_parser("info", help="Voir les métadonnées sans télécharger")
    p_info.add_argument("url")
    p_info.add_argument("--json", action="store_true",
                        help="Sauvegarder les métadonnées en JSON")
    p_info.set_defaults(func=cmd_info)

    # ── formats ──────────────────────────────────────────────────────
    p_fmt = sub.add_parser("formats", help="Lister les formats disponibles")
    p_fmt.add_argument("url")
    p_fmt.set_defaults(func=cmd_formats)

    return parser


def main():
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()