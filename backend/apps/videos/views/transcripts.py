"""Transcription d'une vidéo : lecture, décalage, import, audio à envoyer."""
from pathlib import Path

from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import Video
from ..tasks import extract_audio_for_upload, get_video_duration, save_transcript_segments
from ..transcript_import import MAX_IMPORT_BYTES, TranscriptImportError, parse_transcript


@method_decorator(csrf_exempt, name='dispatch')
class VideoTranscriptView(APIView):
    """Détail de la transcription : origine, fichiers (chemins relatifs au projet) et segments."""

    def get(self, request, pk):
        from django.conf import settings as dj_settings
        from ..tasks import transcripts_dir_for
        from ..youtube_subs import list_tracks

        video = get_object_or_404(Video, pk=pk)
        meta = video.metadata or {}
        project_root = Path(dj_settings.BASE_DIR).parent
        media_root = Path(dj_settings.MEDIA_ROOT)

        def describe(path):
            path = Path(path)
            try:
                rel = path.resolve().relative_to(project_root.resolve()).as_posix()
            except ValueError:
                rel = str(path)
            try:
                url = f"{dj_settings.MEDIA_URL}{path.resolve().relative_to(media_root.resolve()).as_posix()}"
            except ValueError:
                url = None
            return {'name': path.name, 'path': rel, 'url': url, 'size': path.stat().st_size if path.exists() else None}

        files = []
        if video.segments.exists():
            folder = transcripts_dir_for(video)
            files = [describe(folder / n) for n in ('transcript.txt', 'transcript.json', 'transcript.vtt') if (folder / n).exists()]
        tracks = []
        if video.downloads_path:
            for t in list_tracks(video.downloads_path):
                tracks.append({**describe(t['path']), 'lang': t['lang'], 'kind': t['kind']})

        segments = list(video.segments.order_by('start').values('id', 'start', 'end', 'text'))
        return Response({
            'source': meta.get('transcript_source'),
            'model': meta.get('transcript_model'),
            'track': meta.get('transcript_track'),
            'language': video.language or meta.get('language') or '',
            'captions_offset': video.captions_offset,
            'segments_count': len(segments),
            'duration': segments[-1]['end'] if segments else 0,
            'files': files,
            'subtitle_tracks': tracks,
            'segments': segments,
        })


class VideoCaptionsOffsetView(APIView):
    """Décalage de toute la transcription (s), appliqué à l'aperçu et aux rendus."""

    def patch(self, request, pk):
        from ..tasks import CAPTIONS_OFFSET_LIMIT
        video = get_object_or_404(Video, pk=pk)
        try:
            offset = float(request.data.get('captions_offset'))
        except (TypeError, ValueError):
            return Response({'error': 'captions_offset doit être un nombre.'}, status=status.HTTP_400_BAD_REQUEST)
        if abs(offset) > CAPTIONS_OFFSET_LIMIT:
            return Response(
                {'error': f'Décalage limité à ±{CAPTIONS_OFFSET_LIMIT:g} s.'}, status=status.HTTP_400_BAD_REQUEST
            )
        video.captions_offset = round(offset, 2)
        video.save(update_fields=['captions_offset', 'updated_at'])
        return Response({'captions_offset': video.captions_offset})


@method_decorator(csrf_exempt, name='dispatch')
class VideoTranscriptImportView(APIView):
    """Importe une transcription faite ailleurs (fichier joint ou texte collé).

    POST multipart : ``file`` (srt, vtt, txt, json) ; ou JSON/form : ``content``.
    Champ optionnel ``language`` (fr, en, ar…). Remplace les segments existants
    et invalide les moments (ils dépendent du texte).
    """
    parser_classes = [JSONParser, MultiPartParser, FormParser]

    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        upload = request.FILES.get('file')
        filename = None
        if upload is not None:
            if upload.size > MAX_IMPORT_BYTES:
                return Response({'error': 'Fichier trop volumineux (20 Mo max).'}, status=status.HTTP_400_BAD_REQUEST)
            raw = upload.read()
            filename = upload.name
            for encoding in ('utf-8-sig', 'utf-16', 'cp1256', 'latin-1'):
                try:
                    content = raw.decode(encoding)
                    break
                except UnicodeDecodeError:
                    continue
        else:
            content = request.data.get('content') or ''
            if len(content.encode('utf-8')) > MAX_IMPORT_BYTES:
                return Response({'error': 'Texte trop long (20 Mo max).'}, status=status.HTTP_400_BAD_REQUEST)

        language = (request.data.get('language') or '').strip()[:10]
        if language:
            video.language = language
            video.save(update_fields=['language', 'updated_at'])

        try:
            parsed = parse_transcript(content, filename=filename, duration=get_video_duration(video))
        except TranscriptImportError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)

        segments = parsed['segments']
        moments_removed = video.moments.count()
        video.moments.all().delete()  # les clips gardent leur fichier (FK SET_NULL)
        save_transcript_segments(video, segments, source='import', extra_metadata={
            'transcript_import_format': parsed['format'],
            'transcript_import_filename': filename or '',
            'transcript_estimated_timing': parsed['estimated_timing'],
            'current_step': 'transcribe',
            'current_message': f"Transcription importée ({len(segments)} segments)",
        })

        warning = None
        if parsed['estimated_timing']:
            warning = ("Texte sans horodatage : les temps sont estimés. Les clips et les sous-titres "
                       "risquent d'être décalés ; préfère un export SRT ou VTT.")
        return Response({
            'status': 'imported',
            'format': parsed['format'],
            'segments': len(segments),
            'duration': round(segments[-1]['end'], 1),
            'estimated_timing': parsed['estimated_timing'],
            'moments_removed': moments_removed,
            'warning': warning,
            'preview': [s['text'] for s in segments[:3]],
        }, status=status.HTTP_201_CREATED)


class VideoTranscriptionAudioView(APIView):
    """Renvoie un MP3 mono léger à envoyer sur un site de transcription."""

    def get(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        try:
            audio_path = extract_audio_for_upload(video)
        except FileNotFoundError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_404_NOT_FOUND)
        except Exception as exc:
            return Response({'error': str(exc)}, status=status.HTTP_500_INTERNAL_SERVER_ERROR)
        safe_name = ''.join(c for c in (video.video_id or str(video.pk)) if c.isalnum() or c in '-_') or 'audio'
        return FileResponse(audio_path.open('rb'), as_attachment=True, filename=f'{safe_name}_audio.mp3', content_type='audio/mpeg')
