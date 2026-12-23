"""Dossiers de vidéos : création d'un chemin complet et liste avec compteurs."""
from django.db.models import Count

from .models import Folder


def ensure_folder(names, parent=None):
    """(dossier, créé ?) : suit « names » depuis parent en créant ce qui manque.

    La casse est ignorée, comme sur le disque Windows : « Stories » et « STORIES »
    partageraient sinon le même dossier de rendus.
    """
    node, created = parent, False
    for name in names:
        existing = Folder.objects.filter(parent=node, name__iexact=name).first()
        if existing is None:
            existing, created = Folder.objects.create(parent=node, name=name), True
        node = existing
    return node, created


def folders_with_counts():
    return Folder.objects.select_related('parent').annotate(video_count=Count('videos')).order_by('name')
