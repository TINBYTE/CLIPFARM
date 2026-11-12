# A1 — Audit « Pipeline vidéo et performance CPU »

- Branche : `refonte/audit-perf` — audit en lecture seule (aucun code modifié, aucune transcription lancée ; lecture de fichiers, `ffprobe`, `ffmpeg -h`, puis quelques encodages de vérification de 10 s une fois le CPU libéré, voir §0.4).
- Machine cible : Intel i5-1035G1 (4 cœurs / 8 threads, 15 W), 31,8 Go RAM, pas de GPU. Toutes les recommandations sont CPU uniquement.
- Versions installées dans `.venv` : faster-whisper 1.2.1, ctranslate2 4.7.1, PyAV 17.0.1, spaCy 3.8.14, yt-dlp 2026.3.17, Celery 5.6.3, ffmpeg-python 0.2.0. ffmpeg 8.1 (décodeur AV1 `libdav1d` présent).
- Base de données : PostgreSQL (`backend/config/settings/base.py:51`), pas SQLite.

## 0. Ce qui est mesuré et ce qui est estimé

### 0.1 Chemin réellement exécuté (Redis absent)

`broker_is_available()` (`backend/apps/videos/tasks.py:107-127`) renvoie `False`, donc :

1. `POST /videos` → `VideoListCreateView.perform_create` (`views.py:48-58`) lance un thread démon qui appelle `download_video_or_playlist_task.apply(...)` (exécution « eager » dans le thread).
2. `POST pipeline` → `VideoPipelineView.run_pipeline` (`views.py:196-237`) : thread démon, étapes calculées par `_get_pipeline_steps` (`views.py:111-128`) puis exécutées en série par `_run_video_step` (`views.py:131-165`).
3. Variante `VideoGenerateClipsView.run_workflow` (`views.py:494-519`) : transcription → analyse → découpe → rendu, en série, dans un thread.

Par clip, le chemin actuel fait **2 passes ffmpeg avec 2 encodages libx264** : découpe (`tasks.py:832-837`) puis rendu vertical (`Scripts/MODULE3/vertical_editor.py:172-195`, chargé dynamiquement par `tasks.py:49-86`). Le « fallback » intégré (`tasks.py:959-1020`) n'est pas utilisé tant que MODULE3 se charge (confirmé par le log : `MODULE3 vertical_editor loaded`).

### 0.2 Mesures tirées de `backend/logs/clipfarm.log` (exécution du 2026-05-10, vidéo test `qlw8GQkFrLU`, 661 s, 5 clips de 30 s, mode blur, vitesse 1.0)

Ce sont des horodatages de log existants, pas une mesure contrôlée (charge machine inconnue). Ils donnent l'ordre de grandeur :

| Étape | Durée observée | Part | Source (lignes du log) |
|---|---|---|---|
| Chargement modèle whisper `small` int8 | 4,6 s | <1 % | l.181-182 |
| Transcription whisper `small`, beam 1, int8, CPU | **818 s** (13 min 38 s) pour 661 s d'audio → ~1,24× le temps réel | **~67 %** | l.182-183 |
| Analyse spaCy (412 segments, 408 fenêtres) | 19,4 s | ~1,6 % | l.185-186 |
| Découpe : 5 × encodage libx264 `fast` 1080p | 133 s (29 / 31 / 19 / 33 / 21 s) | ~11 % | l.189-194 |
| Rendu vertical : 5 × libx264 `medium` crf 20 | 247 s (52 / 51 / 45 / 65 / 34 s) ; second run : 258 s | ~20 % | l.196-213, l.246-263 |
| **Total hors téléchargement** | **~1 220 s (~20 min) pour 150 s de clips** | | |

### 0.2 bis Baseline contrôlée (mesure fournie par le coordinateur, même vidéo, 5 clips de 30 s, i5-1035G1)

| Étape | Durée mesurée | Part |
|---|---|---|
| Transcription whisper `small`, int8, beam 1 (342 segments) | **1 013,9 s** → ~1,53× le temps réel | **79,8 %** |
| Analyse spaCy | 8,4 s | 0,7 % |
| Découpe (5 clips, libx264 `fast`) | 95,7 s | 7,5 % |
| Rendu vertical blur (42,0 / 30,7 / 23,4 / 22,1 / 33,6 s) | 151,8 s | 12,0 % |
| Métadonnées | 0,1 s | ~0 % |
| **Total** | **1 270 s (~21 min) pour 150 s de clips** | |

La baseline confirme et accentue le log de mai : la transcription pèse ~80 % du temps, ffmpeg (découpe + rendu) ~19,5 % (247,5 s), l'analyse moins de 1 %. **Le premier levier est whisper, pas ffmpeg.** Elle confirme aussi A1-07 : le log annonce « completed in 8 s » pour une transcription qui en a duré 1 013,9.

### 0.4 Vérifications ffmpeg courtes faites pendant l'audit (CPU libre)

Extrait de 10 s de la source (`-ss 100 -t 10`), sans audio, **une seule exécution par cas** : les rapports entre cas sont indicatifs, les valeurs absolues ne sont pas comparables à la baseline (extrait différent, démarrage du processus inclus). Sorties écrites dans le répertoire temporaire de la session, hors dépôt.

| # | Cas | Durée |
|---|---|---|
| V1 | Décodage AV1 seul, 30 s de source (`-f null`) | 3,0 s (~10× le temps réel) |
| V2 | Graphe actuel (flou pleine résolution), sans encodage (`-f null`) | 10,7 s |
| V3 | Graphe proposé (flou 270x480 + `split`), sans encodage | 5,1 s |
| V4 | Graphe actuel + libx264 `medium` crf 20, depuis la source | 15,9 s |
| V5 | Graphe proposé + libx264 `medium` crf 20 | 16,7 s |
| V6 | Graphe proposé + libx264 `veryfast` crf 21 | **6,9 s** |
| V7 | Graphe actuel + libx264 `veryfast` crf 21 | 12,1 s |
| V8 | Passe de découpe actuelle (libx264 `fast` 1080p + AAC) | 11,7 s |
| V9 | Rendu actuel depuis le fichier découpé (graphe actuel + `medium`) | 19,6 s |
| V10 | Seek à 600 s + décodage d'1 s | 1,4 s |

