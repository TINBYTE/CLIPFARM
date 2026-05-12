"""
Configuration globale du Module 2.
"""

from pathlib import Path

BASE_DIR = Path(__file__).parent
OUTPUT_DIR = BASE_DIR / "outputs"
LOG_DIR = BASE_DIR / "logs"

OUTPUT_DIR.mkdir(exist_ok=True)
LOG_DIR.mkdir(exist_ok=True)

# Whisper
WHISPER_MODEL = "small"
WHISPER_DEVICE = "cpu"  # "cpu" ou "cuda"
WHISPER_COMPUTE_TYPE = "int8"

# Segmentation / scoring
WINDOW_SECONDS = 60
STEP_SECONDS = 20
TOP_K_MOMENTS = 8

# Heuristiques NLP (pondérations)
WEIGHT_QUESTION = 1.3
WEIGHT_EXCLAMATION = 1.0
WEIGHT_ENTITIES = 0.9
WEIGHT_KEYWORDS = 0.8
WEIGHT_WORD_DENSITY = 0.6

KEYWORDS = {
    "incroyable",
    "important",
    "secret",
    "revele",
    "bombe",
    "erreur",
    "attention",
    "impossible",
    "genial",
    "choc",
    "drama",
    "breaking",
    "must",
    "why",
    "how",
}

