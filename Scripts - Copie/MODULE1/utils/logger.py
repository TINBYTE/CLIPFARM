"""
utils/logger.py
Logger centralisé pour le module de téléchargement.
Affiche dans le terminal ET sauvegarde dans un fichier log.
"""

import logging
import sys
from datetime import datetime
from pathlib import Path


def get_logger(name: str = "clip_farming", log_dir: Path = None) -> logging.Logger:
    """
    Crée et retourne un logger configuré.

    Args:
        name:    Nom du logger (apparaît dans les logs)
        log_dir: Dossier où sauvegarder les fichiers .log

    Returns:
        Logger configuré avec handler console + fichier
    """
    logger = logging.getLogger(name)

    if logger.handlers:
        return logger  # déjà configuré, évite les doublons

    logger.setLevel(logging.DEBUG)

    fmt = logging.Formatter(
        "%(asctime)s | %(levelname)-8s | %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )

    # ── Handler console (INFO et au-dessus) ──────────────────────────
    console = logging.StreamHandler(sys.stdout)
    console.setLevel(logging.INFO)
    console.setFormatter(fmt)
    logger.addHandler(console)

    # ── Handler fichier (DEBUG et au-dessus) ─────────────────────────
    if log_dir:
        log_dir = Path(log_dir)
        log_dir.mkdir(parents=True, exist_ok=True)
        log_file = log_dir / f"download_{datetime.now().strftime('%Y%m%d')}.log"
        file_handler = logging.FileHandler(log_file, encoding="utf-8")
        file_handler.setLevel(logging.DEBUG)
        file_handler.setFormatter(fmt)
        logger.addHandler(file_handler)

    return logger


class YtdlpLogger:
    """
    Logger adapté pour yt-dlp (interface attendue par l'option 'logger').
    Redirige les messages yt-dlp vers notre logger Python.
    """

    def __init__(self, logger: logging.Logger):
        self._log = logger

    def debug(self, msg: str):
        if msg.startswith("[debug]"):
            self._log.debug(msg)
        else:
            self._log.info(msg)

    def info(self, msg: str):
        self._log.info(msg)

    def warning(self, msg: str):
        self._log.warning(msg)

    def error(self, msg: str):
        self._log.error(msg)
