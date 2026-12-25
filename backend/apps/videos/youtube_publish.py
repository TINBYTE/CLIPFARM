"""Déploiement des clips sur YouTube (Shorts) via l'API YouTube Data v3.

Mise en place (une seule fois) :
  1. Google Cloud Console > nouveau projet > activer « YouTube Data API v3 ».
  2. Écran de consentement OAuth : type « Externe », ajouter son compte Google
     comme utilisateur test.
  3. Identifiants > ID client OAuth > « Application Web », URI de redirection
     autorisée : http://localhost:8000/api/videos/youtube/oauth/callback/
  4. Télécharger le JSON et l'enregistrer sous backend/secrets/youtube_client_secret.json
  5. Dans CLIPFARM : Clips > Sélectionner > YouTube > « Connecter la chaîne ».

Le jeton d'accès est gardé dans backend/secrets/youtube_token.json (hors git).
Les vidéos partent en privé : tant que le projet Google n'a pas passé l'audit
de l'API, YouTube force de toute façon le mode privé sur les envois par API.
"""
import json
import logging
import os
import random
import re
import secrets as pysecrets
import socket
import threading
import time
from datetime import timedelta, timezone as dt_timezone
from pathlib import Path

from celery import shared_task
from django.utils import timezone

from .models import Clip, YouTubeUpload
from .storage import secrets_dir

log = logging.getLogger(__name__)

SCOPES = [
    'https://www.googleapis.com/auth/youtube.upload',
    'https://www.googleapis.com/auth/youtube.readonly',
]
DEFAULT_REDIRECT_URI = 'http://localhost:8000/api/videos/youtube/oauth/callback/'
TITLE_MAX = 100
DESCRIPTION_MAX = 4900  # limite YouTube : 5000 caractères
# Limite YouTube pour l'ensemble des tags, séparateurs compris ; un tag avec espace compte 2 de plus.
# Même calcul dans frontend/src/lib/youtubeFields.js.
TAGS_MAX = 500
TAG_MAX = 100
HASHTAGS_IN_DESCRIPTION = 15
CHUNK_SIZE = 8 * 1024 * 1024
RETRIABLE_STATUS = {500, 502, 503, 504}
MAX_RETRIES = 6
# Erreurs qui arrêtent tout le lot (inutile d'essayer les clips suivants).
STOP_REASONS = {
    'quotaExceeded': 'Quota quotidien de l\'API YouTube épuisé. Réessaie demain (remise à zéro vers 9 h, heure de Paris).',
    'uploadLimitExceeded': 'Limite d\'envois YouTube atteinte pour aujourd\'hui. Réessaie demain.',
    'youtubeSignupRequired': 'Ce compte Google n\'a pas encore de chaîne YouTube.',
    'forbidden': 'YouTube refuse l\'envoi : vérifie les droits du compte connecté.',
}


class YouTubeNotConnected(Exception):
    pass


# --- fichiers locaux ----------------------------------------------------------------------------

def _secrets_dir():
    path = secrets_dir()
    path.mkdir(parents=True, exist_ok=True)
    return path


def client_secret_path():
    configured = os.environ.get('YOUTUBE_CLIENT_SECRET')
    return Path(configured) if configured else _secrets_dir() / 'youtube_client_secret.json'


def token_path():
    return _secrets_dir() / 'youtube_token.json'


def _state_path():
    return _secrets_dir() / 'youtube_oauth_state.json'


def redirect_uri():
    return os.environ.get('YOUTUBE_REDIRECT_URI') or DEFAULT_REDIRECT_URI


def _read_json(path):
    try:
        return json.loads(Path(path).read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return None


def _write_json(path, data):
    tmp = Path(path).with_suffix('.tmp')
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding='utf-8')
    os.replace(tmp, path)


# --- connexion OAuth ----------------------------------------------------------------------------

def _flow(state=None):
    from google_auth_oauthlib.flow import Flow
    flow = Flow.from_client_secrets_file(str(client_secret_path()), scopes=SCOPES, state=state)
    flow.redirect_uri = redirect_uri()
    return flow


