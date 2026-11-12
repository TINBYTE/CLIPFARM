# A5 — Architecture actuelle de ClipFarm

- **Branche auditée** : `refonte/audit-perf` (commit `3e6af72`)
- **Méthode** : lecture statique intégrale du code (aucun serveur lancé, aucun traitement vidéo exécuté). Les preuves d'exécution citées proviennent uniquement du journal existant `backend/logs/clipfarm.log`.
- **Convention** : chaque constat porte un identifiant `A5-xx`, des références `fichier:ligne`, une sévérité (Critique / Haute / Moyenne / Basse), un impact, un correctif et un effort (S ≤ ½ j, M ≈ 1–3 j, L > 3 j).
- **Réserve** : les constats marqués « (statique) » sont déduits du code sans avoir été reproduits ; ils sont à confirmer par un test avant correction.

---

## 0. Synthèse

L'application est un pipeline séquentiel simple (6 étapes) enfoui dans **deux fichiers** (`tasks.py` 1 217 lignes, `views.py` 694 lignes) qui mélangent HTTP, orchestration, accès disque, ffmpeg, yt-dlp, Whisper, spaCy et état d'avancement. Les trois problèmes structurants :

1. **Cinq orchestrateurs concurrents du même pipeline**, qui n'enchaînent pas les mêmes étapes, n'utilisent pas la même tâche de téléchargement et n'écrivent pas les mêmes statuts (A5-01).
2. **Aucune notion de « job »** : l'exécution réelle sur la machine cible se fait dans des threads daemon lancés depuis les vues, qui appellent des tâches Celery en mode synchrone (`.apply()`). Pas de file, pas de limite de concurrence, pas de reprise, pas d'annulation réelle (A5-02, A5-09, A5-10).
3. **État dispersé et contradictoire** : le statut d'une vidéo est écrit depuis une cinquantaine de sites, le statut d'un clip est une chaîne libre où `done` signifie tantôt « découpé », tantôt « terminé », et la progression est recalculée à trois endroits (A5-04, A5-06, A5-08).

Conséquences directement visibles dans le code : l'éditeur par lot ne peut appliquer aucun réglage (A5-03, A5-12), une vidéo annulée ne peut plus jamais être retraitée (A5-05), les étapes manuelles « Analyser / Rendre / Metadata » laissent la vidéo bloquée en `processing` (A5-04).

Le cœur algorithmique (construction du filtre ffmpeg, génération ASS, fenêtre glissante spaCy, repli de métadonnées) est en revanche **petit, lisible et extractible sans changement de comportement** (§ 7).

---

## 1. Cartographie de l'architecture réelle

### 1.1 Composants et processus

```mermaid
flowchart LR
  subgraph Navigateur
    UI["React 18 + react-query<br/>pages/*.jsx"]
  end
  subgraph "Vite :5173"
    VITE["dev server<br/>(proxy /api, /media déclaré<br/>mais contourné)"]
  end
  subgraph "Django runserver :8000"
    V["views.py<br/>17 vues DRF + serve_media_range"]
    TH["threads daemon<br/>(5 sites de lancement)"]
    T["tasks.py<br/>8 tâches @shared_task"]
    M3["Scripts/MODULE3/vertical_editor.py<br/>chargé par importlib"]
  end
  subgraph "Optionnel (absent sur la machine)"
    R[("Redis :6379")]
    W["Celery worker -P threads -c 2"]
    B["Celery beat<br/>(aucun planning défini)"]
  end
  PG[("PostgreSQL :5432")]
  FS[("backend/media/videos/<br/>raw · transcripts · clips · rendered")]
  EXT["yt-dlp · ffmpeg · faster-whisper · spaCy"]

  UI -->|"axios http://localhost:8000/api"| V
  UI -.->|"sert le bundle"| VITE
  UI -->|"<video src> /media/…"| V
  V -->|"broker_is_available() == False"| TH
  TH -->|"task.apply() synchrone"| T
  V -.->|"broker_is_available() == True : .delay()"| R
  R -.-> W -.-> T
  T --> M3
  T --> EXT
  T --> PG
  V --> PG
  T --> FS
  V --> FS
```

Points à retenir :

- Le frontend **n'utilise pas le proxy Vite** : `frontend/src/api/client.js:3-5` force `http://localhost:8000/api` en développement, et les médias sont préfixés par la même base (`frontend/src/components/ClipCard.jsx:13`, `frontend/src/pages/VideoDetail.jsx:74`). Le bloc `proxy` de `frontend/vite.config.js:8-17` est donc mort, et CORS (`backend/config/settings/base.py:122`) devient obligatoire.
- Les médias sont servis par une vue Django maison avec support `Range` (`backend/apps/videos/views.py:657-694`), branchée seulement si `DEBUG` (`backend/config/urls.py:12-19`).
- `Scripts/MODULE1` et `Scripts/MODULE2` **ne sont pas utilisés** par le backend : leur logique a été réécrite dans `tasks.py`. Seul `Scripts/MODULE3/vertical_editor.py` est une dépendance d'exécution (`backend/apps/videos/tasks.py:49-86`).

### 1.2 Flux de données de bout en bout (chemin réellement emprunté sans Redis)

```mermaid
sequenceDiagram
  participant UI as React
  participant V as views.py
  participant TH as thread daemon
  participant T as tasks.py (.apply)
  participant DB as PostgreSQL
  participant FS as media/

  UI->>V: POST /api/videos/ {source_url,is_playlist}
  V->>DB: Video(status=pending)
  V->>TH: Thread(launch_download)  (views.py:55-58)
  TH->>T: download_video_or_playlist_task.apply
  T->>FS: raw/<yt_id>/<titre>_<id>.<ext> + .vtt + metadata.json
  T->>DB: Video.downloads_path (absolu), status=downloaded
  UI-->>V: GET /progress/ toutes les 1 s (DownloadProgressModal)

  UI->>V: POST /steps/pipeline/ {options}
  V->>DB: status=processing, metadata.current_step
  V->>TH: Thread(run_step)  (views.py:354-384)
  TH->>T: full_pipeline_task.apply  -> branche « inline » (tasks.py:1185-1205)
  T->>T: download_video_task  (RE-télécharge, tasks.py:1187)
  T->>T: transcribe_video_task  (.vtt sinon Whisper)
  T->>DB: Segment × N ; FS: transcripts/<id>/transcript.{txt,json,vtt}
  T->>T: analyze_moments_task (spaCy) -> Moment × top_k
  T->>T: cut_clips_task (ffmpeg-python) -> clips/<id>/clip_<moment>.mp4, Clip(status=done)
  T->>T: schedule_render_and_metadata -> pour chaque clip
  T->>T: render_vertical_task (MODULE3) -> rendered/<id>/rendered_<clip>.mp4, SUPPRIME le clip source
  T->>T: generate_metadata_task -> ai_title/description/hashtags, Clip(status=done)
  UI-->>V: GET /status/ toutes les 3 s (VideoDetail)
  UI->>V: GET /clips/<id>/download/ (export = simple FileResponse)
```

L'étape « Export » du pipeline cible n'existe pas en tant que telle : c'est `ClipDownloadView` (`views.py:429-437`) qui renvoie le fichier rendu.

### 1.3 Modèle de données réel

```mermaid
erDiagram
  Video ||--o{ Segment : segments
  Video ||--o{ Moment : moments
  Video ||--o{ Clip : clips
  Moment ||--o{ Clip : "clips (SET_NULL)"
  Clip ||--o| ClipEdit : edit
```

#### Video (`backend/apps/videos/models.py:6-36`)

| Champ | Ce qu'il porte réellement | Écrit par | Remarque |
|---|---|---|---|
| `id` (UUID) | clé primaire | création | utilisée dans les URL |
| `source_url` | URL saisie | `VideoListCreateView` | seule donnée fournie par l'utilisateur |
| `title` | titre yt-dlp, ou `"Playlist: …"` | `tasks.py:253`, `:390` | |
| `video_id` | identifiant plateforme ; **sert de nom de dossier** | `tasks.py:252`, `:389` | deux `Video` de même URL partagent les mêmes dossiers (A5-12) |
| `platform` | **jamais écrit** | — | exposé (`serializers.py:16`), affiché « Inconnu » (`Dashboard.jsx:171`) |
| `language` | **jamais écrit par le backend** | — | pourtant lu pour choisir le modèle spaCy (`tasks.py:712-713`) et la langue des métadonnées (`:1078`) → toujours `en_core_web_sm` (A5-25) |
| `status` | voir machine à états § 1.5 | ~50 sites | |
| `metadata` (JSON) | fourre-tout, voir § 1.4 | partout | |
| `downloads_path` | **chemin absolu Windows** du dossier `raw/<id>` | `tasks.py:254`, `:391` | sert aussi de drapeau « téléchargé » (`views.py:113`, `:249`, `:491`) |
| `is_playlist`, `playlist_size`, `downloaded_count` | suivi du téléchargement de playlist | `tasks.py:286-306`, `:345`, `:382` | seule la 1re vidéo de la playlist devient exploitable (`tasks.py:386-391`) |
| `progress_percentage` | % de téléchargement **puis** % de pipeline (réutilisé) | `tasks.py:338-394`, `views.py:94`, `tasks.py:1153`, `:1200` | sémantique double (A5-08) |
| `celery_task_id` | id de la tâche de téléchargement | `tasks.py:284`, vidé `:316`, `:395`, `views.py:474` | jamais utilisé pour révoquer quoi que ce soit |
| `cancel_requested` | drapeau d'annulation coopérative | `views.py:107` (True), `views.py:51` (False, à la création seulement) | jamais remis à `False` ensuite (A5-05) |

#### Segment (`models.py:39-52`)
`start`, `end`, `text` : une ligne par cue VTT ou segment Whisper (`tasks.py:511-514`, recréés un par un, sans `bulk_create`). `language` n'est jamais renseigné. Les mêmes données existent en triple sur disque (`transcript.txt/json/vtt`, `tasks.py:517-530`) ; le rendu relit le `.vtt` du disque (`tasks.py:595-600`) et non la table.

#### Moment (`models.py:55-67`)
`rank` = ordre **chronologique** (et non le classement par score : `tasks.py:760`), `score` = `entités + 0,5 × groupes nominaux` (`tasks.py:739`), `start_time`/`end_time`, `transcript_excerpt` (300 car.). `summary` n'est jamais écrit. Recréés en totalité à chaque analyse (`tasks.py:758-768`) : les `Clip` existants perdent leur `moment` (`SET_NULL`), donc leurs sous-titres et leur texte source.

