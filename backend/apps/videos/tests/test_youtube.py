"""Déploiement YouTube : sélection de tout un dossier, description et mots-clés du lot (sans envoi)."""
import tempfile
from pathlib import Path
from unittest import mock

from django.test import TestCase, override_settings

from apps.videos import youtube_publish as yt
from apps.videos.folders import ensure_folder
from apps.videos.models import Clip, Video, YouTubeUpload

API = '/api/videos'


class YouTubeFieldsTest(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        override = override_settings(MEDIA_ROOT=self.root)
        override.enable()
        self.addCleanup(override.disable)

    def make_clip(self, title, folder=None, **fields):
        video = Video.objects.create(source_url=f'https://exemple.test/{title}', video_id=title, folder=folder)
        path = self.root / 'videos' / 'rendered' / f'{title}.mp4'
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'video')
        return Clip.objects.create(video=video, ai_title=title, status='rendered', file_path=str(path), **fields)

    def test_clean_tags_follows_youtube_rules(self):
        self.assertEqual(yt.clean_tags(['#Maroc', 'maroc', ' street  food ', 'a', '', '<b>', 'x' * 101, 'طبخ']), ['Maroc', 'street food', 'طبخ'])
        # 9 caractères + 2 (guillemets) + 1 (séparateur) : 41 mots-clés font 491, le 42e dépasserait 500.
        self.assertEqual(len(yt.clean_tags([f'mot {i:05d}' for i in range(60)])), 41)

    def test_deploy_uses_fields_of_each_clip(self):
        clips = [self.make_clip(f'clip{i}', ai_hashtags=['ia']) for i in range(3)]
        overrides = {
            str(clips[0].pk): {'title': 'T', 'description': 'Texte commun', 'tags': ['maroc', 'street food']},
            str(clips[1].pk): {'tags': []},
        }
        with mock.patch.object(yt, 'launch') as launch, mock.patch.object(yt, 'status', return_value={'connected': True}):
            response = self.client.post(f'{API}/youtube/deploy/', {'ids': [c.pk for c in clips], 'overrides': overrides}, content_type='application/json')
        self.assertEqual(response.status_code, 202)
        launch.assert_called_once()
        first, second, third = YouTubeUpload.objects.order_by('position')
        self.assertEqual((first.title, first.description, first.tags), ('T', 'Texte commun', ['maroc', 'street food']))
        self.assertEqual(second.tags, [])
        self.assertEqual((third.tags, third.description), (['ia', 'Shorts'], '#ia #Shorts'))

    def test_select_whole_folder(self):
        parent, _ = ensure_folder(['compte'])
        child, _ = ensure_folder(['compte', 'reels'])
        here = [self.make_clip(f'ici{i}', parent) for i in range(25)]  # plus d'une page
        below = self.make_clip('dessous', child)
        self.make_clip('ailleurs')
        Clip.objects.filter(pk=here[0].pk).update(deployed_at='2026-01-01T00:00:00Z')

        def ids(**params):
            return self.client.get(f'{API}/clips/', {'ids_only': 1, 'folder': parent.pk, **params}).json()

        self.assertEqual(set(ids()['ids']), {c.pk for c in here})
        self.assertEqual(set(ids(deep=1)['ids']), {c.pk for c in here} | {below.pk})
        self.assertEqual(ids(deep=1, state='to_deploy')['total'], 25)
