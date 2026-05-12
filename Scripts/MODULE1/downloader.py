"""
downloader.py
Classe principale de téléchargement multi-plateforme.
Gère YouTube, Twitch, Kick, Instagram, Facebook, TikTok via yt-dlp.
"""

import json
import sys
from pathlib import Path

import yt_dlp
from yt_dlp.networking.impersonate import ImpersonateTarget

sys.path.insert(0, str(Path(__file__).parent))

from config import (
    DOWNLOAD_DIR,
    LOG_DIR,
    DEFAULT_QUALITY,
    OUTPUT_FORMAT,
    OUTPUT_TEMPLATE,
    PLATFORM_CONFIG,
    RATE_LIMIT,
    MAX_RETRIES,
    SLEEP_BETWEEN_DL,
    COOKIES_FILE,
    PLATFORMS_NEED_IMPERSONATE,
)
from utils.platform_detector import detect_platform, normalize_url
from utils.logger import get_logger, YtdlpLogger


# ─────────────────────────────────────────────────────────────────────────────
# Impersonation (requis pour Kick, Instagram, Facebook, TikTok)
# Chrome-110 Windows-10 est disponible avec curl_cffi 0.10+
# ─────────────────────────────────────────────────────────────────────────────
IMPERSONATE_TARGET = ImpersonateTarget("chrome", "110", "windows", "10")


def _curl_cffi_available() -> bool:
    try:
        from curl_cffi import requests as curl_requests
        curl_requests.Session(impersonate="chrome110")
        return True
    except Exception:
        return False

CURL_CFFI_OK = _curl_cffi_available()


# ─────────────────────────────────────────────────────────────────────────────
# Barre de progression horizontale
# ─────────────────────────────────────────────────────────────────────────────

def _print_progress(filename: str, percent: float, speed: str, eta: str,
                    downloaded: str, total: str):
    """Affiche/met à jour la barre sur une seule ligne (écrase avec \\033[2K\\r)."""
    bar_width = 25
    filled = int(bar_width * percent / 100)
    bar = "█" * filled + "░" * (bar_width - filled)

    name = Path(filename).name
    if len(name) > 35:
        name = name[:32] + "…"

    size_info = f"{downloaded}/{total}" if total and total != "?" else downloaded

    line = (
        f"  [{bar}] {percent:5.1f}%"
        f"  {speed:>12}"
        f"  ETA {eta:>5}"
        f"  {size_info:>20}"
        f"  {name}"
    )
    # Clear previous content by overwriting the line and padding with spaces
    # This avoids relying on ANSI sequences which may not be honoured in all terminals.
    try:
        # Write carriage return + line, then pad to fully clear old content
        pad = " " * max(0, _print_progress._last_len - len(line))
    except AttributeError:
        pad = ""

    sys.stdout.write(f"\r{line}{pad}")
    sys.stdout.flush()
    _print_progress._last_len = len(line)


def _print_progress_done(filename: str, total: str = ""):
    """Finalise la barre à 100% et passe à la ligne suivante."""
    bar = "█" * 25
    name = Path(filename).name
    if len(name) > 35:
        name = name[:32] + "…"
    size_str = f"  {total:>20}" if total else ""
    final_line = f"  [{bar}] 100.0%  {'✓ terminé':>12}  {'':>5}{size_str}  {name}"
    # Ensure we overwrite previous progress line and move to next line
    try:
        pad = " " * max(0, _print_progress._last_len - len(final_line))
    except AttributeError:
        pad = ""
    sys.stdout.write(f"\r{final_line}{pad}\n")
    sys.stdout.flush()
    # reset last length
    _print_progress._last_len = 0


# ─────────────────────────────────────────────────────────────────────────────
# Logger silencieux pour yt-dlp (écrit dans le fichier, pas le terminal)
# ─────────────────────────────────────────────────────────────────────────────