#### Clip (`models.py:70-84`)

| Champ | Ce qu'il porte réellement |
|---|---|
| `file_path` | chemin absolu ; **d'abord** le clip horizontal (`tasks.py:839`), **puis écrasé** par le rendu vertical (`tasks.py:1025`), le fichier source étant supprimé (`tasks.py:1032-1033`) |
| `status` | chaîne libre sans `choices` (`models.py:75`), voir § 1.6 |
| `metadata` (JSON) | voir § 1.4 |
| `rendered_at` | date du rendu (`tasks.py:942`, `:1027`) |
| `ai_title`, `ai_description`, `ai_hashtags` | métadonnées (en pratique générées par le repli local, voir A5-22) ; `ai_title` sert de drapeau « metadata faites » (`views.py:125`, `VideoDetail.jsx:184`) |

#### ClipEdit (`models.py:87-175`)

24 champs de réglage + 3 champs d'état. Usage réel par le moteur de rendu :

| Groupe | Champs | Réellement pris en compte au rendu ? |
|---|---|---|
| Sous-titres | `captions_style`, `captions_font_size`, `captions_color`, `captions_bg_color`, `captions_position_v` | oui en théorie (`tasks.py:610-623`, `vertical_editor.py:92-112`), mais le chemin lève `NameError` (A5-03) |
| Sous-titres | `captions_enabled` | **non** : jamais lu ; les sous-titres sont incrustés même désactivés |
| Titre | `title_enabled`, `title_text`, `title_position_y` | oui (`vertical_editor.py:46-48`, `:123-128`) |
| Titre | `title_font_size`, `title_color`, `title_bg_color` | **non** (taille 52, blanc, fond noir codés en dur : `vertical_editor.py:126`) |
| Logo | `logo_enabled`, `logo_path`, `logo_position`, `logo_size`, `logo_opacity` | **non** : aucun code de rendu |
| Musique | `music_enabled`, `music_volume` | oui (`tasks.py:905-907`) mais `music_path` n'est settable par aucun champ déclaré de l'API (`serializers.py:214-221`) |
| Musique | `music_fade_in`, `music_fade_out` | **non** |
| Vitesse | `speed_enabled`, `speed_factor` | oui (`tasks.py:903-904`) |
| Miroir | `mirror_enabled`, `mirror_direction` | oui (`vertical_editor.py:71-75`) |
| État | `render_status`, `rendered_file`, `rendered_at` | **jamais écrits** (aucune occurrence hors `models.py`/`serializers.py`) |

### 1.4 Le JSON `metadata` : inventaire exhaustif des clés

#### `Video.metadata`

| Clé | Écrite par | Lue par | Nature |
|---|---|---|---|
| *(tout le dictionnaire `info` de yt-dlp : `formats`, `thumbnails`, `subtitles`, …)* | `download_video_task` **remplace** tout le JSON : `tasks.py:255` | personne côté backend ; renvoyé tel quel au frontend (`serializers.py:17`) | donnée source |
| `subtitle_download_error` | `tasks.py:245` (dans `info`) ; `tasks.py:366` (uniquement dans `metadata.json` sur disque) | — | erreur |
| `current_step` | `views.py:90`, `:104` ; `tasks.py:196`, `:1155`, `:1202` | `views.py:245`, `:271`, `:475` | état d'exécution |
| `current_message` | `views.py:92`, `:105` ; `tasks.py:197`, `:1156`, `:1203` | `views.py:265` | état d'exécution |
| `current_progress` | `views.py:95` | `views.py:246` | état d'exécution (doublon de `progress_percentage`) |
| `pipeline_task_id` | `views.py:192`, `:350` (mode broker uniquement) | `views.py:268` | identifiant Celery |
| `pipeline_exception` | `views.py:233` ; aussi `views.py:381` quand `step == 'pipeline'` | `views.py:282` | erreur |
| `download_exception` | `tasks.py:267`, `:408` ; aussi `views.py:381` | `views.py:282` | erreur |
| `transcribe_exception` | `tasks.py:545` ; aussi `views.py:381` | `views.py:282` | erreur |
| `transcribe_error` | `tasks.py:437`, `:446` | **personne** | erreur muette |
| `analyze_error` | `tasks.py:706`, `:724` | `views.py:282` | erreur |
| `analyze_exception`, `cut_exception`, `render_exception`, `metadata_exception` | `views.py:381` (clé dynamique `f'{step}_exception'`) | **personne** | erreur muette |
| `cut_error` | `tasks.py:795`, `:803`, `:814` | `views.py:282` | erreur |
| `clip_generation_error` | `views.py:518` | `views.py:282` | erreur |
| `transcript_path` | `tasks.py:533` (chemin absolu du **dossier**) | `tasks.py:598`, `:1063` ; `views.py:315-316` | chemin de stockage |
| `analyzed` | `tasks.py:771` | personne | drapeau mort |
| `clips_created`, `clips_requested`, `clip_duration_seconds`, `clip_speed` | `tasks.py:858-861` | personne | paramètres du dernier découpage |

Conséquences : (a) `tasks.py:255` efface `current_step`, `pipeline_task_id` et toutes les erreurs précédentes, **mais seulement** quand le téléchargement passe par `download_video_task` ; via `download_video_or_playlist_task` le JSON n'est pas touché → le contenu de `Video.metadata` dépend du chemin d'exécution ; (b) aucune clé d'erreur n'est jamais effacée après un succès : `VideoStatusView` renvoie indéfiniment la première trouvée (`views.py:282-285`).

#### `Clip.metadata`

| Clé | Écrite par | Lue par |
|---|---|---|
| `duration`, `score`, `start_offset`, `source_start`, `source_end` | `tasks.py:842-848` (**remplace** le dict) | `duration` : `ClipCard.jsx:17` ; les autres : personne |
| `error` | `tasks.py:854` (remplace le dict) | personne |
| `origin_clip` | `views.py:600` | personne |
| `clip_edit` (copie complète des réglages + `caption_text`, `fontfile`, `captions_file`) | `tasks.py:910` | personne |
| `caption_text` | jamais écrite au niveau racine | `tasks.py:896` |
| `render_error` | `tasks.py:921`, `:929` | personne |
| `render_exception` | `tasks.py:1044` | personne |
| `ai_task_id` | `views.py:417` | personne |
| `ai_error` | `tasks.py:1073` | personne |
| `ai_fallback` (`'local'` / `'exception'`), `ai_exception` | `tasks.py:1089`, `:1130-1131` | personne |

Aucune erreur de clip n'est exposée par une API dédiée ; elle n'est visible que parce que `ClipSerializer` renvoie `metadata` en bloc (`serializers.py:76`) et que personne ne l'affiche.

### 1.5 Machine à états réelle de `Video.status`

Valeurs déclarées : `pending, downloading, downloaded, processing, done, error, cancelled` (`models.py:7-15`).

```mermaid
stateDiagram-v2
  [*] --> pending : POST /videos/ (views.py:49)
  pending --> downloading : tasks.py:211 / 285
  downloading --> downloaded : tasks.py:256 / 393
  downloading --> error : tasks.py:265 / 406
  downloading --> cancelled : tasks.py:315
  downloaded --> processing : toute vue de déclenchement (views.py:188, 343, 496, 522)
  processing --> downloading : étape download relancée (tasks.py:211/285)
  processing --> downloaded : FIN de transcription (tasks.py:534)
  processing --> done : FIN de découpe, avant tout rendu (tasks.py:862)
  processing --> done : fin de pipeline (tasks.py:1152, 1199 ; views.py:229, 366, 514)
  processing --> error : tasks.py:435, 444, 543, 704 ; views.py:234, 379, 516
  processing --> cancelled : tasks.py:193 ; views.py:106
  processing --> processing : analyze / render / metadata seuls (aucune sortie)
  done --> processing : relance
  error --> processing : relance
  cancelled --> processing : relance (puis retour immédiat à cancelled, A5-05)
```

Qui écrit quoi :

| Écrivain | Sites | Statuts écrits |
|---|---|---|
| Tâches de téléchargement | `tasks.py:211, 256, 265, 285, 315, 339, 393, 406` | `downloading`, `downloaded`, `error`, `cancelled` |
| `transcribe_video_task` | `tasks.py:430, 435, 444, 534, 543` | `processing`, `error`, **`downloaded`** en fin |
| `analyze_moments_task` | `tasks.py:693, 704` | `processing`, `error` ; **rien en fin** |
| `cut_clips_task` | `tasks.py:789, 862` | `processing`, **`done`** en fin |
| `schedule_render_and_metadata` / `full_pipeline_task` | `tasks.py:1152, 1181, 1199` | `processing`, `done` |
| `check_cancel_requested` | `tasks.py:193` | `cancelled` |
| Vues | `views.py:49, 97, 106, 234, 379, 516` (+ 13 appels à `_set_video_runtime_state`) | tous |

Incohérences (détaillées en A5-04) : régression `processing → downloaded` au milieu d'un pipeline ; `done` posé avant le rendu ; aucune transition de sortie pour trois étapes ; retours `{'error': …}` qui ne changent pas le statut (`tasks.py:723-726`, `:793-816`).

### 1.6 Machine à états réelle de `Clip.status`

Champ libre, défaut `pending` (jamais observé, la création force `processing`).

```mermaid
stateDiagram-v2
  [*] --> processing : cut (tasks.py:822) / duplication par lot (views.py:595)
  processing --> done : découpe réussie (tasks.py:840)
  processing --> error : découpe échouée (tasks.py:853)
  done --> rendering : tasks.py:915
  processing --> rendering : clip dupliqué (tasks.py:915)
  rendering --> rendered : tasks.py:940, 1026
  rendering --> error : tasks.py:919, 927, 1042
  rendered --> meta_generating : tasks.py:1056
  done --> meta_generating : régénération (tasks.py:1056)
  meta_generating --> done : tasks.py:1087, 1118, 1128
  meta_generating --> meta_generating : pas de transcript (tasks.py:1071-1075, retour sans changer le statut)
```

`done` a **deux sens** : « découpé, pas encore rendu » et « rendu + métadonnées ». `rendered` est transitoire (écrasé par `done` dès la génération des métadonnées). Tous les lecteurs traitent pourtant `rendered` et `done` comme équivalents à « prêt » : `views.py:123`, `:277`, `:444`, `VideoDetail.jsx:183`, `BatchClipEditor.jsx:154`. Voir A5-06.

