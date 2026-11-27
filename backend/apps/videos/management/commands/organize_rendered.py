"""Range les clips déjà rendus selon l'arborescence des dossiers de vidéos.

    python manage.py organize_rendered            # déplace
    python manage.py organize_rendered --dry-run  # affiche seulement
"""
from pathlib import Path

from django.core.management.base import BaseCommand

from apps.videos.models import Clip
from apps.videos.rendered_paths import is_rendered_file, relocate_rendered, rendered_path


class Command(BaseCommand):
    help = "Déplace les rendus dans media/videos/rendered/<dossier>/... (un dossier par groupe)."

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true')

    def handle(self, *args, dry_run=False, **options):
        clips = Clip.objects.exclude(file_path='').select_related('video__folder', 'moment')
        if dry_run:
            for clip in clips:
                if clip.file_path and is_rendered_file(clip.file_path) and Path(clip.file_path).exists():
                    target = rendered_path(clip)
                    if Path(clip.file_path).resolve() != target.resolve():
                        self.stdout.write(f'{clip.pk}: {clip.file_path} -> {target}')
            return
        moved = relocate_rendered(clips)
        self.stdout.write(self.style.SUCCESS(f'{moved} rendu(s) rangé(s).'))
