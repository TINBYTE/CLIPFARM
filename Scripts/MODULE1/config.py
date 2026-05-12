"""
Clip Farming - Module 1 : Téléchargement
Configuration globale
"""

from pathlib import Path

# ─────────────────────────────────────────────
# Dossiers de base
# ─────────────────────────────────────────────
BASE_DIR      = Path(__file__).parent
DOWNLOAD_DIR  = BASE_DIR / "downloads"
LOG_DIR       = BASE_DIR / "logs"

DOWNLOAD_DIR.mkdir(exist_ok=True)
LOG_DIR.mkdir(exist_ok=True)

# ─────────────────────────────────────────────
# Cookies
# ─────────────────────────────────────────────
# Exportez vos cookies depuis Chrome avec l'extension
# "Get cookies.txt LOCALLY", puis placez cookies.txt ici.
# Requis pour : Kick, Instagram, Facebook (contenu connecté)
COOKIES_FILE = BASE_DIR / "cookies.txt"

# ─────────────────────────────────────────────
# Qualité vidéo par défaut
# ─────────────────────────────────────────────
DEFAULT_QUALITY = "1080p"

# ─────────────────────────────────────────────
# Format de sortie
# ─────────────────────────────────────────────
OUTPUT_FORMAT = "mp4"

# ─────────────────────────────────────────────
# Paramètres par plateforme
# ─────────────────────────────────────────────
PLATFORM_CONFIG = {
    "youtube": {
        "quality": "1080p",
        "write_thumbnail": True,
        "write_subtitles": False,
        "sub_langs": ["fr", "en"],
    },
    "twitch": {
        "quality": "1080p",
        "write_thumbnail": True,
        "write_subtitles": False,
    },
    "kick": {
        "quality": "best",
        "write_thumbnail": True,
        "write_subtitles": False,
    },
    "instagram": {
        "quality": "best",      # Reels sont souvent 720p max
        "write_thumbnail": True,
        "write_subtitles": False,
    },
    "facebook": {
        "quality": "best",
        "write_thumbnail": True,
        "write_subtitles": False,
    },
    "tiktok": {
        "quality": "best",
        "write_thumbnail": True,
        "write_subtitles": False,
    },
}

# Plateformes qui nécessitent l'impersonation Chrome (anti-bot / Cloudflare)
PLATFORMS_NEED_IMPERSONATE = {"kick", "instagram", "facebook", "tiktok"}

# ─────────────────────────────────────────────
# Throttling / limites réseau
# ─────────────────────────────────────────────
RATE_LIMIT       = 5 * 1024 * 1024  # 5 Mo/s en octets
MAX_RETRIES      = 3
SLEEP_BETWEEN_DL = 3

# ─────────────────────────────────────────────
# Template de nom de fichier de sortie
# FORMAT: {Titre_VideoID.extension}
# Exemples:
#   - MyVideo_abc123.mp4        (fichier vidéo principal)
#   - MyVideo_abc123.info.json  (métadonnées yt-dlp)
#   - MyVideo_abc123.jpg        (thumbnail)
#   - MyVideo_abc123.fr.vtt     (sous-titres français)
#   - MyVideo_abc123.en.vtt     (sous-titres anglais)
# ─────────────────────────────────────────────
OUTPUT_TEMPLATE = "%(title)s_%(id)s.%(ext)s"