"""Montages qui utilisent un fichier de media/ : leur timeline le désigne par son chemin.

Un clip rendu change de chemin quand on change son titre, son dossier ou le nom du dossier.
Sans cette mise à jour, le montage perdait le clip. Pour la même raison, un fichier utilisé
par un montage n'est pas supprimé (deletion.py, story_clips.py).
"""
from django.conf import settings
from django.db import transaction

from . import storage
from .models import Montage


def montages_using(*paths) -> list[str]:
    """Noms des montages qui utilisent un de ces fichiers, ou un fichier de ces dossiers.

    Un fichier déjà absent du disque ne compte pas : il n'y a plus rien à protéger.
    """
    targets = {rel for rel in (storage.relative(p) for p in paths if p) if rel and rel != '.'}
    if not targets:
        return []
    root, names = storage.media_root(), []
    for montage in Montage.objects.only('name', 'timeline'):
        for item in montage.timeline or []:
            used = str(item.get('path') or '') if isinstance(item, dict) else ''
            if used and any(used == t or used.startswith(f'{t}/') for t in targets) and (root / used).is_file():
                names.append(montage.name)
                break
    return names


def media_moved(old_path, new_path) -> int:
    """Remplace old_path par new_path dans les timelines. Renvoie le nombre de montages modifiés."""
    old, new = storage.relative(old_path), storage.relative(new_path)
    if not old or not new or old == new:
        return 0
    changed = 0
    with transaction.atomic():
        for montage in Montage.objects.select_for_update():
            touched = False
            for item in montage.timeline or []:
                if isinstance(item, dict) and item.get('path') == old:
                    item['path'] = new
                    if item.get('url'):
                        item['url'] = f'{settings.MEDIA_URL}{new}'
                    touched = True
            if touched:
                montage.save(update_fields=['timeline'])
                changed += 1
    return changed
