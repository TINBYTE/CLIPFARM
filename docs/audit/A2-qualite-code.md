# A2 — Audit « Qualité du code » ClipFarm

- Branche auditée : `refonte/audit-perf` — audit en lecture seule (aucun code modifié).
- Périmètre : `backend/apps/videos/`, `backend/config/`, `backend/test_transcribe.py`, `Scripts/MODULE1-3`, `Scripts - Copie/`, `frontend/src/`, `start.bat`, `README.md`, `STRUCTURE/structure.md`.
- Versions installées dans `.venv` (vérifiées) : Django 6.0.5, DRF 3.17.1, Celery 5.6.3, anthropic 0.100.0.
- Méthode : lecture intégrale de `tasks.py`, `views.py`, `serializers.py`, `models.py`, `urls.py`, `Scripts/MODULE3/vertical_editor.py` et des pages/composants React ; vérifications ponctuelles par `ast`, import Django (réglages `bench`, SQLite) et lecture de `backend/logs/clipfarm.log`. Aucun serveur ni traitement vidéo lancé.
- Niveau de preuve : **[Vérifié]** = confirmé par exécution/AST/log ; **[Lu]** = établi par lecture du code (lignes citées) ; **[Probable]** = déduit, à confirmer par un test (aucun ffmpeg n'a été lancé).
- Effort : S (< 1 h), M (demi-journée à 1 jour), L (plusieurs jours).

## 0. Verdict sur les 7 pistes fournies

| # | Piste | Verdict | Constat |
|---|-------|---------|---------|
| 1 | `_escape_filter_path` / `_ass_color` non définis dans `vertical_editor.py` | **CONFIRMÉ** (AST) | A2-01 |
| 2 | Étiquette `[v0]` ajoutée deux fois dans le rendu de secours | **CONFIRMÉ** | A2-13 |
| 3 | `GET /videos/clips/?page=` sans route côté Django | **CONFIRMÉ** (mais la fonction n'est appelée nulle part) | A2-27 |
| 4 | API Anthropic obsolète | **CONFIRMÉ**, et aggravé par un bug de priorité d'opérateurs | A2-07 |
| 5 | `apply_async` sans vérification du broker | **CONFIRMÉ** | A2-03 |
| 6 | `raise self.retry` après statut erreur, modèle tiny/small | **CONFIRMÉ** (4 exécutions synchrones vérifiées dans Celery 5.6.3 et dans le log) | A2-08, A2-22 |
| 7 | Incohérences de statuts | **CONFIRMÉ** | A2-10 |

---

## 1. Bugs fonctionnels

### A2-01 — `NameError` dans MODULE3 dès qu'un fichier de sous-titres est fourni — **Critique** — [Vérifié]
- **Où** : `Scripts/MODULE3/vertical_editor.py:91` (`_escape_filter_path`) et `:107-108` (`_ass_color`). Ces deux fonctions n'existent que dans `backend/apps/videos/tasks.py:572` et `:591`. Contrôle AST : noms appelés mais ni définis ni importés = `{'_escape_filter_path': 91, '_ass_color': 108}`.
- **Déclencheur** : `render_vertical_task` avec `clip_edit_id` (`tasks.py:890-901`) : `_build_clip_ass_captions` renvoie un chemin dès qu'un `transcript.vtt` existe ou qu'un texte de repli existe → `edit_settings['captions_file']` est renseigné → branche `if captions_file:` de MODULE3.
- **Impact** : tout rendu lancé depuis l'éditeur de clips avec sous-titres échoue ; le clip passe en `error`, puis la tâche est rejouée 4 fois (voir A2-08). `_escape_filter_path` et `_escape_drawtext_text` de `tasks.py:580-592` sont, eux, du code mort (jamais appelés dans `tasks.py`).
- **Correctif** : déplacer `_ass_color`, `_escape_filter_path`, `_escape_drawtext_text` dans `vertical_editor.py` (ou un module `ffmpeg_filters.py` partagé) et les importer depuis `tasks.py`. Ajouter un test unitaire de `build_filter_complex(edit_settings={'captions_file': ...})`.
- **Effort** : S.

### A2-02 — L'édition par lot n'applique aucun réglage aux clips déjà rendus et duplique les clips — **Critique** — [Lu]
- **Où** : `views.py:590-602` (duplication avec `file_path=clip.file_path`) + `tasks.py:937-944` (« déjà rendu → on saute l'encodage »).
- **Mécanisme** : après le flux normal, `clip.file_path` pointe vers `media/videos/rendered/<video_id>/rendered_<pk>.mp4` (`tasks.py:1025`) et la source découpée est supprimée (`tasks.py:1032-1033`). L'éditeur crée un nouveau `Clip` avec le même `file_path` ; dans `render_vertical_task`, `src.parent == out_dir` → retour immédiat en `rendered` **sans appliquer titre, sous-titres, miroir, vitesse**.
- **Impact** : l'éditeur affiche « Appliqué avec succès » alors que rien n'a changé ; chaque clic ajoute N lignes `Clip` pointant sur le même fichier. Supprimer un doublon (`views.py:400-407`) efface le fichier partagé, donc casse le clip d'origine.
- **Correctif** : conserver la source découpée (ne plus la supprimer, ou stocker `source_path` et `rendered_path` séparément sur `Clip`), rendre toujours à partir de la source, écrire dans un fichier distinct par rendu (`rendered_<clip>_<edit>.mp4`), et ne supprimer un fichier que s'il n'est référencé par aucun autre clip.
- **Effort** : M.

### A2-03 — `ClipEditBatchUpdateView` publie sur Celery sans broker — **Critique** — [Lu]
- **Où** : `views.py:613-617` (`render_vertical_task.apply_async(...)`), aucune garde `broker_is_available()` contrairement aux autres vues (`views.py:190`, `:347`, `:415`).
- **Impact** (Redis absent, cas de cette machine) : `apply_async` lève une erreur de connexion, capturée par le `except Exception` de `views.py:622` et rangée dans `errors` ; la réponse reste **HTTP 200**. Le clip dupliqué a déjà été créé avec `status='processing'` (`views.py:592-601`) et y reste indéfiniment. Le frontend ne lit pas `errors` (`BatchClipEditor.jsx:139-143`) et affiche un succès. Combiné à A2-01 et A2-02, l'éditeur de clips ne peut fonctionner dans aucune configuration actuelle.
- **Correctif** : passer par une fonction unique `dispatch(task, *args)` qui choisit `apply_async` ou un exécuteur local (voir A2-17) ; créer le clip dupliqué dans la même transaction que la mise en file ; renvoyer 207/4xx s'il y a des erreurs.
- **Effort** : S (garde) / M (dispatcher commun).

### A2-04 — `POST /videos/<id>/pipeline/` (mode thread) ne rend jamais les clips et ne génère pas les métadonnées — **Haute** — [Lu]
- **Où** : `views.py:111-128` (`_get_pipeline_steps`) appelé une seule fois avant la boucle (`views.py:198`).
- **Mécanisme** : les étapes `render` et `metadata` ne sont ajoutées que `if clips and ...` (`views.py:123-126`). Pour une vidéo neuve, il n'y a pas encore de clips → la liste vaut `[transcribe, analyze, cut]`, puis `status='done'`, 100 %. Au second lancement, les clips découpés ont `status='done'` (`tasks.py:840`), valeur que la ligne 123 considère comme « rendu » → `render` est encore sauté.
- **Impact** : route livrant des clips horizontaux non rendus tout en annonçant « Pipeline terminé ». Atténuation : le frontend n'appelle pas cette route (`triggerPipeline` de `api/videos.js:18` n'est utilisé nulle part ; le bouton « Lancer tout » passe par `steps/pipeline/`, `VideoDetail.jsx:276`). C'est donc un bug d'API dormant plus un troisième orchestrateur à supprimer (A2-17).
- **Correctif** : supprimer cette vue ou la faire déléguer à l'orchestrateur unique ; recalculer les étapes après chaque étape ; distinguer `cut` de `rendered` (A2-10).
- **Effort** : S.

### A2-05 — L'annulation est écrasée par les `save()` complets et bloque définitivement la vidéo — **Haute** — [Lu]
- **Où** :
  - `views.py:107` met `cancel_requested=True` ; le seul endroit qui le remet à `False` est `views.py:51` (création). Aucune remise à zéro ailleurs (grep exhaustif).
  - `tasks.py:384` et `:397` : `video.save()` complet dans la tâche de téléchargement, avec un objet dont `cancel_requested` vaut encore `False` en mémoire ; `tasks.py:339-341` réécrit `status='downloading'` à chaque appel du hook de progression.
  - `tasks.py:313` : l'annulation n'est testée qu'entre deux entrées de playlist, jamais pendant un téléchargement.
- **Impact** : (1) annuler un téléchargement de vidéo unique est sans effet : le hook réécrit `downloading`, puis le `save()` final réécrit `cancel_requested=False` et `status='downloaded'` ; (2) à l'inverse, après une annulation réussie d'une étape ultérieure, `cancel_requested` reste à `True` : tout nouveau lancement est arrêté par `check_cancel_requested` (`tasks.py:190-200`) dès le premier contrôle → vidéo inutilisable sans passer par l'admin.
- **Correctif** : remettre `cancel_requested=False` au démarrage de chaque exécution (dans `_set_video_runtime_state` ou l'orchestrateur) ; n'utiliser que `save(update_fields=[...])` ou `Video.objects.filter(pk=...).update(...)` dans les tâches ; lever une exception dans le hook yt-dlp si l'annulation est demandée.
- **Effort** : M.

### A2-06 — Sous-titres incrustés désynchronisés de la découpe réelle — **Haute** — [Lu]
- **Où** : `tasks.py:605-606` (fenêtre = `moment.start_time` → `moment.end_time`) contre `tasks.py:824-829` (clip découpé autour du milieu du moment : `start = midpoint - target_duration/2`, valeur enregistrée dans `clip.metadata['start_offset']`, `tasks.py:845`).
- **Impact** : pour un moment de 15 s et un clip de 30 s, le clip démarre 7,5 s avant le moment : les sous-titres ASS sont décalés d'autant et les répliques hors du moment n'ont pas de sous-titre. De plus le filtre `subtitles` est appliqué après `setpts=PTS/speed` (`vertical_editor.py:65-70` puis `:113`) : avec une vitesse ≠ 1, les sous-titres dérivent. Le composant `LivePreview.jsx:102-111` utilise, lui, `metadata.start_offset` : l'aperçu et le rendu ne montrent donc pas la même chose.
- **Correctif** : calculer les répliques à partir de `clip.metadata['start_offset']` et de la durée réellement découpée ; diviser les temps par la vitesse (ou incruster avant le changement de vitesse).
- **Effort** : S.

### A2-07 — `generate_metadata_task` : API Anthropic inutilisable, repli systématique — **Haute** — [Vérifié partiellement]
- **Où** : `tasks.py:1094-1105`.
  - `client.completions.create(model='claude-2', prompt=..., max_tokens_to_sample=300)` (`:1097`) : ancienne API « Text Completions », modèle retiré, invite sans le format `\n\nHuman:/\n\nAssistant:` exigé par cette API.
  - Repli `client.create_completion(...)` (`:1100`) : la méthode n'existe pas dans le SDK installé (vérifié : `hasattr(anthropic.Anthropic, 'create_completion') == False`) → `AttributeError`.
  - Priorité d'opérateurs (`:1098` et `:1101`) : `A or B if isinstance(resp, dict) else None` se lit `(A or B) if ... else None` ; avec un objet du SDK (pas un `dict`), `completion` vaut toujours `None`, puis `completion = str(resp)` (`:1105`) : le JSON serait cherché dans la représentation texte de l'objet.
- **Impact** : même avec une clé valide, la tâche finit toujours dans le `except` (`:1122-1133`) : titres du type « Clip: <60 premiers caractères> », hashtags tirés des mots de 5 lettres et plus, et une trace `logger.exception` par clip. La fonctionnalité « titres IA » n'existe pas dans les faits.
- **Correctif** : utiliser l'API Messages (`client.messages.create(model=<modèle courant défini dans les réglages>, max_tokens=..., messages=[...])`, lire `resp.content[0].text`), exiger un JSON strict, mettre le nom du modèle dans `settings`, supprimer le double `try`. Tester avec un client simulé.
- **Effort** : S.

### A2-08 — `self.retry()` en mode « eager » : 4 exécutions synchrones, sans délai, puis poursuite du pipeline — **Haute** — [Vérifié]
- **Où** : `tasks.py:548-551` (transcription), `:719` (chargement spaCy), `:1046` (rendu), `:1170`.
- **Vérification** : dans Celery 5.6.3, `Task.apply()` exécute immédiatement `retval.sig.apply(retries=retries + 1)` quand la tâche lève `Retry` ; `countdown=60` est ignoré. Le log le montre : quatre « Vertical render failed for clip 13 » en 330 ms (`backend/logs/clipfarm.log`, 2026-05-08 00:53:18,920 → 00:53:19,247), chacune suivie de « Retry in 60s ».
- **Impact** : sans Redis (cas réel), un échec de transcription Whisper est rejoué 4 fois de suite (jusqu'à 4 × la durée de transcription) après avoir déjà écrit `status='error'`. Ensuite `full_pipeline_task` ne détecte pas l'échec : `tasks.py:1196-1198` ne teste que `isinstance(result, dict) and result.get('error')`, alors que le résultat est une exception → l'étape suivante démarre et remet `status='processing'` (`tasks.py:693`). `tasks.py:548-551` est en outre un `try: raise / except: raise self.retry` inutilement alambiqué.
- **Correctif** : ne retenter que les erreurs transitoires (réseau), jamais en mode local ; faire remonter une exception métier (`PipelineStepError`) et l'arrêter dans l'orchestrateur ; vérifier `EagerResult.failed()`.
- **Effort** : S/M.

### A2-09 — `GET /videos/clips/<id>/edit/` répond 500 (`ImproperlyConfigured`) — **Haute** — [Vérifié]
- **Où** : `serializers.py:168` déclare `rendered_file_url` dans `Meta.fields`, mais ce n'est ni un champ du modèle ni un champ du sérialiseur : c'est une `@property` posée sur le sérialiseur lui-même (`serializers.py:172-177`), qui lit d'ailleurs `self.rendered_file` (inexistant).
- **Vérification** : `ClipEditSerializer(ClipEdit()).data` → `ImproperlyConfigured: Field name 'rendered_file_url' is not valid for model 'ClipEdit'`.
- **Impact** : `ClipEditDetailView.retrieve` et `.update` (`views.py:540-553`) plantent systématiquement. Non visible aujourd'hui uniquement parce que le frontend n'appelle pas cette route. Par ailleurs `captions_position_v` manque dans ce sérialiseur (`serializers.py:162-169`) alors qu'il est dans celui d'écriture (`:216`).
- **Correctif** : `rendered_file_url = serializers.SerializerMethodField()` + `get_rendered_file_url(self, obj)` ; générer `settings` à partir de `obj.to_dict()` au lieu de recopier 23 clés (voir A2-19).
- **Effort** : S.

### A2-10 — Statuts incohérents et non typés — **Haute** — [Lu]
- `tasks.py:534` : après transcription réussie, `video.status = 'downloaded'` (le frontend ne peut pas distinguer « téléchargé » de « transcrit »).
- `tasks.py:862` : `video.status = 'done'` après la **découpe**, avant rendu et métadonnées.
- `tasks.py:840` : `clip.status = 'done'` après découpe ; `tasks.py:1026` : `'rendered'` ; `tasks.py:1087/1118/1128` : `'done'` après métadonnées. `done` signifie donc à la fois « découpé, non rendu » et « rendu + titré ». Conséquences : `views.py:123`, `:277`, `:444` et `VideoDetail.jsx:183` comptent des clips non rendus comme prêts.
- `tasks.py:1056` puis retour sans transcript (`:1071-1075`) : le clip reste en `meta_generating` pour toujours.
- `tasks.py:722-726` (pas de segments) et `:793-816` (erreurs de découpe) : retour d'un `{'error': ...}` sans changer `video.status` (reste `processing`).
- `models.py:75` : `Clip.status` sans `choices` ; `StatusBadge.jsx:25-31` prévoit `transcribing`/`analyzing`, jamais émis par le backend.
- `views.py:276-280` : dès que tous les clips sont `done`/`rendered`, l'API renvoie « Pipeline terminé / 100 % », y compris juste après la découpe.
- **Correctif** : deux `TextChoices` (`VideoStatus`, `ClipStatus` avec `cut`, `rendering`, `rendered`, `ready`, `error`), transitions centralisées dans une fonction, migration de données.
- **Effort** : M.

### A2-11 — Playlist : seule la première vidéo est exploitable, les autres deviennent des fichiers orphelins — **Haute** — [Lu]
- **Où** : `tasks.py:386-391` : un seul enregistrement `Video` pour toute la playlist, avec `video_id`/`downloads_path` de la première entrée. Les autres vidéos sont téléchargées sur disque (`tasks.py:321-322`) sans ligne en base : jamais transcrites, jamais listées, jamais supprimées (`views.py:327` ne supprime que `downloads_path`).
- **Autres défauts** : `tasks.py:320` : une entrée indisponible (`None` dans `entries`) lève `AttributeError` et fait échouer toute la playlist ; `tasks.py:390` : titre `"Playlist: <titre de la 1re vidéo>"`.
- **Correctif** : créer un `Video` par entrée (et éventuellement un modèle `Playlist`), ignorer les entrées `None`.
- **Effort** : M.

### A2-12 — Erreurs périmées jamais effacées ; échec de téléchargement invisible — **Haute** — [Lu + constat d'exécution]
- `views.py:282-285` : la première clé d'erreur trouvée dans `metadata` est renvoyée ; ces clés (`download_exception`, `transcribe_exception`, `cut_error`, …) ne sont supprimées nulle part. Une vidéo réparée affiche donc à vie une erreur ancienne ; l'ordre de la liste décide de l'erreur affichée, pas la chronologie. `render_exception` et `ai_exception` sont stockées sur le clip et jamais exposées.
- Fait constaté à l'exécution : le téléchargement YouTube échoue actuellement en HTTP 403 (yt-dlp 2026.3.17 sans runtime JavaScript). Dans la tâche utilisée à la création, `tasks.py:405-412`, l'exception n'est **pas journalisée** (aucun `logger` dans tout `download_video_or_playlist_task`, `tasks.py:273-412`) : elle n'existe que dans `metadata['download_exception']`. `VideoProgressView` (`views.py:452-463`) ne la renvoie pas, et `DownloadProgressModal.jsx:86` affiche un texte générique « Erreur lors du téléchargement ». L'utilisateur n'a aucun moyen de connaître la cause.
- **Correctif** : champ `last_error` (texte + étape + date) remis à zéro au début de chaque étape, ou table `PipelineRun`/`StepRun` ; `logger.exception` dans tous les `except` ; renvoyer l'erreur dans `/progress/` ; vérifier au démarrage la présence d'un runtime JS pour yt-dlp et l'indiquer clairement.
- **Effort** : M.

### A2-13 — Rendu de secours : graphe ffmpeg invalide (`[v0]` deux fois) — **Moyenne** — [Lu]
- **Où** : `tasks.py:968-973` termine déjà par `setsar=1[v0]`, puis `tasks.py:982` ajoute encore `[v0]` → `...setsar=1[v0][v0]`. Avec miroir (`:976-980`) : `...setsar=1[v0],hflip[v0]`, étiquette définie deux fois.
- **Impact** : ce chemin n'est pris que si MODULE3 ne se charge pas (`tasks.py:949`). C'est déjà arrivé : le log contient trois « Could not import MODULE3 vertical_editor: cannot import name 'AUDIO_CODEC' from 'config' » (2026-05-08). Dans ce cas, tout rendu échoue. Sévérité « Moyenne » car chemin de secours, mais le secours est cassé.
- **Correctif** : supprimer ce bloc dupliqué (A2-16) et faire de MODULE3 un vrai paquet importable ; à défaut, retirer `[v0]` de la ligne 972.
- **Effort** : S.

### A2-14 — Journalisation : `UnicodeEncodeError` et durée de transcription fausse — **Moyenne** — [Constat d'exécution + Lu]
- (a) `tasks.py:493` journalise `Path(audio_path).name` (titre de la vidéo). Avec un titre arabe (cas du fichier suivi dans `backend/media/videos/raw/qlw8GQkFrLU/`), le `StreamHandler` écrit sur une console Windows cp1252 → `UnicodeEncodeError` (« --- Logging error --- »). `config/settings/base.py:82-94` : ni le `RotatingFileHandler` ni la console ne précisent `encoding='utf-8'`. Le log contient d'ailleurs déjà des caractères corrompus (« Step 5/5 � »).
- (b) `tasks.py:490-493` mesure `model.transcribe()`, qui renvoie un générateur paresseux : le log annonce 8 s alors que le travail réel (boucle `tasks.py:496-506`) a duré 1014 s. Toute mesure de performance fondée sur ce log est fausse.
- **Correctif** : `'encoding': 'utf-8'` sur le handler fichier, `sys.stdout.reconfigure(encoding='utf-8', errors='replace')` ou journaliser `video_pk` plutôt que le nom de fichier ; chronométrer autour de la boucle de consommation des segments.
- **Effort** : S.

### A2-15 — `serve_media_range` : traversée de répertoires et en-têtes `Range` mal gérés — **Haute** (sécurité, mode DEBUG) — [Lu]
- **Où** : `views.py:662-663` : `os.path.join(media_root, path)` sans normalisation ni contrôle ; route `^media/(?P<path>.*)$` (`config/urls.py:18`).
- **Impact** : une requête `GET /media/../../.env` envoyée sans normalisation de chemin (ex. `curl --path-as-is`) lit n'importe quel fichier lisible par le processus, dont le `.env` du dépôt. Actif uniquement si `DEBUG`, mais c'est le seul mode d'exécution du projet (`development.py:3`). Autres défauts : `bytes=-500` (suffixe) est traité comme `0-500` (`views.py:676-677`), un `start` au-delà de la taille donne une longueur négative, `except Exception` → 416 (`views.py:687-688`).
- **Correctif** : `django.utils._os.safe_join(MEDIA_ROOT, path)` (lève `SuspiciousFileOperation`), traiter les plages suffixes, renvoyer 416 si `start >= file_size`.
- **Effort** : S.

---

## 2. Duplications et code mort

### A2-16 — Logique de rendu écrite trois fois — **Moyenne** — [Lu]
- `tasks.py:960-1020` (secours) ≈ `Scripts/MODULE3/vertical_editor.py:65-140, 172-195` ≈ `Scripts - Copie/MODULE3/vertical_editor.py` (ancienne version, sans `edit_settings`).
- `_escape_drawtext_text` (`tasks.py:580-588`) = `escape_drawtext` (`vertical_editor.py:53-61`) ; calcul de style des sous-titres dupliqué (`tasks.py:610-623` et `vertical_editor.py:92-102`).
- MODULE3 appelle `"ffmpeg"` en dur (`vertical_editor.py:172`) alors que `tasks.py:130-147` sait retrouver le binaire (`FFMPEG_BINARY`, `imageio-ffmpeg`) : la découpe peut marcher et le rendu échouer sur la même machine.
- Chargement de MODULE3 par manipulation de `sys.modules['config']` (`tasks.py:49-86`) : fragile (panne déjà observée, voir A2-13) et non sûr entre threads.
- **Correctif** : un seul module `apps/videos/rendering.py` (ou paquet installable), `ffmpeg` résolu par une seule fonction, suppression du bloc de secours.
- **Effort** : M.

### A2-17 — Trois orchestrateurs de pipeline et deux tâches de téléchargement — **Haute** — [Lu]
- Orchestrateurs : `full_pipeline_task` (`tasks.py:1173-1217`), `VideoPipelineView.run_pipeline` (`views.py:196-235`), `VideoGenerateClipsView.run_workflow` (`views.py:494-519`), plus `_run_video_step` (`views.py:131-165`) et `schedule_render_and_metadata` (`tasks.py:1136-1170`). Chacun a ses règles de progression, de statut et de gestion d'erreur ; aucun ne vérifie les résultats de la même façon (`views.py:498-512` ignore tous les résultats : une génération sans segments finit en « Clips générés et rendus », 100 %).
- Téléchargement : `download_video_task` (`tasks.py:203-270`) et `download_video_or_playlist_task` (`tasks.py:273-412`) dupliquent options yt-dlp, repli sans sous-titres et écriture de `metadata.json`. Différences involontaires : la première écrase `video.metadata` avec tout le dictionnaire yt-dlp (`tasks.py:255`), la seconde non ; la première journalise, la seconde non ; « Lancer tout » retélécharge via la première (`tasks.py:1187`) alors que la création utilise la seconde.
- `yt_dlp` : `json.dump(info)` sans `ydl.sanitize_info(info)` (`tasks.py:250`, `:371`) — risque d'objet non sérialisable [Probable].
- **Correctif** : une classe `PipelineRunner` (liste d'étapes, contrôle d'annulation, progression, erreurs) utilisée par Celery et par l'exécuteur local ; une seule tâche de téléchargement.
- **Effort** : L.

### A2-18 — Dossier `Scripts - Copie/` et artefacts versionnés — **Moyenne** — [Vérifié]
- `diff -rq Scripts "Scripts - Copie"` : seul `MODULE3/vertical_editor.py` diffère (la copie est l'ancienne version). 60 fichiers en double, dont `cookies.txt`.
- Aucun `.gitignore` à la racine. Sont suivis par git : `.env`, `Scripts/MODULE1/cookies.txt` (et sa copie), tous les `__pycache__/*.pyc`, `frontend/node_modules` (9 426 fichiers sur 9 699), `frontend/dist`, `backend/vendor`, les journaux (`backend/logs/clipfarm.log`, modifié à chaque exécution : c'est l'unique fichier « M » du `git status`), et des médias (`backend/media/videos/...`, dont un `.webm` et 4 `.mp4`).
- `Scripts/MODULE1` et `MODULE2` (≈ 3 000 lignes) ne sont importés nulle part par le backend (seul `tasks.py` référence `Scripts/`, pour MODULE3) : prototypes devenus du code mort, avec 22 `except` larges.
- **Correctif** : `.gitignore` (venv, node_modules, dist, `__pycache__`, logs, media, `.env`, cookies), `git rm -r --cached` de ces chemins, suppression de `Scripts - Copie/`, archivage de MODULE1/2 ; **changer les secrets et cookies déjà publiés** (à traiter avec l'audit sécurité).
- **Effort** : S.

### A2-19 — Sérialiseurs et modèles : recopies et affectation de masse non validée — **Moyenne** — [Lu]
- `ClipSerializer` et `ClipDetailSerializer` : `get_video_url`, `get_moment`, `get_segments` dupliquées à l'identique (`serializers.py:78-104` et `:117-143`).
- Liste des champs `ClipEdit` recopiée 4 fois : `models.py:145-175`, `serializers.py:162-169`, `:181-205`, `:214-221` (+ `BatchClipEditor.jsx:8-30`). `captions_position_v` déjà oublié dans deux d'entre elles.
- `ClipEditUpdateSerializer.update` (`serializers.py:227-231`) : `setattr(instance, key, value)` pour toute clé telle que `hasattr(instance, key)`, sans validation de type ni liste blanche. Un client peut écrire `id`, `clip_id`, `rendered_file`, `logo_path`, `music_path` (chemin de fichier arbitraire ensuite passé à ffmpeg, `tasks.py:905-906`), voire `save` (→ `TypeError` au `instance.save()` suivant). Une valeur non numérique pour `captions_font_size` donne une 500.
- Champs jamais écrits : `ClipEdit.render_status`, `rendered_file`, `rendered_at` (`models.py:131-133`), `Moment.summary`, `Segment.language`, `Video.platform`. `Video.language` n'est jamais renseigné (ni par le frontend, `api/videos.js:6`, ni par le backend) : le modèle spaCy anglais est donc toujours utilisé (`tasks.py:712-713`), les branches `fr` sont mortes, et la langue n'est pas transmise à Whisper (`tasks.py:491`).
- Réglages de l'éditeur ignorés au rendu : `captions_enabled` (les sous-titres sont incrustés même décochés : `tasks.py:896-901`, `vertical_editor.py:90-121`), `title_font_size`, `title_color`, `title_bg_color`, tous les `logo_*`, `music_fade_*` (grep : aucune occurrence dans `vertical_editor.py`). Aucune route d'envoi de logo ou de musique n'existe.
- **Correctif** : un seul `ClipEditSerializer` de type `ModelSerializer` validé champ par champ ; mixin commun pour les clips ; supprimer ou implémenter les champs fantômes ; masquer dans l'interface ce qui n'est pas implémenté.
- **Effort** : M.

### A2-20 — `BatchClipEditor.tsx` : fichier mort et non compilable — **Basse** — [Vérifié]
- `frontend/src/pages/BatchClipEditor.tsx` (423 lignes) importe `motion/react`, `../components/editor/EditorPanel`, `ColorPicker`, `RangeSlider`, `../api/http` (`.tsx:15-20`) : aucun de ces modules n'existe ; ni `typescript` ni `tsconfig.json` dans le projet. Vite résout `./pages/BatchClipEditor` vers le `.jsx` (`App.jsx:9`).
- **Correctif** : supprimer le `.tsx`. **Effort** : S.

### A2-21 — Code mort et scories diverses — **Basse** — [Lu]
- `tasks.py:474-475` : `compute_type = compute_type` (affectation sans effet) ; `:495` : branche `result.get('segments')` impossible ; `:523` : `enumerate` inutile ; `:468`/`:473` : `getattr(settings, X, os.environ.get(X))` ; `:674` : `r'\\N'` (deux barres obliques inverses) alors que `:652` utilise `r'\N'`.
- Imports éparpillés ou répétés : `tasks.py:12`, `:36`, `:44`, `:892` (4 imports de `.models`), `:1108` (`import re` dans la fonction) ; `views.py:613` (réimport local), `:635-638` (imports en milieu de fichier, `FileResponse` deux fois) ; `serializers.py:33-34`, `:60` ; `admin.py:12`.
- `tasks.py:46` : `import redis` non protégé alors que les autres dépendances optionnelles le sont ; si le paquet manque, tout le module échoue alors que le broker est optionnel.
- `@method_decorator(csrf_exempt)` sur 10 vues DRF (`views.py:42`, `:180`, `:307`, …, y compris une vue en lecture seule, `:449`) : sans effet, `APIView.as_view()` est déjà exempté.
- `config/urls.py:8` : `path('api/', include('rest_framework.urls'))` monte login/logout sous `/api/`.
- `admin.py` : `ClipEdit` non enregistré.
- Frontend : `fetchClips`, `fetchClip`, `updateClip` (`api/clips.js:3-5`), `triggerPipeline` (`api/videos.js:18`) jamais utilisés ; `normalizePath` et les branches `video.file_path`/`downloads_path` (`VideoDetail.jsx:76-94`) inatteignables (le sérialiseur ne renvoie pas `file_path`, `downloads_path` est un dossier).
- `tasks.py:680` : fichier `.ass` temporaire jamais supprimé ; `tasks.py:898` et `vertical_editor.py:51` : `C:\Windows\Fonts\arial.ttf` en dur.
- **Effort** : S.

### A2-22 — Valeurs par défaut contradictoires — **Basse** — [Lu]
- Modèle Whisper : défaut `'tiny'` dans la signature et la docstring (`tasks.py:416-422`), `'small'` chez tous les appelants (`tasks.py:1188`, `:1210`, `views.py:136`, `:498`, `VideoDetail.jsx:60`), `'tiny'` dans `test_transcribe.py:68`.
- Vitesse : bornée à ≥ 0,5 sans maximum à la découpe (`tasks.py:786`), à [0,5 ; 2] au rendu (`tasks.py:965`, `vertical_editor.py:26`) : avec une vitesse 3, on découpe 90 s et on rend 45 s au lieu de 30.
- Volume musique : 0,5 (`tasks.py:871`), 0,7 (`models.py:118`), 0,10 (`MODULE3/config.py:30`). Vitesse par défaut : 1,0 (tâches) contre 1,08 (`MODULE3/config.py:27`).
- Aide de l'interface fausse : `VideoDetail.jsx:478` présente `base` comme plus précis que `small` ; `:482` affirme que le clip est limité au moment détecté alors que `tasks.py:825` impose toujours la durée cible (d'où des clips qui se chevauchent : le filtre anti-chevauchement de `tasks.py:747-756` porte sur les moments, pas sur les clips élargis).
- **Correctif** : un module `defaults.py`/réglages unique, sérialiseur d'options validé (voir A2-25). **Effort** : S.

---

## 3. Gestion d'erreurs, concurrence, robustesse

### A2-23 — Objets Django partagés entre threads et `save()` complets — **Haute** — [Lu]
- Les vues passent l'instance `video` de la requête à un thread (`views.py:55-58`, `:196-237`, `:354-384`, `:494-521`) pendant que les tâches chargent **leur propre** instance (`tasks.py:206`, `:279`, `:425`, `:688`, `:782`) et font des `video.save()` complets : `tasks.py:213`, `:258`, `:269`, `:290`, `:306`, `:317`, `:384`, `:397`, `:411`, `:432`, `:438`, `:447`, `:536`, `:547`, `:695`, `:725`, `:773`, `:791`-`:864`.
- **Impact** : chaque `save()` complet réécrit tous les champs avec les valeurs en mémoire, donc efface ce que l'autre acteur vient d'écrire : `cancel_requested` (A2-05), `metadata` (étape courante, messages, erreurs), `progress_percentage`. `views.py:519` fait un `save()` complet depuis le thread avec un objet potentiellement périmé. `views.py:522` : la vue écrit « étape cut, 20 % » **après** avoir lancé le thread qui écrit « transcribe, 35 % » (`:496`) : ordre non déterministe.
- Aucune protection contre deux exécutions simultanées sur la même vidéo : deux clics créent deux threads qui suppriment/recréent segments et moments (`tasks.py:512`, `:759`) et écrivent les mêmes fichiers `clip_<moment>.mp4`. Relancer la découpe ajoute de nouveaux `Clip` sans supprimer les anciens (`tasks.py:822`).
- Threads `daemon=True` : tués au rechargement automatique de `runserver` ou à l'arrêt ; la vidéo reste en `processing` sans mécanisme de reprise. Les connexions à la base ouvertes par ces threads ne sont jamais fermées (`connection.close()` absent).
- **Correctif** : `update_fields` partout ou `QuerySet.update()` ; ne passer que des identifiants aux threads ; verrou applicatif (champ `run_id`/`locked_at` posé par un `update()` conditionnel) ; un exécuteur unique (`ThreadPoolExecutor(max_workers=1)` avec `close_old_connections()`) ; au démarrage, repasser en `error` les vidéos restées en `processing`.
- **Effort** : M/L.

### A2-24 — `except` trop larges et erreurs avalées — **Moyenne** — [Lu]
- 32 `except Exception` dans `apps/videos/*.py`. Exemples : `tasks.py:235` (toute erreur de téléchargement est supposée venir des sous-titres : on retélécharge tout, et un 403 est donc tenté deux fois) ; `tasks.py:912-913` (échec de chargement du `ClipEdit` réduit à un avertissement : le rendu continue sans les réglages demandés) ; `tasks.py:1034-1035` (`pass`) ; `tasks.py:1068-1069` ; `views.py:622-623` ; `views.py:687-688` ; `serializers.py:46-47`.
- Erreurs rangées dans un JSON fourre-tout : `Video.metadata` contient à la fois le dictionnaire yt-dlp complet (`tasks.py:255`, plusieurs centaines de Ko, renvoyé par l'API de liste : `serializers.py:17`), l'état d'exécution (`current_step`, `current_message`, `current_progress`, `pipeline_task_id`), des résultats (`transcript_path`, `analyzed`, `clips_created`) et dix clés d'erreur (`download_exception`, `transcribe_error`, `transcribe_exception`, `analyze_error`, `cut_error`, `pipeline_exception`, `clip_generation_error`, `<step>_exception`, …). `Clip.metadata` : même mélange (`error`, `render_error`, `render_exception`, `ai_error`, `ai_exception`, `ai_fallback`, `clip_edit`, `origin_clip`).
- `views.py:268-275` : `AsyncResult(task_id)` interroge Redis à chaque sondage si `pipeline_task_id` existe ; si Redis tombe ensuite, la route de statut plante.
- **Correctif** : champs dédiés (`current_step`, `last_error`, `transcript_path`, `source_info` séparé et exclu de la liste) ; exceptions ciblées (`yt_dlp.utils.DownloadError`, `subprocess.CalledProcessError` avec `stderr` journalisé).
- **Effort** : M.

### A2-25 — Entrées non validées côté API — **Moyenne** — [Lu]
- `views.py:27`/`:335-345` : `steps/<str:step>/` accepte n'importe quelle chaîne ; la vidéo passe en `processing`, puis le thread lève `ValueError` → `error`.
- `views.py:485-489` : `int(request.data.get(...))` / `float(...)` sans garde → 500 sur une valeur non numérique ; aucune borne (durée négative, 10 000 clips).
- `PipelineTriggerSerializer` (`serializers.py:152-153`) : `options = JSONField()` sans schéma ; `music_path` et `render_mode` passent tels quels jusqu'à ffmpeg (`tasks.py:1191`, `views.py:153`).
- `views.py:50` : `bool(request.data.get('is_playlist'))` → la chaîne `"false"` vaut `True`.
- Aucune authentification ni permission (`REST_FRAMEWORK` sans `DEFAULT_PERMISSION_CLASSES`, `base.py:114-117`) ; `SECRET_KEY` par défaut `'replace-me'` (`base.py:11`).
- **Correctif** : un `PipelineOptionsSerializer` (champs typés, `ChoiceField`, bornes) partagé par toutes les vues ; convertisseur d'URL restreint aux étapes connues.
- **Effort** : S/M.

### A2-26 — Chemins absolus en base et dossiers partagés par `video_id` — **Moyenne** — [Lu]
- `downloads_path`, `Clip.file_path`, `metadata['transcript_path']` stockent des chemins absolus Windows (`tasks.py:254`, `:533`, `:839`, `:1025`) : déplacer le dépôt ou changer de machine casse toutes les URL (`serializers.py:82-85` renvoie alors `None`).
- Dossiers nommés par l'identifiant YouTube (`tasks.py:223`, `:321`, `:452`, `:808`, `:933`) sans contrainte d'unicité : deux `Video` pour la même URL partagent leurs fichiers, et supprimer l'une efface ceux de l'autre (`views.py:323-328`). Le dossier `clips/<video_id>` n'est jamais supprimé.
- `tasks.py:442` / `:800` / `serializers.py:41-44` : « premier fichier mp4/mkv/webm trouvé » recherché trois fois par `glob`, sans garantie d'ordre ; `tasks.py:459-462` : « premier `.vtt` trouvé », sans contrôle de langue.
- `VideoSerializer` : trois `count()` et un `glob` disque par vidéo à chaque liste (`serializers.py:27-57`) ; `get_segments` : une requête par clip (`:97-104`). Les listes sont sondées toutes les 5 s (A2-28).
- **Correctif** : chemins relatifs à `MEDIA_ROOT`, dossiers nommés par l'UUID du `Video`, champ `source_file` enregistré une fois, `annotate(Count(...))`.
- **Effort** : M.

---

## 4. Frontend

### A2-27 — Route appelée inexistante et client HTTP incohérent — **Basse** — [Lu]
- `api/clips.js:3` : `GET /videos/clips/?page=` ; `urls.py:22-40` n'expose aucune liste `clips/` (seulement `clips/<int:pk>/…`). 404 garanti, mais la fonction n'est appelée nulle part.
- `api/client.js:3-5` : en développement, `baseURL` vaut `http://localhost:8000/api` (appel direct, CORS requis) alors que `vite.config.js:8-17` configure un proxy `/api` et `/media` : deux mécanismes concurrents ; `process.env.NODE_ENV` au lieu de `import.meta.env`. `mediaBase` recalculé par `replace('/api', '')` dans `VideoDetail.jsx:74` et `ClipCard.jsx:13`.
- `api/client.js:14-29` : intercepteur CSRF inutile (aucune session, vues exemptées).
- **Correctif** : `baseURL: '/api'` partout, supprimer les fonctions mortes. **Effort** : S.

### A2-28 — Sondage et cache react-query incohérents — **Haute** (ressenti utilisateur) — [Lu]
- `VideoDetail.jsx:98-102` : le statut n'est sondé que si `video?.status === 'processing'`, mais la requête `['video', id]` (`:69-72`) n'a aucun `refetchInterval`. Après un lancement, `video` est rechargé une fois (`refreshAll`), passe à `processing`, puis n'est plus jamais rechargé : le sondage du statut ne s'arrête jamais, et les compteurs, moments et clips (`:104-114`) ne se mettent pas à jour à la fin du traitement (sauf retour de focus sur l'onglet). Pendant `downloading`, aucun sondage.
- Clés de cache différentes pour les mêmes données : `['videos','list']` (`Videos.jsx:31`), `['videos','latest']` (`Dashboard.jsx:51`), `['clips','videos']` (`Clips.jsx:50`) pour `GET /videos/?page=1` ; `['video','clips',id]` (`VideoDetail.jsx:111`) et `['clips','video',id]` (`Clips.jsx:62`) pour les clips d'une vidéo. Les invalidations de `VideoDetail.jsx:116-125` ne touchent pas les clés de `Clips.jsx`, et la page d'édition n'utilise pas react-query du tout.
- `Videos.jsx:33` et `Clips.jsx:52` : sondage toutes les 5 s en permanence, même sans traitement en cours, d'une liste coûteuse (A2-26).
- Pagination ignorée partout (page 1 en dur : `Videos.jsx:26`, `Clips.jsx:21`, `:26`, `VideoDetail.jsx:112`, `BatchClipEditor.jsx:53`) : au-delà de 20 vidéos ou 20 clips, le reste est invisible ; « Tous les clips » de l'éditeur n'en montre que 20 alors que le backend en traite la totalité (`views.py:576`).
- `Clips.jsx:20-28` redéfinit localement `fetchVideos`/`fetchVideoClips` déjà présents dans `api/videos.js`.
- **Correctif** : fabrique de clés (`queryKeys.videos.list()`, `.detail(id)`, `.clips(id)`, `.status(id)`), un hook `useVideoStatus(id)` dont le `refetchInterval` dépend de sa propre réponse et qui invalide détail/clips/moments au passage à un état terminal ; pagination ou `page_size` explicite.
- **Effort** : M.

### A2-29 — `BatchClipEditor.jsx` : état local, intervalle non nettoyé, erreurs ignorées — **Moyenne** — [Lu]
- `BatchClipEditor.jsx:149-166` : `setInterval` créé dans un gestionnaire de clic, jamais nettoyé au démontage ; plusieurs clics créent plusieurs intervalles ; si un rendu échoue (`status='error'`), `renderedCount` n'atteint jamais le total → sondage infini toutes les 1,5 s.
- `:139-143` : `res.data.errors` jamais lu, « Appliqué avec succès » affiché dès la réponse HTTP (voir A2-03).
- `:154` : un clip `done` compte comme rendu (A2-10).
- `:48-76` : chargement par `useEffect` + `useState` (13 états, `:34-46`) au lieu de react-query ; après application, la liste contient les doublons créés par le backend et la sélection ne suit plus.
- `:116-131` : `setActivePreviewClipId` appelé à l'intérieur d'une fonction de mise à jour d'état (effet de bord, exécutée deux fois en `StrictMode`).
- Composant de 410 lignes avec des lignes JSX de plus de 200 caractères (`:246-335`) ; sections repliables répétées 6 fois à l'identique.
- Contrôles affichés sans effet au rendu : logo, fondus musique, taille/couleur du titre, case « sous-titres » (A2-19).
- **Correctif** : `useQuery` + `useMutation`, sondage par `refetchInterval` conditionnel, composant `Section`, masquer les options non implémentées. **Effort** : M.

### A2-30 — Composants volumineux, états et erreurs — **Basse** — [Lu]
- `VideoDetail.jsx` (494 lignes) : 4 requêtes, 4 mutations, formulaire d'options, aide et liste de clips dans un seul composant. `mutateAsync` sans `try/catch` (`:192`, `:197`, `:202`, `:213`) et `handleRegenerate` hors mutation (`:205-209`) : rejets de promesse non gérés. `busyStep` (`:57`) double `isProcessRunning`. Après suppression, `refreshAll()` relance la requête de la vidéo supprimée avant la navigation (`:142-145`).
- `DownloadProgressModal.jsx:11-41` : sondage à 1 s par `setInterval` manuel ; `onComplete` est dans les dépendances alors que `Dashboard.jsx:72` le recrée à chaque rendu (l'intervalle peut être recréé) ; le `setTimeout` de `:23` n'est pas annulé.
- `AddVideoModal.jsx:25` : lit `e.response.data.detail` alors que DRF renvoie `{source_url: [...]}` pour une URL invalide → message générique.
- Aucun `ErrorBoundary`, aucun état d'erreur sur les `useQuery` (`isError` jamais lu), pas de PropTypes/TypeScript, pas d'ESLint ni de Prettier (`package.json:6-10` : aucun script `lint`/`test`).
- `ClipCard.jsx:64-70` affiche le chemin disque absolu du serveur à l'utilisateur.
- **Effort** : M.

---

## 5. Tests, typage, outillage, documentation

### A2-31 — Aucun test automatisé ; `test_transcribe.py` est un piège — **Haute** — [Vérifié]
- Aucun fichier de test dans le dépôt hors `backend/test_transcribe.py` (recherche sur les fichiers suivis). Pas de `pytest.ini`, pas de CI, pas de linter.
- `backend/test_transcribe.py` n'est pas un test : script sans `if __name__ == '__main__'` qui, à l'import, crée un `Video` (`:37-41`), télécharge depuis YouTube (`:48`) et transcrit (`:68`). Son nom `test_*.py` le fait découvrir par `manage.py test` ou `pytest` lancé depuis `backend/` ; la découverte se fait avant la création de la base de test : l'insertion et le téléchargement visent la base de travail.
- **Correctif** : le déplacer dans `backend/bench/` (ou le supprimer, `bench/run_pipeline.py` existe), puis mettre en place la stratégie de la section 8.
- **Effort** : S (déplacement) / M (premiers tests).

### A2-32 — Fonctions trop longues, typage et nommage — **Moyenne** — [Lu]
- Longueurs : `download_video_or_playlist_task` 139 lignes (`tasks.py:274-412`), `transcribe_video_task` 136 (`:416-551`), `render_vertical_task` 176 (`:871-1046`), `_build_clip_ass_captions` 88 (`:595-682`), `generate_metadata_task` 84 (`:1050-1133`), `ClipEditBatchUpdateView.patch` 72 (`views.py:560-631`). `tasks.py` (1 217 lignes) mélange accès réseau, ffmpeg, NLP, appel IA, formatage ASS et orchestration.
- Typage : annotations sur 5 fonctions utilitaires seulement (`tasks.py:554-595`) ; aucune sur les tâches, vues, sérialiseurs ; pas de mypy/pyright (un `pyrightconfig.json` n'existe que dans `Scripts/MODULE1`).
- Nommage : `Video.video_id` (identifiant YouTube, `models.py:20`) entre en collision de sens avec l'attribut automatique `clip.video_id` / `segment.video_id` (clé étrangère UUID) ; `models.py:52` et `:84` font `hasattr(self, 'video_id')`, toujours vrai. `downloads_path` (dossier), `VideoCancelDownloadView` (annule toute étape), `celery_task_id` (rempli même hors Celery), `schedule_render_and_metadata` (exécute au lieu de planifier en mode local), variables `m`, `s`, `w`, `c`, `ch`, `tp`.
- Chaînes magiques pour statuts et étapes dans 3 fichiers Python et 5 fichiers JSX ; `STEP_PROGRESS`/`STEP_MESSAGES` (`views.py:66-84`) doublés par `STEP_INDEX` (`VideoDetail.jsx:33-41`) et `stepLabels` (`VideoStepPanel.jsx:13-21`).
- Mélange de langues dans les messages et commentaires (français/anglais).
- **Correctif** : découper `tasks.py` en `services/` (`download.py`, `transcription.py`, `analysis.py`, `cutting.py`, `rendering.py`, `ai_metadata.py`) avec des fonctions pures testables et des tâches Celery fines ; renommer `video_id` en `source_id` ; `ruff` + `mypy` progressif.
- **Effort** : L.

### A2-33 — Configuration, dépendances et documentation désalignées — **Basse** — [Lu]
- `requirements.txt` : rien n'est épinglé hors spaCy ; `Django>=4.2` alors que la 6.0.5 est installée ; `opencv-python-headless` et `gunicorn` jamais utilisés ; pas de fichier de dépendances de développement.
- `start.bat:18-21` cherche `backend\venv` alors que l'environnement réel est `.venv` à la racine → utilise le Python global ; `README.md:44-48` documente aussi `venv\Scripts\activate`. `start.bat:74` et `README.md:47-48` lancent `celery beat` alors qu'aucune tâche périodique n'est définie.
- `README.md:9` présente Redis comme prérequis ; le mode sans broker (le seul réellement utilisé) n'est pas documenté.
- `config/celery.py:4` et `manage.py:15` fixent `config.settings.development` ; aucun réglage de production ; `manage.py:16-19` : `try/except ImportError: raise` sans effet.
- `settings/base.py:8-9` insère `backend/vendor` en tête de `sys.path` (paquets tiers versionnés).
- `models.py:32` etc. : `created_at = default=timezone.now` plutôt que `auto_now_add=True`.
- **Effort** : S.

---

## 6. Tableau récapitulatif (trié par sévérité)

| ID | Sévérité | Fichier:ligne | Constat | Effort |
|----|----------|---------------|---------|--------|
| A2-01 | Critique | `Scripts/MODULE3/vertical_editor.py:91,107-108` | `NameError` : `_escape_filter_path`, `_ass_color` non définis | S |
| A2-02 | Critique | `views.py:590-602` + `tasks.py:937-944` | Édition par lot sans effet sur clips rendus, doublons, fichier partagé supprimable | M |
| A2-03 | Critique | `views.py:613-617` | `apply_async` sans broker : HTTP 200, clips bloqués en `processing` | S |
| A2-04 | Haute | `views.py:111-128,198` | `POST /pipeline/` : ni rendu ni métadonnées | S |
| A2-05 | Haute | `views.py:51,107` ; `tasks.py:313,339-341,384,397` | Annulation écrasée ; `cancel_requested` jamais remis à zéro | M |
| A2-06 | Haute | `tasks.py:605-606` vs `:824-829,845` | Sous-titres décalés par rapport à la découpe et à la vitesse | S |
| A2-07 | Haute | `tasks.py:1094-1105` | API Anthropic obsolète + priorité d'opérateurs : repli systématique | S |
| A2-08 | Haute | `tasks.py:548-551,719,1046,1196-1198` | `retry` rejoué 4 fois en synchrone ; échec non détecté par le pipeline | S/M |
| A2-09 | Haute | `serializers.py:168,172-177` | `ImproperlyConfigured` sur `GET/PATCH clips/<id>/edit/` | S |
| A2-10 | Haute | `tasks.py:534,840,862,1056-1075` ; `models.py:75` | Statuts incohérents (`done` ambigu, états bloqués) | M |
| A2-11 | Haute | `tasks.py:320,386-391` | Playlist : une seule vidéo exploitée, fichiers orphelins | M |
| A2-12 | Haute | `views.py:282-285,452-463` ; `tasks.py:405-412` | Erreurs périmées, échec de téléchargement (403) ni journalisé ni affiché | M |
| A2-15 | Haute | `views.py:662-663` ; `config/urls.py:18` | Traversée de répertoires dans `serve_media_range` | S |
| A2-17 | Haute | `tasks.py:203-412,1136-1217` ; `views.py:131-238,494-523` | 3 orchestrateurs, 2 tâches de téléchargement | L |
| A2-23 | Haute | `views.py:55-58,196-237,354-384,494-522` ; `tasks.py:213…864` | Instances partagées entre threads, `save()` complets, pas de verrou | M/L |
| A2-28 | Haute | `VideoDetail.jsx:69-72,98-114` ; `Clips.jsx:50-62` | Sondage sans fin, données non rafraîchies, clés de cache divergentes | M |
| A2-31 | Haute | `backend/test_transcribe.py:37-68` | Aucun test ; faux test exécuté à la découverte | S/M |
| A2-13 | Moyenne | `tasks.py:968-982` | `[v0]` en double dans le rendu de secours | S |
| A2-14 | Moyenne | `tasks.py:490-493` ; `settings/base.py:82-94` | `UnicodeEncodeError` dans les logs ; durée de transcription fausse (8 s affichées pour 1014 s) | S |
| A2-16 | Moyenne | `tasks.py:960-1020` ; `vertical_editor.py:53-61,172` | Rendu dupliqué 3 fois ; `ffmpeg` en dur dans MODULE3 | M |
| A2-18 | Moyenne | racine du dépôt, `Scripts - Copie/` | Dossier copié ; `.env`, cookies, `node_modules`, logs, médias versionnés ; pas de `.gitignore` | S |
| A2-19 | Moyenne | `serializers.py:78-143,162-231` ; `models.py:131-175` | Recopies, affectation de masse non validée, champs et réglages fantômes | M |
| A2-24 | Moyenne | `tasks.py:235,255,912,1034` ; `views.py:268-275,622` | `except` larges, JSON fourre-tout | M |
| A2-25 | Moyenne | `views.py:50,335-345,485-489` ; `serializers.py:152-153` | Entrées non validées | S/M |
| A2-26 | Moyenne | `tasks.py:223,254,442,459` ; `views.py:323-328` ; `serializers.py:27-57` | Chemins absolus, dossiers partagés, requêtes N+1 | M |
| A2-29 | Moyenne | `BatchClipEditor.jsx:34-46,116-166` | Intervalle non nettoyé, erreurs ignorées, 13 états locaux | M |
| A2-32 | Moyenne | `tasks.py:274-412,416-551,871-1046` ; `models.py:20,52,84` | Fonctions de 80 à 176 lignes, typage absent, nommage trompeur | L |
| A2-20 | Basse | `frontend/src/pages/BatchClipEditor.tsx:15-20` | Fichier mort non compilable | S |
| A2-21 | Basse | `tasks.py:46,474-475,495,580-592,674` ; `views.py:613,635-638` | Code mort et scories | S |
| A2-22 | Basse | `tasks.py:416,786,871` ; `VideoDetail.jsx:478,482` | Valeurs par défaut contradictoires, aide fausse | S |
| A2-27 | Basse | `api/clips.js:3` ; `api/client.js:3-29` | Route inexistante (non appelée), proxy doublé | S |
| A2-30 | Basse | `VideoDetail.jsx:192-213` ; `DownloadProgressModal.jsx:11-41` ; `AddVideoModal.jsx:25` | Composants volumineux, promesses non gérées | M |
| A2-33 | Basse | `requirements.txt` ; `start.bat:18-21,74` ; `README.md:9,44-48` | Dépendances non épinglées, script et README désalignés | S |

Total : 33 constats — 3 critiques, 14 hautes, 9 moyennes, 7 basses.

## 7. Quick wins (effort S, gain élevé)

1. **A2-01** — déplacer `_ass_color` / `_escape_filter_path` dans `vertical_editor.py` : débloque le rendu avec sous-titres.
2. **A2-03** — garde `broker_is_available()` et exécution locale dans `ClipEditBatchUpdateView` ; faire lire `errors` au frontend.
3. **A2-09** — `rendered_file_url` en `SerializerMethodField` : supprime une 500 certaine.
4. **A2-07** — passer à l'API Messages, modèle défini dans les réglages : active réellement les titres IA.
5. **A2-06** — utiliser `clip.metadata['start_offset']` pour les sous-titres.
6. **A2-05 (partie simple)** — remettre `cancel_requested=False` au démarrage d'une étape.
7. **A2-14** — `encoding='utf-8'` sur les handlers et chronométrage autour de la boucle des segments.
8. **A2-15** — `safe_join` dans `serve_media_range`.
9. **A2-12 (partie simple)** — `logger.exception` dans `download_video_or_playlist_task` et erreur renvoyée par `/progress/`.
10. **A2-18** — `.gitignore`, retrait de l'index de `node_modules`, `__pycache__`, logs, médias, `.env`, cookies ; suppression de `Scripts - Copie/`.
11. **A2-31** — déplacer `test_transcribe.py` hors de la découverte de tests.
12. **A2-20 / A2-21** — supprimer `BatchClipEditor.tsx`, le bloc de secours `tasks.py:960-1020`, les fonctions d'API mortes.
13. **A2-08 (partie simple)** — retirer les `self.retry` du chemin local et tester `EagerResult.failed()` dans `full_pipeline_task`.

Les corrections 1, 2 et A2-02 (effort M) sont toutes trois nécessaires pour que l'éditeur de clips fonctionne.

## 8. Stratégie de tests minimale

Outils : `pytest` + `pytest-django`, réglages `config.settings.bench` (SQLite, broker vide — déjà présents), `ruff` en contrôle statique. Aucun test ne doit appeler YouTube, Whisper ou l'API Anthropic ; ffmpeg est simulé sauf pour un test de fumée.

**Étape 1 — fonctions pures, sans base ni réseau (≈ 1 jour, protège A2-01, 06, 13, 16)**
- `build_filter_complex` : pour chaque combinaison (blur/bars, miroir, titre, `captions_file`, musique), le graphe se construit sans exception, chaque étiquette n'est définie qu'une fois et `[vout]`/`[aout]` existent. Ce test aurait détecté A2-01 et A2-13.
- `_format_timestamp`, `_format_ass_timestamp`, `_ass_color`, échappement drawtext (apostrophes françaises, deux-points, `%`).
- `_build_clip_ass_captions` avec un petit VTT : temps relatifs au début réel du clip et à la vitesse (A2-06).
- `build_fallback_metadata`, sélection des moments sans chevauchement (à extraire de `analyze_moments_task` en fonction pure).

**Étape 2 — contrat de l'API (≈ 1 jour, protège A2-03, 04, 09, 25, 27)**
- Un test par route de `urls.py` avec `APIClient` : code de retour et forme de la réponse, en particulier `GET/PATCH clips/<id>/edit/` (A2-09), `steps/<étape inconnue>/` → 400, `clips/generate/` avec valeurs non numériques → 400, `batch-edit` sans broker (A2-03).
- `serve_media_range` : plage normale, plage suffixe, plage hors limites, chemin `../` refusé (A2-15).
- Test croisé simple : chaque URL de `frontend/src/api/*.js` correspond à une route Django.

**Étape 3 — machine à états du pipeline, dépendances simulées (≈ 2 jours, protège A2-05, 08, 10, 12, 23)**
- Simuler `yt_dlp.YoutubeDL`, `WhisperModel`, `spacy.load`, `subprocess.run`/`ffmpeg`, `anthropic.Anthropic`.
- Scénario nominal : création → pipeline → statuts successifs attendus, clips `rendered` avec titre.
- Échec à chaque étape (dont téléchargement 403) : statut `error`, erreur lisible via l'API, une seule exécution (pas de 4 tentatives), étapes suivantes non lancées.
- Annulation pendant téléchargement et pendant transcription, puis relance réussie (A2-05).
- Relance d'une étape : pas de clips en double, erreurs précédentes effacées.
- Édition par lot sur un clip déjà rendu : ffmpeg est bien rappelé et le fichier d'origine reste intact (A2-02).
- `generate_metadata_task` avec réponse simulée valide, JSON invalide, absence de clé (A2-07).

**Étape 4 — fumée de bout en bout (optionnelle, marquée `slow`)**
- Une vidéo locale de 10 s générée par ffmpeg (`testsrc` + `sine`) et un VTT fourni : découpe + rendu réels, vérification par `ffprobe` de 1080×1920 et de la durée. Seul test à exécuter réellement ffmpeg ; il valide aussi les points [Probable] sur l'échappement des filtres.

**Frontend (ensuite)** : `vitest` + Testing Library sur `useVideoStatus` (arrêt du sondage à l'état terminal, A2-28) et sur `BatchClipEditor` (affichage des erreurs renvoyées, nettoyage de l'intervalle) ; ESLint avec `react-hooks/exhaustive-deps`.

**Ordre conseillé** : étape 1 avant toute correction (filet de sécurité pour A2-01/06/13), étape 2 en même temps que les quick wins, étape 3 avant la refonte de l'orchestration (A2-17, A2-23).
