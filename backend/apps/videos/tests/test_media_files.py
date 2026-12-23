"""Fichiers sur le disque : rangement, renommage et suppression (dossier média temporaire).

    python manage.py test apps.videos --settings=config.settings.bench
"""
import tempfile
from pathlib import Path
from unittest import mock

from django.test import TestCase, override_settings

from apps.videos import storage
from apps.videos.deletion import delete_video_files
from apps.videos.folders import ensure_folder
from apps.videos.models import Clip, Folder, Montage, Video
from apps.videos.rendered_paths import relocate_rendered


class MediaTestCase(TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        override = override_settings(MEDIA_ROOT=Path(tmp.name))
        override.enable()
        self.addCleanup(override.disable)

    def make_file(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b'video')
        return path

    def make_video(self, video_id, folder=None):
        source = self.make_file(storage.raw_root() / video_id / f'{video_id}.mp4')
        video = Video.objects.create(
            source_url=f'https://exemple.test/{video_id}', video_id=video_id, folder=folder, downloads_path=str(source.parent))
        return video, source

    def make_rendered_clip(self, video, title, *folders):
        path = self.make_file(storage.rendered_root().joinpath(*folders) / f'{title}.mp4')
        return Clip.objects.create(video=video, ai_title=title, status='rendered', file_path=str(path))


class MediaFilesTest(MediaTestCase):
    def test_rename_folder_moves_render_and_updates_montage(self):
        folder, _ = ensure_folder(['kharraz', 'reels'])
        video, _ = self.make_video('v1', folder)
        clip = self.make_rendered_clip(video, 'Mon clip', 'kharraz', 'reels')
        old = storage.relative(clip.file_path)
        montage = Montage.objects.create(timeline=[{'id': 'a', 'path': old, 'url': f'/media/{old}'}, {'id': 'b', 'path': 'autre.mp4'}])

        folder.name = 'shorts'
        folder.save()
        self.assertEqual(relocate_rendered([Clip.objects.get(pk=clip.pk)]), 1)

        clip.refresh_from_db()
        montage.refresh_from_db()
        new = 'videos/rendered/kharraz/shorts/Mon clip.mp4'
        self.assertEqual(storage.relative(clip.file_path), new)
        self.assertTrue(Path(clip.file_path).exists())
        self.assertEqual(montage.timeline[0], {'id': 'a', 'path': new, 'url': f'/media/{new}'})
        self.assertEqual(montage.timeline[1]['path'], 'autre.mp4')
        self.assertFalse((storage.rendered_root() / 'kharraz' / 'reels').exists())

    def test_delete_video_keeps_source_shared_with_another_entry(self):
        first, source = self.make_video('partagee')
        second, _ = self.make_video('partagee')
        Clip.objects.create(video=first, status='cut', file_path=str(source), metadata={'whole_video': True, 'source_file': str(source)})
        delete_video_files(first)
        self.assertTrue(source.exists())
        delete_video_files(second)
        self.assertFalse(source.parent.exists())

    def test_delete_video_removes_all_its_files(self):
        video, source = self.make_video('seule')
        Clip.objects.create(video=video, status='cut', file_path=str(source), metadata={'whole_video': True, 'source_file': str(source)})
        cut = self.make_file(storage.cuts_dir(video) / 'clip_1.mp4')
        Clip.objects.create(video=video, status='cut', file_path=str(cut), metadata={'source_file': str(source)})
        rendered = self.make_rendered_clip(video, 'Rendu', 'seule')
        neighbour = self.make_file(storage.rendered_root() / 'autre' / 'garder.mp4')
        delete_video_files(video)
        for path in (source.parent, cut.parent, Path(rendered.file_path).parent):
            self.assertFalse(path.exists(), path)
        self.assertTrue(neighbour.exists())

    def test_ensure_folder_ignores_case(self):
        Folder.objects.create(name='Stories')
        folder, created = ensure_folder(['STORIES', 'compte'])
        self.assertTrue(created)
        self.assertEqual(folder.path, 'Stories/compte')
        self.assertEqual(ensure_folder(['stories', 'COMPTE']), (folder, False))

    def test_relative_refuses_paths_outside_media(self):
        self.assertIsNone(storage.relative(storage.media_root().parent / 'ailleurs.mp4'))
        self.assertIsNone(storage.media_url(storage.media_root() / '..' / 'ailleurs.mp4'))


API = '/api/videos'


class MontageGuardTest(MediaTestCase):
    """Un média utilisé dans un montage ne se supprime pas ; un média absent est signalé."""

    def use(self, *paths, name='Mon montage'):
        return Montage.objects.create(name=name, timeline=[
            {'id': str(i), 'path': storage.relative(p), 'name': Path(p).stem, 'kind': 'video'} for i, p in enumerate(paths)])

    def post(self, url, data):
        return self.client.post(f'{API}{url}', data, content_type='application/json')

    def test_used_clip_is_kept(self):
        video, source = self.make_video('v1')
        used = self.make_rendered_clip(video, 'Utilisé', 'a')
        free = self.make_rendered_clip(video, 'Libre', 'a')
        montage = self.use(used.file_path)

        response = self.client.delete(f'{API}/clips/{used.pk}/')
        self.assertEqual(response.status_code, 409)
        self.assertIn('« Mon montage »', response.json()['error'])
        for action in ('delete', 'delete_source'):
            data = self.post('/clips/bulk/', {'action': action, 'ids': [used.pk]}).json()
            self.assertEqual((data['in_use'], data['montages']), (1, ['Mon montage']))
        self.assertEqual(self.post('/clips/bulk/', {'action': 'delete', 'ids': [used.pk, free.pk]}).json()['done'], 1)
        self.assertTrue(Path(used.file_path).exists())
        self.assertFalse(Path(free.file_path).exists())

        montage.delete()
        self.assertEqual(self.client.delete(f'{API}/clips/{used.pk}/').status_code, 204)
        self.assertFalse(Path(used.file_path).exists())

    def test_used_video_is_kept_whole(self):
        by_source, source = self.make_video('v1')
        by_clip, clip_source = self.make_video('v10')
        clip = self.make_rendered_clip(by_clip, 'Clip', 'a')
        free, free_source = self.make_video('v')  # préfixe de « v1 » : ne doit pas être confondu
        self.use(source, clip.file_path)

        self.assertEqual(self.client.delete(f'{API}/{by_source.pk}/delete/').status_code, 409)
        data = self.post('/bulk/', {'action': 'delete', 'ids': [str(v.pk) for v in (by_source, by_clip, free)]}).json()
        self.assertEqual((data['done'], data['in_use'], data['skipped']), (1, 2, 0))
        self.assertTrue(source.exists() and clip_source.exists() and Path(clip.file_path).exists())
        self.assertFalse(free_source.exists())
        self.assertEqual(Video.objects.count(), 2)

    def test_delete_source_refuses_when_original_is_used(self):
        video, source = self.make_video('v1')
        clip = Clip.objects.create(video=video, status='cut', file_path=str(source), metadata={'whole_video': True, 'source_file': str(source)})
        self.use(source)
        self.assertEqual(self.post('/clips/bulk/', {'action': 'delete_source', 'ids': [clip.pk]}).json()['in_use'], 1)
        self.assertTrue(source.exists())

    def test_already_missing_file_does_not_block(self):
        video, _ = self.make_video('v1')
        clip = self.make_rendered_clip(video, 'Perdu', 'a')
        self.use(clip.file_path)
        Path(clip.file_path).unlink()
        self.assertEqual(self.client.delete(f'{API}/clips/{clip.pk}/').status_code, 204)

    def test_missing_media_is_reported_repairable_and_blocks_render(self):
        _, source = self.make_video('v1')
        lost = storage.raw_root() / 'x' / 'perdu.mp4'
        montage = self.use(lost, source)
        Montage.objects.filter(pk=montage.pk).update(status='done', output_path=str(storage.montages_root() / 'x.mp4'))
        url = f'{API}/montages/{montage.pk}/'

        data = self.client.get(f'{API}/montages/').json()[0]
        self.assertEqual([m['name'] for m in data['missing']], ['perdu'])
        self.assertTrue(data['output_missing'])
        self.assertEqual(data['first_item']['name'], 'v1')
        with mock.patch('apps.videos.montage.enqueue') as enqueue:
            self.assertEqual(self.post(f'/montages/{montage.pk}/render/', {}).status_code, 409)
            enqueue.assert_not_called()
        timeline = self.client.get(url).json()['timeline']
        for items, missing in ((timeline, 1), (timeline[1:], 0)):  # enregistrable, puis réparé
            response = self.client.patch(url, {'timeline': items}, content_type='application/json')
            self.assertEqual((response.status_code, len(response.json()['missing'])), (200, missing))
        for path in ('../../secret.mp4', 'videos/raw/v1/notes.txt', ''):
            self.assertEqual(self.client.patch(url, {'timeline': [{'path': path}]}, content_type='application/json').status_code, 400, path)