---

## 2. Couplage

### A5-01 — Cinq orchestrations divergentes du même pipeline — **Critique**

**Où** : `views.py:181-238` (`VideoPipelineView`), `views.py:335-385` (`VideoStepActionView`), `views.py:481-523` (`VideoGenerateClipsView`), `tasks.py:1173-1217` (`full_pipeline_task`, lui-même en deux branches), `tasks.py:1136-1170` (`schedule_render_and_metadata`, deux branches).

| | `VideoPipelineView` (thread) | `VideoStepActionView` step=`pipeline` | `VideoGenerateClipsView` | `full_pipeline_task` inline | `full_pipeline_task` chaîne Celery |
|---|---|---|---|---|---|
| Appelé par le frontend | **non** (`triggerPipeline` défini `api/videos.js:19`, jamais importé) | oui, bouton « Lancer tout » (`VideoDetail.jsx:276`) | oui, page Clips (`Clips.jsx:102`) | via la colonne 2 sans Redis | via colonnes 1–2 avec Redis |
| Étapes sautées si déjà faites | oui, calcul unique en amont (`views.py:111-128`, `:198`) | non | transcription + analyse sautées si des `Moment` existent (`views.py:497`) | non | non |
| Tâche de téléchargement | `download_video_or_playlist_task` (`views.py:134`) | `download_video_task` (`tasks.py:1187`) | aucune (exige `downloads_path`, `views.py:491`) | `download_video_task` — **re-télécharge toujours** | idem |
| Modèle Whisper par défaut | `small` (`views.py:136`) | `small` (`tasks.py:1188`) | `small` codé en dur (`views.py:498`) | `small` | `small` |
| `top_k` de l'analyse | `options.top_k` | `options.top_k` | **`clip_count`** (`views.py:501`) | `options.top_k` | `options.top_k` |
| Rendu + métadonnées | **jamais exécutés en partant de zéro** : `render`/`metadata` ne sont ajoutés que si des clips existent au moment du calcul (`views.py:122-126`) | via `schedule_render_and_metadata` inline, alterné clip par clip | boucle propre, alternée, `music_path=None` forcé (`views.py:510-512`) | `schedule_render_and_metadata` | `group(chain(render, metadata))` en parallèle, non attendu |
| Vérification d'annulation | après chaque étape (`views.py:216`) | une fois à la fin (`views.py:358`) | **aucune** | avant chaque étape (`tasks.py:1194`) | uniquement à l'intérieur des tâches |
| Arrêt sur erreur | si `video.status == 'error'` (`views.py:226`) | non | exception seulement | si le résultat est un `dict` avec `error` (`tasks.py:1197`) — une exception n'est pas un dict, le pipeline continue | sémantique Celery |
| Progression écrite | `max(STEP_PROGRESS, base)` puis `i/n` (`views.py:205-222`) | 5 → 100 (`views.py:342`, `:365`) | 20/35/55/75/85/100 codés en dur | aucune avant 100 (`tasks.py:1200`) | aucune |
| Statut final | `done` | `done` posé deux fois (tâche puis vue) | `done` | `done` | **jamais posé par le pipeline** : `full_pipeline_task` rend la main immédiatement (`tasks.py:1216-1217`), `cut` pose `done` avant le rendu |
| Clé d'erreur | `pipeline_exception` | `pipeline_exception` | `clip_generation_error` | — | — |

Autres divergences : `VideoGenerateClipsView` écrit l'état **après** avoir lancé le thread, sur le même objet Python partagé (`views.py:521-522`) → course entre `step='cut', 20 %` et `step='transcribe', 35 %`. `VideoPipelineView` et `VideoStepActionView` valident différemment les options (sérialiseur `views.py:184` contre lecture brute `views.py:338`).

**Impact** : chaque correction doit être faite cinq fois ; les trois boutons de l'interface (« Lancer tout », étapes manuelles, « Générer les clips ») produisent des résultats différents pour les mêmes paramètres ; un orchestrateur mort (`VideoPipelineView`) contient un bug bloquant jamais vu parce que jamais appelé.

