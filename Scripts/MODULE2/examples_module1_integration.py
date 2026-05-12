"""
EJEMPLO: Cómo MODULE2 puede encontrar y usar archivos de MODULE1

Este archivo muestra cómo integrar los módulos.
"""

import sys
from pathlib import Path

# Para el ejemplo: Si ejecutas desde MODULE2, agrega MODULE1 al path
module1_path = Path(__file__).parent.parent / "MODULE1"
sys.path.insert(0, str(module1_path))

from utils.video_finder import VideoLocator, find_download


def example_1_list_all_videos():
    """Ejemplo 1: Listar todos los videos descargados"""
    print("═" * 60)
    print("EJEMPLO 1: Listar todos los videos")
    print("═" * 60)

    locator = VideoLocator()
    videos = locator.list_videos()

    for i, video in enumerate(videos, 1):
        print(f"\n{i}. {video['platform'].upper()} - {video['video_id']}")
        if video['metadata']:
            print(f"   Título: {video['metadata'].get('title', 'N/A')}")
            print(f"   Duración: {video['metadata'].get('duration', 'N/A')}s")
        if video['video']:
            print(f"   Vidéo: {Path(video['video']).name}")
        if video['subtitles']:
            print(f"   Subtítulos: {', '.join(video['subtitles'].keys())}")


def example_2_find_by_id():
    """Ejemplo 2: Encontrar un video por su ID"""
    print("\n" + "═" * 60)
    print("EJEMPLO 2: Buscar video por ID")
    print("═" * 60)

    # Busca un video específico por ID
    video = find_download(video_id="CtaBU_w0rU0", platform="youtube")

    if video:
        print(f"\n✓ Video encontrado!")
        print(f"  Ruta: {video['path']}")
        print(f"  Archivo video: {Path(video['video']).name if video['video'] else 'N/A'}")
        print(f"  Metadatos: {video['info_json']}")
        if video['subtitles']:
            print(f"  Subtítulos disponibles:")
            for lang, path in video['subtitles'].items():
                print(f"    - {lang}: {Path(path).name}")
    else:
        print("\n✗ Video no encontrado")


def example_3_find_by_title():
    """Ejemplo 3: Encontrar un video por título"""
    print("\n" + "═" * 60)
    print("EJEMPLO 3: Buscar video por título")
    print("═" * 60)

    video = find_download(title="Raw Soueelt", platform="youtube")

    if video:
        print(f"\n✓ Video encontrado!")
        print(f"  ID: {video['video_id']}")
        print(f"  Plataforma: {video['platform']}")
        print(f"  Ruta completa: {video['path']}")
    else:
        print("\n✗ Video no encontrado")


def example_4_get_subtitles():
    """Ejemplo 4: Obtener la ruta a los subtítulos"""
    print("\n" + "═" * 60)
    print("EJEMPLO 4: Obtener ruta de subtítulos")
    print("═" * 60)

    locator = VideoLocator()

    # Lista todos los videos
    videos = locator.list_videos()
    if not videos:
        print("No hay videos descargados")
        return

    # Toma el primer video con subtítulos
    for video in videos:
        if video['subtitles']:
            video_dir = Path(video['path'])
            
            # Obtiene subtítulos en francés
            subtitle_fr = locator.get_subtitles_path(video_dir, lang="fr")
            # O en inglés
            subtitle_en = locator.get_subtitles_path(video_dir, lang="en")

            print(f"\nVideo: {video['video_id']}")
            print(f"  Subtítulos FR: {subtitle_fr.name if subtitle_fr else 'No encontrado'}")
            print(f"  Subtítulos EN: {subtitle_en.name if subtitle_en else 'No encontrado'}")
            
            # Ahora puedes usar estos archivos en MODULE2:
            # from transcriber import parse_subtitle_file
            # segments = parse_subtitle_file(subtitle_fr)
            
            break
    else:
        print("No hay videos con subtítulos disponibles")


