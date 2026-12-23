"""Dossiers de vidéos (imbricables)."""
from pathlib import Path

from django.http import FileResponse
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import csrf_exempt
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import APIView

from ..folders import ensure_folder, folders_with_counts
from ..models import Folder, Video
from .common import _attachment_header, _clip_filename


@method_decorator(csrf_exempt, name='dispatch')
class FolderListCreateView(APIView):
    """GET : tous les dossiers (liste à plat, avec parent et chemin).
    POST : {"name", "parent"} ou {"path": "kharraz/reels", "parent"?} (crée les dossiers manquants)."""

    def get(self, request):
        from ..serializers import FolderSerializer
        folders = folders_with_counts()
        data = FolderSerializer(folders, many=True).data
        return Response(sorted(data, key=lambda f: f['path'].lower()))

    def post(self, request):
        from ..serializers import FolderSerializer
        parent_id = request.data.get('parent') or None
        parent = get_object_or_404(Folder, pk=parent_id) if parent_id else None
        raw = request.data.get('path') or request.data.get('name') or ''
        names = [n.strip() for n in str(raw).replace('\\', '/').split('/') if n.strip()]
        if not names:
            return Response({'error': 'Nom de dossier requis.'}, status=status.HTTP_400_BAD_REQUEST)
        if any(len(n) > 120 for n in names):
            return Response({'error': 'Nom de dossier trop long (120 caractères max).'}, status=status.HTTP_400_BAD_REQUEST)
        node, created = ensure_folder(names, parent)
        folder = folders_with_counts().get(pk=node.pk)
        return Response(FolderSerializer(folder).data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


@method_decorator(csrf_exempt, name='dispatch')
class FolderDetailView(APIView):
    """PATCH : renommer / déplacer. DELETE : supprime le dossier ; ses vidéos et sous-dossiers
    remontent dans le dossier parent (aucune vidéo n'est supprimée)."""

    def patch(self, request, pk):
        from ..serializers import FolderSerializer
        folder = get_object_or_404(Folder, pk=pk)
        serializer = FolderSerializer(folder, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        serializer.save()
        # Renommé / déplacé : les rendus de ses vidéos (et sous-dossiers) suivent.
        from ..rendered_paths import relocate_videos
        relocate_videos(Video.objects.filter(folder_id__in=folder.descendant_ids()))
        return Response(FolderSerializer(folders_with_counts().get(pk=pk)).data)

    def delete(self, request, pk):
        from django.db import transaction
        folder = get_object_or_404(Folder, pk=pk)
        affected = list(Video.objects.filter(folder_id__in=folder.descendant_ids()).values_list('pk', flat=True))
        with transaction.atomic():
            Video.objects.filter(folder=folder).update(folder=folder.parent)
            for child in folder.children.all():
                name = child.name
                while Folder.objects.filter(parent=folder.parent, name__iexact=name).exists():
                    name = f'{name} (2)'
                child.name, child.parent = name, folder.parent
                child.save(update_fields=['name', 'parent'])
            folder.delete()
        from ..rendered_paths import relocate_videos
        relocate_videos(Video.objects.filter(pk__in=affected))
        return Response(status=status.HTTP_204_NO_CONTENT)


class FolderClipsZipView(APIView):
    """Tous les clips rendus des vidéos d'un dossier (et de ses sous-dossiers), en .zip."""

    def get(self, request, pk):
        import tempfile
        import zipfile
        from django.utils.text import slugify
        folder = get_object_or_404(Folder, pk=pk)
        root_path = folder.path
        videos = Video.objects.filter(folder_id__in=folder.descendant_ids()).select_related('folder')
        tmp = tempfile.TemporaryFile()
        count = 0
        taken = {}
        with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_STORED, allowZip64=True) as archive:
            for video in videos:
                sub = video.folder.path[len(root_path):].strip('/') if video.folder_id else ''
                video_dir = slugify(video.title or '', allow_unicode=True)[:60] or (video.video_id or str(video.pk))
                for clip in video.clips.order_by('id'):
                    path = Path(clip.file_path) if clip.file_path else None
                    rendered = bool(clip.rendered_at) or '/rendered/' in (clip.file_path or '').replace('\\', '/')
                    if not (path and rendered and path.exists()):
                        continue
                    filename = _clip_filename(clip, path, taken.setdefault((sub, video_dir), set()))
                    arcname = '/'.join(p for p in (sub, video_dir, filename) if p)
                    archive.write(path, arcname)
                    count += 1
        if not count:
            tmp.close()
            return Response({'error': 'Aucun clip rendu dans ce dossier.'}, status=status.HTTP_404_NOT_FOUND)
        tmp.seek(0)
        label = slugify(root_path.replace('/', '-'), allow_unicode=True)[:80] or f'dossier-{folder.pk}'
        response = FileResponse(tmp, content_type='application/zip')
        response['Content-Disposition'] = _attachment_header(f'clips-{label}.zip', f'clips-dossier-{folder.pk}.zip')
        return response