def authorization_url(next_url=''):
    """URL Google où envoyer le navigateur ; ``next_url`` : page où revenir ensuite."""
    if not client_secret_path().exists():
        raise YouTubeNotConnected('Fichier youtube_client_secret.json introuvable dans backend/secrets.')
    flow = _flow()
    url, state = flow.authorization_url(access_type='offline', prompt='consent', include_granted_scopes='true')
    _write_json(_state_path(), {'state': state, 'code_verifier': flow.code_verifier, 'next': next_url})
    return url


def finish_authorization(state, code):
    """Échange le code reçu de Google contre un jeton, enregistré dans secrets. Renvoie la page de retour."""
    saved = _read_json(_state_path()) or {}
    if not state or state != saved.get('state'):
        raise YouTubeNotConnected('Réponse de Google inattendue (state différent). Relance la connexion.')
    flow = _flow(state=state)
    flow.code_verifier = saved.get('code_verifier')
    flow.fetch_token(code=code)
    data = json.loads(flow.credentials.to_json())
    _write_json(token_path(), data)
    _state_path().unlink(missing_ok=True)
    try:
        data['channel'] = _fetch_channel(flow.credentials)
        _write_json(token_path(), data)
    except Exception:
        log.exception('Chaîne YouTube non lue après connexion')
    return saved.get('next') or ''


def disconnect():
    token_path().unlink(missing_ok=True)


def credentials():
    """Jeton valide (rafraîchi au besoin) ou YouTubeNotConnected."""
    from google.auth.exceptions import RefreshError
    from google.auth.transport.requests import Request
    from google.oauth2.credentials import Credentials

    data = _read_json(token_path())
    if not data:
        raise YouTubeNotConnected('Chaîne YouTube non connectée.')
    creds = Credentials.from_authorized_user_info(data, SCOPES)
    if not creds.valid:
        if not creds.refresh_token:
            raise YouTubeNotConnected('Connexion YouTube expirée : reconnecte la chaîne.')
        try:
            creds.refresh(Request())
        except RefreshError as exc:
            raise YouTubeNotConnected('Connexion YouTube expirée ou révoquée : reconnecte la chaîne.') from exc
        fresh = json.loads(creds.to_json())
        fresh['channel'] = data.get('channel')
        _write_json(token_path(), fresh)
    return creds


def _service(creds=None):
    from googleapiclient.discovery import build
    return build('youtube', 'v3', credentials=creds or credentials(), cache_discovery=False)


def _fetch_channel(creds):
    items = _service(creds).channels().list(part='snippet', mine=True).execute().get('items') or []
    if not items:
        return None
    snippet = items[0].get('snippet') or {}
    thumb = ((snippet.get('thumbnails') or {}).get('default') or {}).get('url', '')
    return {'id': items[0]['id'], 'title': snippet.get('title', ''), 'thumbnail': thumb}


def status():
    data = _read_json(token_path()) or {}
    return {
        'configured': client_secret_path().exists(),
        'connected': bool(data.get('refresh_token') or data.get('token')),
        'channel': data.get('channel'),
        'redirect_uri': redirect_uri(),
        'client_secret_path': str(client_secret_path()),
    }


# --- champs de la vidéo -------------------------------------------------------------------------

def _clean(text):
    # YouTube refuse « < » et « > » dans le titre et la description.
    return (text or '').replace('<', '‹').replace('>', '›').strip()


def _hashtags(clip):
    out = []
    for raw in clip.ai_hashtags or []:
        word = ''.join(str(raw).replace('#', ' ').split())
        if word and word.lower() not in {h.lower() for h in out}:
            out.append(word)
    if 'shorts' not in {h.lower() for h in out}:
        out.append('Shorts')
    return out


def clean_tags(tags):
    """Mots-clés prêts pour snippet.tags : sans « # » ni doublon, dans la limite de longueur de YouTube."""
    kept, seen, total = [], set(), 0
    for raw in tags or []:
        tag = ' '.join(re.sub(r'[<>",]', ' ', str(raw)).split()).lstrip('#').strip()
        if len(tag) > TAG_MAX or tag.lower() in seen or (len(tag) < 2 and tag.isascii()):
            continue  # YouTube les ignorerait
        cost = len(tag) + (2 if ' ' in tag else 0) + (1 if kept else 0)
        if total + cost > TAGS_MAX:
            break
        seen.add(tag.lower())
        kept.append(tag)
        total += cost
    return kept