Lecture :
- Chemin actuel pour 10 s : V8 + V9 = **31,4 s**. Passe unique sans autre changement (V4) : 15,9 s, soit −49 %. Passe unique + flou réduit + `veryfast` (V6) : 6,9 s, soit **~4,5× plus rapide** que le chemin actuel.
- Le flou réduit divise par ~2 le coût des filtres seuls (V2 → V3), mais **n'apporte rien tant que le preset reste `medium`** (V4 ≈ V5) : l'encodeur est alors le goulot. Les deux changements ne paient qu'ensemble (V7 12,1 s → V6 6,9 s).
- Le décodage AV1 est marginal (~1 s pour 10 s de source) : le codec de la source n'est pas un enjeu en 1080p ; le vrai risque de A1-19 est la résolution (4K).
- Qualité : SSIM entre V6 et V4 = 0,9938 (comparaison des deux sorties entre elles, pas à une référence) ; SSIM entre V5 et V4 = 0,9953. Tailles : 422 Ko (V6) contre 640 Ko (V4) — sur cet extrait, `veryfast` crf 21 donne un fichier plus petit. À confirmer visuellement et sur d'autres contenus.
- Vitesse 1.5 avec `fps` avant `setpts` : 6 s de source donnent 121 images à 30 i/s (4,03 s) alors que 180 images ont traversé les filtres : **33 % des images sont filtrées puis jetées** (confirme A1-12).

### 0.3 Source test (ffprobe)

- Vidéo : AV1 Main, 1920x1080, 30000/1001 fps, yuv420p ; audio Opus 48 kHz stéréo ; 661,02 s ; 41,5 Mo (~503 kb/s).
- 120 images clés sur 661 s (une toutes les ~5,5 s en moyenne) : un seek d'entrée décode au pire quelques secondes avant le point voulu.
- `metadata.json` : format choisi `399+251` (AV1 1080p + Opus). Formats H.264 disponibles pour cette vidéo : `136` (avc1 720p, 15,0 Mo) et `137` (avc1 1080p, 52,0 Mo).
- Clip rendu existant (`rendered_22.mp4`) : H.264 High 1080x1920, 30 fps, 900 images, ~1,53 Mb/s vidéo + AAC 127 kb/s.

Les gains marqués « estimation » ou « hypothèse » ne sont pas mesurés. Les seuls chiffres mesurés sont la baseline (§0.2 bis) et les vérifications courtes du §0.4.

---

## 1. Constats — transcription (whisper)

### A1-01 — Transcription whisper plus lente que le temps réel, sans VAD ni batch
- **Fichier:ligne** : `backend/apps/videos/tasks.py:483`, `tasks.py:491`
- **Sévérité** : Critique
- **Impact** : 1 013,9 s mesurés en baseline pour 661 s d'audio (modèle `small`, int8, beam 1 ; 818 s dans le log de mai), soit ~80 % du pipeline. `model.transcribe(audio_path, beam_size=beam_size)` est appelé sans `vad_filter`, sans `language`, sans `cpu_threads`, sans batch. L'ancien script CLI activait pourtant le VAD (`Scripts/MODULE2/transcriber.py:102`, `vad_filter=True`) : c'est une régression par rapport à MODULE2.
- **Correctif proposé** (faster-whisper 1.2.1 installé fournit `BatchedInferencePipeline`, vérifié dans `.venv/Lib/site-packages/faster_whisper/transcribe.py:111,254-295`) :
  ```python
  from faster_whisper import WhisperModel, BatchedInferencePipeline

  model = WhisperModel(model_size, device="cpu", compute_type="int8", cpu_threads=4)
  pipe = BatchedInferencePipeline(model)
  segments, info = pipe.transcribe(
      audio_path,
      language=video.language or None,   # évite la détection et les erreurs de langue
      beam_size=1,
      batch_size=4,                      # à calibrer : 2, 4, 8
      vad_filter=True,                   # défaut du pipeline batché
      condition_on_previous_text=False,
  )
  ```
  Gain : **à mesurer**. Hypothèse prudente : 1,5× à 3× sur la transcription selon la part de silence/musique et l'efficacité du batch sur 4 cœurs. `cpu_threads=4` (cœurs physiques) est à comparer à 8 et à la valeur par défaut (je n'ai pas vérifié la valeur par défaut effective de CTranslate2 quand `cpu_threads=0`).
- **Effort** : S

### A1-02 — Modèle par défaut incohérent (`tiny` / `small`) selon le point d'entrée
- **Fichier:ligne** : `tasks.py:416` (défaut `tiny`), `tasks.py:1188` et `tasks.py:1210` (`small`), `views.py:136` (`small`), `views.py:498` (`'small'` codé en dur, ignore les options), `frontend/src/pages/VideoDetail.jsx:60` (`small`), `backend/test_transcribe.py:68` (`tiny`), `Scripts/MODULE2/config.py:15` (`small`). Le commentaire de `tasks.py:472` dit « faster defaults » alors que le log du 2026-05-10 montre aussi des runs en `beam_size=5` (l.144, l.166), donc la valeur a dépendu de l'environnement.
- **Sévérité** : Haute
- **Impact** : le chemin réel (threads) utilise `small` ; le script de test mesure `tiny`. Les chiffres de `test_transcribe.py` ne représentent donc pas la production. Le choix du modèle est le paramètre qui change le plus le coût (estimation courante : `base` ~2× plus rapide que `small`, `tiny` ~3-4× ; **à mesurer** sur cette machine et à valider en qualité sur la langue réelle des vidéos — la vidéo test est en arabe/darija, où `tiny`/`base` sont nettement moins fiables).
- **Correctif proposé** : une seule source de vérité (`settings.WHISPER_MODEL`, `WHISPER_BEAM_SIZE`, `WHISPER_COMPUTE_TYPE`, `WHISPER_CPU_THREADS`), lue partout ; supprimer le littéral de `views.py:498`. Le besoin fonctionnel est de classer des moments puis d'afficher des sous-titres : envisager `base` pour le scoring, à trancher sur mesure.
- **Effort** : S

### A1-03 — Re-transcription complète quand il n'y a pas de `Moment`, même si les segments existent
- **Fichier:ligne** : `views.py:497-498` ; `tasks.py:512` (suppression systématique des segments)
- **Sévérité** : Haute
- **Impact** : `VideoGenerateClipsView` teste `Moment.objects.filter(video=video).exists()` et non l'existence des segments. Si l'analyse a échoué ou si les moments ont été supprimés, on repaie ~17 min de whisper alors que `Segment` et `transcript.json` sont déjà là. Aucun cache par `(video_id, modèle)`.
- **Correctif proposé** : tester `video.segments.exists()` (comme `_get_pipeline_steps`, `views.py:115`) ; dans `transcribe_video_task`, court-circuiter si `transcript.json` existe pour le même `video_id` + modèle + paramètres (stocker ces paramètres dans `video.metadata['transcript']`), sauf `force=True`.
- **Effort** : S