**Correctif** : un seul module `pipeline.py` exposant `plan(video, options) -> [étapes]` et `run(video, étapes, options, rapporteur)` ; les vues ne font plus que créer une demande d'exécution. Supprimer `VideoPipelineView` et fusionner `VideoGenerateClipsView` dans l'orchestrateur (c'est un pipeline « à partir de transcribe »). **Effort : M.**

### A5-02 — Double système d'exécution Celery / threads — **Haute**

**Où** : `tasks.py:107-127` (`broker_is_available`, ping Redis avec délai de 1 s), aiguillages `views.py:190`, `:347`, `:415`, `tasks.py:1143`, `:1185` ; lancements de threads `views.py:58`, `:237`, `:384`, `:424`, `:521`.

- Chaque fonction d'orchestration a deux corps (broker / pas broker) : le chemin réellement utilisé sur la machine (threads) et le chemin décrit par le README (Celery) ne partagent ni le suivi, ni la gestion d'erreur, ni le statut final (tableau A5-01, deux dernières colonnes).
- Les aiguillages ne sont pas cohérents entre eux : `VideoListCreateView` lance **toujours** un thread (`views.py:55-58`) ; `VideoStepActionView` n'utilise Celery que pour `pipeline` (`views.py:347`) et un thread pour les étapes unitaires même si Redis tourne ; `ClipEditBatchUpdateView` appelle **toujours** `apply_async` sans tester le broker (`views.py:614-617`).
- Conséquence de ce dernier point sans Redis (statique) : la publication échoue, l'exception est avalée (`views.py:622-623`), mais le `Clip` dupliqué a déjà été créé en `processing` (`views.py:592-601`) → clips fantômes éternellement « en traitement ».
- Sans Redis, `broker_is_available()` coûte jusqu'à 1 s de délai de connexion à chaque déclenchement, et il est rappelé à l'intérieur des tâches (`tasks.py:1143`, `:1185`).
- `VideoStatusView` interroge `AsyncResult` dès qu'un `pipeline_task_id` traîne dans `metadata` (`views.py:268-275`) : après un passage par le mode broker, l'endpoint de statut dépend de Redis même si le reste tourne en threads.

**Impact** : deux comportements à tester pour chaque fonctionnalité, dont un seul est exercé ; bugs spécifiques à un mode.

**Correctif** : choisir **un** mécanisme (voir § 5) et supprimer l'autre. À court terme, encapsuler l'aiguillage dans une seule fonction `submit(job)` au lieu de cinq `if broker_is_available()`. **Effort : M.**

### A5-03 — Dépendance du backend à `Scripts/MODULE3` par manipulation de `sys.modules` — **Critique**

**Où** : `tasks.py:49-86`.

1. **Mécanisme fragile** : `sys.modules['config']` — qui est le paquet Django `backend/config` — est remplacé temporairement par `Scripts/MODULE3/config.py` pendant l'import (`tasks.py:67-78`). L'import a lieu au chargement de `tasks.py`, lui-même importé par `views.py:24` au démarrage ; tout import concurrent de `config.*` dans cette fenêtre reçoit le mauvais module. Le chemin est calculé par quatre `.parent` (`tasks.py:49`) : le backend ne peut pas être déplacé ni empaqueté sans le dossier `Scripts/`.
2. **Effet de bord à l'import** : `Scripts/MODULE3/config.py:11-12` crée `outputs/` et `logs/` dans `Scripts/MODULE3` à chaque démarrage de Django.
3. **Contrat rompu (statique)** : `vertical_editor.py:91` appelle `_escape_filter_path` et `vertical_editor.py:107-108` appelle `_ass_color`, **qui ne sont définis ni importés dans ce fichier** ; ces fonctions n'existent que dans `tasks.py:572-592`. Dès que `edit_settings['captions_file']` est renseigné (`tasks.py:899-901`), `build_filter_complex` lève `NameError`. Tout rendu avec `ClipEdit` et sous-titres échoue donc, puis est retenté (A5-10).
4. **Repli intégré également cassé (statique)** : si MODULE3 est absent, le code de secours construit `…setsar=1[v0]` puis ajoute encore `[v0]` (`tasks.py:968-982`), et accroche `hflip`/`vflip` après l'étiquette de sortie (`tasks.py:976-980`) → graphe de filtres invalide.
5. **Binaire ffmpeg incohérent** : `tasks.py:130-147` sait retrouver ffmpeg (variable d'environnement, PATH, `imageio-ffmpeg`), mais MODULE3 appelle `"ffmpeg"` en dur (`vertical_editor.py:172`). La découpe peut donc fonctionner et le rendu échouer sur la même machine.
6. **Deux copies de la même logique** : couleurs ASS, tailles de police et alignement sont calculés dans `tasks.py:610-623` **et** `vertical_editor.py:92-112` ; l'échappement `drawtext` existe dans `tasks.py:580-588` (inutilisé) et `vertical_editor.py:53-61`.

**Impact** : la fonctionnalité d'édition (sous-titres, titre, miroir) ne peut pas fonctionner ; l'erreur n'apparaît qu'à l'exécution, clip par clip.

**Correctif** : déplacer `build_filter_complex` et `render_vertical_clip` dans `backend/apps/videos/` (module `rendering.py`), y regrouper `_ass_color`, `_escape_filter_path`, `_format_ass_timestamp`, `_build_clip_ass_captions`, supprimer le chargement `importlib` et le repli dupliqué. Tester `build_filter_complex` par des tests unitaires purs (chaîne en entrée/sortie, aucun ffmpeg nécessaire). **Effort : S–M.**

### A5-16 — Logique métier dans les pages React — **Moyenne**

| Constat | Référence |
|---|---|
| Correspondance étape → indice de la frise, avec `render` et `metadata` fusionnés et `pipeline` = 0 | `VideoDetail.jsx:33-41` |
| État « prêt » de chaque étape **recalculé côté client** à partir de compteurs, avec une règle différente de celle du backend (`some` côté client, `any(not …)` côté serveur) | `VideoDetail.jsx:177-188` contre `views.py:111-128` |
| Étape courante déduite des compteurs si le serveur ne la fournit pas (troisième inférence après `views.py:248-259`) | `VideoDetail.jsx:166-175` |
| Sondage du statut conditionné à `video.status === 'processing'`, alors que la requête `video` n'est jamais rafraîchie périodiquement : le sondage ne s'arrête plus une fois lancé, et ne démarre pas pendant `downloading` | `VideoDetail.jsx:69-72`, `:98-102` |
| Reconstruction d'URL à partir de chemins Windows absolus par recherche de la sous-chaîne `media` | `VideoDetail.jsx:76-96` (y compris `video.file_path`, champ inexistant) |
| Trois mécanismes de sondage : `refetchInterval` de react-query, `setInterval` 1 s, `setInterval` non nettoyé au démontage | `Videos.jsx:33`, `Clips.jsx:52`, `:65` ; `DownloadProgressModal.jsx:35` ; `BatchClipEditor.jsx:149` |
| Appels HTTP hors de la couche `api/` | `Clips.jsx:20-28` (redéfinit `fetchVideos`/`fetchVideoClips`), `Dashboard.jsx:21-24`, `BatchClipEditor.jsx:52-53`, `:139`, `:151` |
| Paramètres par défaut du pipeline portés par le composant | `VideoDetail.jsx:59-67`, `Clips.jsx:43-45` |
| Aperçu des sous-titres/titre réimplémenté en CSS, sans lien avec le filtre ffmpeg (positions, découpage en morceaux de 28 caractères) | `LivePreview.jsx:4-31`, `:129`, `:196-222` |
| Fonctions d'API mortes ou pointant vers une route inexistante | `api/clips.js:3` (`/videos/clips/?page=` n'existe pas dans `urls.py`), `api/clips.js:4-5`, `api/videos.js:19` |
| Fichier dupliqué `BatchClipEditor.tsx` sans chaîne TypeScript (`package.json` ne contient ni `typescript` ni `tsconfig`) ; seul le `.jsx` est résolu par `App.jsx:9` | `frontend/src/pages/BatchClipEditor.tsx` |

**Impact** : l'interface peut afficher un état différent de celui du serveur ; charge de sondage inutile (la liste des vidéos, avec tout le JSON yt-dlp, est rechargée toutes les 5 s sur deux pages — voir A5-07).

**Correctif** : faire renvoyer par `/status/` un objet complet (`steps: [{key, state, summary}]`, `progress`, `message`, `error`, `is_running`) et réduire le frontend à l'affichage ; un hook `useVideoStatus(id)` unique pour le sondage ; tous les appels dans `api/`. **Effort : M.**

### A5-17 — Constantes de statut, d'étapes et de réglages dupliquées — **Moyenne**

| Concept | Définitions |
|---|---|
| Statuts vidéo | `models.py:7-15` ; `StatusBadge.jsx:12-85` (contient `transcribing`, `analyzing` que le backend n'émet jamais) ; `DownloadProgressModal.jsx:73-87` ; listes littérales `['processing','downloading']` dans `views.py:445`, `:471`, `VideoDetail.jsx:217` |
| Statuts clip | aucune définition backend ; `['rendered','done']` répété dans `views.py:123`, `:277`, `:444`, `VideoDetail.jsx:183`, `BatchClipEditor.jsx:154` |
| Étapes | `STEP_PROGRESS` / `STEP_MESSAGES` (`views.py:66-84`) ; chaîne `if step ==` (`views.py:131-165`) ; `STEP_INDEX` (`VideoDetail.jsx:33-41`) ; libellés (`VideoDetail.jsx:165`) ; `stepLabels`/`stepHints`/`stepIcons` (`VideoStepPanel.jsx:13-41`) ; numérotation « Step n/5 » dans les logs (`tasks.py:210…1041`) alors qu'il y a 6 étapes |
| Réglages d'édition | défauts du modèle (`models.py:93-128`) ; `defaultSettings` (`BatchClipEditor.jsx:8-30`) ; `ClipEdit.to_dict` (`models.py:145-175`) ; `ClipEditSerializer.get_settings` (`serializers.py:179-205`) ; deux listes `fields` (`serializers.py:161-169`, `:214-221`) |
| Sérialisation clip | `ClipSerializer` et `ClipDetailSerializer` : trois méthodes copiées à l'identique (`serializers.py:78-104` et `:117-143`) |

Anomalies liées (statique) : `ClipEditSerializer` déclare le champ `rendered_file_url` (`serializers.py:168`) qui n'est ni un champ ni un attribut du modèle — c'est une propriété posée sur le sérialiseur (`serializers.py:172-177`) → DRF devrait lever `ImproperlyConfigured` sur `GET /clips/<id>/edit/` ; l'endpoint n'est appelé par aucun écran. `ClipEditUpdateSerializer.update` applique n'importe quelle clé de `settings` par `setattr` (`serializers.py:229-231`), ce qui contourne la liste `fields` (`music_path`, `logo_path`, `render_status`, `clip_id` deviennent modifiables).

**Correctif** : `TextChoices` pour `Video.status`, `Clip.status` et les étapes ; un endpoint ou un fichier généré exposant ces énumérations et les défauts d'édition au frontend ; une seule représentation `settings` du `ClipEdit`. **Effort : S–M.**

---

## 3. Responsabilités mal placées et frontières manquantes

### A5-04 — Machine à états `Video.status` incohérente — **Critique**

- **Blocage en `processing` (statique)** : `analyze_moments_task` pose `processing` (`tasks.py:693`) et ne pose rien en fin (`tasks.py:770-776`). `render_vertical_task` et `generate_metadata_task` ne touchent pas la vidéo. Lancées seules via `VideoStepActionView`, ces trois étapes se terminent par `status_value=video.status` (`views.py:374`), c'est-à-dire `processing`. L'interface considère alors le traitement comme en cours (`VideoDetail.jsx:217`), désactive tous les boutons (`:277`, `:404`) et ne propose plus que « Arrêter »… qui déclenche A5-05.
- **Retours d'erreur sans transition** : « no segments found » (`tasks.py:723-726`), « no downloads_path », « no media file found », « no moments found » (`tasks.py:793-816`) renvoient un dict sans changer le statut → même blocage.
- **Régression en cours de pipeline** : la transcription repasse la vidéo à `downloaded` (`tasks.py:534`) ; entre deux étapes d'un pipeline, le tableau de bord (`views.py:445`) et le sondage du frontend (`VideoDetail.jsx:101`) voient une vidéo au repos.
- **`done` prématuré** : la découpe pose `done` (`tasks.py:862`) avant le rendu ; de plus `VideoStatusView` déclare « Pipeline terminé, 100 % » dès que tous les clips sont `rendered` ou `done` (`views.py:276-280`), ce qui est vrai immédiatement après la découpe (`tasks.py:840`).
- **Écritures concurrentes sans verrou** : 36 appels `save()` sans `update_fields` dans `tasks.py` (contre 7 avec), sur des instances chargées en début de tâche ; les vues écrivent en parallèle sur la même ligne (`views.py:98`, `:108`). Un `save()` complet réécrit `status`, `metadata` et `cancel_requested` avec des valeurs périmées.

**Impact** : interface bloquée, progression fausse, annulations perdues ; chaque nouvelle étape ajoute des transitions implicites.

**Correctif** : séparer **état du contenu** (ce qui existe : source, transcript, moments, clips — dérivable) et **état d'exécution** (porté par un `Job`, A5-09). Une seule fonction de transition, appelée par l'orchestrateur ; les tâches ne touchent plus à `Video.status`. **Effort : M.**

### A5-05 — Annulation : drapeau jamais réarmé, aucune interruption réelle — **Haute**

- `cancel_requested` passe à `True` dans `views.py:107` et n'est remis à `False` qu'à la **création** de la vidéo (`views.py:51`). Aucune vue de relance ne le réarme (`_set_video_runtime_state`, `views.py:87-98`, ne le touche pas). Toute étape relancée sur une vidéo annulée s'arrête à son premier contrôle (`tasks.py:192`, `:314`, `:456`, `:732`, `:820`, `:1194`) et repasse en `cancelled` (statique).
- L'annulation n'est testée qu'entre deux unités de travail : jamais pendant un appel ffmpeg, jamais pendant le rendu (`render_vertical_task` ne contient aucun contrôle), et le sous-processus n'est pas tué.
- `celery_task_id` est effacé (`views.py:474`) sans `revoke` ; en mode thread il n'y a de toute façon rien à révoquer.
- Supprimer une vidéo en cours de traitement ne stoppe pas le thread : le journal montre une transcription échouant sur « Video matching query does not exist » puis retentée (`backend/logs/clipfarm.log:154-155`, `:168`).

**Correctif** : porter l'annulation sur le `Job` (pas sur la vidéo), la réarmer à chaque nouveau job, et faire passer tous les sous-processus par un lanceur unique capable de `terminate()` (A5-11). **Effort : S** (réarmement) **/ M** (interruption réelle).

### A5-06 — `Clip.status` : chaîne libre, `done` ambigu — **Haute**

`models.py:75` n'a pas de `choices`. Sept valeurs sont écrites (§ 1.6). Comme `done` désigne aussi un clip seulement découpé :

- `_get_pipeline_steps` juge qu'un clip `done` n'a pas besoin de rendu (`views.py:123`) ;
- `DashboardView` compte les clips à peine découpés comme « prêts » (`views.py:444`) ;
- l'éditeur par lot considère le rendu terminé dès que le clip est `done` (`BatchClipEditor.jsx:154`) ;
- un clip sans transcript reste indéfiniment `meta_generating` (`tasks.py:1056`, `:1071-1075`).

**Correctif** : `TextChoices` avec `cut`, `rendering`, `rendered`, `ready`, `error` ; ou mieux, deux fichiers distincts (`source_file`, `rendered_file`) et des dates (`rendered_at`, `metadata_at`) dont le statut se déduit. Migration de données triviale (`done` + fichier dans `rendered/` → `ready`). **Effort : S–M.**

### A5-07 — `metadata` JSON fourre-tout — **Haute**

Inventaire en § 1.4. Problèmes : quatre natures de données mélangées (source yt-dlp, état d'exécution, erreurs, chemins) ; écrasement total par `tasks.py:255` ; treize clés d'erreur dont six jamais lues ; erreurs jamais purgées (`views.py:282-285`) ; le dictionnaire yt-dlp complet (le `metadata.json` versionné fait 9 603 lignes) est stocké en base **et** renvoyé par `VideoSerializer` (`serializers.py:17`) dans la liste paginée par 20 que deux pages rechargent toutes les 5 s (`Videos.jsx:33`, `Clips.jsx:52`).

**Impact** : réponses volumineuses à chaque sondage ; état d'exécution perdu ou périmé selon le chemin ; impossible de savoir ce qu'une clé contient sans lire tout le code.

**Correctif** : colonnes typées pour ce qui est lu (`transcript_dir`, `last_error`, `duration`…), `source_info` séparé et exclu des sérialiseurs de liste, état d'exécution et erreurs déplacés sur `Job`. **Effort : M.**

### A5-08 — Progression non modélisée — **Moyenne**

Trois porteurs (`progress_percentage`, `metadata.current_progress`, constantes `STEP_PROGRESS` `views.py:66-74`), deux endpoints (`/status/` `views.py:241-286`, `/progress/` `views.py:450-463`), trois inférences (`views.py:248-259`, `views.py:276-280`, `VideoDetail.jsx:166-175`). `progress_percentage` désigne successivement le téléchargement (`tasks.py:338`) puis le pipeline (`views.py:94`). La formule de `VideoStepActionView` (`views.py:373` : `STEP_PROGRESS + 20`) est arbitraire. Aucune progression réelle n'est remontée pendant Whisper, spaCy ou ffmpeg — les étapes les plus longues sur un i5-1035G1 : le journal montre des rendus de 39 à 71 s par clip (`backend/logs/clipfarm.log`, entrées du 2026-05-11 11:09 à 11:13) sans aucun avancement intermédiaire. Le hook yt-dlp écrit en base à chaque bloc reçu (`tasks.py:330-347`).

**Correctif** : `Job.progress = {step, step_index, step_count, fraction, message}` alimenté par un « rapporteur » passé aux étapes (ffmpeg `-progress pipe:1`, segments Whisper rapportés à la durée), avec écriture en base limitée (par ex. une fois par seconde). **Effort : M.**

### A5-09 — Ni file de jobs ni modèle `Job` — **Critique**

- Cinq sites créent des threads daemon (`views.py:58`, `:237`, `:384`, `:424`, `:521`), sans registre, sans limite de concurrence et sans garde-fou serveur contre le double lancement (la seule protection est le bouton désactivé côté client, `VideoDetail.jsx:277`). Deux clics ou deux vidéos lancent autant de Whisper/ffmpeg simultanés sur 4 cœurs.
- Les threads vivent dans le processus `runserver` : un rechargement automatique (toute sauvegarde de fichier Python en développement) ou une fermeture de fenêtre tue le travail en cours. La vidéo reste `processing` sans qu'aucun mécanisme ne le détecte ni ne permette la reprise.
- Rien ne trace qui a lancé quoi, avec quelles options, quand, pendant combien de temps, ni le résultat : l'historique se limite à la dernière valeur de `metadata.current_*`.
- Le journal montre une tâche de découpe « réussie en 57 045 s » (`backend/logs/clipfarm.log`, 2026-05-11 11:09:08) : sans horodatage par étape ni battement de cœur, impossible de distinguer un traitement lent d'une machine en veille.

**Correctif** : table `Job(id, video, kind, options, state[queued|running|succeeded|failed|cancelled], step, progress, error_code, error_detail, created/started/finished_at, heartbeat_at)` + un exécuteur unique (concurrence 1 pour les étapes CPU) ; au démarrage, les jobs `running` sans battement sont marqués `failed/interrupted`. Voir § 5 pour le choix de l'exécuteur. **Effort : M–L.**

### A5-10 — Retentatives Celery inadaptées au mode synchrone — **Haute**

`self.retry(countdown=60, max_retries=3)` est utilisé dans `tasks.py:551`, `:719`, `:1046`, `:1170`. Exécuté par `.apply()`, le délai n'est pas respecté et la tâche est rejouée immédiatement : le journal montre quatre exécutions du même rendu en 350 ms, chacune annonçant « Retry in 60s » (`backend/logs/clipfarm.log:39-50`). Pour une erreur déterministe (filtre invalide, `NameError` de A5-03), c'est quatre échecs identiques ; pour une transcription Whisper qui échoue tard, c'est jusqu'à quatre transcriptions complètes.

De plus `task.apply(...).result` renvoie l'exception **comme valeur** : `_run_video_step` la retourne sans la lever (`views.py:134-164`), et `full_pipeline_task` ne teste que `isinstance(result, dict)` (`tasks.py:1196-1198`) → l'étape suivante est lancée malgré l'échec.

**Correctif** : supprimer les `retry` des étapes déterministes ; ne retenter que les erreurs réseau (yt-dlp), dans l'orchestrateur, avec une politique explicite ; faire lever des exceptions typées (A5-15). **Effort : S.**

### A5-11 — Pas d'enveloppe ffmpeg unique — **Haute**

Quatre façons d'appeler ffmpeg :

| Site | Méthode | Binaire | Encodage |
|---|---|---|---|
| `tasks.py:832-837` (découpe) | `ffmpeg-python`, `quiet=True` | `resolve_ffmpeg_binary()` | libx264 `preset=fast`, CRF par défaut, ré-encodage complet |
| `vertical_editor.py:172-195` (rendu) | `subprocess.run` | `"ffmpeg"` en dur | valeurs de `MODULE3/config.py:17-20` (`medium`, CRF 20) |
| `tasks.py:1003-1020` (rendu de secours) | `subprocess.run` | `resolve_ffmpeg_binary()` | `medium`, CRF 20 codés en dur |
| `Scripts/MODULE2/clip_cutter.py:12` | `subprocess` | — | non utilisé par le backend |

Aucun de ces appels n'a de délai maximal, de capture exploitable de `stderr` (seul `str(CalledProcessError)` est stocké, `tasks.py:1044`), de progression, ni de possibilité d'interruption. Chaque clip est encodé deux fois (découpe puis rendu), le second encodage partant du premier.

**Correctif** : un module `ffmpeg.py` avec `run(args, *, on_progress, cancel_event, timeout) -> Résultat` (résolution du binaire mise en cache, `-progress pipe:1`, fin de `stderr` conservée, erreur typée `FfmpegError`) et des constructeurs purs `build_cut_args(...)`, `build_render_args(...)`. Les paramètres d'encodage viennent d'un préréglage (A5-14). **Effort : M.**

### A5-12 — Pas de couche stockage / chemins — **Haute** (avec un effet **Critique** sur l'édition par lot)

- **Chemins absolus en base** : `Video.downloads_path` (`tasks.py:254`, `:391`), `Clip.file_path` (`tasks.py:839`, `:1025`), `metadata.transcript_path` (`tasks.py:533`). Déplacer le dépôt ou changer `MEDIA_ROOT` invalide toutes les lignes ; `ClipSerializer.get_video_url` renvoie alors `None` silencieusement (`serializers.py:81-85`).
- **Arborescence codée à cinq endroits** : `raw/` (`tasks.py:223`, `:321`), `transcripts/` (`:452`), `clips/` (`:808`), `rendered/` (`:933`), et recalculée à l'envers dans la suppression (`views.py:317` : `downloads_path.parent.parent / 'rendered'`). Le dossier `clips/<id>` n'est jamais supprimé par `VideoDeleteView`.
- **Recherche du fichier source par glob répété** : `tasks.py:442`, `tasks.py:800`, `serializers.py:41-45` (exécuté pour chaque vidéo à chaque sondage de liste). Le « premier trouvé » dépend de l'ordre des extensions, pas du fichier réellement téléchargé ; idem pour les sous-titres (`tasks.py:459` prend le premier `.vtt`, quelle que soit la langue).
- **Dossiers indexés par l'identifiant plateforme** (`video.video_id or str(video.id)`) : deux `Video` créées avec la même URL partagent `raw/`, `transcripts/` et `rendered/` ; supprimer l'une efface les fichiers de l'autre (`views.py:323-328`).
- **`Clip.file_path` change de sens** et le fichier horizontal est détruit après rendu (`tasks.py:1025-1033`) : impossible de re-rendre un clip avec d'autres réglages sans tout redécouper.
- **Effet sur l'édition par lot (statique)** : `ClipEditBatchUpdateView` duplique le clip en copiant `file_path` (`views.py:592-601`). Pour un clip déjà rendu, ce chemin est dans `rendered/` ; `render_vertical_task` détecte alors `src.parent == out_dir` et **saute l'encodage** (`tasks.py:937-944`) : les réglages ne sont jamais appliqués, et le duplicata pointe vers le même fichier que l'original. Supprimer le duplicata efface ce fichier partagé (`views.py:400-406`). Pour un clip non encore rendu, c'est le `NameError` de A5-03 qui se produit. Dans les deux cas, l'éditeur par lot ne produit aucun rendu modifié.
- **Playlists** : toutes les vidéos sont téléchargées mais seule la première est rattachée (`tasks.py:386-391`) ; les autres dossiers `raw/<id>` sont orphelins.
- **Fichiers temporaires** : le `.ass` est écrit dans le répertoire temporaire système et jamais supprimé (`tasks.py:680-681`).
- **Traversée de chemin** dans `serve_media_range` : `os.path.join(media_root, path)` sans normalisation ni contrôle (`views.py:662-665`) ; limité à `DEBUG` et à localhost, mais c'est le seul mode de fonctionnement.

**Correctif** : module `storage.py` avec un objet `VideoPaths(video)` (`raw_dir`, `source_file`, `subtitle_file`, `transcript_dir`, `clip_file(clip)`, `rendered_file(clip)`), dossiers indexés par l'UUID de la vidéo, chemins **relatifs à `MEDIA_ROOT`** en base, nom du fichier source enregistré au téléchargement (plus de glob), `Clip.source_file` et `Clip.rendered_file` distincts. **Effort : M** (+ migration de données S).

### A5-13 — Aucun cache — **Moyenne**

- `WhisperModel` instancié à chaque transcription (`tasks.py:483`), `spacy.load` à chaque analyse (`tasks.py:716`).
- `resolve_ffmpeg_binary()` réévalué pour chaque clip (`tasks.py:836`).
- `broker_is_available()` : une connexion Redis (délai 1 s) par déclenchement (A5-02).
- Aucun cache de résultat : « Lancer tout » re-télécharge systématiquement (`tasks.py:1187`) puis refait transcription, analyse et découpe, en créant de nouveaux `Clip` sans supprimer les anciens (`tasks.py:822`).
- Sérialiseurs : trois `COUNT` + un glob par vidéo (`serializers.py:41-57`), une requête `segments` par clip (`serializers.py:97-104`), à chaque sondage.

**Correctif** : chargeurs paresseux mis en cache au niveau module pour les modèles ; étapes idempotentes à clé (`étape + empreinte des entrées et options`) pour sauter ce qui est déjà fait ; `annotate(Count(...))` dans les vues de liste. **Effort : S–M.**

### A5-14 — Configuration et préréglages non centralisés — **Moyenne**

| Paramètre | Valeurs concurrentes |
|---|---|
| Modèle Whisper par défaut | `tiny` (`tasks.py:416`) ; `small` (`views.py:136`, `:498`, `tasks.py:1188`, `:1210`, `VideoDetail.jsx:60`) |
| Volume musique | `0.5` (`views.py:154`, `tasks.py:871`, `:1137`) ; `0.10` (`MODULE3/config.py:30`) ; `0.7` (`models.py:118`, `BatchClipEditor.jsx:25`) |
| Vitesse | `1.0` (`views.py:143`, `tasks.py:780`) ; `1.08` (`MODULE3/config.py:27`) |
| Format cible 1080×1920 @ 30 | `MODULE3/config.py:14-16` ; `tasks.py:961-963` ; `tasks.py:635-636` (ASS) |
| Encodage | `preset=fast` (`tasks.py:834`) ; `medium`/CRF 20 (`MODULE3/config.py:19-20`, `tasks.py:1013-1014`) |
| Police | `C:\Windows\Fonts\arial.ttf` (`tasks.py:898`, `vertical_editor.py:51`) |
| Whisper device / beam / compute | lus dans `os.environ` au moment de l'appel (`tasks.py:468-474`), absents de `settings` |
| Bornes de vitesse | `max(0.5, …)` (`tasks.py:786`) ; `[0.5, 2.0]` (`tasks.py:965`, `vertical_editor.py:26`, `:31`) |

Par ailleurs `MEDIA_ROOT` et `DEBUG` du `.env` sont ignorés (`base.py:66`, `development.py:3`) ; `options` est un JSON libre non validé (`serializers.py:152-153`, `views.py:338`) converti au vol (`views.py:136-155`) ; `music_path` est un chemin arbitraire accepté depuis le client (`views.py:153`).

**Correctif** : dataclasses `PipelineOptions` / `RenderPreset` (validation, défauts uniques, sérialisables dans `Job.options`), section `CLIPFARM = {...}` dans les settings. **Effort : S–M.**

### A5-15 — Pas d'erreurs typées — **Haute**

Trois conventions coexistent dans les mêmes fonctions : retour `{'error': …}` (`tasks.py:208`, `:439`, `:448`, `:726`, `:797`, `:805`, `:816`, `:923`, `:931`, `:1075`), exception relancée via `self.retry` (`tasks.py:551`, `:719`, `:1046`), exception avalée et convertie en statut (`tasks.py:263-270`, `:405-412`, `:851-855`). Les messages sont des `str(e)` rangés sous treize clés (§ 1.4), dont six que rien ne lit. Le frontend ne peut ni distinguer « vidéo indisponible » de « ffmpeg introuvable », ni proposer une action. `ImportError` des dépendances optionnelles est transformé en drapeaux globaux (`tasks.py:19-23`, `:39-42`, `:88-104`) dont l'absence n'apparaît qu'à l'exécution de l'étape.

**Correctif** : hiérarchie `PipelineError(code, message, retryable, detail)` (`SourceUnavailable`, `NoMediaFile`, `TranscriptionFailed`, `NoSegments`, `FfmpegFailed`, `DependencyMissing`, `Cancelled`), un seul champ `Job.error`, vérification des dépendances au démarrage. **Effort : S–M.**

### A5-21 — Vues surchargées, absence de couche service — **Moyenne**

`views.py` contient : l'orchestration (A5-01), la suppression de fichiers (`views.py:168-177`, `:308-331`, `:400-407`), la duplication métier de clips (`views.py:588-601`), un serveur de fichiers `Range` (`views.py:641-694`), des imports au milieu du fichier (`views.py:613`, `:635-638`) et des imports inutilisés (`download_video_task` `views.py:25`). Toutes les vues en écriture sont `csrf_exempt` (`views.py:42`, `:180`, `:307`, `:334`, `:410`, `:449`, `:466`, `:480`, `:526`, `:556`), ce qui rend inutile l'intercepteur CSRF du client (`client.js:14-29`). `DELETE /videos/<id>/delete/` et `POST /videos/<id>/cancel/` sont des routes à verbe dans l'URL (`urls.py:25`, `:32`).

**Correctif** : `services/` (`library.py` pour création/suppression, `clips.py` pour duplication/édition), vues réduites à validation + appel de service + réponse. **Effort : M.**

### A5-22 — Génération de métadonnées : intégration LLM obsolète, repli permanent — **Moyenne**

`generate_metadata_task` appelle `client.completions.create(model='claude-2', …)` puis `client.create_completion(…)` (`tasks.py:1094-1101`) : interface et modèle anciens ; toute erreur bascule sur `build_fallback_metadata` (`tasks.py:1122-1133`). L'expression `tasks.py:1098` est mal parenthésée (`A or B if C else None`). Dans le journal, toutes les générations se terminent en `mode: fallback`. Le « titre » produit est donc `"Clip: " + 60 premiers caractères du transcript` (`tasks.py:168`).

**Correctif** : interface `MetadataGenerator` avec deux implémentations (locale, LLM) choisies par configuration ; réécrire l'implémentation LLM sur l'API actuelle ou la retirer. **Effort : S–M.**

### A5-23 — Aucun test automatisé — **Moyenne**

Aucun fichier de test dans `backend/apps/videos/` ni dans `frontend/`. `backend/test_transcribe.py` est un script qui crée une `Video` dans la base de travail et télécharge une URL réelle (`test_transcribe.py:28-39`). L'architecture actuelle rend le test coûteux : la logique pure (filtres, scoring, ASS) est enchâssée dans des tâches qui exigent base, disque et binaires.

**Correctif** : tests unitaires sur les fonctions pures dès leur extraction (§ 7), puis un test d'orchestration avec étapes factices. **Effort : S** (premiers tests) **/ M.**

### A5-25 — Champs de modèle morts qui pilotent du comportement — **Moyenne**

`Video.language` n'est jamais renseigné (ni par yt-dlp, ni par Whisper dont l'information de langue est ignorée, `tasks.py:491-495`) alors qu'il sélectionne le modèle spaCy (`tasks.py:712-713`) et la langue des métadonnées (`tasks.py:153-154`, `:1078-1079`) → une vidéo française est analysée avec `en_core_web_sm`. `Video.platform`, `Moment.summary`, `Segment.language`, `ClipEdit.render_status/rendered_file/rendered_at` sont également morts. `Moment.rank` porte l'ordre chronologique, pas le rang (`tasks.py:760`), et c'est lui qui sert à limiter le nombre de clips (`tasks.py:811`) : si `clip_count < top_k`, on garde les **premiers** moments de la vidéo et non les mieux notés.

**Correctif** : renseigner `language` à la transcription ; supprimer ou alimenter les champs morts ; trier par score pour la sélection. **Effort : S.**

---

## 4. Hygiène du dépôt (impact architectural)

### A5-19 — Code mort, doublons et artefacts versionnés — **Haute** (à cause des secrets)

- `Scripts - Copie/` : 60 fichiers suivis par git, identiques à `Scripts/` sauf une version antérieure de `MODULE3/vertical_editor.py` (sans `edit_settings`).
- `Scripts/MODULE1` (482 + 230 + 204 + 165 lignes…) et `Scripts/MODULE2` : non utilisés par l'application ; leur logique diverge de celle de `tasks.py` (par ex. `MODULE2/segment_scorer.py` note par règles lexicales, `tasks.py:739` par entités spaCy).
- Fichiers suivis qui ne devraient pas l'être : `.env` (contient des lignes `SECRET_KEY`, `DB_PASSWORD`, `ANTHROPIC_API_KEY` — valeurs non relevées ici), `Scripts/MODULE1/cookies.txt` et sa copie (cookies de session navigateur), `*.pyc`, journaux, `backend/media/**` (dont quatre `.mp4` rendus). Il n'y a pas de `.gitignore` à la racine.
- `backend/tmp_dl`, `tmp_dl2`, `tmp_dl3`, `.tmp/`, `frontend/src/pages/BatchClipEditor.tsx` : résidus.
- `README.md:38-52` décrit un lancement à quatre terminaux avec Redis obligatoire, ce qui ne correspond pas au fonctionnement réel (`start.bat:53-65`).

**Correctif** : `.gitignore`, retrait de l'index (`git rm --cached`) des secrets, cookies, médias, journaux et `.pyc` ; **rotation des secrets et cookies exposés** ; suppression de `Scripts - Copie/` ; archivage de MODULE1/2 après extraction éventuelle. **Effort : S.**

### A5-24 — Celery beat lancé sans aucun planning — **Basse**

`start.bat:74` et `README.md:47-48` démarrent `celery beat`, mais aucun `CELERY_BEAT_SCHEDULE` ni tâche périodique n'existe (`base.py:119-120` ne définit que le broker et le backend de résultats). **Correctif** : retirer ce processus. **Effort : S.**

---

## 5. Poids de l'infrastructure pour un outil local mono-utilisateur

### A5-18 — Six processus pour un utilisateur — **Haute** (coût d'usage et de maintenance)

Configuration nominale décrite par le projet : PostgreSQL (service), Redis/Memurai ou WSL2 (`README.md:9`), Django `runserver`, Celery worker, Celery beat, Vite, plus une fenêtre PowerShell de suivi des journaux (`start.bat:67-85`). En pratique, sur la machine cible : PostgreSQL + Django + Vite, le travail étant fait dans des threads de `runserver`.

| Brique | Ce qu'elle apporte ici | Ce qu'elle coûte | Éléments de décision |
|---|---|---|---|
| **PostgreSQL** | Rien de spécifique n'est utilisé : pas de requête JSON, pas de recherche plein texte, pas de concurrence multi-utilisateur. Les `JSONField` et clés UUID fonctionnent sous SQLite. | Service Windows à installer, base et rôle à créer (`README.md:12-19`), mot de passe dans `.env`, sauvegarde séparée des médias. | **Pour SQLite** : un fichier à côté des médias, zéro installation, sauvegarde par copie ; le réglage de banc d'essai du dépôt prévoit déjà SQLite (`backend/config/settings/bench.py:17-22`). **Point de vigilance** : un seul écrivain à la fois — les écritures fréquentes depuis les threads (hook de progression `tasks.py:330-347`, 36 `save()`) exigent le mode WAL, un délai d'attente de verrou et des écritures de progression espacées. **Pour PostgreSQL** : si une évolution multi-utilisateur ou hébergée est réellement prévue (`STRUCTURE/structure.md:35-37` l'évoquait). Garder l'ORM rend le choix réversible. |
| **Redis + Celery worker** | Persistance de la file, exécution hors du processus web, retentatives, parallélisme. | Deux processus, un service Windows non natif, pool `threads` imposé (`README.md:54`) ; et surtout, ce chemin **n'est pas celui qui tourne**, donc il n'est pas fiabilisé (A5-02). | Le besoin réel est : (1) exécuter **un** traitement lourd à la fois sur 4 cœurs (ffmpeg et Whisper sont déjà multi-threads), (2) survivre au redémarrage, (3) annuler, (4) rapporter la progression. Aucun de ces points n'exige un broker réseau. Options, par poids croissant : **(a)** exécuteur en processus (un thread ou un sous-processus de travail) + table `Job` — zéro dépendance, mais à écrire et à isoler du rechargement automatique de `runserver` ; **(b)** file adossée à la base (Huey/SQLite, django-q2, ou un backend base de données pour le cadre de tâches de Django 6 — à vérifier selon la version installée) — un processus de travail en plus, pas de Redis ; **(c)** conserver Celery — justifié seulement si plusieurs machines ou un vrai parallélisme sont visés. Dans tous les cas, la table `Job` et l'orchestrateur unique (A5-01, A5-09) sont le prérequis ; le choix de l'exécuteur devient alors un détail remplaçable. |
| **Celery beat** | Rien (A5-24). | Un processus. | À retirer sans condition. |
| **Django + DRF** | ORM, migrations, admin, sérialisation : réellement utilisés. | Raisonnable. | À conserver. `runserver` comme serveur d'usage est acceptable en local, à condition que les travaux ne vivent plus dans ses threads. |
| **Vite (serveur de dev)** | Rechargement à chaud pendant le développement. | Un processus + Node à l'exécution ; CORS et URL absolue codée (`client.js:3-5`). | Pour l'usage quotidien, `vite build` puis service de `frontend/dist` par Django supprime un processus et le CORS ; Vite ne reste nécessaire que pour développer l'interface. Le proxy déjà déclaré (`vite.config.js:8-17`) permettrait des URL relatives dans les deux modes. |

Lecture d'ensemble, sans trancher : la cible minimale crédible est **un à deux processus** (Django servant l'API et le bundle, plus éventuellement un processus de travail) avec un fichier SQLite ; la configuration actuelle n'est justifiée que par une ambition multi-utilisateur qui n'est pas celle décrite pour l'outil. La décision peut être différée : introduire d'abord `Job` + orchestrateur unique, puis choisir l'exécuteur et la base en connaissance de cause (mesures de l'auditeur performance à l'appui).