def clip_metadata(clip):
    """Titre, description (texte puis hashtags) et tags proposés pour un clip (modifiables avant l'envoi)."""
    title = ' '.join(_clean(clip.ai_title or clip.video.title or f'Clip {clip.pk}').split())[:TITLE_MAX].strip()
    tags = _hashtags(clip)
    hashtag_line = ' '.join(f'#{h}' for h in tags[:HASHTAGS_IN_DESCRIPTION])
    body = _clean(clip.ai_description)
    description = '\n\n'.join(p for p in (body, hashtag_line) if p)[:DESCRIPTION_MAX]
    return {
        'title': title or f'Clip {clip.pk}',
        'description': description,
        'body': body,
        'hashtags': hashtag_line,
        'tags': clean_tags(tags),
    }


def clip_file(clip):
    path = Path(clip.file_path) if clip.file_path else None
    rendered = bool(clip.rendered_at) or '/rendered/' in (clip.file_path or '').replace('\\', '/')
    return path if (path and rendered and path.exists()) else None


def _language(clip):
    lang = (clip.video.language or '').split('-')[0].lower()
    return lang if len(lang) == 2 else None


# --- création d'un lot --------------------------------------------------------------------------

def create_batch(clips, *, start, interval_hours, schedule, category_id, made_for_kids, overrides=None):
    """Crée les YouTubeUpload d'un lot (dans l'ordre de ``clips``) et lance l'envoi. Renvoie le n° de lot."""
    overrides = overrides or {}
    batch = pysecrets.token_hex(6)
    step = timedelta(hours=interval_hours)
    for position, clip in enumerate(clips):
        meta = clip_metadata(clip)
        custom = overrides.get(str(clip.pk)) or {}
        title = ' '.join(_clean(custom.get('title') or meta['title']).split())[:TITLE_MAX] or meta['title']
        description = _clean(custom['description'])[:DESCRIPTION_MAX] if 'description' in custom else meta['description']
        slot = start + step * position
        YouTubeUpload.objects.create(
            clip=clip,
            batch=batch,
            position=position,
            title=title,
            description=description,
            tags=clean_tags(custom['tags']) if isinstance(custom.get('tags'), list) else meta['tags'],
            category_id=str(category_id),
            privacy='private',
            made_for_kids=made_for_kids,
            planned_at=slot,
            publish_at=slot if schedule else None,
        )
    launch(batch)
    return batch


def launch(batch):
    from .tasks import broker_is_available
    if broker_is_available():
        youtube_upload_batch_task.delay(batch)
    else:
        threading.Thread(target=lambda: youtube_upload_batch_task.apply(args=(batch,)), daemon=True).start()


def cancel_batch(batch):
    return YouTubeUpload.objects.filter(batch=batch, status='queued').update(status='cancelled', message='Annulé.')


# --- envoi --------------------------------------------------------------------------------------

def _error_reason(exc):
    try:
        payload = json.loads(exc.content.decode('utf-8'))
        error = payload.get('error') or {}
        reason = ((error.get('errors') or [{}])[0]).get('reason') or ''
        return reason, error.get('message') or str(exc)
    except Exception:
        return '', str(exc)


def _save(upload, **fields):
    for key, value in fields.items():
        setattr(upload, key, value)
    upload.save(update_fields=list(fields))