### A1-04 — `self.retry()` en mode eager relance immédiatement toute la tâche (jusqu'à 3 fois)
- **Fichier:ligne** : `tasks.py:548-551` (transcription), `tasks.py:1046` (rendu), `tasks.py:719`, `tasks.py:1170`
- **Sévérité** : Haute
- **Impact** : sans broker, les tâches sont lancées par `.apply()` ; le `countdown=60` n'est pas respecté et la tâche est rejouée tout de suite. Observé dans le log : transcription `small` démarrée à 17:01:47, échec à 17:12:21,678 (« Video matching query does not exist », vidéo supprimée pendant le traitement) puis redémarrage à 17:12:21,999 (l.143, 154, 156) — soit 10,5 min de CPU perdues puis une nouvelle transcription lancée ; même schéma l.165-170. Pour le rendu : quatre « render started for clip 13 » en 340 ms (l.39-48). Une erreur déterministe (fichier manquant, filtre invalide) coûte donc jusqu'à 4 exécutions.
- **Correctif proposé** : ne pas appeler `self.retry` quand `self.request.is_eager` (ou quand le broker est absent) ; ne réessayer que les erreurs transitoires (réseau yt-dlp), jamais whisper/ffmpeg. Traiter `Video.DoesNotExist` dans `check_cancel_requested` comme une annulation.
- **Effort** : S

### A1-05 — Aucun verrou global : plusieurs transcriptions/rendus peuvent tourner en même temps
- **Fichier:ligne** : `views.py:58`, `views.py:237`, `views.py:384`, `views.py:424`, `views.py:521` (un `threading.Thread(daemon=True)` par requête HTTP)
- **Sévérité** : Haute
- **Impact** : chaque clic crée un thread sans file d'attente. Le log montre une transcription `tiny` démarrée à 17:09:04 pendant qu'une `small` tournait depuis 17:01:47 (l.143-153). Sur 4 cœurs à 15 W, deux whisper (ou whisper + ffmpeg) concurrents se partagent le CPU et s'effondrent tous les deux (sur-souscription des threads). De plus un thread démon meurt sans nettoyage à l'arrêt du serveur (ffmpeg orphelin, statut bloqué sur `processing`).
- **Correctif proposé** : un exécuteur unique au niveau module pour les travaux lourds, et refus/mise en file si la vidéo est déjà `processing` :
  ```python
  from concurrent.futures import ThreadPoolExecutor
  HEAVY_EXECUTOR = ThreadPoolExecutor(max_workers=1, thread_name_prefix="clipfarm-heavy")
  HEAVY_EXECUTOR.submit(run_pipeline)
  ```
- **Effort** : M

### A1-06 — Modèle whisper rechargé à chaque tâche
- **Fichier:ligne** : `tasks.py:483`
- **Sévérité** : Basse
- **Impact** : 2,5 à 5 s par transcription (log l.145, 153, 167, 182), soit <1 % d'une transcription de 13 min. Devient visible seulement pour des lots de vidéos courtes ou une playlist. RAM : `small` int8 reste sous le Go (estimation), sans enjeu avec 31,8 Go.
- **Correctif proposé** : cache module `_WHISPER_MODELS[(model_size, compute_type)]` protégé par un verrou. À faire après A1-01/A1-05, pas avant.
- **Effort** : S

### A1-07 — Le chronométrage loggé de la transcription ne mesure pas le décodage
- **Fichier:ligne** : `tasks.py:490-493`
- **Sévérité** : Moyenne (fiabilité des mesures, confirmé)
- **Impact** : `model.transcribe()` renvoie un générateur paresseux ; le travail réel se fait dans la boucle `for seg in whisper_segments` (`tasks.py:496`). Le message « Transcription … completed in X s » ne couvre donc que l'extraction des features et la détection de langue. Confirmé par la baseline : le log affiche « completed in 8 s » pour 1 013,9 s réelles. Utiliser l'écart « Step 2/5 started/finished ».
- **Correctif proposé** : déplacer `t_end` après la boucle, logger `info.duration`, `info.duration_after_vad`, `info.language` et le ratio temps réel.
- **Effort** : S