---

## 6. Inventaire : réutilisable / à extraire / à réécrire / à supprimer

### Backend

| Élément | Référence | Verdict | Commentaire |
|---|---|---|---|
| Modèles `Video`, `Segment`, `Moment` | `models.py:6-67` | **Réutilisable** (retouches) | ajouter `TextChoices`, retirer/alimenter les champs morts, chemins relatifs |
| Modèle `Clip` | `models.py:70-84` | **À retoucher** | séparer `source_file` / `rendered_file`, statut typé |
| Modèle `ClipEdit` | `models.py:87-175` | **À retoucher** | garder les champs réellement rendus ; `to_dict` à fusionner avec le sérialiseur ; retirer `render_status`/`rendered_file` |
| Migrations 0001–0004 | `migrations/` | Réutilisable | |
| `resolve_ffmpeg_binary` | `tasks.py:130-147` | **À extraire tel quel** → `ffmpeg.py` | ajouter un cache |
| `build_ydl_options` | `tasks.py:174-187` | **À extraire tel quel** → `sources.py` | |
| `build_fallback_metadata` | `tasks.py:150-171` | **À extraire tel quel** → `metadata_gen.py` | fonction pure, testable |
| `_format_timestamp`, `_format_ass_timestamp`, `_ass_color`, `_escape_filter_path` | `tasks.py:554-592` | **À extraire tel quel** → `subtitles.py` | fonctions pures |
| `_escape_drawtext_text` | `tasks.py:580-588` | **À supprimer** | doublon inutilisé de `vertical_editor.py:53-61` |
| `_build_clip_ass_captions` | `tasks.py:595-682` | **À extraire** | séparer lecture VTT / génération ASS / écriture fichier ; fichier à placer dans le dossier de la vidéo |
| Analyse par fenêtre glissante + sélection sans chevauchement | `tasks.py:728-756` | **À extraire** → `analysis.py` | cœur pur (liste de segments → liste de moments) ; corriger langue et tri |
| Calcul de la fenêtre de découpe | `tasks.py:824-829` | **À extraire** | fonction pure |
| Lecture VTT / Whisper → segments | `tasks.py:458-508` | **À extraire** → `transcription.py` | cache du modèle, langue détectée |
| Écriture `transcript.{txt,json,vtt}` | `tasks.py:517-530` | À extraire | n'en garder qu'un si la table `Segment` reste la référence |
| `download_video_or_playlist_task` | `tasks.py:273-412` | **À réécrire** (base réutilisable) | garder le hook de progression ; trancher le sort des playlists ; enregistrer le nom du fichier |
| `download_video_task` | `tasks.py:203-270` | **À supprimer** | doublon moins complet, écrase `metadata` |
| `check_cancel_requested` | `tasks.py:190-200` | À réécrire | sur `Job` |
| `broker_is_available` | `tasks.py:107-127` | **À supprimer** | une fois l'exécuteur unique choisi |
| `detect_device` | `tasks.py:26-34` | À supprimer ou réduire | importe `torch` pour tester CUDA sur une machine sans GPU |
| `render_vertical_task` — corps | `tasks.py:870-958`, `:1022-1046` | **À réécrire** | chemins, statut, suppression de la source |
| `render_vertical_task` — repli ffmpeg intégré | `tasks.py:959-1020` | **À supprimer** | doublon cassé de MODULE3 |
| `generate_metadata_task` — appel LLM | `tasks.py:1093-1133` | **À réécrire** | API obsolète |
| `schedule_render_and_metadata`, `full_pipeline_task` | `tasks.py:1136-1217` | **À réécrire** → orchestrateur unique | |
| Bloc `importlib` MODULE3 | `tasks.py:48-86` | **À supprimer** | après déplacement du module |
| `_set_video_runtime_state`, `_mark_video_cancelled` | `views.py:87-108` | À réécrire | sur `Job` |
| `_get_pipeline_steps` | `views.py:111-128` | **À extraire** (idée bonne) | devient `plan()` ; corriger render/metadata |
| `_run_video_step` | `views.py:131-165` | À réécrire | table de correspondance étape → fonction |
| `VideoPipelineView` | `views.py:180-238` | **À supprimer** | non appelée |
| `VideoStepActionView`, `VideoGenerateClipsView` | `views.py:334-385`, `:480-523` | **À réécrire** | création de `Job` uniquement |
| `VideoStatusView`, `VideoProgressView` | `views.py:241-286`, `:449-463` | **À réécrire** | un seul endpoint alimenté par `Job` |
| `VideoListCreateView`, `VideoDetailView`, listes moments/clips, `DashboardView`, `ClipDownloadView` | `views.py:42-63`, `:289-304`, `:429-446` | **Réutilisable** | retirer le thread de `perform_create`, `annotate` pour les compteurs |
| `VideoDeleteView`, `ClipDetailView.delete` | `views.py:307-331`, `:400-407` | À réécrire | via la couche stockage |
| `ClipEditDetailView` | `views.py:526-553` | Réutilisable après correction du sérialiseur | |
| `ClipEditBatchUpdateView` | `views.py:556-631` | **À réécrire** | duplication + rendu à repenser (A5-12) |
| `serve_media_range`, `_file_iterator` | `views.py:641-694` | **À extraire** → `media_serving.py` | ajouter le contrôle de chemin ; utile si SQLite/processus unique |
| `VideoSerializer`, `MomentSerializer`, `ClipUpdateSerializer` | `serializers.py:7-66`, `:146-149` | Réutilisable | exclure `metadata` brut de la liste |
| `ClipSerializer` / `ClipDetailSerializer` | `serializers.py:69-143` | À fusionner | code dupliqué |
| `ClipEditSerializer` / `ClipEditUpdateSerializer` | `serializers.py:156-238` | **À réécrire** | champ invalide, `setattr` libre |
| `PipelineTriggerSerializer` | `serializers.py:152-153` | À réécrire | valider les options |
| `config/settings/base.py`, `development.py` | | Réutilisable | lire `MEDIA_ROOT`/`DEBUG` de l'environnement, ajouter `CLIPFARM` |
| `config/celery.py`, `config/__init__.py` | | Selon décision § 5 | |
| `admin.py`, `apps.py`, `urls.py` | | Réutilisable | `ClipEdit` absent de l'admin |
| `backend/test_transcribe.py` | | **À supprimer** | remplacé par le banc d'essai / des tests |
| `backend/tmp_dl*` | | À supprimer | |