def _upload_one(youtube, upload):
    from googleapiclient.errors import HttpError
    from googleapiclient.http import MediaFileUpload

    clip = upload.clip
    path = clip_file(clip)
    if not path:
        raise FileNotFoundError('Clip non rendu ou fichier introuvable : rends-le avant de le déployer.')
    snippet = {
        'title': upload.title,
        'description': upload.description,
        'tags': upload.tags or [],
        'categoryId': upload.category_id,
    }
    lang = _language(clip)
    if lang:
        snippet['defaultLanguage'] = lang
        snippet['defaultAudioLanguage'] = lang
    video_status = {
        'privacyStatus': 'private',
        'selfDeclaredMadeForKids': upload.made_for_kids,
        'embeddable': True,
    }
    if upload.publish_at:
        if upload.publish_at <= timezone.now() + timedelta(minutes=2):
            raise ValueError('Heure de publication déjà passée : relance le déploiement avec une heure future.')
        video_status['publishAt'] = upload.publish_at.astimezone(dt_timezone.utc).strftime('%Y-%m-%dT%H:%M:%S.000Z')

    media = MediaFileUpload(str(path), mimetype='video/mp4', chunksize=CHUNK_SIZE, resumable=True)
    request = youtube.videos().insert(part='snippet,status', body={'snippet': snippet, 'status': video_status}, media_body=media)
    response, retries = None, 0
    while response is None:
        try:
            progress, response = request.next_chunk()
            retries = 0
            if progress:
                _save(upload, progress=min(99, int(progress.progress() * 100)))
        except HttpError as exc:
            if exc.resp.status not in RETRIABLE_STATUS or retries >= MAX_RETRIES:
                raise
            retries += 1
            time.sleep(min(60, 2 ** retries) + random.random())
        except (OSError, socket.timeout):
            if retries >= MAX_RETRIES:
                raise
            retries += 1
            time.sleep(min(60, 2 ** retries) + random.random())
    return response['id']


@shared_task(bind=True)
def youtube_upload_batch_task(self, batch):
    """Envoie un lot clip par clip, dans l'ordre. S'arrête net sur quota épuisé / connexion perdue."""
    from googleapiclient.errors import HttpError

    uploads = list(YouTubeUpload.objects.filter(batch=batch).select_related('clip__video').order_by('position'))
    try:
        youtube = _service()
    except YouTubeNotConnected as exc:
        YouTubeUpload.objects.filter(batch=batch, status='queued').update(status='error', message=str(exc)[:500])
        return {'batch': batch, 'error': str(exc)}
    except Exception as exc:
        log.exception('Client YouTube indisponible')
        YouTubeUpload.objects.filter(batch=batch, status='queued').update(status='error', message=f'Client YouTube indisponible : {exc}'[:500])
        return {'batch': batch, 'error': str(exc)}

    done = 0
    for upload in uploads:
        upload.refresh_from_db(fields=['status'])
        if upload.status != 'queued':
            continue
        _save(upload, status='uploading', progress=0, message='')
        try:
            video_id = _upload_one(youtube, upload)
        except HttpError as exc:
            reason, message = _error_reason(exc)
            stop = STOP_REASONS.get(reason)
            _save(upload, status='error', message=(stop or f'YouTube : {message}')[:500], finished_at=timezone.now())
            if stop:
                YouTubeUpload.objects.filter(batch=batch, status='queued').update(status='error', message=stop[:500])
                break
            continue
        except YouTubeNotConnected as exc:
            _save(upload, status='error', message=str(exc)[:500], finished_at=timezone.now())
            YouTubeUpload.objects.filter(batch=batch, status='queued').update(status='error', message=str(exc)[:500])
            break
        except Exception as exc:
            log.exception('Envoi YouTube échoué (clip %s)', upload.clip_id)
            _save(upload, status='error', message=str(exc)[:500], finished_at=timezone.now())
            continue
        _save(upload, status='done', progress=100, youtube_id=video_id, finished_at=timezone.now())
        Clip.objects.filter(pk=upload.clip_id, deployed_at__isnull=True).update(deployed_at=timezone.now())
        done += 1
    return {'batch': batch, 'done': done}


def upload_dict(upload):
    return {
        'id': upload.id,
        'clip': upload.clip_id,
        'batch': upload.batch,
        'position': upload.position,
        'status': upload.status,
        'progress': upload.progress,
        'message': upload.message,
        'title': upload.title,
        'planned_at': upload.planned_at,
        'publish_at': upload.publish_at,
        'youtube_id': upload.youtube_id,
        'youtube_url': upload.youtube_url,
        'finished_at': upload.finished_at,
    }
