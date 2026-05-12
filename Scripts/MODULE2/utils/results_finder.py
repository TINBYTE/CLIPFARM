"""
results_finder.py
Utilidades para encontrar y acceder a los resultados de MODULE2.
Facilita la integración con MODULE3 y otros módulos.
"""

import json
from pathlib import Path
from typing import Optional


class ResultsLocator:
    """
    Localizador de resultados procesados por MODULE2.
    Proporciona métodos para encontrar momentos, clips, transcripts, etc.
    """

    def __init__(self, output_dir: Path = None):
        """
        Args:
            output_dir: Ruta al directorio de outputs de MODULE2
        """
        if output_dir is None:
            current = Path(__file__).parent.parent
            output_dir = current / "outputs"

        self.output_dir = Path(output_dir)

    def list_processed_videos(self) -> list[dict]:
        """
        Lista todas las videos procesadas.

        Returns:
            Lista de dicts con info de cada video procesada
        """
        videos = []

        for video_dir in self.output_dir.iterdir():
            if not video_dir.is_dir():
                continue
            
            video_id = video_dir.name
            info = self.get_video_results(video_dir)
            if info:
                videos.append({
                    "video_id": video_id,
                    "path": str(video_dir),
                    **info
                })

        return videos

    def get_video_results(self, video_dir: Path | str) -> dict:
        """
        Obtiene todos los resultados de una video específica.

        Args:
            video_dir: Ruta a la carpeta de resultados de la video

        Returns:
            Dict con todos los resultados (moments, clips, transcripts, etc.)
        """
        video_dir = Path(video_dir)
        if not video_dir.exists() or not video_dir.is_dir():
            return {}

        result = {
            "path": str(video_dir),
            "input_metadata": None,
            "transcripts": {},
            "moments": {},
            "clips": {},
        }

        # ── Metadata de entrada ────────────────────────────────
        metadata_file = video_dir / "input_metadata.json"
        if metadata_file.exists():
            try:
                metadata = json.loads(metadata_file.read_text(encoding="utf-8"))
                result["input_metadata"] = metadata
            except Exception:
                pass

        # ── Transcripts ────────────────────────────────────────
        trans_dir = video_dir / "transcripts"
        if trans_dir.exists():
            # Segmentos sin score
            seg_file = trans_dir / "segments.json"
            if seg_file.exists():
                result["transcripts"]["segments"] = str(seg_file)
            
            # Segmentos con score
            scored_file = trans_dir / "segments_scored.json"
            if scored_file.exists():
                result["transcripts"]["scored_segments"] = str(scored_file)
            
            # Archivo VTT de entrada (si fue copiado)
            for vtt_file in trans_dir.glob("*.vtt"):
                lang = vtt_file.stem.replace("source_", "")
                result["transcripts"][f"subtitle_{lang}"] = str(vtt_file)

        # ── Moments ────────────────────────────────────────────
        mom_dir = video_dir / "moments"
        if mom_dir.exists():
            # JSON de moments
            json_file = mom_dir / "moments.json"
            if json_file.exists():
                result["moments"]["json"] = str(json_file)
            
            # CSV de moments
            csv_file = mom_dir / "moments.csv"
            if csv_file.exists():
                result["moments"]["csv"] = str(csv_file)
            
            # Config usada
            config_file = mom_dir / "config.json"
            if config_file.exists():
                result["moments"]["config"] = str(config_file)

        # ── Clips ──────────────────────────────────────────────
        clips_dir = video_dir / "clips"
        if clips_dir.exists():
            # Archivos MP4
            mp4_files = sorted(clips_dir.glob("clip_*.mp4"))
            result["clips"]["files"] = [str(f) for f in mp4_files]
            
            # Info de clips
            info_file = clips_dir / "info.json"
            if info_file.exists():
                result["clips"]["info"] = str(info_file)

        return result

    def get_moments_json(self, video_dir: Path | str) -> Optional[list[dict]]:
        """
        Obtiene la lista de moments en formato JSON.

        Args:
            video_dir: Ruta a la carpeta de la video

        Returns:
            Lista de dicts con moments o None
        """
        video_dir = Path(video_dir)
        json_file = video_dir / "moments" / "moments.json"
        
        if json_file.exists():
            try:
                return json.loads(json_file.read_text(encoding="utf-8"))
            except Exception:
                return None
        
        return None

    def get_clips_list(self, video_dir: Path | str) -> list[Path]:
        """
        Obtiene la lista de clips generados.

        Args:
            video_dir: Ruta a la carpeta de la video

        Returns:
            Lista de Paths a archivos .mp4
        """
        video_dir = Path(video_dir)
        clips_dir = video_dir / "clips"
        
        if not clips_dir.exists():
            return []
        
        return sorted(clips_dir.glob("clip_*.mp4"))

    def get_clips_info(self, video_dir: Path | str) -> Optional[list[dict]]:
        """
        Obtiene la metadata de los clips.

        Args:
            video_dir: Ruta a la carpeta de la video

        Returns:
            Lista de dicts con info de clips o None
        """
        video_dir = Path(video_dir)
        info_file = video_dir / "clips" / "info.json"
        
        if info_file.exists():
            try:
                return json.loads(info_file.read_text(encoding="utf-8"))
            except Exception:
                return None
        
        return None

    def get_transcript_file(self, video_dir: Path | str, scored: bool = False) -> Optional[Path]:
        """
        Obtiene la ruta al archivo de transcripts.

        Args:
            video_dir: Ruta a la carpeta de la video
            scored: Si True, retorna segments_scored.json; si False, retorna segments.json

        Returns:
            Path al archivo JSON o None
        """
        video_dir = Path(video_dir)
        trans_dir = video_dir / "transcripts"
        
        if not trans_dir.exists():
            return None
        
        if scored:
            file = trans_dir / "segments_scored.json"
        else:
            file = trans_dir / "segments.json"
        
        return file if file.exists() else None


def find_video_results(
    video_id: str = None,
    output_dir: Path = None,
) -> Optional[dict]:
    """
    Helper rápido para encontrar resultados de una video.

    Args:
        video_id: ID de la video
        output_dir: Directorio base de outputs

    Returns:
        Dict con resultados o None
    """
    locator = ResultsLocator(output_dir=output_dir)
    
    if not video_id:
        # Devuelve el primero
        videos = locator.list_processed_videos()
        return videos[0] if videos else None
    
    video_dir = locator.output_dir / video_id
    if video_dir.exists():
        return {
            "video_id": video_id,
            "path": str(video_dir),
            **locator.get_video_results(video_dir)
        }
    
    return None


# Funciones helper para acceso rápido
def get_moments(video_id: str, output_dir: Path = None) -> Optional[list[dict]]:
    """Obtiene los moments de una video."""
    locator = ResultsLocator(output_dir=output_dir)
    video_dir = locator.output_dir / video_id
    return locator.get_moments_json(video_dir)


def get_clips(video_id: str, output_dir: Path = None) -> list[Path]:
    """Obtiene los clips de una video."""
    locator = ResultsLocator(output_dir=output_dir)
    video_dir = locator.output_dir / video_id
    return locator.get_clips_list(video_dir)