### Scripts

| Élément | Verdict | Commentaire |
|---|---|---|
| `Scripts/MODULE3/vertical_editor.py` : `build_filter_complex`, `render_vertical_clip`, `_atempo_chain`, `_video_speed_chain` | **À extraire** dans le backend | cœur du rendu ; corriger les deux noms non définis au passage |
| `Scripts/MODULE3/config.py` | À extraire → préréglage de rendu | sans création de dossiers à l'import |
| `Scripts/MODULE3/main.py`, `utils/`, `examples_*` | À supprimer | interface en ligne de commande d'origine |
| `Scripts/MODULE1/utils/platform_detector.py` (`detect_platform`, `is_playlist`, `normalize_url`) | **À extraire** | permettrait d'alimenter `Video.platform` et de valider l'URL |
| `Scripts/MODULE1/downloader.py` (`_build_ydl_opts`, `_quality_to_format_string`) | À évaluer | plus riche que `build_ydl_options` (qualité, cookies) |
| `Scripts/MODULE2/segment_scorer.py`, `key_moment_detector.py` | À évaluer par l'audit « qualité des moments » | algorithme alternatif, pur |
| Reste de `Scripts/MODULE1`, `MODULE2` (CLI, loggers, finders, exemples, journaux, `cookies.txt`, `urls.txt`) | **À supprimer** | |
| `Scripts - Copie/` | **À supprimer** | copie intégrale |

