"""
video_finder.py
Utilidades para encontrar y acceder a videos descargados por MODULE1.
Facilita la integración con MODULE2 y otros módulos.
"""

from pathlib import Path
from typing import Optional


class VideoLocator:
    """
    Localizador de archivos de video descargados.
    Proporciona métodos para encontrar videos, metadatos, subtítulos, etc.
    """

    def __init__(self, download_dir: Path = None):
        """
        Args:
            download_dir: Ruta al directorio de descargas (ej: MODULE1/downloads)
        """
        if download_dir is None:
            # Si no se proporciona, busca desde el directorio actual
            current = Path(__file__).parent.parent
            download_dir = current / "downloads"

        self.download_dir = Path(download_dir)

    def list_videos(self, platform: Optional[str] = None) -> list[dict]:
        """
        Lista todos los videos descargados.

        Args:
            platform: Filtrar por plataforma (youtube, twitch, etc.)
                     Si es None, devuelve todos.

        Returns:
            Lista de dicts con info de cada video
        """
        videos = []

        if platform:
            platform_dir = self.download_dir / platform
            if not platform_dir.exists():
                return []
            platform_dirs = [platform_dir]
        else:
            platform_dirs = [d for d in self.download_dir.iterdir() if d.is_dir()]

        for pdir in platform_dirs:
            plat_name = pdir.name
            for video_dir in pdir.iterdir():
                if not video_dir.is_dir():
                    continue
                
                video_id = video_dir.name
                info = self.get_video_info(video_dir)
                if info:
                    videos.append({
                        "platform": plat_name,
                        "video_id": video_id,
                        "path": str(video_dir),
                        **info
                    })

        return videos

    def get_video_info(self, video_dir: Path | str) -> dict:
        """
        Obtiene la información de un video específico.

        Args:
            video_dir: Ruta a la carpeta del video

        Returns:
            Dict con metadata, video, subtítulos, etc. O {} si no existe
        """
        video_dir = Path(video_dir)
        if not video_dir.exists() or not video_dir.is_dir():
            return {}

        result = {
            "path": str(video_dir),
            "video": None,
            "metadata": None,
            "subtitles": {},
            "thumbnail": None,
            "info_json": None,
        }

        # Busca metadata.json
        metadata_file = video_dir / "metadata.json"
        if metadata_file.exists():
            import json
            try:
                metadata = json.loads(metadata_file.read_text(encoding="utf-8"))
                result["metadata"] = metadata
            except Exception:
                pass

        # Busca archivos de video
        mp4_files = list(video_dir.glob("*.mp4"))
        if mp4_files:
            result["video"] = str(mp4_files[0])

        # Busca subtítulos
        for vtt_file in video_dir.glob("*.vtt"):
            # Extrae el idioma del nombre (ej: video_id.fr.vtt -> "fr")
            parts = vtt_file.stem.split(".")
            if len(parts) >= 2:
                lang = parts[-1]
                result["subtitles"][lang] = str(vtt_file)

        # Busca thumbnail
        for ext in ["jpg", "jpeg", "png", "webp"]:
            thumb_files = list(video_dir.glob(f"*.{ext}"))
            if thumb_files:
                result["thumbnail"] = str(thumb_files[0])
                break

        # Busca info.json de yt-dlp
        info_files = list(video_dir.glob("*.info.json"))
        if info_files:
            result["info_json"] = str(info_files[0])

        return result

    def find_video_by_title(self, title: str, platform: Optional[str] = None) -> Optional[dict]:
        """
        Busca un video por título.

        Args:
            title: Parte del título a buscar
            platform: Plataforma específica (opcional)

        Returns:
            Dict con info del video o None
        """
        videos = self.list_videos(platform=platform)
        title_lower = title.lower()
        
        for video in videos:
            if video.get("metadata"):
                video_title = video["metadata"].get("title", "").lower()
                if title_lower in video_title or video_title in title_lower:
                    return video

        return None

    def find_video_by_id(self, video_id: str, platform: Optional[str] = None) -> Optional[dict]:
        """
        Busca un video por ID.

        Args:
            video_id: ID de la video
            platform: Plataforma específica (opcional)

        Returns:
            Dict con info del video o None
        """
        videos = self.list_videos(platform=platform)
        
        for video in videos:
            if video["video_id"] == video_id:
                return video

        return None

    def get_subtitles_path(self, video_dir: Path | str, lang: str = "fr") -> Optional[Path]:
        """
        Obtiene la ruta a los subtítulos en un idioma específico.

        Args:
            video_dir: Ruta a la carpeta del video
            lang: Código de idioma (fr, en, etc.)

        Returns:
            Path al archivo VTT o None
        """
        video_dir = Path(video_dir)
        
        # Busca *.{lang}.vtt
        for vtt_file in video_dir.glob(f"*.{lang}.vtt"):
            return vtt_file

        return None

    def get_video_file(self, video_dir: Path | str) -> Optional[Path]:
        """
        Obtiene la ruta al archivo MP4 principal.

        Args:
            video_dir: Ruta a la carpeta del video

        Returns:
            Path al archivo MP4 o None
        """
        video_dir = Path(video_dir)
        
        for mp4 in video_dir.glob("*.mp4"):
            return mp4

        return None


# Función helper para uso rápido
def find_download(
    platform: str = None,
    title: str = None,
    video_id: str = None,
    download_dir: Path = None,
) -> Optional[dict]:
    """
    Helper rápido para buscar videos.

    Ejemplos:
        find_download(platform="youtube", video_id="abc123")
        find_download(title="My Video")
        find_download(platform="instagram", title="Reel")
    """
    locator = VideoLocator(download_dir=download_dir)

    if video_id:
        return locator.find_video_by_id(video_id, platform=platform)
    elif title:
        return locator.find_video_by_title(title, platform=platform)
    else:
        # Sin criterios, lista todo
        videos = locator.list_videos(platform=platform)
        return videos[0] if videos else None
