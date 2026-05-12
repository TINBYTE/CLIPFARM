"""
output_manager.py
Gestiona la estructura organizada de outputs por video_id en MODULE2.
Similar al system de MODULE1 para facilitar la integración.
"""

import json
from pathlib import Path
from typing import Optional


class OutputManager:
    """
    Gestor de estructura de outputs por video.
    
    Estructura:
        outputs/
        └── {video_id}/
            ├── input_metadata.json        (metadata de MODULE1)
            ├── transcripts/
            │   ├── segments.json          (parsed segments)
            │   ├── segments_scored.json   (scored segments)
            │   └── source.vtt             (copy del input)
            ├── moments/
            │   ├── config.json            (parámetros: window, step, top)
            │   ├── moments.json           (best moments list)
            │   └── moments.csv
            └── clips/
                ├── clip_001_[00:01-00:15].mp4
                ├── clip_002_[00:20-00:35].mp4
                └── info.json
    """

    def __init__(self, output_dir: Path = None, video_id: Optional[str] = None):
        """
        Args:
            output_dir: Directorio base de outputs (ej: MODULE2/outputs)
            video_id: ID de la video (extraído automáticamente si es None)
        """
        self.output_dir = Path(output_dir) if output_dir else Path(__file__).parent.parent / "outputs"
        self.output_dir.mkdir(parents=True, exist_ok=True)
        self.video_id = video_id

    def set_video_id(self, video_id: str):
        """Establece el video_id para futuras operaciones."""
        self.video_id = video_id

    def get_video_dir(self) -> Path:
        """Obtiene el directorio de la video actual."""
        if not self.video_id:
            raise ValueError("video_id no establecido")
        video_dir = self.output_dir / self.video_id
        video_dir.mkdir(parents=True, exist_ok=True)
        return video_dir

    def get_transcripts_dir(self) -> Path:
        """Obtiene/crea el directorio de transcripts."""
        trans_dir = self.get_video_dir() / "transcripts"
        trans_dir.mkdir(parents=True, exist_ok=True)
        return trans_dir

    def get_moments_dir(self) -> Path:
        """Obtiene/crea el directorio de moments."""
        mom_dir = self.get_video_dir() / "moments"
        mom_dir.mkdir(parents=True, exist_ok=True)
        return mom_dir

    def get_clips_dir(self) -> Path:
        """Obtiene/crea el directorio de clips."""
        clips_dir = self.get_video_dir() / "clips"
        clips_dir.mkdir(parents=True, exist_ok=True)
        return clips_dir

    # Paths para transcripts
    def segments_path(self) -> Path:
        """Ruta: transcripts/segments.json"""
        return self.get_transcripts_dir() / "segments.json"

    def segments_scored_path(self) -> Path:
        """Ruta: transcripts/segments_scored.json"""
        return self.get_transcripts_dir() / "segments_scored.json"

    def source_subtitle_path(self, lang: str = "source") -> Path:
        """Ruta: transcripts/source.vtt o transcripts/source_{lang}.vtt"""
        if lang == "source":
            return self.get_transcripts_dir() / "source.vtt"
        return self.get_transcripts_dir() / f"source_{lang}.vtt"

    # Paths para moments
    def moments_config_path(self) -> Path:
        """Ruta: moments/config.json (parámetros usados)"""
        return self.get_moments_dir() / "config.json"

    def moments_json_path(self) -> Path:
        """Ruta: moments/moments.json"""
        return self.get_moments_dir() / "moments.json"

    def moments_csv_path(self) -> Path:
        """Ruta: moments/moments.csv"""
        return self.get_moments_dir() / "moments.csv"

    # Paths para clips
    def clips_info_path(self) -> Path:
        """Ruta: clips/info.json (metadata de clips)"""
        return self.get_clips_dir() / "info.json"

    def clip_path(self, clip_num: int, start_time: str = "", end_time: str = "") -> Path:
        """
        Ruta para un clip individual.
        
        Args:
            clip_num: Número del clip (001, 002, etc.)
            start_time: Tiempo de inicio (formato HH:MM:SS)
            end_time: Tiempo de fin (formato HH:MM:SS)
            
        Returns:
            Path para clip_XXX_[HH:MM:SS-HH:MM:SS].mp4
        """
        if start_time and end_time:
            name = f"clip_{clip_num:03d}_[{start_time}-{end_time}].mp4"
        else:
            name = f"clip_{clip_num:03d}.mp4"
        return self.get_clips_dir() / name

    # Paths para metadata
    def input_metadata_path(self) -> Path:
        """Ruta: input_metadata.json (copiar del MODULE1)"""
        return self.get_video_dir() / "input_metadata.json"

    def save_input_metadata(self, metadata: dict):
        """Copia la metadata de MODULE1."""
        path = self.input_metadata_path()
        path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2), encoding="utf-8")

    def save_moments_config(self, config: dict):
        """Guarda los parámetros de detection de moments."""
        path = self.moments_config_path()
        path.write_text(json.dumps(config, ensure_ascii=False, indent=2), encoding="utf-8")

    def save_clips_info(self, clips_info: list[dict]):
        """Guarda metadata de los clips generados."""
        path = self.clips_info_path()
        path.write_text(json.dumps(clips_info, ensure_ascii=False, indent=2), encoding="utf-8")


def extract_video_id_from_path(file_path: str | Path) -> Optional[str]:
    """
    Extrae el video_id desde una ruta de archivo.
    
    Soporta:
    - ../MODULE1/downloads/youtube/CtaBU_w0rU0/Video_Title_CtaBU_w0rU0.mp4 -> "CtaBU_w0rU0"
    - ../MODULE1/downloads/youtube/CtaBU_w0rU0/Video_Title_CtaBU_w0rU0.fr.vtt -> "CtaBU_w0rU0"
    - /path/to/video_id.mp4 -> "video_id" (si está en una carpeta)
    
    Args:
        file_path: Ruta del archivo
        
    Returns:
        video_id o None si no se puede extraer
    """
    file_path = Path(file_path)
    
    # Intenta: parent.name (la carpeta que contiene el archivo)
    parent_name = file_path.parent.name
    
    # Si el parent es "downloads", "clips", "transcripts", etc., busca más arriba
    if parent_name in ("downloads", "clips", "transcripts", "outputs", "logs"):
        return None
    
    # Si el nombre contiene un guion bajo, probablemente sea "Titulo_VideoID"
    # Extrae el último componente (VideoID)
    stem = file_path.stem  # "Video_Title_CtaBU_w0rU0"
    if "_" in stem:
        parts = stem.rsplit("_", 1)
        if len(parts) == 2:
            potential_id = parts[1]
            # El video_id generalmente tiene 11 caracteres (YouTube) o menos
            # Pero algunos IDs pueden ser más largos
            if len(potential_id) > 4:  # Mínimo razonable
                return potential_id
    
    # Fallback: usa el nombre de la carpeta parent
    if len(parent_name) > 4:
        return parent_name
    
    return None


def get_output_manager_from_input(
    input_file: str | Path,
    output_dir: Path = None,
) -> OutputManager:
    """
    Helper para crear un OutputManager a partir de un archivo de entrada.
    
    Extrae automáticamente el video_id y prepara la estructura.
    
    Args:
        input_file: Archivo de entrada (video, VTT, etc.)
        output_dir: Directorio base de outputs
        
    Returns:
        OutputManager configurado
    """
    video_id = extract_video_id_from_path(input_file)
    if not video_id:
        raise ValueError(f"No se pudo extraer video_id de: {input_file}")
    
    manager = OutputManager(output_dir=output_dir, video_id=video_id)
    return manager