### Frontend

| Élément | Verdict | Commentaire |
|---|---|---|
| `main.jsx`, `App.jsx`, `Layout.jsx`, `Navbar.jsx`, `index.css`, config Tailwind | **Réutilisable** | |
| `components/StatusBadge.jsx`, `PipelineSteps.jsx`, `VideoStepPanel.jsx`, `ClipCard.jsx`, `AddVideoModal.jsx` | **Réutilisable** | composants de présentation ; constantes à alimenter depuis une source unique |
| `components/DownloadProgressModal.jsx` | À retoucher | remplacer `setInterval` par le hook de statut commun |
| `components/LivePreview.jsx` | À retoucher | l'aligner sur les paramètres réellement rendus |
| `api/client.js` | À retoucher | URL relative + proxy Vite ; retirer l'intercepteur CSRF si les vues restent exemptées |
| `api/videos.js`, `api/clips.js` | À retoucher | retirer `triggerPipeline`, `fetchClips`, alias en double ; y rapatrier tous les appels |
| `pages/Dashboard.jsx`, `Videos.jsx` | Réutilisable | passer par `api/` |
| `pages/VideoDetail.jsx` | **À réécrire partiellement** | extraire `useVideoStatus`, supprimer `STEP_INDEX`, `manualSteps`, `normalizePath` |
| `pages/Clips.jsx` | À retoucher | appels dupliqués, pas de sondage du statut après génération |
| `pages/BatchClipEditor.jsx` | À retoucher | sondage sans nettoyage ; dépend de la réécriture backend |
| `pages/BatchClipEditor.tsx` | **À supprimer** | doublon non compilé |
| `lib/utils.js` | Réutilisable | |

