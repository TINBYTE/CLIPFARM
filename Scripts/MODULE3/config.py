"""
Configuration du Module 3.
"""

from pathlib import Path

BASE_DIR = Path(__file__).parent
OUTPUT_DIR = BASE_DIR / "outputs"
LOG_DIR = BASE_DIR / "logs"

OUTPUT_DIR.mkdir(exist_ok=True)
LOG_DIR.mkdir(exist_ok=True)

TARGET_WIDTH = 1080
TARGET_HEIGHT = 1920
TARGET_FPS = 30
VIDEO_CODEC = "libx264"
AUDIO_CODEC = "aac"
CRF = 20
PRESET = "medium"

# "blur" garde toute l'image avec fond flou
# "bars" garde toute l'image avec bandes noires
BACKGROUND_MODE = "blur"

# Legere acceleration clip-farming
DEFAULT_SPEED = 1.08

# Volume musique de fond (si fournie)
DEFAULT_MUSIC_VOLUME = 0.10