class _SilentYtdlpLogger:
    """
    Redirige les messages yt-dlp vers le fichier log uniquement.
    Évite que les '[download] Sleeping…' cassent la barre de progression.
    """
    def __init__(self, file_logger):
        self._log = file_logger

    def debug(self, msg: str):
        self._log.debug(msg)

    def info(self, msg: str):
        _noisy_prefixes = (
            "[download]", "[info]", "[Merger]", "[VideoConvertor]",
            "[youtube]", "[kick]", "[instagram]", "[facebook]", "[tiktok]",
            "[ffmpeg]", "Deleting", "Resuming", "Destination",
        )
        if any(x in msg for x in _noisy_prefixes):
            self._log.debug(msg)
        else:
            self._log.info(msg)

    def warning(self, msg: str):
        # Ces warnings récurrents vont seulement dans le fichier log
        _noisy = ("No supported JavaScript", "impersonation", "ffmpeg", "impersonate")
        if any(x in msg for x in _noisy):
            self._log.debug(msg)
        else:
            self._log.warning(msg)

    def error(self, msg: str):
        sys.stdout.write("\n")
        self._log.error(msg)


# ─────────────────────────────────────────────────────────────────────────────
# Helpers internes
# ─────────────────────────────────────────────────────────────────────────────

def _quality_to_format_string(quality: str) -> str:
    mapping = {
        "best":  "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best",
        "1080p": "bestvideo[height<=1080][ext=mp4]+bestaudio[ext=m4a]/best[height<=1080][ext=mp4]/best",
        "720p":  "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720][ext=mp4]/best",
        "480p":  "bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480][ext=mp4]/best",
        "360p":  "bestvideo[height<=360][ext=mp4]+bestaudio[ext=m4a]/best[height<=360][ext=mp4]/best",
    }
    return mapping.get(quality, mapping["1080p"])


def _build_ydl_opts(
    output_dir: Path,
    quality: str,
    write_thumbnail: bool,
    write_subtitles: bool,
    sub_langs: list,
    silent_logger,
    platform: str = "",
) -> dict:
    opts = {
        "outtmpl": str(output_dir / OUTPUT_TEMPLATE),
        "format": _quality_to_format_string(quality),
        "merge_output_format": OUTPUT_FORMAT,
        "postprocessors": [
            {"key": "FFmpegVideoConvertor", "preferedformat": OUTPUT_FORMAT}
        ],
        "writeinfojson": True,
        "writethumbnail": write_thumbnail,
        "writesubtitles": write_subtitles,
        "writeautomaticsub": write_subtitles,
        "subtitleslangs": sub_langs if write_subtitles else [],
        "subtitlesformat": "vtt",
        "ratelimit": RATE_LIMIT,
        "retries": MAX_RETRIES,
        "fragment_retries": MAX_RETRIES,
        "ignoreerrors": True,
        "sleep_interval_requests": 1,
        "sleep_interval": 1,
        "max_sleep_interval": 5,
        "http_headers": {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) "
                "Chrome/110.0.0.0 Safari/537.36"
            ),
        },
        "logger": silent_logger,
        "progress_hooks": [],
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
    }

    # ── Cookies ──────────────────────────────────────────────────────
    if COOKIES_FILE and COOKIES_FILE.exists():
        opts["cookiefile"] = str(COOKIES_FILE)

    # ── Impersonation Chrome (Kick, Instagram, Facebook, TikTok) ─────
    if platform in PLATFORMS_NEED_IMPERSONATE and CURL_CFFI_OK:
        opts["impersonate"] = IMPERSONATE_TARGET

    return opts


# ─────────────────────────────────────────────────────────────────────────────
# Classe principale
# ─────────────────────────────────────────────────────────────────────────────

