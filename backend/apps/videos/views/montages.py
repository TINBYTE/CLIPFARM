"""Page Montage : projets, bibliothèque de médias, rendu."""
import shutil
from pathlib import Path

from django.conf import settings
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import Montage
from .common import _attachment_header


def _montage_payload(montage, full=True):
    from ..montage import missing_media
    output = Path(montage.output_path) if montage.output_path else None
    output_url = None
    if output and output.exists():
        try:
            output_url = f"{settings.MEDIA_URL}{output.relative_to(settings.MEDIA_ROOT).as_posix()}?v={int(output.stat().st_mtime)}"
        except ValueError:
            output_url = None
    timeline = montage.timeline or []
    missing = missing_media(timeline)
    absent = {m['path'] for m in missing}
    data = {
        'id': montage.pk,
        'name': montage.name,
        'status': montage.status,
        'message': montage.message,
        'progress': montage.progress,
        'output_url': output_url,
        'output_missing': bool(output) and output_url is None,  # rendu effacé du disque
        'missing': missing,
        'duration': montage.duration,
        'rendered_at': montage.rendered_at,
        'created_at': montage.created_at,
        'updated_at': montage.updated_at,
        'items_count': len(timeline),
        'first_item': next((i for i in timeline if i.get('path') not in absent), None),
    }
    if full:
        data.update(timeline=timeline, settings=montage.settings or {})
    return data


@method_decorator(csrf_exempt, name='dispatch')
class MontageLibraryView(APIView):
    """GET ?kind=videos|clips|stories|uploads : médias utilisables dans un montage."""

    def get(self, request):
        from ..montage import library
        kind = request.query_params.get('kind') or 'videos'
        if kind not in ('videos', 'clips', 'stories', 'uploads'):
            return Response({'error': 'Bibliothèque inconnue.'}, status=status.HTTP_400_BAD_REQUEST)
        items = library(kind)
        if kind == 'stories':
            from ..story_clips import converted_paths
            done = converted_paths()
            for item in items:
                item['in_clips'] = item['path'] in done
        return Response(items)


@method_decorator(csrf_exempt, name='dispatch')
class MontageListView(APIView):
    """GET : projets de montage. POST {name?, timeline?, settings?} : nouveau projet (ou copie)."""

    def get(self, request):
        return Response([_montage_payload(m, full=False) for m in Montage.objects.all()[:300]])

    def post(self, request):
        from ..montage import clean_timeline
        try:
            timeline = clean_timeline(request.data.get('timeline') or [])
        except ValueError as exc:
            return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        montage = Montage.objects.create(
            name=str(request.data.get('name') or 'Nouveau montage')[:200],
            timeline=timeline,
            settings=request.data.get('settings') if isinstance(request.data.get('settings'), dict) else {},
        )
        return Response(_montage_payload(montage), status=status.HTTP_201_CREATED)


@method_decorator(csrf_exempt, name='dispatch')
class MontageDetailView(APIView):
    """GET / PATCH {name?, timeline?, settings?} / DELETE (projet et fichier rendu)."""

    def get(self, request, pk):
        return Response(_montage_payload(get_object_or_404(Montage, pk=pk)))

    def patch(self, request, pk):
        from ..montage import clean_timeline
        montage = get_object_or_404(Montage, pk=pk)
        fields = []
        if 'name' in request.data:
            montage.name = str(request.data.get('name') or 'Montage').strip()[:200] or 'Montage'
            fields.append('name')
        if 'timeline' in request.data:
            try:
                montage.timeline = clean_timeline(request.data.get('timeline'))
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
            fields.append('timeline')
        if 'settings' in request.data and isinstance(request.data.get('settings'), dict):
            montage.settings = request.data['settings']
            fields.append('settings')
        if fields:
            montage.save(update_fields=[*fields, 'updated_at'])
        return Response(_montage_payload(montage))

    def delete(self, request, pk):
        from ..montage import cancel
        from ..storage import montages_root
        montage = get_object_or_404(Montage, pk=pk)
        cancel(montage.pk)
        shutil.rmtree(montages_root() / str(montage.pk), ignore_errors=True)
        montage.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class MontageRenderView(APIView):
    """POST : lance le rendu (file d'attente). DELETE : arrête le rendu."""

    def post(self, request, pk):
        from ..montage import enqueue, missing_media, missing_message
        montage = get_object_or_404(Montage, pk=pk)
        if montage.status in ('queued', 'rendering'):
            return Response({'error': 'Rendu déjà en cours.'}, status=status.HTTP_409_CONFLICT)
        if not montage.timeline:
            return Response({'error': 'Ajoute au moins un média à la timeline.'}, status=status.HTTP_400_BAD_REQUEST)
        missing = missing_media(montage.timeline)
        if missing:
            return Response({'error': missing_message(missing)}, status=status.HTTP_409_CONFLICT)
        enqueue(montage.pk)
        montage.refresh_from_db()
        return Response(_montage_payload(montage, full=False), status=status.HTTP_202_ACCEPTED)

    def delete(self, request, pk):
        from ..montage import cancel
        montage = get_object_or_404(Montage, pk=pk)
        cancel(montage.pk)
        montage.refresh_from_db()
        return Response(_montage_payload(montage, full=False))


class MontageDownloadView(APIView):
    """GET : fichier rendu, nommé d'après le projet."""

    def get(self, request, pk):
        montage = get_object_or_404(Montage, pk=pk)
        path = Path(montage.output_path) if montage.output_path else None
        if not path or not path.exists():
            raise Http404('Montage pas encore rendu.')
        response = FileResponse(path.open('rb'), content_type='video/mp4')
        response['Content-Disposition'] = _attachment_header(path.name, f'montage-{montage.pk}.mp4')
        return response
