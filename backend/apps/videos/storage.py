"""Emplacement de tous les fichiers sur le disque : la seule source de vérité du backend.

    media/
      videos/raw/<video_id>/          vidéos sources (YouTube : <id>, Instagram : ig_<code>, story : story_<id>)
      videos/transcripts/<video_id>/  transcript.txt / .json / .vtt
      videos/clips/<video_id>/        découpes intermédiaires, avant rendu
      videos/rendered/<dossiers>/     clips rendus, rangés comme les dossiers de l'application (rendered_paths.py)
      stories/<AAAA-MM-JJ>/<compte>/  stories téléchargées
      montages/<id>/                  montages rendus
      transcriptions/<id>/            page « Transcription »
      assets/<music|images|media|emoji>/  médias importés dans les éditeurs
      sources/                        archives gallery-dl (ce qui a déjà été téléchargé)
      cache/vocals/                   pistes « voix seule », recalculables

Les dossiers de l'application n'existent en vrai que sous videos/rendered/ : ailleurs, les
fichiers sont rangés par identifiant, donc déplacer une vidéo ne touche que ses rendus.
Les fonctions lisent les réglages à chaque appel (le banc et les tests changent MEDIA_ROOT)
et ne créent aucun dossier.
"""
from pathlib import Path

from django.conf import settings


def media_root() -> Path:
    return Path(settings.MEDIA_ROOT)


# --------------------------------------------------------------------------- vidéos et clips

def video_key(video) -> str:
    """Nom du dossier d'une vidéo dans raw/, transcripts/ et clips/."""
    return video.video_id or str(video.pk)


def raw_root() -> Path:
    return media_root() / 'videos' / 'raw'


def transcripts_dir(video) -> Path:
    return media_root() / 'videos' / 'transcripts' / video_key(video)


def cuts_dir(video) -> Path:
    return media_root() / 'videos' / 'clips' / video_key(video)


def rendered_root() -> Path:
    return media_root() / 'videos' / 'rendered'


# --------------------------------------------------------------------------- autres médias

def stories_root() -> Path:
    return media_root() / 'stories'


def montages_root() -> Path:
    return media_root() / 'montages'


def transcriptions_root() -> Path:
    return media_root() / 'transcriptions'


def assets_root() -> Path:
    return media_root() / 'assets'


def vocals_cache() -> Path:
    return media_root() / 'cache' / 'vocals'


# --------------------------------------------------------------------------- fichiers de service

def instagram_archive(source_pk) -> Path:
    return media_root() / 'sources' / f'instagram-{source_pk}.sqlite3'


def stories_archive() -> Path:
    return media_root() / 'sources' / 'stories-archive.sqlite3'


def render_stop_file() -> Path:
    return media_root() / '.render_stop'


def secrets_dir() -> Path:
    return Path(settings.BASE_DIR) / 'secrets'


def models_dir() -> Path:
    return Path(settings.BASE_DIR) / 'models'


# --------------------------------------------------------------------------- chemins relatifs et URL

def relative(path) -> str | None:
    """Chemin relatif à media/ (avec des « / »), ou None si le fichier est ailleurs."""
    try:
        return Path(path).resolve().relative_to(media_root().resolve()).as_posix()
    except (ValueError, OSError):
        return None


def media_url(path) -> str | None:
    rel = relative(path)
    return None if rel is None else f'{settings.MEDIA_URL}{rel}'
