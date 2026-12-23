"""Stories Instagram : téléchargement, conversion en clips, suppression."""
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..models import SocialSource


@method_decorator(csrf_exempt, name='dispatch')
class InstagramStoriesView(APIView):
    """GET : téléchargements de stories récents. POST {"url"?, "ids"?} : télécharge les stories
    d'un lien (instagram.com/stories/<compte>/) et/ou des comptes suivis choisis, dans
    media/stories/<date du jour>/<compte>/."""

    def get(self, request):
        from ..instagram_stories import list_jobs
        return Response(list_jobs())

    def post(self, request):
        from ..instagram_stories import parse_stories_username, start_stories
        usernames = []
        if request.data.get('url'):
            try:
                usernames.append(parse_stories_username(request.data['url']))
            except ValueError as exc:
                return Response({'error': str(exc)}, status=status.HTTP_400_BAD_REQUEST)
        ids = [int(x) for x in (request.data.get('ids') or []) if str(x).isdigit()]
        usernames += list(SocialSource.objects.filter(pk__in=ids).order_by('username').values_list('username', flat=True))
        if not usernames:
            return Response({'error': 'Aucun compte indiqué.'}, status=status.HTTP_400_BAD_REQUEST)
        jobs = start_stories(usernames)
        return Response({'jobs': jobs, 'skipped': len(set(usernames)) - len(jobs)}, status=status.HTTP_202_ACCEPTED)


@method_decorator(csrf_exempt, name='dispatch')
class StoryClipsView(APIView):
    """POST {paths: [...]} : stories choisies -> clips « vidéo entière » à éditer en lot."""

    def post(self, request):
        from ..story_clips import stories_to_clips
        paths = [str(p) for p in (request.data.get('paths') or [])[:300] if p]
        if not paths:
            return Response({'error': 'Choisis au moins une story.'}, status=status.HTTP_400_BAD_REQUEST)
        result = stories_to_clips(paths)
        if not result['clips']:
            return Response({'error': result['skipped'][0]['error'] if result['skipped'] else 'Aucune story utilisable.'}, status=status.HTTP_400_BAD_REQUEST)
        return Response(result)


@method_decorator(csrf_exempt, name='dispatch')
class StoryDeleteView(APIView):
    """POST {paths: [...]} : supprime ces stories du disque (celles d'un montage sont gardées)."""

    def post(self, request):
        from ..story_clips import delete_stories
        paths = [str(p) for p in (request.data.get('paths') or [])[:500] if p]
        if not paths:
            return Response({'error': 'Choisis au moins une story.'}, status=status.HTTP_400_BAD_REQUEST)
        return Response(delete_stories(paths))
