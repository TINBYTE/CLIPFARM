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
# Cookies (pour Kick / Cloudflare)
# ─────────────────────────────────────────────
# Exportez vos cookies depuis Chrome avec l'extension
# "Get cookies.txt LOCALLY" sur kick.com, puis placez
# le fichier cookies.txt dans ce même dossier (module1/).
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
}

# ─────────────────────────────────────────────
# Throttling / limites réseau
# ─────────────────────────────────────────────
RATE_LIMIT       = 5 * 1024 * 1024  # 5 Mo/s en octets
MAX_RETRIES      = 3
SLEEP_BETWEEN_DL = 3

# ─────────────────────────────────────────────
# Template de nom de fichier de sortie
# ─────────────────────────────────────────────
OUTPUT_TEMPLATE = "%(uploader)s_%(upload_date)s_%(id)s.%(ext)s"