### Racine

| Élément | Verdict |
|---|---|
| `start.bat` | À réécrire après décision § 5 (retirer beat immédiatement) |
| `README.md` | À réécrire (ne décrit pas le mode réel) |
| `STRUCTURE/structure.md` | Document de cadrage historique ; à archiver |
| `.env`, `cookies.txt`, `backend/media/**`, journaux, `*.pyc` | À sortir du suivi git |

---

## 7. Tableau récapitulatif des constats

| ID | Constat | Référence principale | Sévérité | Effort |
|---|---|---|---|---|
| A5-01 | Cinq orchestrations divergentes du pipeline | `views.py:181-238`, `:335-385`, `:481-523` ; `tasks.py:1136-1217` | Critique | M |
| A5-02 | Double exécution Celery / threads, aiguillages incohérents | `tasks.py:107-127` ; `views.py:58`, `:190`, `:347`, `:415`, `:614` | Haute | M |
| A5-03 | MODULE3 chargé par `sys.modules` ; noms non définis ; repli cassé | `tasks.py:49-86`, `:968-982` ; `vertical_editor.py:91`, `:107`, `:172` | Critique | S–M |
| A5-04 | Machine à états `Video.status` incohérente, blocages en `processing` | `tasks.py:534`, `:693`, `:862` ; `views.py:276-280`, `:374` | Critique | M |
| A5-05 | Annulation jamais réarmée, pas d'interruption réelle | `views.py:51`, `:107`, `:474` ; `tasks.py:190-200` | Haute | S / M |
| A5-06 | `Clip.status` libre, `done` ambigu | `models.py:75` ; `tasks.py:840`, `:1087` ; `views.py:123`, `:444` | Haute | S–M |
| A5-07 | `metadata` fourre-tout, écrasé, erreurs jamais purgées | `tasks.py:255` ; `views.py:282-285` ; `serializers.py:17` | Haute | M |
| A5-08 | Progression non modélisée | `views.py:66-74`, `:241-286`, `:373` ; `VideoDetail.jsx:166-175` | Moyenne | M |
| A5-09 | Ni file ni modèle `Job` ; threads daemon non supervisés | `views.py:58`, `:237`, `:384`, `:424`, `:521` | Critique | M–L |
| A5-10 | `retry` rejoué immédiatement en mode synchrone ; exceptions ignorées | `tasks.py:551`, `:1046`, `:1196-1198` ; `clipfarm.log:39-50` | Haute | S |
| A5-11 | Pas d'enveloppe ffmpeg unique | `tasks.py:832-837`, `:1003-1020` ; `vertical_editor.py:172-195` | Haute | M |
| A5-12 | Pas de couche stockage ; édition par lot sans effet | `tasks.py:442`, `:800`, `:937-944`, `:1025-1033` ; `views.py:317`, `:592-601` | Haute (effet Critique) | M |
| A5-13 | Aucun cache (modèles, résultats, requêtes) | `tasks.py:483`, `:716`, `:1187` ; `serializers.py:41-57` | Moyenne | S–M |
| A5-14 | Configuration et préréglages dispersés | `tasks.py:416`, `:898`, `:961-963` ; `MODULE3/config.py:14-30` ; `views.py:136-155` | Moyenne | S–M |
| A5-15 | Pas d'erreurs typées, treize clés d'erreur | `tasks.py:208…1075` ; `views.py:282`, `:381` | Haute | S–M |
| A5-16 | Logique métier et sondage dans les pages React | `VideoDetail.jsx:33-41`, `:76-102`, `:166-188` ; `Clips.jsx:20-28` ; `BatchClipEditor.jsx:149` | Moyenne | M |
| A5-17 | Constantes et réglages dupliqués ; sérialiseur `ClipEdit` défaillant | `StatusBadge.jsx:12-85` ; `views.py:66-84` ; `serializers.py:168-177`, `:229-231` | Moyenne | S–M |
| A5-18 | Infrastructure surdimensionnée (jusqu'à 6 processus) | `start.bat:67-85` ; `README.md:5-52` ; `base.py:49-58`, `:119-120` | Haute | M–L |
| A5-19 | Doublons, code mort, secrets et médias versionnés | `.env`, `Scripts - Copie/`, `Scripts/MODULE1/cookies.txt`, `backend/media/` | Haute | S |
| A5-21 | Vues surchargées, pas de couche service | `views.py:168-177`, `:308-331`, `:588-601`, `:641-694` | Moyenne | M |
| A5-22 | Intégration LLM obsolète, repli permanent | `tasks.py:1082-1133` | Moyenne | S–M |
| A5-23 | Aucun test automatisé | `backend/test_transcribe.py` | Moyenne | S / M |
| A5-24 | Celery beat sans planning | `start.bat:74` ; `README.md:47-48` | Basse | S |
| A5-25 | Champs morts pilotant du comportement (`language`, `rank`) | `models.py:21-22` ; `tasks.py:712-713`, `:760`, `:811` | Moyenne | S |

(Le numéro A5-20 n'est pas attribué : les remarques de sécurité locale sont rattachées à A5-12, A5-17 et A5-21.)

---

## 8. Extractions à faible risque (migration progressive, sans changement de comportement)

Chacune est un déplacement de code avec ré-export depuis `tasks.py`, vérifiable par un test unitaire écrit **avant** le déplacement.

1. **`subtitles.py`** ← `_format_timestamp`, `_format_ass_timestamp`, `_ass_color`, `_escape_filter_path` (`tasks.py:554-592`). Fonctions pures, aucune dépendance Django.
2. **`metadata_gen.py`** ← `build_fallback_metadata` (`tasks.py:150-171`). Pure.
3. **`ffmpeg.py`** ← `resolve_ffmpeg_binary` (`tasks.py:130-147`), sans modification ; l'enveloppe `run()` viendra ensuite.
4. **`sources.py`** ← `build_ydl_options` (`tasks.py:174-187`).
5. **`analysis.py`** ← boucle de fenêtres et sélection sans chevauchement (`tasks.py:728-756`) sous forme `select_moments(segments, score_fn, window_size, top_k)` ; la tâche garde le chargement spaCy et l'écriture en base.
6. **`cutting.py`** ← calcul `start`/`duration` (`tasks.py:824-829`) sous forme de fonction pure.
7. **`storage.py`** (lecture seule d'abord) ← `find_source_file(dir)` regroupant les trois globs (`tasks.py:442`, `:800`, `serializers.py:41-45`) et les cinq constructions de dossiers (`tasks.py:223`, `:321`, `:452`, `:808`, `:933`), en reproduisant exactement l'ordre actuel ; les chemins en base ne changent pas à ce stade.
8. **`constants.py`** ← `STEP_PROGRESS`, `STEP_MESSAGES` (`views.py:66-84`), liste des statuts « prêts » `('rendered', 'done')` et « en cours » `('processing', 'downloading')`, remplacés partout par des références nommées (mêmes valeurs).
9. **`rendering.py`** ← copie de `Scripts/MODULE3/vertical_editor.py` et des constantes de `config.py` dans le backend, import direct à la place du bloc `importlib` (`tasks.py:48-86`). Comportement identique pour le rendu sans `ClipEdit` (seul chemin fonctionnel aujourd'hui) ; la correction des deux noms non définis est le premier changement fonctionnel à faire juste après.
10. **`media_serving.py`** ← `serve_media_range`, `_file_iterator` (`views.py:641-694`).
11. **Fusion des méthodes dupliquées** de `ClipSerializer`/`ClipDetailSerializer` dans un mixin (`serializers.py:78-104`, `:117-143`).
12. **Frontend** : rapatrier dans `api/` les appels de `Clips.jsx:20-28`, `Dashboard.jsx:21-24`, `BatchClipEditor.jsx:52-53`, `:139`, `:151` ; supprimer `BatchClipEditor.tsx`, `triggerPipeline`, `fetchClips`.
13. **Suppressions sans effet à l'exécution** : `Scripts - Copie/`, `VideoPipelineView` et sa route (`urls.py:26`), `download_video_task` une fois `full_pipeline_task` branché sur `download_video_or_playlist_task` (ce dernier point change le comportement : à traiter avec A5-01), `_escape_drawtext_text`, lancement de Celery beat.
14. **Dépôt** : `.gitignore` + retrait de l'index des secrets, cookies, médias, journaux, `.pyc` (A5-19).

Ordre conseillé ensuite (changements de comportement, hors périmètre « faible risque ») : A5-03 (rendu réparé) → A5-09 + A5-01 (`Job` + orchestrateur unique, qui résout A5-02, A5-04, A5-05, A5-08, A5-10 par construction) → A5-12 (stockage, clip source conservé) → A5-06/A5-07 (modèle) → décision d'infrastructure § 5.
