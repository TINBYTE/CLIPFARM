"""Outils partagés par les vues : pagination, lecture des ids, noms de fichiers téléchargés."""
import re

from rest_framework.pagination import PageNumberPagination


class StandardPagination(PageNumberPagination):
    page_size = 20


def _ids_from(request, limit=1000):
    ids = request.data.get('ids') or []
    return ids[:limit] if isinstance(ids, list) else []


_TITLE_BAD_CHARS = re.compile(r'[<>"/\\|?*\x00-\x1f]+')


def _clip_filename(clip, path, taken=None):
    """Nom de téléchargement = titre du clip tel quel (YouTube en fait le titre par défaut).

    Seuls les caractères interdits par Windows sont retirés (« : » devient « - »).
    Sans titre, on garde le nom du fichier rendu. ``taken`` : noms déjà utilisés
    dans une même archive, pour ajouter « (2) », « (3) »… aux doublons.
    """
    title = (clip.ai_title or '').replace(':', ' -')
    title = ' '.join(_TITLE_BAD_CHARS.sub(' ', title).split()).rstrip('. ')[:100].rstrip('. ')
    if not title:
        return path.name
    name = f'{title}{path.suffix}'
    if taken is not None:
        n = 2
        while name.lower() in taken:
            name = f'{title} ({n}){path.suffix}'
            n += 1
        taken.add(name.lower())
    return name


def _attachment_header(filename, fallback):
    """Content-Disposition avec un nom ASCII de secours (filename=) et le nom complet UTF-8 (filename*=).

    Certains navigateurs / gestionnaires de téléchargement ignorent filename* et
    retomberaient sinon sur le dernier segment de l'URL, sans extension.
    """
    from urllib.parse import quote
    return f"attachment; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename)}"
