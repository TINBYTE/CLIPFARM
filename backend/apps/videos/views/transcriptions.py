"""API de la page « Transcrire » : fichiers audio ou vidéo -> texte (arabe, français, anglais)."""
import re
import shutil
from pathlib import Path

from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.parsers import FormParser, JSONParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .. import transcribe_jobs as jobs
from ..models import TranscriptionJob
from ..storage import transcriptions_root

MEDIA_EXTENSIONS = {
    '.mp3', '.wav', '.m4a', '.aac', '.ogg', '.oga', '.opus', '.flac', '.wma', '.amr', '.webm',
    '.mp4', '.mkv', '.mov', '.avi', '.m4v', '.3gp', '.wmv', '.flv', '.mpeg', '.mpg', '.ts',
}
MAX_UPLOAD_BYTES = 4 * 1024 ** 3


def _options(data, current=None):
    """Langue, moteur, préparation audio et précision, validés (valeurs actuelles par défaut)."""
    language = data.get('language') or (current.language if current else 'ar')
    if language not in jobs.LANGUAGES:
        raise ValueError('Langue inconnue : choisis arabe, français ou anglais.')
    engine = data.get('engine') or ''
    if engine not in jobs.ENGINES or (engine == 'darija' and language != 'ar'):
        engine = jobs.default_engine(language)
    if engine == 'darija' and not jobs.darija_available():
        raise ValueError('Le modèle darija n’est pas installé : choisis le modèle multilingue.')
    enhance = data.get('enhance') or (current.enhance if current else 'light')
    if enhance not in jobs.ENHANCE_FILTERS:
        raise ValueError('Préparation audio inconnue.')
    try:
        beam = int(data.get('beam_size') or (current.beam_size if current else 5))
    except (TypeError, ValueError):
        beam = 5
    return {'language': language, 'engine': engine, 'enhance': enhance, 'beam_size': 1 if beam <= 1 else 5}


def serialize(job, with_segments=True):
    data = {
        'id': job.pk,
        'title': job.title or job.original_name,
        'original_name': job.original_name,
        'language': job.language,
        'engine': job.engine,
        'enhance': job.enhance,
        'beam_size': job.beam_size,
        'status': job.status,
        'progress': job.progress,
        'message': job.message,
        'duration': job.duration,
        'segment_count': len(job.segments or []),
        'source_url': jobs.media_url(job.source_path),
        'prepared_url': jobs.media_url(job.prepared_path) if job.prepared_path and Path(job.prepared_path).exists() else '',
        'is_video': Path(job.source_path or '').suffix.lower() in {'.mp4', '.mkv', '.mov', '.avi', '.m4v', '.3gp', '.wmv', '.flv', '.mpeg', '.mpg', '.ts'},
        'created_at': job.created_at,
        'finished_at': job.finished_at,
    }
    if with_segments:
        data['segments'] = job.segments or []
    return data


def _safe_name(name):
    stem, ext = Path(name or 'fichier').stem, Path(name or '').suffix.lower()
    stem = re.sub(r'[^\w.\- ]+', '_', stem, flags=re.UNICODE).strip(' ._')[:80] or 'fichier'
    return stem + ext


class TranscriptionOptionsView(APIView):
    def get(self, request):
        return Response({
            'languages': jobs.LANGUAGES,
            'engines': jobs.ENGINES,
            'darija_available': jobs.darija_available(),
            'enhance': list(jobs.ENHANCE_FILTERS),
        })


