"""
Configuration du Module 3.
"""

import os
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
# Preset x264. Mesuré sur i5-1035G1 (clip 30 s, 1080x1920) : veryfast = 19 s
# contre 31 s en medium, SSIM 0,997 entre les deux. Surchargeable par variable
# d'environnement (ex. CLIPFARM_X264_PRESET=medium pour un export "qualité max").
PRESET = os.environ.get("CLIPFARM_X264_PRESET", "veryfast")

# Fond flou : sigma équivalent en pleine résolution, et facteur de réduction
# appliqué avant le flou (4 = flou calculé en 270x480).
BLUR_SIGMA = 28
BLUR_DOWNSCALE = 4

# "blur" garde toute l'image avec fond flou
# "bars" garde toute l'image avec bandes noires
BACKGROUND_MODE = "blur"

# Legere acceleration clip-farming
DEFAULT_SPEED = 1.08

# Volume musique de fond (si fournie)
DEFAULT_MUSIC_VOLUME = 0.10