def example_5_get_video_file():
    """Ejemplo 5: Obtener la ruta al archivo MP4"""
    print("\n" + "═" * 60)
    print("EJEMPLO 5: Obtener archivo de video")
    print("═" * 60)

    locator = VideoLocator()
    videos = locator.list_videos()

    for video in videos:
        if video['video']:
            video_dir = Path(video['path'])
            mp4_file = locator.get_video_file(video_dir)
            
            print(f"\nVideo: {video['video_id']}")
            print(f"  Archivo: {mp4_file.name if mp4_file else 'No encontrado'}")
            print(f"  Ruta completa: {mp4_file if mp4_file else 'N/A'}")
            
            # Ahora puedes usar este archivo en MODULE2:
            # from clip_cutter import cut_moments_to_clips
            # clips = cut_moments_to_clips(mp4_file, moments, output_dir)
            
            break
    else:
        print("No hay videos disponibles")


def example_6_integration_workflow():
    """
    Ejemplo 6: Flujo de integración completo MODULE1 -> MODULE2
    """
    print("\n" + "═" * 60)
    print("EJEMPLO 6: Flujo de integración MODULE1 -> MODULE2")
    print("═" * 60)

    locator = VideoLocator()
    videos = locator.list_videos(platform="youtube")

    if not videos:
        print("\nNo hay videos de YouTube descargados")
        return

    print(f"\n▶ Encontrados {len(videos)} video(s) de YouTube")

    for video in videos[:1]:  # Procesa el primer video
        video_dir = Path(video['path'])
        
        print(f"\n✓ Procesando: {video['video_id']}")
        
        # PASO 1: Obtén el archivo de subtítulos
        subtitle_path = locator.get_subtitles_path(video_dir, lang="fr")
        if subtitle_path:
            print(f"  ✓ Subtítulos encontrados: {subtitle_path.name}")
            
            # Paso 2: Pásalo a MODULE2 para transcripción
            # from transcriber import parse_subtitle_file
            # segments = parse_subtitle_file(subtitle_path)
        else:
            print(f"  ! Subtítulos no encontrados, usando archivo video")
            
            # Alternativa: Usa el archivo MP4
            mp4_path = locator.get_video_file(video_dir)
            if mp4_path:
                print(f"  ✓ Archivo video: {mp4_path.name}")
                # from transcriber import transcribe_with_whisper
                # segments = transcribe_with_whisper(mp4_path)

        # Paso 3: Obtén el archivo MP4 para el corte
        mp4_path = locator.get_video_file(video_dir)
        if mp4_path:
            print(f"  ✓ Listo para cortar: {mp4_path.name}")
            # Una vez que tengas los momentos clave:
            # from clip_cutter import cut_moments_to_clips
            # clips = cut_moments_to_clips(mp4_path, moments, output_dir)

        # Paso 4: Accede a los metadatos
        if video['metadata']:
            metadata = video['metadata']
            print(f"  ✓ Título: {metadata.get('title', 'N/A')}")
            print(f"  ✓ Duración: {metadata.get('duration', 'N/A')}s")


if __name__ == "__main__":
    print("\n")
    print("╔" + "═" * 58 + "╗")
    print("║" + " " * 15 + "EJEMPLOS DE INTEGRACIÓN MODULE1-MODULE2" + " " * 5 + "║")
    print("╚" + "═" * 58 + "╝")

    # Ejecuta los ejemplos
    try:
        example_1_list_all_videos()
    except Exception as e:
        print(f"Error en ejemplo 1: {e}")

    try:
        example_2_find_by_id()
    except Exception as e:
        print(f"Error en ejemplo 2: {e}")

    try:
        example_3_find_by_title()
    except Exception as e:
        print(f"Error en ejemplo 3: {e}")

    try:
        example_4_get_subtitles()
    except Exception as e:
        print(f"Error en ejemplo 4: {e}")

    try:
        example_5_get_video_file()
    except Exception as e:
        print(f"Error en ejemplo 5: {e}")

    try:
        example_6_integration_workflow()
    except Exception as e:
        print(f"Error en ejemplo 6: {e}")

    print("\n")