@method_decorator(csrf_exempt, name='dispatch')
class TranscriptionListView(APIView):
    """GET : les transcriptions ; POST (multipart) : file=… (+ language, engine, enhance, beam_size)."""

    parser_classes = [MultiPartParser, FormParser, JSONParser]

    def get(self, request):
        jobs.mark_orphans()
        items = TranscriptionJob.objects.all()[:200]
        return Response({'results': [serialize(j, with_segments=False) for j in items]})

    def post(self, request):
        upload = request.FILES.get('file')
        if upload is None:
            return Response({'error': 'Aucun fichier reçu.'}, status=status.HTTP_400_BAD_REQUEST)
        name = _safe_name(upload.name)
        if Path(name).suffix.lower() not in MEDIA_EXTENSIONS:
            return Response({'error': f'« {upload.name} » n’est pas un fichier audio ou vidéo reconnu.'}, status=status.HTTP_400_BAD_REQUEST)
        if upload.size > MAX_UPLOAD_BYTES:
            return Response({'error': 'Fichier trop lourd (4 Go maximum).'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            options = _options(request.data)
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        job = TranscriptionJob.objects.create(
            title=Path(upload.name).stem[:255], original_name=upload.name[:255], message='En file d’attente…', **options,
        )
        target = jobs.job_dir(job) / f'source{Path(name).suffix.lower()}'
        with target.open('wb') as out:
            for chunk in upload.chunks():
                out.write(chunk)
        job.source_path = str(target)
        job.save(update_fields=['source_path'])
        jobs.enqueue(job)
        return Response(serialize(job), status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class TranscriptionDetailView(APIView):
    """GET : une transcription ; PATCH {title?, segments?} : corrections ; DELETE : supprime tout."""

    def get(self, request, pk):
        return Response(serialize(get_object_or_404(TranscriptionJob, pk=pk)))

    def patch(self, request, pk):
        job = get_object_or_404(TranscriptionJob, pk=pk)
        fields = []
        if 'title' in request.data:
            job.title = str(request.data.get('title') or '')[:255]
            fields.append('title')
        if 'segments' in request.data:
            if job.status in jobs.RUNNING:
                return Response({'error': 'Transcription en cours : attends la fin pour corriger.'}, status=status.HTTP_409_CONFLICT)
            raw = request.data.get('segments')
            if not isinstance(raw, list):
                return Response({'error': 'segments doit être une liste.'}, status=status.HTTP_400_BAD_REQUEST)
            try:
                job.segments = [
                    {'start': float(s['start']), 'end': float(s['end']), 'text': str(s.get('text') or '').strip()}
                    for s in raw if str(s.get('text') or '').strip()
                ]
            except (KeyError, TypeError, ValueError):
                return Response({'error': 'Segments invalides.'}, status=status.HTTP_400_BAD_REQUEST)
            fields.append('segments')
        if fields:
            job.save(update_fields=fields)
        return Response(serialize(job))

    def delete(self, request, pk):
        job = get_object_or_404(TranscriptionJob, pk=pk)
        if job.status in jobs.RUNNING and job.pk in jobs._pending:
            job.cancel_requested = True
            job.save(update_fields=['cancel_requested'])
        folder = transcriptions_root() / str(job.pk)
        job.delete()
        shutil.rmtree(folder, ignore_errors=True)
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class TranscriptionActionView(APIView):
    """POST cancel | retry {language?, engine?, enhance?, beam_size?}."""

    def post(self, request, pk, action):
        job = get_object_or_404(TranscriptionJob, pk=pk)
        if action == 'cancel':
            if job.status not in jobs.RUNNING:
                return Response(serialize(job))
            job.cancel_requested = True
            fields = ['cancel_requested']
            if job.status == 'queued':
                job.status, job.message = 'cancelled', 'Annulée.'
                fields += ['status', 'message']
            job.save(update_fields=fields)
            return Response(serialize(job))
        if action == 'retry':
            if job.status in jobs.RUNNING:
                return Response({'error': 'Déjà en cours.'}, status=status.HTTP_409_CONFLICT)
            if not job.source_path or not Path(job.source_path).exists():
                return Response({'error': 'Le fichier d’origine n’existe plus.'}, status=status.HTTP_410_GONE)
            try:
                options = _options(request.data, current=job)
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            for key, value in options.items():
                setattr(job, key, value)
            job.status, job.progress, job.message, job.cancel_requested, job.finished_at = 'queued', 0, 'En file d’attente…', False, None
            job.save()
            jobs.enqueue(job)
            return Response(serialize(job))
        return Response({'error': 'Action inconnue.'}, status=status.HTTP_400_BAD_REQUEST)