### A1-08 — Sous-titres YouTube : langue non précisée, donc chemin rapide `.vtt` aléatoire
- **Fichier:ligne** : `tasks.py:181-186` (pas de `subtitleslangs`), `tasks.py:459-465`
- **Sévérité** : Moyenne
- **Impact** : quand un `.vtt` existe, la transcription est quasi instantanée (c'est le plus gros raccourci possible : ~1 014 s évitées sur la vidéo test). Mais aucune langue n'est demandée : le comportement par défaut de yt-dlp choisit lui-même (je n'ai pas vérifié la règle exacte de cette version — **à vérifier**), et `vtt_files[0]` prend le premier fichier trouvé quelle que soit sa langue. Pour la vidéo test, aucun `.vtt` n'a été écrit dans `raw/qlw8GQkFrLU/`, donc whisper a tourné. Attention : les VTT automatiques YouTube contiennent des lignes « roulantes » dupliquées, ce qui dégrade le scoring et les sous-titres (qualité, pas performance).
- **Correctif proposé** : `subtitleslangs: [video.language, f"{video.language}-orig"]` quand la langue est connue ; sélectionner le `.vtt` par langue ; dédupliquer les cues ; garder whisper comme repli.
- **Effort** : M

---

## 2. Constats — ffmpeg (découpe et rendu)

### A1-09 — Double encodage libx264 par clip (découpe puis rendu)
- **Fichier:ligne** : `tasks.py:832-837` (découpe : `vcodec='libx264', preset='fast'`, CRF par défaut 23) puis `Scripts/MODULE3/vertical_editor.py:172-195` (rendu : libx264 `medium` crf 20) ; même schéma dans l'ancien `Scripts/MODULE2/clip_cutter.py:13-33`
- **Sévérité** : Critique
- **Impact** : par clip : décodage AV1 1080p → encodage H.264 1080p → décodage H.264 → filtres → encodage H.264 1080x1920. La première passe coûte 95,7 s en baseline pour 5 clips (39 % des 247,5 s de ffmpeg) et ne produit qu'un intermédiaire supprimé ensuite. Elle ajoute aussi une perte de génération (CRF 23 puis CRF 20) et 5 fichiers temporaires. Vérification sur 10 s (§0.4) : découpe 11,7 s + rendu 19,6 s = 31,4 s, contre 15,9 s en une passe depuis la source avec le même graphe et le même preset, soit **−49 % sur cet extrait** (une exécution ; à confirmer sur les 5 clips). Le rendu depuis la source AV1 n'est pas plus lent que depuis l'intermédiaire H.264 (15,9 s contre 19,6 s).
- **Correctif proposé** : supprimer l'encodage de découpe ; `cut_clips_task` ne crée que les lignes `Clip` (début/durée), et le rendu lit directement la source avec seek d'entrée (voir §5). Si un aperçu horizontal est nécessaire, le produire à la demande.
- **Effort** : M

### A1-10 — Fond flou calculé en pleine résolution, avec un agrandissement à ~3413x1920 avant recadrage
- **Fichier:ligne** : `Scripts/MODULE3/vertical_editor.py:81-85` ; copie dans `tasks.py:987-994`
- **Sévérité** : Haute
- **Impact** : pour une source 1920x1080, `scale=1080:1920:force_original_aspect_ratio=increase` produit une image d'environ 3413x1920 (6,5 Mpx, soit ~3,2× la source) dont 68 % sont jetés par le `crop` suivant, puis `gblur=sigma=28` traite 1080x1920 sur les 3 plans, 30 fois par seconde. Or un flou aussi fort détruit tout détail : le calculer à 1/4 de résolution puis agrandir donne un résultat visuellement très proche pour ~16× moins de pixels dans le flou et ~40× moins dans le redimensionnement. Vérifié sur 10 s (§0.4) : le coût des filtres seuls passe de 10,7 s à 5,1 s, mais le temps total ne bouge pas avec `medium` (15,9 s contre 16,7 s) car l'encodeur est alors le goulot ; avec `veryfast`, le gain apparaît (12,1 s → 6,9 s, −43 %). **À appliquer avec A1-13, pas seul.** SSIM entre ancien et nouveau graphe : 0,995.
- **Correctif proposé** :
  ```
  [bgsrc]scale=270:480:force_original_aspect_ratio=increase:flags=fast_bilinear,
         crop=270:480,gblur=sigma=7,
         scale=1080:1920:flags=bilinear,setsar=1[bg]
  ```
  (`sigma=7` à 270 px de large ≈ `sigma=28` à 1080 px ; à valider à l'œil. `boxblur` est une alternative à comparer.)
- **Effort** : S

### A1-11 — Double chaîne `fps` + `setpts` sur la même entrée
- **Fichier:ligne** : `vertical_editor.py:65-70` et `vertical_editor.py:81-85` ; `tasks.py:968-973` et `tasks.py:987-992`
- **Sévérité** : Moyenne
- **Impact** : `[0:v]` est consommé deux fois et chaque branche refait `fps=30` puis `setpts`. Le coût de ces deux filtres est faible, mais la structure empêche de factoriser et impose deux files de trames complètes en 1080p. Gain propre : faible, **à mesurer** ; l'intérêt est surtout de rendre possible A1-10 et A1-12.
- **Correctif proposé** : `[0:v]setpts=(PTS-STARTPTS)/{speed},fps=30,split=2[fgsrc][bgsrc]` une seule fois.
- **Effort** : S

### A1-12 — `fps` placé avant `setpts` : des images filtrées puis jetées quand la vitesse est > 1
- **Fichier:ligne** : `vertical_editor.py:66-67`, `vertical_editor.py:82` ; `tasks.py:969-970`, `tasks.py:988-989` ; vitesse par défaut MODULE3 `DEFAULT_SPEED = 1.08` (`Scripts/MODULE3/config.py:27`)
- **Sévérité** : Moyenne
- **Impact** : on normalise à 30 i/s puis on compresse les horodatages : la cadence réelle devient 30 × vitesse (32,4 i/s à 1.08, 45 i/s à 1.5). Aucune option `-r` n'est passée. Vérifié (§0.4) : à vitesse 1.5, 6 s de source produisent 121 images à 30 i/s alors que 180 images ont été filtrées ; ffmpeg supprime l'excédent à l'encodage. Donc 8 % (×1.08) à 33 % (×1.5) des images sont redimensionnées, floutées et superposées pour rien. Sans effet à vitesse 1.0 (cas de la baseline).
- **Correctif proposé** : `setpts` d'abord, `fps=30` ensuite (voir A1-11), plus `-r 30` explicite en sortie.
- **Effort** : S

### A1-13 — Preset x264 `medium` + CRF 20 pour une image dont les 2/3 sont du flou
- **Fichier:ligne** : `Scripts/MODULE3/config.py:19-20` (`CRF = 20`, `PRESET = "medium"`), utilisés à `vertical_editor.py:184-187` ; `tasks.py:1013-1014`
- **Sévérité** : Haute
- **Impact** : sur ce CPU, `medium` en 1080x1920 est le goulot du rendu (V4 ≈ V5 au §0.4 : alléger les filtres ne change rien tant que le preset reste `medium`). Le débit obtenu est déjà bas (1,5 Mb/s) parce que le fond flou se compresse très bien : le surcoût de `medium` rapporte peu. Vérifié sur 10 s (§0.4) : `medium` crf 20 → `veryfast` crf 21 fait passer le rendu de 15,9 s à 12,1 s avec le graphe actuel (−24 %, les filtres deviennent le goulot) et à 6,9 s avec le flou réduit (−57 %). Fichier plus petit sur cet extrait (422 Ko contre 640 Ko), SSIM 0,994 par rapport à la sortie `medium`. Contrôle visuel et autres contenus restent à faire.
- **Correctif proposé** : `-preset veryfast -crf 21 -pix_fmt yuv420p`, valeurs dans la configuration ; garder `medium` comme option « qualité ». Ne pas utiliser `ultrafast` (pas de CABAC ni de B-frames, fichiers beaucoup plus gros).
- **Effort** : S

### A1-14 — Rendu des clips strictement séquentiel
- **Fichier:ligne** : `views.py:145-157`, `views.py:510-512`, `tasks.py:1145-1151`
- **Sévérité** : Moyenne
- **Impact** : un ffmpeg à la fois. x264 utilise bien les 8 threads, mais une partie du graphe de filtres est peu ou pas parallélisée (`ffmpeg -h filter=gblur` annonce « slice threading supported » ; pour `scale` je n'ai pas pu établir le comportement par défaut — **à mesurer**). Lancer 2 rendus en parallèle peut donc apporter un gain, que j'estime modeste (1,2× à 1,5×) et qui peut être nul à cause de la limite thermique de 15 W. À ne tester qu'après A1-09/10/13, qui changent la répartition du coût. Ne pas dépasser 2 processus.
- **Correctif proposé** : `ThreadPoolExecutor(max_workers=N)` autour des `subprocess` de rendu, `N` configurable (défaut 1, essayer 2), jamais pendant une transcription whisper.
- **Effort** : M

### A1-15 — Aucune progression, aucun timeout, aucune annulation pendant ffmpeg
- **Fichier:ligne** : `vertical_editor.py:195` (`subprocess.run(..., stdout=PIPE, stderr=PIPE)`), `tasks.py:836` (`.run(quiet=True)`), `tasks.py:1020` ; annulation vérifiée seulement entre deux clips (`tasks.py:820`, `tasks.py:1146`) ; progression figée par paliers (`views.py:66-74`)
- **Sévérité** : Moyenne
- **Impact** : pendant ~4 min de découpe + rendu (et ~17 min de whisper), l'interface reste sur un pourcentage fixe ; un clic « annuler » n'arrête pas le ffmpeg en cours ; un ffmpeg bloqué bloque le thread indéfiniment. En cas d'échec, `CalledProcessError` ne remonte pas `stderr` dans `render_exception` (`tasks.py:1044` stocke `str(e)`, qui ne contient pas la sortie d'erreur).
- **Correctif proposé** : `subprocess.Popen` avec `-nostats -progress pipe:1`, lecture de `out_time_us` / `progress=end`, mise à jour BD au plus une fois par seconde, `terminate()` si annulation, et journalisation de la fin de `stderr`. Pour whisper : progression = `seg.end / info.duration`.
  ```python
  cmd = [ffmpeg, "-hide_banner", "-nostdin", "-y", "-nostats", "-progress", "pipe:1", ...]
  proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
  for line in proc.stdout:
      if line.startswith("out_time_us="):
          value = line.split("=", 1)[1].strip()
          if value.isdigit():
              report(int(value) / 1e6 / output_duration)
  ```
  (Lire `stderr` dans un thread séparé ou le rediriger vers un fichier pour éviter un blocage de tube.)
- **Effort** : M

### A1-16 — Source supprimée après rendu : ré-édition impossible ou de troisième génération
- **Fichier:ligne** : `tasks.py:1030-1035` (suppression du clip découpé), `tasks.py:1025` (`file_path` pointe ensuite vers le rendu), `tasks.py:937-944` (court-circuit si la source est déjà dans le dossier rendu), `views.py:590-618`
- **Sévérité** : Haute (fonctionnel + performance)
- **Impact** : après le premier rendu, `clip.file_path` désigne le fichier vertical et l'intermédiaire est supprimé. Une ré-édition (`ClipEditBatchUpdateView`) duplique le clip avec ce même `file_path` ; `render_vertical_task` voit `src.parent == out_dir` et retourne « rendered » sans rien encoder : les réglages (sous-titres, titre, miroir, vitesse) ne sont, d'après ma lecture du code, jamais appliqués. Sans ce court-circuit, on re-flouterait une image déjà verticale. Par ailleurs `views.py:614` appelle `apply_async` : sans Redis, cet appel échoue ou attend la connexion au broker dans la requête HTTP (comportement exact **à vérifier**).
- **Correctif proposé** : rendre toujours depuis la source brute + `start_offset`/durée stockés dans `Clip.metadata` (déjà écrits à `tasks.py:842-848`). C'est une conséquence directe de A1-09 : plus d'intermédiaire, donc plus rien à supprimer, et la ré-édition coûte une seule passe.
- **Effort** : M (inclus dans A1-09)

### A1-17 — Seek `-ss` : correct aujourd'hui, à conserver dans la passe unique
- **Fichier:ligne** : `tasks.py:833` (`ffmpeg.input(source_file, ss=start)` → `-ss` avant `-i`), `Scripts/MODULE2/clip_cutter.py:16-19`
- **Sévérité** : Basse (pas de défaut)
- **Impact** : le seek est déjà côté entrée (rapide, positionnement sur l'image clé précédente puis décodage jusqu'au point exact). Avec une image clé toutes les ~5,5 s sur la source test, le surcoût est de quelques secondes de décodage AV1 au pire. Les durées de découpe du log ne croissent d'ailleurs pas avec la position (33 s à 558 s contre 29 s à 0 s).
- **Correctif proposé** : garder `-ss` et `-t` avant `-i` dans la commande unique. Ne jamais placer `-ss` après `-i` (décodage de toute la vidéo depuis le début).
- **Effort** : S

### A1-18 — Détails du graphe et de la ligne de commande
- **Fichier:ligne** et points :
  - `vertical_editor.py:130` : `copy[vout]` recopie chaque image 1080x1920 ; remplacer par `null` ou terminer la chaîne sur le dernier filtre utile.
  - `vertical_editor.py:134` + `vertical_editor.py:174` (et `tasks.py:1000`, `1003`) : boucle musique en double (`-stream_loop -1` **et** `aloop=loop=-1:size=2147483647`). `aloop` met des échantillons en mémoire ; garder seulement `-stream_loop -1` avec `amix=duration=first`.
  - `vertical_editor.py:172` : binaire `"ffmpeg"` codé en dur alors que `tasks.py:130-147` résout `FFMPEG_BINARY` → deux binaires potentiellement différents (PATH contre imageio-ffmpeg).
  - Pas de `-nostdin`, pas de `-hide_banner`, pas de `-b:a` (`vertical_editor.py:175-193`).
  - `tasks.py:968-982` (fallback) : la chaîne `fg` se termine par `[v0]`, puis on ajoute `,hflip` et de nouveau `[v0]` → graphe invalide si le miroir est actif. Code mort tant que MODULE3 se charge, mais faux.
- **Sévérité** : Basse
- **Impact** : gains individuels négligeables à faibles ; surtout de la robustesse.
- **Effort** : S

---

## 3. Constats — téléchargement (yt-dlp)

### A1-19 — Aucun `format` demandé : codec et résolution laissés au hasard (AV1 ici, potentiellement 4K)
- **Fichier:ligne** : `tasks.py:174-187` (`build_ydl_options` ne définit ni `format` ni `format_sort`) ; à comparer à `Scripts/MODULE1/downloader.py:150-159`, qui plafonnait la hauteur et préférait le mp4
- **Sévérité** : Haute
- **Impact** : yt-dlp prend « le meilleur » : pour la vidéo test, AV1 1080p + Opus en `.webm` ; pour une vidéo publiée en 1440p/2160p, ce serait du VP9/AV1 4K, soit 4× plus de pixels à décoder et à redimensionner à chaque clip sur un CPU 15 W. Or, en mode blur avec une source paysage, l'image utile fait 1080 px de large (1080x608) : **une source 720p (1280x720) suffit sans agrandissement** ; le 1080p n'apporte qu'un sous-échantillonnage un peu plus fin. Pour la vidéo test, le format `136` (avc1 720p) pèse 15,0 Mo contre 32,6 Mo pour l'AV1 1080p téléchargé. Le décodage AV1 1080p par `libdav1d` est mesuré à ~10× le temps réel (3,0 s pour 30 s, §0.4) : le codec n'est donc pas un problème en 1080p. Le risque réel est la résolution non plafonnée (1440p/2160p), plus le poids du téléchargement.
- **Correctif proposé** :
  ```python
  options.update({
      "format": "bv*[height<=1080]+ba/b[height<=1080]",
      "format_sort": ["res:1080", "vcodec:h264", "acodec:m4a"],
      "merge_output_format": "mp4",
  })
  ```
  Tester aussi `res:720` : moins de pixels à décoder et à réduire, qualité finale quasi identique en mode blur — à valider visuellement. Vérifier la syntaxe `format_sort` sur la version installée avant intégration.
- **Effort** : S

### A1-20 — Double extraction des métadonnées et `noplaylist` inversé possible
- **Fichier:ligne** : `tasks.py:219-220` puis `tasks.py:233-234` ; `tasks.py:297-298` puis `tasks.py:353-355`
- **Sévérité** : Basse
- **Impact** : `extract_info(download=False)` puis `download([url])` refont l'extraction réseau (quelques secondes par vidéo ; sensible sur une playlist, et augmente le risque de limitation côté plateforme). En cas d'échec des sous-titres, tout le téléchargement est relancé (`tasks.py:235-243`, `tasks.py:356-365`).
- **Correctif proposé** : un seul `extract_info(url, download=True)` avec un `outtmpl` basé sur `%(id)s`, ou `ydl.process_ie_result(info, download=True)` ; `ignoreerrors` ciblé sur les sous-titres au lieu d'un second téléchargement.
- **Effort** : S

### A1-21 — `video.save()` à chaque appel du `progress_hook`
- **Fichier:ligne** : `tasks.py:330-347` (écriture à `tasks.py:341` et `tasks.py:347`)
- **Sévérité** : Basse
- **Impact** : yt-dlp appelle le hook plusieurs fois par seconde ; chaque appel fait un `UPDATE` PostgreSQL, même si le pourcentage n'a pas changé. Coût CPU faible (BD locale), mais des centaines à milliers d'écritures inutiles par vidéo.
- **Correctif proposé** : n'écrire que si le pourcentage entier change et au plus une fois par seconde :
  ```python
  if overall > video.progress_percentage and time.monotonic() - last_write[0] >= 1.0:
      last_write[0] = time.monotonic()
      Video.objects.filter(pk=video.pk).update(progress_percentage=overall, updated_at=timezone.now())
  ```
- **Effort** : S

---

## 4. Constats — analyse, base de données, E/S, mémoire

### A1-22 — spaCy : pipeline complet rechargé à chaque tâche et chaque segment analysé 5 fois
- **Fichier:ligne** : `tasks.py:716` (`spacy.load` par tâche), `tasks.py:731-743` (fenêtre glissante pas de 1, `nlp(text)` par fenêtre), `tasks.py:737-738`
- **Sévérité** : Basse (0,7 % du temps ; le vrai sujet est la pertinence du score)
- **Impact** : 8,4 s en baseline (19,4 s dans le log de mai pour 408 fenêtres). Avec `window_size=5` et un pas de 1, chaque segment passe 5 fois dans tok2vec + tagger + parser + NER + lemmatizer, alors qu'on ne compte que `doc.ents` et `doc.noun_chunks`. Coût linéaire : ~1 min pour une vidéo d'une heure. Faible devant whisper aujourd'hui, mais deviendra visible quand whisper sera accéléré.
- **Correctif proposé** : analyser chaque segment une seule fois avec `nlp.pipe`, puis sommer par fenêtre :
  ```python
  nlp = _get_nlp(model_name)   # cache module, exclude=["lemmatizer"]
  per_seg = [len(d.ents) + 0.5 * sum(1 for _ in d.noun_chunks)
             for d in nlp.pipe((s.text for s in segments), batch_size=64)]
  # score(i) = sum(per_seg[i:i+window_size]) via sommes cumulées
  ```
  Gain estimé ~4-5× sur l'étape (**à mesurer**). Le score diffère légèrement (entités à cheval sur deux segments) : à valider. `noun_chunks` exige le parser, `ents` le NER ; seul le lemmatizer peut être exclu sans risque.
  Remarque hors performance : `tasks.py:712-713` choisit `en_core_web_sm` dès que la langue n'est pas `fr`, et `Video.language` est vide par défaut (`models.py:22`). La vidéo test est en arabe : le score calculé par un modèle anglais sur du texte arabe n'a pas de sens, donc ce temps est dépensé pour un classement quasi aléatoire. L'ancien scoreur à expressions régulières (`Scripts/MODULE2/segment_scorer.py:36-66`) coûtait quelques millisecondes.
- **Effort** : S

### A1-23 — `check_cancel_requested` : une requête BD par segment, par cue et par fenêtre, avec rechargement de `metadata`
- **Fichier:ligne** : définition `tasks.py:190-200` ; appels en boucle `tasks.py:463` (par cue VTT), `tasks.py:497` (par segment whisper), `tasks.py:732` (par fenêtre spaCy)
- **Sévérité** : Moyenne
- **Impact** : ~820 `SELECT` pour la vidéo test (412 segments + 408 fenêtres), proportionnel à la durée. Chaque appel recharge le champ JSON `metadata`. Quand la vidéo est passée par `download_video_task` (chemin `full_pipeline_task`, `tasks.py:1187`, ou `test_transcribe.py:48`), `metadata` contient tout le dictionnaire yt-dlp (`tasks.py:255`) : le `metadata.json` de la vidéo test pèse 660 Ko, donc chaque vérification transfère et désérialise ~660 Ko, et chaque `video.save()` sans `update_fields` (ex. `tasks.py:213`, `258`, `432`, `536`, `695`, `773`, `791`, `864`) le réécrit. Sur le chemin par défaut (`download_video_or_playlist_task`), `metadata` reste petit et le coût est faible. Dans la boucle VTT (`tasks.py:462-465`), la vérification par cue n'a aucun intérêt : la lecture dure quelques millisecondes.
- **Correctif proposé** : limiter dans le temps et ne lire que le nécessaire ; ne plus stocker le dictionnaire yt-dlp complet en base (garder titre, durée, langue, format ; le reste est déjà dans `metadata.json`).
  ```python
  def cancel_requested(video_pk, state, min_interval=2.0):
      now = time.monotonic()
      if now - state.get("t", 0.0) < min_interval:
          return state.get("v", False)
      state["t"] = now
      state["v"] = Video.objects.filter(pk=video_pk, cancel_requested=True).exists()
      return state["v"]
  ```
- **Effort** : S

### A1-24 — Insertion des segments un par un
- **Fichier:ligne** : `tasks.py:511-514` ; idem moments `tasks.py:760-768`
- **Sévérité** : Basse
- **Impact** : 412 `INSERT` dans une transaction (moins d'une seconde ici) ; plusieurs milliers pour une vidéo longue.
- **Correctif proposé** : `Segment.objects.bulk_create([Segment(video=video, **s) for s in segments], batch_size=500)`.
- **Effort** : S

### A1-25 — Fichier de sous-titres ASS : relecture du VTT par clip et décalage temporel faux
- **Fichier:ligne** : `tasks.py:645` (relecture/parse du VTT complet à chaque clip), `tasks.py:605-608` (fenêtre = `moment.start_time` → `moment.end_time`), à comparer à `tasks.py:826-829` (le clip commence réellement à `midpoint - half`, stocké dans `metadata['start_offset']`, `tasks.py:845`) ; `tasks.py:680` (fichier dans le répertoire temporaire, jamais supprimé)
- **Sévérité** : Moyenne (surtout fonctionnel)
- **Impact** : coût de relecture négligeable. En revanche les sous-titres sont calés sur le début du moment (quelques secondes, 5 segments) alors que le clip de 30 s est centré sur son milieu : d'après ma lecture, les sous-titres sont décalés d'environ `(durée_clip − durée_moment)/2` et ne couvrent que la durée du moment ; la vitesse (`setpts`) n'est pas non plus répercutée sur les horodatages. Un rendu « réussi » peut donc devoir être refait, ce qui est le pire coût CPU. À confirmer sur un rendu réel.
- **Correctif proposé** : utiliser `clip.metadata['start_offset']` et la durée source du clip, diviser les temps par la vitesse, écrire l'ASS à côté du rendu et le supprimer après encodage.
- **Effort** : S

### A1-26 — Clips qui se chevauchent : encodages redondants
- **Fichier:ligne** : `tasks.py:747-756` (non-chevauchement testé sur les fenêtres de segments, courtes) contre `tasks.py:824-829` (clip de `clip_duration` centré)
- **Sévérité** : Moyenne
- **Impact** : le log montre des clips démarrant à 0,00 s, 27,30 s et 56,80 s pour 30 s chacun, puis 558,00 s et 624,15 s (ce dernier dépasse la fin de la vidéo à 661 s). Les moments sont dédupliqués sur leur durée de fenêtre, pas sur la durée finale du clip : on peut encoder plusieurs fois presque le même passage.
- **Correctif proposé** : tester le chevauchement sur l'intervalle final `[start, start + cut_duration]` dans la sélection et borner à la durée de la vidéo.
- **Effort** : S

### A1-27 — Mémoire et disque : pas de contrainte, mais nettoyage absent
- **Fichier:ligne** : `tasks.py:450` et `tasks.py:491` (whisper décode tout l'audio en mémoire), `tasks.py:823` (intermédiaires dans `media/videos/clips/`), dossiers `backend/tmp_dl*`
- **Sévérité** : Basse
- **Impact** : audio 16 kHz mono float32 ≈ 64 Ko/s, soit ~42 Mo pour la vidéo test et ~690 Mo pour 3 h : sans enjeu avec 31,8 Go. Le graphe ffmpeg actuel manipule des images ~3413x1920 (A1-10), sans risque mémoire. Côté disque : source conservée (bien, nécessaire à la passe unique), intermédiaires supprimés seulement si le rendu réussit, fichiers ASS temporaires jamais supprimés, sorties jamais purgées. La RAM disponible ne peut pas compenser le CPU ; elle autorise seulement de garder les modèles whisper et spaCy chargés.
- **Correctif proposé** : supprimer les intermédiaires (A1-09), nettoyer les ASS, politique de purge des rendus.
- **Effort** : S

### A1-28 — Reprise partielle mais pas de cache explicite
- **Fichier:ligne** : `views.py:111-128` (reprise par étapes, correcte), `tasks.py:1186-1198` (`full_pipeline_task` rejoue tout, y compris le téléchargement), `tasks.py:822` (nouveaux `Clip` à chaque découpe, sans réutilisation)
- **Sévérité** : Moyenne
- **Impact** : `_get_pipeline_steps` évite de refaire les étapes terminées, mais l'étape `pipeline` de `VideoStepActionView` (`views.py:163-164`) passe par `full_pipeline_task`, qui relance transcription (13 min) et analyse sans condition. Aucun rendu n'est identifié par ses paramètres : relancer « render » avec les mêmes réglages refait tout (ou rien, voir A1-16).
- **Correctif proposé** : clé de cache par étape — transcription : `(video_id, modèle, langue, vad)` ; rendu : empreinte de `(video_id, début, durée, mode, vitesse, réglages, preset, crf)` dans le nom du fichier ou `Clip.metadata`, et saut si le fichier existe.
- **Effort** : M

---

## 5. Pipeline cible : une seule passe ffmpeg par clip, depuis la source

Principe : `cut_clips_task` n'encode plus rien ; il enregistre `start` et `duration` (durée source) par clip. Le rendu lit la source brute avec seek d'entrée. Une seule passe = un décodage, un graphe, un encodage.

```
ffmpeg -hide_banner -nostdin -y -nostats -progress pipe:1 \
  -ss {start:.3f} -t {src_duration:.3f} -i "{source}" \
  -filter_complex "
    [0:v]setpts=(PTS-STARTPTS)/{speed},fps=30,split=2[fgsrc][bgsrc];
    [fgsrc]scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1[fg];
    [bgsrc]scale=270:480:force_original_aspect_ratio=increase:flags=fast_bilinear,crop=270:480,
           gblur=sigma=7,scale=1080:1920:flags=bilinear,setsar=1[bg];
    [bg][fg]overlay=(W-w)/2:(H-h)/2[vbase];
    [vbase]subtitles=filename='{ass}'[vout];
    [0:a]atempo={speed}[aout]" \
  -map "[vout]" -map "[aout]" \
  -c:v libx264 -preset veryfast -crf 21 -pix_fmt yuv420p -r 30 \
  -c:a aac -b:a 128k -movflags +faststart "{out}"
```

Variantes :
- Mode `bars` : remplacer les branches `bgsrc`/`overlay` par `pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black` (pas de `split`).
- Miroir : `hflip` ou `vflip` juste après `fps=30` (une seule fois, avant `split`).
- Titre : `drawtext` après `subtitles`. Sans sous-titres ni titre : `[bg][fg]overlay=...[vout]` directement (pas de filtre `copy`).
- Musique : ajouter `-stream_loop -1 -i "{music}"` et `[1:a]volume={v}[a1];[a0][a1]amix=inputs=2:duration=first[aout]` (sans `aloop`).

Points de vigilance (à vérifier lors de l'implémentation) :
1. Avec `-ss` avant `-i`, les horodatages repartent de zéro : les temps du fichier ASS doivent être relatifs au début réel du clip (`start_offset`) et divisés par la vitesse (voir A1-25).
2. `-t` placé avant `-i` borne la durée **source** ; la sortie dure `src_duration / speed`.
3. `force_divisible_by` et `sigma=7` sont à valider sur un rendu réel ; l'équivalence visuelle du flou réduit est une hypothèse.
4. `atempo` accepte 0,5 à 2,0 par instance, cohérent avec le bornage existant (`vertical_editor.py:26`).
5. Source verticale ou carrée : `force_original_aspect_ratio` gère le cas, à tester.

Nombre de passes par clip : **2 encodages → 1**. Aucun fichier intermédiaire, ré-édition possible à tout moment depuis la source (résout A1-16).

Ordre de grandeur attendu sur la vidéo test. ffmpeg : le rapport mesuré sur 10 s (31,4 s → 6,9 s, §0.4) appliqué aux 247,5 s de la baseline donnerait ~55 à 80 s — extrapolation d'une seule exécution sur un seul extrait, à confirmer sur les 5 clips. Transcription : 1 014 s → 350 à 650 s à modèle égal (A1-01), hypothèse non mesurée. Le total passerait de ~21 min à ~7-12 min ; au-delà, seul un changement de modèle whisper ou l'usage des sous-titres existants (A1-02, A1-08) réduit encore le temps.

---

## 6. Tableau récapitulatif (trié par ratio gain/effort décroissant)

| # | Constat | Sévérité | Gain estimé (à mesurer) | Effort |
|---|---|---|---|---|
| A1-01 | Whisper sans VAD, sans batch, sans `cpu_threads`/`language` | Critique | 1,5-3× (hypothèse) sur 80 % du pipeline | S |
| A1-13 + A1-10 | x264 `veryfast` crf 21 **et** flou réduit (à faire ensemble) | Haute | rendu −57 % mesuré sur 10 s (15,9 → 6,9 s) ; −24 % pour le preset seul, ~0 % pour le flou seul | S |
| A1-02 | Modèle par défaut incohérent tiny/small | Haute | ~2× si `base` acceptable ; mesures fiables | S |
| A1-04 | `retry` eager : tâches lourdes rejouées jusqu'à 4× | Haute | évite 10+ min perdues par échec (observé) | S |
| A1-03 | Re-transcription si pas de `Moment` | Haute | ~17 min évitées par relance | S |
| A1-19 | Pas de `format` yt-dlp (résolution non plafonnée, risque 4K) | Haute | nul sur la vidéo test (AV1 1080p décodé à ~10×) ; évite le cas 4K | S |
| A1-09 | Double encodage découpe + rendu | Critique | −49 % du temps ffmpeg mesuré sur 10 s (31,4 → 15,9 s) | M |
| A1-16 | Source supprimée, ré-édition inopérante | Haute | correction fonctionnelle (liée à A1-09) | M |
| A1-05 | Pas de verrou global, traitements concurrents | Haute | évite l'effondrement en cas de double lancement | M |
| A1-12 | `fps` avant `setpts` (images filtrées puis jetées) | Moyenne | 8-33 % des images filtrées en trop si vitesse > 1 (vérifié) | S |
| A1-11 | Double chaîne `fps`/`setpts` → `split` | Moyenne | faible ; prérequis A1-10/12 | S |
| A1-22 | spaCy : 5× trop de travail, modèle rechargé | Basse | ~4-5× sur 8,4 s (négligeable aujourd'hui) | S |
| A1-23 | `check_cancel_requested` par segment + `metadata` volumineux | Moyenne | faible à moyen selon le chemin | S |
| A1-26 | Clips chevauchants | Moyenne | évite des rendus redondants | S |
| A1-25 | ASS : décalage temporel, relecture VTT | Moyenne | évite des re-rendus | S |
| A1-07 | Chronométrage whisper faux | Moyenne | fiabilité des mesures | S |
| A1-08 | Sous-titres yt-dlp sans langue | Moyenne | ~17 min évitées quand un VTT correct existe | M |
| A1-15 | Pas de progression/timeout/annulation ffmpeg | Moyenne | ergonomie, CPU libéré à l'annulation | M |
| A1-28 | Pas de cache par paramètres | Moyenne | évite les recalculs | M |
| A1-14 | Rendu séquentiel | Moyenne | 1,2-1,5× incertain | M |
| A1-06 | Modèle whisper rechargé | Basse | 3-5 s par vidéo | S |
| A1-21 | `save()` dans le `progress_hook` | Basse | écritures BD inutiles | S |
| A1-24 | `INSERT` unitaires | Basse | <1 s ici | S |
| A1-20 | Double extraction yt-dlp | Basse | quelques secondes par vidéo | S |
| A1-18 | `copy`, double boucle musique, binaire ffmpeg en dur, fallback invalide | Basse | robustesse | S |
| A1-27 | Nettoyage disque/temp | Basse | hygiène | S |
| A1-17 | Seek `-ss` (déjà correct) | Basse | aucun | S |

## 7. Quick wins (gain élevé, effort S)

1. **A1-01** — `BatchedInferencePipeline` + `vad_filter=True` + `cpu_threads=4` + `language` explicite.
2. **A1-13** — `PRESET = "veryfast"`, `CRF = 21` dans `Scripts/MODULE3/config.py:19-20` (deux lignes) : −24 % mesuré seul.
3. **A1-10** — flou calculé en 270x480 puis agrandi (`vertical_editor.py:81-85`) : sans effet seul, −57 % cumulé avec A1-13.
4. **A1-02** — une seule valeur de modèle whisper, partagée par vues, tâches, test et interface.
5. **A1-04** — ne plus appeler `self.retry` en mode eager pour whisper et ffmpeg.
6. **A1-03** — tester `segments.exists()` au lieu de `Moment.exists()` avant de re-transcrire.
7. **A1-19** — `format`/`format_sort` yt-dlp plafonné à 1080p (garde-fou contre le 4K ; pas de gain sur la vidéo test).
8. **A1-11 + A1-12** — `setpts` puis `fps=30` puis `split`, une seule fois.
9. **A1-22, A1-23, A1-21** — `nlp.pipe` par segment, vérification d'annulation limitée dans le temps, écriture de progression limitée.

Chantier structurant ensuite (effort M) : **A1-09 + A1-16** (passe unique depuis la source), puis **A1-05** et **A1-15** (file unique, progression et annulation).

## 8. Protocole de mesure suggéré

Changer un seul paramètre à la fois, sur la vidéo test, machine au repos et sur secteur, trois répétitions :
1. Transcription : `small` actuel, puis +VAD, puis +batch (2/4/8), puis `cpu_threads` 4 contre 8, puis `base`. Relever durée, `duration_after_vad`, nombre de segments.
2. Rendu d'un clip de 30 s : actuel (2 passes), puis passe unique, puis +flou réduit, puis `veryfast`. Relever durée, taille, contrôle visuel. Isoler le coût des filtres avec une sortie `-f null -` et celui de l'encodage en retirant le flou.
3. Décodage seul de la source : `-i source -f null -` pour l'AV1 1080p et pour un H.264 720p/1080p, afin de trancher A1-19.
4. Parallélisme : 1 contre 2 rendus simultanés, après les optimisations précédentes.