class VideoDownloader:
    """Téléchargeur multi-plateforme (YouTube, Twitch, Kick, Instagram, Facebook, TikTok)."""

    def __init__(self, output_dir=None):
        self.output_dir = Path(output_dir) if output_dir else DOWNLOAD_DIR
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.logger = get_logger("clip_farming.downloader", LOG_DIR)
        self._ytdlp_logger = YtdlpLogger(self.logger)
        self._silent_logger = _SilentYtdlpLogger(self.logger)

        if COOKIES_FILE and COOKIES_FILE.exists():
            self.logger.info(f"🍪 Cookies chargés : {COOKIES_FILE.name}")

        if CURL_CFFI_OK:
            self.logger.info("✓ curl_cffi OK — impersonation Chrome-110 activée")
        else:
            self.logger.warning("⚠ curl_cffi non fonctionnel — Kick/Instagram/Facebook risquent de retourner 403.")

    def download(self, url: str, quality=None, output_subdir=None) -> dict:
        url = normalize_url(url)
        platform = detect_platform(url)

        if platform == "unknown":
            raise ValueError(
                f"Plateforme non reconnue : {url}\n"
                "Plateformes supportées : YouTube, Twitch, Kick, Instagram, Facebook, TikTok"
            )

        self.logger.info(f"Plateforme détectée : {platform.upper()}")
        self.logger.info(f"URL : {url}")

        # Récupère le video_id avant le téléchargement
        # pour créer un dossier séparé pour chaque vidéo
        try:
            pre_info_opts = {
                "logger": self._ytdlp_logger,
                "quiet": True,
                "no_warnings": True,
                "skip_download": True,
            }
            if COOKIES_FILE and COOKIES_FILE.exists():
                pre_info_opts["cookiefile"] = str(COOKIES_FILE)
            if platform in PLATFORMS_NEED_IMPERSONATE and CURL_CFFI_OK:
                pre_info_opts["impersonate"] = IMPERSONATE_TARGET

            with yt_dlp.YoutubeDL(pre_info_opts) as ydl:
                pre_info = ydl.extract_info(url, download=False)
            
            video_id = pre_info.get("id", "unknown")
        except Exception as e:
            self.logger.warning(f"Impossible de récupérer le video_id : {e}")
            video_id = "unknown"

        # Crée un dossier par vidéo : downloads/platform/video_id/
        platform_dir = self.output_dir / (output_subdir or platform)
        dest_dir = platform_dir / video_id
        dest_dir.mkdir(parents=True, exist_ok=True)

        plat_cfg = PLATFORM_CONFIG.get(platform, {})
        final_quality = quality or plat_cfg.get("quality", DEFAULT_QUALITY)

        ydl_opts = _build_ydl_opts(
            output_dir=dest_dir,
            quality=final_quality,
            write_thumbnail=plat_cfg.get("write_thumbnail", True),
            write_subtitles=plat_cfg.get("write_subtitles", False),
            sub_langs=plat_cfg.get("sub_langs", ["fr", "en"]),
            silent_logger=self._silent_logger,
            platform=platform,
        )

        downloaded_files = []
        ydl_opts["progress_hooks"].append(self._make_progress_hook(downloaded_files))

        try:
            self.logger.info(f"Dossier vidéo : {dest_dir.name}/")
            self.logger.info(f"Démarrage du téléchargement ({final_quality})…")
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                info = ydl.extract_info(url, download=True)

            if info is None:
                self.logger.error("Échec : aucune info retournée par yt-dlp.")
                return {
                    "status": "error",
                    "platform": platform,
                    "files": [],
                    "output_dir": str(dest_dir),
                    "metadata": {},
                    "error": "yt-dlp n'a retourné aucune métadonnée (vidéo inaccessible ou supprimée).",
                }

            metadata = self._extract_metadata(info)
            self.logger.info(f"✓ Téléchargement terminé : {metadata.get('title', 'N/A')}")

            # Fallback si le hook n'a rien collecté (fichier déjà existant)
            if not downloaded_files:
                extracted_id = metadata.get("id", "")
                if extracted_id:
                    found = list(dest_dir.glob(f"*{extracted_id}*"))
                    downloaded_files = [
                        str(f) for f in found
                        if f.suffix not in (".json", ".webp", ".vtt")
                    ]

            # Sauvegarde un fichier metadata.json standardisé pour MODULE2
            metadata_file = dest_dir / "metadata.json"
            try:
                metadata_file.write_text(
                    json.dumps(metadata, ensure_ascii=False, indent=2),
                    encoding="utf-8"
                )
                self.logger.debug(f"✓ Métadonnées sauvegardées : {metadata_file.name}")
            except Exception as e:
                self.logger.warning(f"⚠ Impossible de sauvegarder metadata.json : {e}")

            return {
                "status": "success",
                "platform": platform,
                "files": downloaded_files,
                "output_dir": str(dest_dir),
                "metadata": metadata,
                "error": None,
            }

        except yt_dlp.utils.DownloadError as e:
            sys.stdout.write("\n")
            self.logger.error(f"Erreur yt-dlp : {e}")
            return {
                "status": "error",
                "platform": platform,
                "files": [],
                "output_dir": str(dest_dir),
                "metadata": {},
                "error": str(e),
            }

    def get_info(self, url: str) -> dict:
        url = normalize_url(url)
        platform = detect_platform(url)
        self.logger.info(f"Récupération des métadonnées : {url}")

        ydl_opts = {
            "logger": self._ytdlp_logger,
            "quiet": True,
            "no_warnings": True,
            "skip_download": True,
        }

        if COOKIES_FILE and COOKIES_FILE.exists():
            ydl_opts["cookiefile"] = str(COOKIES_FILE)

        if platform in PLATFORMS_NEED_IMPERSONATE and CURL_CFFI_OK:
            ydl_opts["impersonate"] = IMPERSONATE_TARGET

        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)

        return self._extract_metadata(info)

    def list_formats(self, url: str) -> list:
        url = normalize_url(url)
        info = self.get_info(url)
        raw_formats = info.get("_raw_formats", [])
        formats = []
        for f in raw_formats:
            formats.append({
                "format_id": f.get("format_id"),
                "ext": f.get("ext"),
                "resolution": f.get("resolution") or f"{f.get('width')}x{f.get('height')}",
                "fps": f.get("fps"),
                "vcodec": f.get("vcodec"),
                "acodec": f.get("acodec"),
                "filesize": f.get("filesize") or f.get("filesize_approx"),
                "tbr": f.get("tbr"),
            })
        return sorted(formats, key=lambda x: x.get("tbr") or 0, reverse=True)

    @staticmethod
    def _make_progress_hook(files_list: list):
        # Keep minimal output: update a single terminal line for progress.
        current_file = {"name": "", "started": False}

        def hook(d: dict):
            status = d.get("status")
            filename = d.get("filename", "")

            if status == "downloading":
                # Do not print extra newlines or filename headers; rely on _print_progress
                # to overwrite the same terminal line using \r and clear-sequence.
                downloaded_bytes = d.get("downloaded_bytes") or 0
                total_bytes = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                if total_bytes > 0:
                    percent = min(downloaded_bytes / total_bytes * 100, 100.0)
                else:
                    try:
                        percent = float(d.get("_percent_str", "0%").strip().replace("%", ""))
                    except ValueError:
                        percent = 0.0

                _print_progress(
                    filename=filename,
                    percent=percent,
                    speed=d.get("_speed_str", "?").strip(),
                    eta=d.get("_eta_str", "?").strip(),
                    downloaded=d.get("_downloaded_bytes_str", "?"),
                    total=d.get("_total_bytes_str") or d.get("_total_bytes_estimate_str", "?"),
                )

                # remember we've started downloading this file (no extra prints)
                if filename != current_file["name"]:
                    current_file["name"] = filename
                    current_file["started"] = True

            elif status == "finished":
                total = d.get("_total_bytes_str") or d.get("_total_bytes_estimate_str", "")
                _print_progress_done(filename, total)
                current_file["name"] = ""
                current_file["started"] = False
                if filename:
                    files_list.append(filename)

            elif status == "error":
                # Print a single newline to avoid breaking the progress bar layout
                sys.stdout.write("\n")
                sys.stdout.flush()

        return hook

    @staticmethod
    def _extract_metadata(info: dict) -> dict:
        if not info:
            return {}

        if info.get("_type") == "playlist":
            entries = info.get("entries", [])
            return {
                "type": "playlist",
                "title": info.get("title"),
                "id": info.get("id"),
                "uploader": info.get("uploader"),
                "count": len(entries),
                "entries": [VideoDownloader._extract_metadata(e) for e in entries if e],
            }

        return {
            "type": "video",
            "id": info.get("id"),
            "title": info.get("title"),
            "uploader": info.get("uploader") or info.get("channel"),
            "upload_date": info.get("upload_date"),
            "duration": info.get("duration"),
            "view_count": info.get("view_count"),
            "like_count": info.get("like_count"),
            "description": info.get("description", "")[:500],
            "tags": info.get("tags", []),
            "thumbnail": info.get("thumbnail"),
            "webpage_url": info.get("webpage_url"),
            "ext": info.get("ext"),
            "width": info.get("width"),
            "height": info.get("height"),
            "fps": info.get("fps"),
            "language": info.get("language"),
            "chapters": info.get("chapters", []),
            "_raw_formats": info.get("formats", []),
        }