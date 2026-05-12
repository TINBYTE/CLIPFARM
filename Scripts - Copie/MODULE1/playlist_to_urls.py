"""
playlist_to_urls.py
Extrait les URLs individuelles d'une playlist YouTube et les sauvegarde dans urls.txt.

Usage:
    python playlist_to_urls.py "https://www.youtube.com/playlist?list=PLxxx"
    python playlist_to_urls.py "https://www.youtube.com/playlist?list=PLxxx" --output ma_playlist.txt
    python playlist_to_urls.py "https://www.youtube.com/playlist?list=PLxxx" --print
"""

import argparse
import sys
from pathlib import Path
from datetime import datetime

import yt_dlp


def extract_playlist_urls(playlist_url: str, verbose: bool = True) -> list[dict]:
    """
    Extrait les métadonnées et URLs de chaque vidéo d'une playlist.

    Args:
        playlist_url: URL de la playlist YouTube
        verbose:      Affiche la progression

    Returns:
        Liste de dicts { index, url, title, duration, uploader }
    """
    ydl_opts = {
        "quiet": not verbose,
        "no_warnings": False,
        "extract_flat": True,       # Ne télécharge pas, récupère juste les infos
        "skip_download": True,
    }

    print(f"\n🔍 Analyse de la playlist…")
    print(f"   {playlist_url}\n")

    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(playlist_url, download=False)

    if not info or info.get("_type") != "playlist":
        raise ValueError("L'URL ne correspond pas à une playlist YouTube valide.")

    entries = info.get("entries", [])
    playlist_title = info.get("title", "Playlist inconnue")
    print(f"📋 Playlist : {playlist_title}")
    print(f"   {len(entries)} vidéo(s) trouvée(s)\n")

    videos = []
    for idx, entry in enumerate(entries, start=1):
        if not entry:
            continue

        video_id = entry.get("id") or entry.get("url", "").split("v=")[-1]
        url = f"https://www.youtube.com/watch?v={video_id}"
        title = entry.get("title", "Sans titre")
        duration = entry.get("duration")
        uploader = entry.get("uploader") or entry.get("channel") or ""

        videos.append({
            "index":    idx,
            "url":      url,
            "title":    title,
            "duration": duration,
            "uploader": uploader,
        })

        dur_str = f"{duration//60}:{duration%60:02d}" if duration else "?:??"
        print(f"  [{idx:03d}] {dur_str}  {title[:70]}")

    return videos, playlist_title


def save_urls(videos: list[dict], output_path: Path, playlist_title: str):
    """Sauvegarde les URLs dans un fichier texte formaté."""
    with open(output_path, "w", encoding="utf-8") as f:
        f.write(f"# ─────────────────────────────────────────────────────────────────\n")
        f.write(f"# Playlist : {playlist_title}\n")
        f.write(f"# Exporté  : {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}\n")
        f.write(f"# Vidéos   : {len(videos)}\n")
        f.write(f"# ─────────────────────────────────────────────────────────────────\n\n")

        for v in videos:
            dur = v["duration"]
            dur_str = f"{dur//60}:{dur%60:02d}" if dur else "?:??"
            f.write(f"# [{v['index']:03d}] {dur_str}  {v['title']}\n")
            f.write(f"{v['url']}\n\n")

    print(f"\n✅ {len(videos)} URLs sauvegardées dans : {output_path}")


def main():
    parser = argparse.ArgumentParser(
        description="Extrait les URLs individuelles d'une playlist YouTube",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=__doc__,
    )
    parser.add_argument("url", help="URL de la playlist YouTube")
    parser.add_argument(
        "--output", "-o",
        default=None,
        help="Fichier de sortie (défaut : playlist_<id>.txt)",
    )
    parser.add_argument(
        "--print", "-p",
        action="store_true",
        dest="print_only",
        help="Affiche uniquement les URLs sans sauvegarder",
    )
    args = parser.parse_args()

    try:
        videos, playlist_title = extract_playlist_urls(args.url)
    except Exception as e:
        print(f"\n❌ Erreur : {e}", file=sys.stderr)
        sys.exit(1)

    if not videos:
        print("\n⚠️  Aucune vidéo trouvée dans la playlist.")
        sys.exit(0)

    if args.print_only:
        print("\n── URLs ──────────────────────────────────────────────────────────")
        for v in videos:
            print(v["url"])
        return

    # Nom du fichier de sortie
    if args.output:
        output_path = Path(args.output)
    else:
        # Extrait l'ID de la playlist depuis l'URL
        import re
        match = re.search(r"list=([A-Za-z0-9_\-]+)", args.url)
        playlist_id = match.group(1)[:20] if match else "playlist"
        output_path = Path(f"playlist_{playlist_id}.txt")

    save_urls(videos, output_path, playlist_title)

    # Conseil d'utilisation
    print(f"\n💡 Pour télécharger toutes les vidéos :")
    print(f"   python main.py batch --file {output_path}\n")


if __name__ == "__main__":
    main()
