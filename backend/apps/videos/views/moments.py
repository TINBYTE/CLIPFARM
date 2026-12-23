"""Moments d'une vidéo : liste, bornes, sélection pour la découpe."""
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import generics, status
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import Moment, Video
from ..serializers import MomentSerializer


class MomentPagination(PageNumberPagination):
    # Moments automatiques (≤ 20) + manuels : tous sur une page pour le sélecteur.
    page_size = 200


@method_decorator(csrf_exempt, name='dispatch')
class VideoMomentsListView(generics.ListAPIView):
    serializer_class = MomentSerializer
    pagination_class = MomentPagination

    def get_queryset(self):
        video_pk = self.kwargs.get('pk')
        return Moment.objects.filter(video__pk=video_pk).prefetch_related('clips').order_by('rank')

    def post(self, request, pk):
        """Ajoute un moment manuel : {"start_time": 750.0, "end_time": 785.5}. Il est coché d'office."""
        video = get_object_or_404(Video, pk=pk)
        bounds, error = _moment_bounds(video, request.data)
        if error:
            return Response({'error': error}, status=status.HTTP_400_BAD_REQUEST)
        moment = Moment(video=video, source='manual', selected=True, score=0.0, start_time=bounds[0], end_time=bounds[1])
        moment.fill_excerpt()
        moment.save()
        Moment.renumber(video)
        moment.refresh_from_db()
        return Response(MomentSerializer(moment).data, status=status.HTTP_201_CREATED)


MAX_MOMENT_SECONDS = 600


def _moment_bounds(video, data, current=None):
    """Valide start_time / end_time (secondes). Renvoie ((start, end), None) ou (None, message)."""
    try:
        start = float(data.get('start_time', current.start_time if current else None))
        end = float(data.get('end_time', current.end_time if current else None))
    except (TypeError, ValueError):
        return None, 'Début et fin doivent être des nombres de secondes.'
    if start < 0:
        return None, 'Le début doit être positif.'
    if end - start < 1:
        return None, 'La fin doit être au moins 1 seconde après le début.'
    if end - start > MAX_MOMENT_SECONDS:
        return None, f'Un moment ne peut pas dépasser {MAX_MOMENT_SECONDS // 60} minutes.'
    try:
        duration = float((video.metadata or {}).get('duration') or 0)
    except (TypeError, ValueError):
        duration = 0
    if duration and start >= duration:
        return None, 'Le début dépasse la durée de la vidéo.'
    if duration:
        end = min(end, duration)
    return (round(start, 2), round(end, 2)), None


@method_decorator(csrf_exempt, name='dispatch')
class MomentDetailView(APIView):
    """Modifier les bornes d'un moment (il devient manuel) ou le supprimer."""

    def patch(self, request, pk):
        moment = get_object_or_404(Moment.objects.select_related('video'), pk=pk)
        bounds, error = _moment_bounds(moment.video, request.data, current=moment)
        if error:
            return Response({'error': error}, status=status.HTTP_400_BAD_REQUEST)
        if bounds != (moment.start_time, moment.end_time):
            moment.start_time, moment.end_time = bounds
            moment.source = 'manual'
            moment.fill_excerpt()
            # Le clip déjà découpé ne correspond plus : on le détache (il reste dans la liste
            # des clips) pour que « Découper » puisse refaire ce moment.
            moment.clips.update(moment=None)
        if 'selected' in request.data:
            moment.selected = bool(request.data.get('selected'))
        moment.save()
        Moment.renumber(moment.video)
        moment.refresh_from_db()
        return Response(MomentSerializer(moment).data)

    def delete(self, request, pk):
        moment = get_object_or_404(Moment, pk=pk)
        video = moment.video
        moment.delete()  # les clips associés sont conservés (moment = NULL)
        Moment.renumber(video)
        return Response(status=status.HTTP_204_NO_CONTENT)


@method_decorator(csrf_exempt, name='dispatch')
class VideoMomentSelectionView(APIView):
    """Enregistre les moments choisis pour la découpe : {"moment_ids": [1, 2, ...]}."""

    def post(self, request, pk):
        video = get_object_or_404(Video, pk=pk)
        ids = request.data.get('moment_ids')
        if not isinstance(ids, list):
            return Response({'error': 'moment_ids doit être une liste'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            ids = {int(i) for i in ids}
        except (TypeError, ValueError):
            return Response({'error': 'moment_ids invalides'}, status=status.HTTP_400_BAD_REQUEST)
        moments = Moment.objects.filter(video=video)
        moments.filter(pk__in=ids).update(selected=True)
        moments.exclude(pk__in=ids).update(selected=False)
        selected = list(moments.filter(selected=True).order_by('rank').values_list('pk', flat=True))
        return Response({'selected': selected})
