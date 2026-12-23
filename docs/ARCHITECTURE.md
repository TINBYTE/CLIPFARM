# Organisation de ClipFarm

## Les quatre types de médias

| Type | En base | Sur le disque (`backend/media/`) | Page |
|---|---|---|---|
| Vidéo brute | `Video` | `videos/raw/<video_id>/` | Vidéos brutes |
| Story | aucune fiche tant qu'elle n'est pas éditée | `stories/<date>/<compte>/` | Stories |
| Clip | `Clip` + `ClipEdit` (habillage) | `videos/clips/<video_id>/` (découpe), puis `videos/rendered/<dossiers>/<titre>.mp4` | Clips |
| Montage | `Montage` (timeline en JSON) | `montages/<id>/` | Montages |

Une story éditée devient une `Video` (`story_<id>`, dossier STORIES/`<compte>`) avec son clip.
Son fichier dans `raw/` est un lien physique vers la story : il ne prend pas de place en plus.

**Dossiers.** Ils existent en base (`Folder`) et ne contiennent que des vidéos ; un clip suit sa vidéo.
Sur le disque, seul `videos/rendered/` reproduit cette arborescence. Renommer un titre, un dossier ou
déplacer une vidéo déplace donc les rendus, et les montages qui les utilisent sont mis à jour.

Tous les emplacements sont définis dans `backend/apps/videos/storage.py`. Ne pas écrire de chemin ailleurs.

## Backend (`backend/apps/videos/`)

| Emplacement | Rôle |
|---|---|
| `urls/` | routes, par domaine : library, processing, clips, instagram, montages, tools |
| `views/` | vues HTTP, un module par domaine |
| `storage.py`, `rendered_paths.py`, `media_refs.py` | chemins, rangement des rendus, montages qui suivent |
| `folders.py`, `whole_clips.py`, `deletion.py` | dossiers, clip « vidéo entière », suppressions (refusées si un montage utilise le fichier) |
| `tasks.py`, `pipeline_steps.py`, `render_control.py` | tâches Celery, étapes, arrêt des rendus |
| `instagram_sync.py`, `instagram_stories.py`, `story_clips.py` | comptes, stories, stories en clips |
| `montage.py`, `clip_assets.py`, `vocal_*.py` | montage, médias importés, voix seule |
| `transcribe_jobs.py`, `transcript_*.py`, `youtube_*.py` | transcription, YouTube |

Le moteur de rendu est dans `Scripts/MODULE3`, chargé par `tasks.py`.

## Frontend (`frontend/src/`)

| Emplacement | Rôle |
|---|---|
| `lib/navigation.js` | le menu : sections, libellés, entrée active |
| `App.jsx` | les routes et les redirections d'anciennes adresses |
| `pages/` | une page par route |
| `components/<domaine>/` | clips, editor, folders, montage, transcript, videos ; `common` et `layout` partagés |
| `api/` | un client par domaine |
| `lib/useFolders.js` | arborescence des dossiers, commune à Vidéos brutes et Clips |

Menu : Tableau de bord · **Sources** (Comptes, Vidéos brutes, Stories) · **Production** (Clips, Montages) · **Outils** (Transcrire).

## Tests

```powershell
cd backend
..\.venv\Scripts\python.exe manage.py test apps.videos --settings=config.settings.bench
```

Base et dossier média temporaires : les données de travail ne sont pas touchées.
