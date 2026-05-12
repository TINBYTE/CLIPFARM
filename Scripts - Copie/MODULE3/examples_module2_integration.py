"""
EJEMPLO: Cómo MODULE3 puede encontrar y usar archivos de MODULE2

Este archivo muestra cómo integrar MODULE2 con MODULE3.
"""

import sys
from pathlib import Path

# Para el ejemplo: Si ejecutas desde MODULE3, agrega MODULE2 al path
module2_path = Path(__file__).parent.parent / "MODULE2"
sys.path.insert(0, str(module2_path))

from utils.results_finder import ResultsLocator, find_video_results, get_clips, get_moments


def example_1_list_all_processed_videos():
    """Ejemplo 1: Listar todas las videos procesadas"""
    print("═" * 60)
    print("EJEMPLO 1: Listar todas las videos procesadas por MODULE2")
    print("═" * 60)

    locator = ResultsLocator()
    videos = locator.list_processed_videos()

    if not videos:
        print("\nNo hay videos procesados por MODULE2")
        return

    for i, video in enumerate(videos, 1):
        print(f"\n{i}. {video['video_id']}")
        
        # Información de moments
        if video.get('moments', {}).get('json'):
            print(f"   ✓ Moments: {Path(video['moments']['json']).name}")
        
        # Información de clips
        if video.get('clips', {}).get('files'):
            print(f"   ✓ Clips: {len(video['clips']['files'])} archivos")
        
        # Información de transcripts
        if video.get('transcripts', {}).get('scored_segments'):
            print(f"   ✓ Segments: {Path(video['transcripts']['scored_segments']).name}")


def example_2_get_all_results():
    """Ejemplo 2: Obtener todos los resultados de una video"""
    print("\n" + "═" * 60)
    print("EJEMPLO 2: Obtener todos los resultados de una video")
    print("═" * 60)

    results = find_video_results(video_id="CtaBU_w0rU0")

    if results:
        video_id = results['video_id']
        print(f"\n✓ Video encontrada: {video_id}")
        print(f"  Ruta: {results['path']}")
        
        # Moments
        if results.get('moments', {}).get('json'):
            print(f"  ✓ Moments: {results['moments']['json']}")
        if results.get('moments', {}).get('csv'):
            print(f"  ✓ CSV: {results['moments']['csv']}")
        
        # Clips
        if results.get('clips', {}).get('files'):
            clips = results['clips']['files']
            print(f"  ✓ Clips ({len(clips)}):")
            for clip in clips[:3]:
                print(f"    - {Path(clip).name}")
            if len(clips) > 3:
                print(f"    ... y {len(clips)-3} más")
        
        # Metadata de clips
        if results.get('clips', {}).get('info'):
            print(f"  ✓ Info clips: {results['clips']['info']}")
    else:
        print("\n✗ Video no encontrada")


def example_3_get_moments():
    """Ejemplo 3: Obtener la lista de moments"""
    print("\n" + "═" * 60)
    print("EJEMPLO 3: Obtener la lista de moments")
    print("═" * 60)

    moments = get_moments("CtaBU_w0rU0")

    if moments:
        print(f"\n✓ Momentos encontrados: {len(moments)}")
        
        for i, moment in enumerate(moments[:3], 1):
            start = moment.get('start', 0)
            end = moment.get('end', 0)
            score = moment.get('score', 0)
            preview = moment.get('text_preview', '')[:60]
            
            print(f"\n  {i}. [{start:.1f}s - {end:.1f}s]")
            print(f"     Score: {score:.2f}")
            print(f"     Texto: {preview}...")
        
        if len(moments) > 3:
            print(f"\n  ... y {len(moments)-3} momentos más")
    else:
        print("\n✗ Moments no encontrados")


def example_4_get_clips():
    """Ejemplo 4: Obtener la lista de clips"""
    print("\n" + "═" * 60)
    print("EJEMPLO 4: Obtener la lista de clips")
    print("═" * 60)

    clips = get_clips("CtaBU_w0rU0")

    if clips:
        print(f"\n✓ Clips encontrados: {len(clips)}")
        
        for i, clip_path in enumerate(clips[:5], 1):
            clip_path = Path(clip_path)
            size_mb = clip_path.stat().st_size / (1024*1024)
            print(f"  {i}. {clip_path.name} ({size_mb:.1f} MB)")
        
        if len(clips) > 5:
            print(f"  ... y {len(clips)-5} clips más")
    else:
        print("\n✗ No hay clips disponibles")


def example_5_get_clips_info():
    """Ejemplo 5: Obtener la metadata de los clips"""
    print("\n" + "═" * 60)
    print("EJEMPLO 5: Obtener metadata de los clips")
    print("═" * 60)

    locator = ResultsLocator()
    video_dir = locator.output_dir / "CtaBU_w0rU0"
    clips_info = locator.get_clips_info(video_dir)

    if clips_info:
        print(f"\n✓ Info clips encontrada ({len(clips_info)} clips):")
        
        for info in clips_info[:3]:
            clip_num = info.get('clip_number', '?')
            file = info.get('file', '?')
            score = info.get('score', 0)
            preview = info.get('text_preview', '')[:50]
            
            print(f"\n  Clip {clip_num}: {file}")
            print(f"    Score: {score:.2f}")
            print(f"    Texto: {preview}...")
    else:
        print("\n✗ No hay info de clips")


