"""
batch_downloader.py
Télécharge plusieurs vidéos/URLs en séquence.
Génère un rapport JSON et CSV à la fin.
"""

import csv
import json
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Optional

# Assure que le dossier du module est dans le path
sys.path.insert(0, str(Path(__file__).parent))

from config import DOWNLOAD_DIR, LOG_DIR, SLEEP_BETWEEN_DL
from downloader import VideoDownloader
from utils.logger import get_logger


class BatchDownloader:
    """
    Téléchargeur par lots.
    Accepte une liste d'URLs, les traite une par une,
    et produit un rapport de résultats.

    Usage:
        batch = BatchDownloader()
        results = batch.run([
            "https://www.youtube.com/watch?v=abc",
            "https://www.twitch.tv/videos/123456",
        ])
        batch.save_report(results)
    """

    def __init__(
        self,
        output_dir: Path = DOWNLOAD_DIR,
        delay: float = SLEEP_BETWEEN_DL,
    ):
        self.output_dir = Path(output_dir)
        self.delay = delay
        self.logger = get_logger("clip_farming.batch", LOG_DIR)
        self._downloader = VideoDownloader(output_dir=output_dir)

    def run(
        self,
        urls: list[str],
        quality: Optional[str] = None,
    ) -> list[dict]:
        """
        Télécharge toutes les URLs.

        Args:
            urls:    Liste d'URLs à télécharger
            quality: Qualité à forcer (None = auto selon plateforme)

        Returns:
            Liste de résultats (un dict par URL)
        """
        total = len(urls)
        results = []

        self.logger.info(f"═══ Batch de {total} vidéo(s) démarré ═══")

        for idx, url in enumerate(urls, start=1):
            self.logger.info(f"\n[{idx}/{total}] {url}")

            result = self._downloader.download(url, quality=quality)
            result["url"] = url
            result["index"] = idx
            results.append(result)

            # Petite pause entre les téléchargements (politesse réseau)
            if idx < total:
                self.logger.info(f"  Pause {self.delay}s avant la prochaine vidéo…")
                time.sleep(self.delay)

        # Résumé
        success = sum(1 for r in results if r["status"] == "success")
        failed  = total - success
        self.logger.info(f"\n═══ Batch terminé : {success} succès, {failed} échec(s) ═══")

        return results

    def run_from_file(
        self,
        filepath: str | Path,
        quality: Optional[str] = None,
    ) -> list[dict]:
        """
        Lit les URLs depuis un fichier texte (une URL par ligne).
        Ignore les lignes vides et les commentaires (#).

        Args:
            filepath: Chemin vers le fichier .txt
            quality:  Qualité à forcer

        Returns:
            Liste de résultats
        """
        filepath = Path(filepath)
        if not filepath.exists():
            raise FileNotFoundError(f"Fichier introuvable : {filepath}")

        urls = []
        with open(filepath, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#"):
                    urls.append(line)

        self.logger.info(f"{len(urls)} URL(s) chargée(s) depuis {filepath.name}")
        return self.run(urls, quality=quality)

    def save_report(
        self,
        results: list[dict],
        report_dir: Optional[Path] = None,
    ) -> dict[str, Path]:
        """
        Sauvegarde un rapport JSON + CSV des résultats.

        Args:
            results:    Liste de résultats de run()
            report_dir: Dossier de destination (défaut : logs/)

        Returns:
            dict avec les chemins {"json": ..., "csv": ...}
        """
        report_dir = Path(report_dir or LOG_DIR)
        report_dir.mkdir(parents=True, exist_ok=True)

        timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

        # ── JSON complet ─────────────────────────────────────────────
        json_path = report_dir / f"batch_report_{timestamp}.json"
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(results, f, ensure_ascii=False, indent=2, default=str)
        self.logger.info(f"Rapport JSON : {json_path}")

        # ── CSV résumé ───────────────────────────────────────────────
        csv_path = report_dir / f"batch_report_{timestamp}.csv"
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=[
                "index", "status", "platform", "url",
                "title", "uploader", "duration", "files",
            ])
            writer.writeheader()
            for r in results:
                meta = r.get("metadata", {})
                writer.writerow({
                    "index":    r.get("index"),
                    "status":   r.get("status"),
                    "platform": r.get("platform"),
                    "url":      r.get("url"),
                    "title":    meta.get("title", ""),
                    "uploader": meta.get("uploader", ""),
                    "duration": meta.get("duration", ""),
                    "files":    ";".join(r.get("files", [])),
                })
        self.logger.info(f"Rapport CSV  : {csv_path}")

        return {"json": json_path, "csv": csv_path}