def example_6_integration_workflow():
    """
    Ejemplo 6: Flujo de integración completo MODULE2 -> MODULE3
    """
    print("\n" + "═" * 60)
    print("EJEMPLO 6: Flujo de integración MODULE2 -> MODULE3")
    print("═" * 60)

    locator = ResultsLocator()
    videos = locator.list_processed_videos()

    if not videos:
        print("\nNo hay videos procesados por MODULE2")
        return

    # Procesa la primera video
    video = videos[0]
    video_id = video['video_id']
    video_dir = Path(video['path'])

    print(f"\n▶ Procesando: {video_id}")

    # PASO 1: Obtén los moments
    moments = locator.get_moments_json(video_dir)
    if moments:
        print(f"\n  ✓ Paso 1: {len(moments)} momentos detectados")
        for i, m in enumerate(moments[:2], 1):
            print(f"    - Momento {i}: {m['start']:.1f}s - {m['end']:.1f}s (score: {m['score']:.2f})")
    else:
        print(f"\n  ! Paso 1: No hay momentos")
        return

    # PASO 2: Obtén los clips
    clips = locator.get_clips_list(video_dir)
    if clips:
        print(f"\n  ✓ Paso 2: {len(clips)} clips disponibles")
        for i, clip in enumerate(clips[:2], 1):
            print(f"    - Clip {i}: {clip.name}")
    else:
        print(f"\n  ! Paso 2: No hay clips")
        return

    # PASO 3: Accede a los metadatos de entrada
    if video.get('input_metadata'):
        metadata = video['input_metadata']
        title = metadata.get('title', 'N/A')
        duration = metadata.get('duration', 'N/A')
        print(f"\n  ✓ Paso 3: Metadata de entrada")
        print(f"    - Título: {title}")
        print(f"    - Duración: {duration}s")
    
    # PASO 4: Obtén los segments para análisis posterior
    trans_file = locator.get_transcript_file(video_dir, scored=True)
    if trans_file:
        print(f"\n  ✓ Paso 4: Segments disponibles")
        print(f"    - Ruta: {trans_file.name}")
        # Ahora puedes cargar los segments para edición vertical en MODULE3
        # import json
        # segments = json.loads(trans_file.read_text(encoding="utf-8"))
    else:
        print(f"\n  ! Paso 4: No hay segments")

    print(f"\n✓ Todos los datos están listos para MODULE3")


def example_7_module3_video_editor_integration():
    """
    Ejemplo 7: Integración específica con el editor vertical de MODULE3
    """
    print("\n" + "═" * 60)
    print("EJEMPLO 7: Uso desde MODULE3 - Editor Vertical")
    print("═" * 60)

    locator = ResultsLocator()
    videos = locator.list_processed_videos()

    if not videos:
        print("\nNo hay videos procesadas")
        return

    # Toma la primera video
    video_id = videos[0]['video_id']
    print(f"\n▶ Preparando video para edición vertical: {video_id}")

    # OPCIÓN 1: Usar clips ya cortados
    clips = get_clips(video_id)
    if clips:
        print(f"\n  ✓ {len(clips)} clips disponibles para edición")
        print(f"    El MODULE3 puede procesarlos directamente")
        print(f"    Ejemplo:")
        print(f"      from vertical_editor import VerticalEditor")
        print(f"      editor = VerticalEditor()")
        print(f"      for clip in clips:")
        print(f"          output = editor.edit(clip, 'vertical')")
        return

    # OPCIÓN 2: Usar moments + video original
    print(f"\n  ! Clips no disponibles. Usando moments + video original")
    
    results = find_video_results(video_id=video_id)
    if results:
        moments_json = results.get('moments', {}).get('json')
        
        if moments_json:
            print(f"\n  ✓ Moments: {Path(moments_json).name}")
            print(f"    El MODULE3 puede cortar desde estos moments")
            print(f"    Ejemplo:")
            print(f"      from MODULE2.utils.results_finder import get_moments")
            print(f"      moments = get_moments('{video_id}')")
            print(f"      for moment in moments:")
            print(f"          # Cortar y editar cada momento")


if __name__ == "__main__":
    print("\n")
    print("╔" + "═" * 58 + "╗")
    print("║" + " " * 15 + "EJEMPLOS DE INTEGRACIÓN MODULE2-MODULE3" + " " * 5 + "║")
    print("╚" + "═" * 58 + "╝")

    # Ejecuta los ejemplos
    try:
        example_1_list_all_processed_videos()
    except Exception as e:
        print(f"Error en ejemplo 1: {e}")

    try:
        example_2_get_all_results()
    except Exception as e:
        print(f"Error en ejemplo 2: {e}")

    try:
        example_3_get_moments()
    except Exception as e:
        print(f"Error en ejemplo 3: {e}")

    try:
        example_4_get_clips()
    except Exception as e:
        print(f"Error en ejemplo 4: {e}")

    try:
        example_5_get_clips_info()
    except Exception as e:
        print(f"Error en ejemplo 5: {e}")

    try:
        example_6_integration_workflow()
    except Exception as e:
        print(f"Error en ejemplo 6: {e}")

    try:
        example_7_module3_video_editor_integration()
    except Exception as e:
        print(f"Error en ejemplo 7: {e}")

    print("\n")
