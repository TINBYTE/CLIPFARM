# A6 — Veille bibliothèques (ClipFarm)

Date de la veille : 10–11 novembre 2026. Machine cible : Intel i5-1035G1 (4 cœurs / 8 threads), 31,8 Go RAM, aucun GPU, Windows 11, Python 3.13, ffmpeg 8.1, Node 22.

## Méthode et limites

- Chaque date, version, licence et compatibilité vient d'une source consultée pendant cette session (URL en fin de document). Trois types de sources ont été interrogés par script :
  - **PyPI** `https://pypi.org/pypi/<paquet>/json` : dernière version, date de mise en ligne, licence, `requires_python`, noms des wheels (présence de `win_amd64` cp313 / abi3 / `py3-none`).
  - **npm** `https://registry.npmjs.org/<paquet>` : dernière version, date, licence, `peerDependencies`.
  - **GitHub** : `https://api.github.com/repos/<owner>/<repo>` (étoiles, licence SPDX, `archived`, `pushed_at`), `https://github.com/<owner>/<repo>/commits.atom` (date du dernier commit de la branche par défaut) et `releases.atom` (dernière release).
- « Récent » = activité après novembre 2025.
- **Aucun benchmark n'a été lancé.** Les chiffres de performance cités sont ceux publiés par les projets, sur d'autres machines que la nôtre ; ils ne sont pas transposables tels quels. Tout le reste est marqué « à mesurer ».
- « non vérifié » = point que je n'ai pas pu confirmer dans une source pendant la session.
- Un wheel « pur » (`py3-none-any`) s'installe sur Python 3.13 sans compilation. Pour les paquets natifs, la colonne « intégration » cite le wheel Windows constaté.

### Écarts constatés entre le venv actuel et les dernières versions

| Paquet | Installé | Dernière version (PyPI, date) | Remarque |
|---|---|---|---|
| yt-dlp | 2026.3.17 | 2026.10.26 (2026-10-26) | Mise à jour nécessaire, voir § 1.1 |
| faster-whisper | 1.2.1 | 1.2.1 (2025-10-31) | À jour ; dépôt actif (commit 2026-11-10) mais pas de release depuis 12 mois |
| ctranslate2 | 4.7.1 | 4.9.0 (2026-11-10), wheel `cp313-win_amd64` | Mise à jour possible ; gain non vérifié |
| av (PyAV) | 17.0.1 | 19.0.2 (2026-10-21), wheel `cp312-abi3-win_amd64` | PySceneDetect 0.7.2 annonce le support de PyAV 19 |
| opencv-python-headless | 4.13 | 5.0.0.93 (2026-07-02), wheel `cp37-abi3-win_amd64` | Version majeure 5 : YuNet a un nouveau modèle à dimensions dynamiques pour OpenCV 5 (§ 2.4) |
| onnxruntime | 1.26 | 1.31.1 (2026-10-26), wheel `cp313-win_amd64` | — |
| ffmpeg-python | 0.2.0 | 0.2.0 (2019-07-06) | Abandonné, voir § 3.3 |
| Django | 6.x | 6.1.3 (2026-11-03) | — |

---

## 0. Priorité : la transcription (80 % du temps mesuré)

Mesure fournie par le coordinateur : faster-whisper `small` int8, beam 1 → 1014 s pour 661 s d'audio arabe/darija, soit un facteur temps réel de 1,53 (plus lent que le temps réel).

### 0.1 Ce que disent les sources

- **Chiffre publié de référence** (README faster-whisper, modèle `small`, CPU i7-12700K, 8 threads, beam 5) : faster-whisper int8 = 1 min 42 s ; faster-whisper int8 avec `batch_size=8` = 51 s ; whisper.cpp fp32 = 2 min 05 s ; whisper.cpp + OpenVINO = 1 min 45 s ; openai/whisper = 6 min 58 s. La durée de l'audio de test n'a pas été relevée dans cette session (non vérifié). Enseignement utilisable : sur CPU, **le mode par lots divise le temps par 2 environ** par rapport au mode séquentiel, au prix de plus de RAM (3608 Mo contre 1477 Mo).
- **Le i7-12700K n'est pas notre machine.** Aucun chiffre publié n'a été trouvé pour un i5-1035G1. Le fil de benchmarks whisper.cpp (issue #89) contient une ligne pour un i5-1135G7 (4 cœurs / 8 threads, portable) : modèle `medium`, 8 threads, encodeur ≈ 24,9 s pour une passe — soit de l'ordre du temps réel pour le seul encodeur `medium`. Les modèles de taille `large` (dont `turbo`, qui garde l'encodeur large) seront donc très probablement plus lents que le temps réel sur notre machine : à mesurer, mais ne pas en attendre un gain de vitesse.
- **Paramètres par défaut de `WhisperModel.transcribe`** (code source `transcribe.py`) : `beam_size=5`, `temperature=[0.0, 0.2, 0.4, 0.6, 0.8, 1.0]`, `condition_on_previous_text=True`, `vad_filter=False`, `word_timestamps=False`. La liste de températures signifie qu'un segment jugé mauvais est re-décodé jusqu'à 5 fois. Hypothèse à vérifier : sur de la darija (mal couverte par Whisper), ces re-décodages sont une cause plausible de la lenteur mesurée.
- **`BatchedInferencePipeline.transcribe`** : `batch_size=8`, `vad_filter=True` par défaut, `without_timestamps=True` par défaut, `condition_on_previous_text` forcé à `False`, seule la première température est utilisée. La docstring de `word_timestamps` indique « Set as False » ; le support réel des horodatages par mot en mode batch est donc **à vérifier par un essai** avant de s'appuyer dessus pour le karaoké.
- **Threads** : `cpu_threads=0` par défaut dans la signature (la docstring dit « 4 by default »). La doc CTranslate2 recommande de ne pas dépasser le nombre de cœurs physiques (`inter_threads * intra_threads` ≤ cœurs physiques) → sur notre machine, viser 4 et non 8.
- **Quantification** : la doc CTranslate2 indique que sur x86-64 Intel les types `int8*` sont exécutés tels quels (repli `int8_float32` seulement si non optimisé) et recommande int8 sur CPU, de préférence avec AVX-512. `CT2_VERBOSE=1` affiche l'ISA détectée : c'est le moyen de savoir si l'AVX-512 du Ice Lake est réellement exploité (à relever, ne pas le supposer).

### 0.2 Couverture des langues (français, anglais, arabe/darija)

| Modèle | Français | Arabe | Source | Conséquence |
|---|---|---|---|---|
| Whisper multilingue (`small`, `medium`, `large-v3`) | oui | oui (arabe standard ; darija : qualité non vérifiée) | fiche openai/whisper-large-v3-turbo : « 99 languages » | Seule famille couvrant les trois langues |
| `large-v3-turbo` (809 M paramètres, décodeur réduit de 32 à 4 couches) | oui | oui (même réserve) | idem ; licence MIT | Décodeur rapide mais encodeur de taille large : coût CPU élevé |
| `distil-large-v3` / `distil-large-v3.5` | **non** | **non** | fiche distil-large-v3.5 : famille « English » | Rejeter pour ce projet (utilisable seulement pour l'anglais) |
| NVIDIA Parakeet TDT 0.6b v3 | oui | **non** | fiche HF : 25 langues européennes, licence CC-BY-4.0 | Candidat rapide pour français/anglais uniquement |
| Moonshine (moonshine-voice) | **non** (STT) | oui | README : STT en anglais, espagnol, allemand, mandarin, japonais, coréen, vietnamien, tagalog, ukrainien, arabe | Candidat pour l'arabe ; pas de français |
| Fine-tunes darija (ex. `Ayoub-Laachir/MaghrebVoice` sur large-v3, plusieurs `whisper-small-darija`) | — | darija | recherche Hugging Face | Format Transformers, pas CTranslate2 : conversion à faire ; qualité et licences non vérifiées |

Aucun modèle unique ne remplace Whisper pour les trois langues. La voie réaliste est : **Whisper `small` mieux réglé** pour l'arabe/darija, et un modèle plus rapide (Parakeet v3) en option pour le français et l'anglais.

### 0.3 Leviers à essayer, par ordre de coût croissant

1. `cpu_threads=4` (cœurs physiques) au lieu de la valeur par défaut.
2. `language="ar"` (ou `fr`/`en`) fixé explicitement : évite la détection et les bascules de langue.
3. `temperature=0.0` (une seule valeur) et `condition_on_previous_text=False` : supprime les re-décodages et limite les boucles d'hallucination.
4. `vad_filter=True` : ne décode pas les silences ni la musique.
5. `BatchedInferencePipeline` avec `batch_size` 4 puis 8 : gain publié ≈ ×2 sur CPU. Surveiller la RAM (31,8 Go disponibles, donc confortable).
6. `word_timestamps=True` seulement sur les segments retenus comme clips (deux passes : transcription rapide de tout l'audio, puis alignement par mot des 30–60 s utiles). Le coût de l'alignement par mot est à mesurer.
7. Modèle : comparer `base` (plus rapide, moins précis), `small`, `turbo`. Sur CPU, `turbo` n'est pas garanti plus rapide que `small`.
8. Changer de moteur : whisper.cpp via pywhispercpp (wheel `cp313-win_amd64` disponible), éventuellement avec modèles quantifiés (`q5_0`) ; Parakeet v3 via onnx-asr ou sherpa-onnx pour le français/anglais.

Le protocole de mesure correspondant est en § 8.1.

---

## 1. Gestion des vidéos

### 1.1 yt-dlp : erreur 403 et procédure EJS officielle

Constat : la version installée (2026.3.17) échoue en 403 sans runtime JavaScript. La procédure officielle (wiki EJS et README de yt-dlp) est la suivante.

- YouTube impose des défis JavaScript ; yt-dlp les résout avec un **runtime JS externe** et le paquet de scripts **yt-dlp-ejs**. L'ancien interpréteur interne n'est plus utilisé pour YouTube.
- Runtimes pris en charge : **Deno ≥ 2.3.0 (recommandé, seul activé par défaut)**, Node ≥ 22.0.0 (`--js-runtimes node`), QuickJS, Bun (déprécié).
- Installation pip : `pip install -U "yt-dlp[default]"` installe `yt-dlp-ejs` à la version exigée (constaté sur PyPI : `yt-dlp-ejs==0.8.0` dans l'extra `default`). L'extra `deno` (`deno>=2.9.8`) installe Deno depuis PyPI, où un wheel `deno-2.9.8-py3-none-win_amd64.whl` existe.
- Deux solutions pour ClipFarm :
  - **A (recommandée)** : `pip install -U "yt-dlp[default,deno]"` → Deno est fourni dans le venv, rien d'autre à installer. Vérifier que l'exécutable `deno` du venv est bien trouvé par yt-dlp (PATH du processus Django) : non vérifié.
  - **B** : garder Node 22 déjà installé et passer `--js-runtimes node` (en API Python : option `js_runtimes` — nom exact de la clé `YoutubeDL` non vérifié). Node 22 satisfait le minimum 22.0.0.
- `--remote-components ejs:github` ou `ejs:npm` n'est nécessaire que si `yt-dlp-ejs` n'est pas installé ; inutile avec la solution A.
- Le README de yt-dlp ne mentionne ni 403 ni « PO token » dans la partie lue (les 100 000 premiers caractères) : le lien entre le 403 observé et l'absence de runtime JS reste une hypothèse forte mais à confirmer par un essai après mise à jour.

### 1.2 Tableau

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration (Win + Py 3.13) | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| yt-dlp | téléchargement | https://github.com/yt-dlp/yt-dlp | release 2026.10.26 (2026-10-26, PyPI) ; commit 2026-11-04 (atom) | Unlicense | sans objet (réseau) | wheel pur, Python ≥ 3.11 ; nécessite runtime JS + yt-dlp-ejs | casse régulière côté YouTube → prévoir mise à jour fréquente | **adopter** (mettre à jour, extra `default,deno`) |
| ffprobe (ffmpeg 8.1) | métadonnées | https://ffmpeg.org/ffprobe.html | déjà installé | LGPL/GPL selon build (build « full » = GPL, usage en exécutable séparé) | à mesurer | `ffprobe -v error -print_format json -show_format -show_streams` | lancement d'un processus par fichier | **adopter** (référence) |
| PyAV (`av`) | métadonnées, décodage image par image, miniatures | https://pypi.org/project/av/ | 19.0.2 (2026-10-21, PyPI) | BSD-3-Clause | à mesurer | wheel `cp312-abi3-win_amd64` (valable 3.13) ; 17.0.1 déjà installé | embarque son propre ffmpeg (distinct du 8.1 système) | **adopter** (déjà présent) |
| pymediainfo | métadonnées détaillées | https://pypi.org/project/pymediainfo/ | 7.0.1 (2025-02-12, PyPI) | MIT | à mesurer | wheel `py3-none-win_amd64` (MediaInfo inclus) | pas de release depuis 21 mois ; redondant avec ffprobe | **rejeter** (ffprobe suffit) |
| Proxies basse résolution | lecture fluide dans l'éditeur | filtre ffmpeg `scale` + `libx264 -preset veryfast` | ffmpeg 8.1 | — | à mesurer (§ 8.4) | subprocess | temps d'encodage du proxy sur 4 cœurs | **tester** |
| Miniatures / sprites | survol de timeline | filtres ffmpeg `fps`, `scale`, `tile` | ffmpeg 8.1 | — | à mesurer | subprocess, une commande | — | **adopter** |
| audiowaveform (BBC) | pics de forme d'onde précalculés (.dat/.json) | https://github.com/bbc/audiowaveform | 1.10.3 (2025-08-20) ; commit 2025-08-24 (API + atom) | **GPL-3.0** | à mesurer | binaire C++ externe ; disponibilité d'un binaire Windows officiel non vérifiée | GPL (acceptable en exécutable séparé, à ne pas lier) ; inactif depuis 14 mois | **rejeter** (ffmpeg fait le travail) |
| ffmpeg `showwavespic` / export PCM | image de forme d'onde ou pics calculés en Python | https://ffmpeg.org/ffmpeg-filters.html#showwavespic | ffmpeg 8.1 | — | à mesurer | subprocess ; pics : `-f s16le -ac 1 -ar 8000` puis numpy | — | **adopter** |
| wavesurfer.js | affichage forme d'onde + régions | https://github.com/katspaugh/wavesurfer.js | 8.0.5 (2026-11-02, npm) ; commit 2026-11-10 | BSD-3-Clause | sans objet | npm, aucune dépendance pair ; accepte des pics précalculés (à confirmer dans la doc v8) | décodage audio dans le navigateur coûteux sur fichiers longs si pas de pics | **adopter** |
| peaks.js | forme d'onde + segments (BBC) | https://codeberg.org/chrisn/peaks.js (npm : dépôt déplacé sur Codeberg) ; ancien https://github.com/bbc/peaks.js | 4.0.0 (2025-08-30, npm) ; dernier commit GitHub 2025-11-08 | LGPL-3.0 | sans objet | dépendances pair `konva` et `waveform-data` | dépôt déplacé, activité > 12 mois sur npm, LGPL | **rejeter** au profit de wavesurfer |

---

## 2. Analyse

### 2.1 Détection de scènes

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| PySceneDetect | détecteurs Content / Adaptive / Threshold / Histogram / Hash ; backends OpenCV, PyAV, MoviePy | https://github.com/Breakthrough/PySceneDetect | 0.7.3 (2026-11-08, PyPI) ; commit 2026-11-10 | BSD-3-Clause | à mesurer (la 0.7.1 annonce des benchmarks sur le site : non consultés) | wheel pur, Python ≥ 3.10 ; **dépend de `opencv-python`** (non headless) → conflit possible avec `opencv-python-headless` déjà installé | la 0.7 (2026-05-03) casse l'API (modules renommés, `FrameTimecode`) ; double installation d'OpenCV | **tester** |
| ffmpeg `select='gt(scene,X)'` / `scdet` | détection par score de différence d'images | https://ffmpeg.org/ffmpeg-filters.html#scdet | ffmpeg 8.1 | — | à mesurer | aucune dépendance ; sortie à parser (`metadata=print` ou `showinfo`) | un seul critère, seuil à régler | **tester** (favori si la précision suffit) |
| TransNetV2 | réseau de neurones de détection de plans | https://github.com/soCzech/TransNetV2 ; paquet `transnetv2-pytorch` | dépôt : dernier commit 2021-07-28 ; paquet PyPI 1.0.5 (2025-06-01) | MIT | à mesurer ; aucun chiffre CPU trouvé | exige PyTorch (plusieurs centaines de Mo) + ffmpeg-python + pandas | dépôt d'origine inactif depuis 2021 ; coût CPU ; dépendance à ffmpeg-python abandonné | **rejeter** |

### 2.2 Transcription et horodatage par mot

Voir d'abord § 0.

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| faster-whisper | Whisper sur CTranslate2 ; VAD Silero intégré ; `word_timestamps` ; mode batch | https://github.com/SYSTRAN/faster-whisper | 1.2.1 (2025-10-31) ; commit 2026-11-10 | MIT (code) ; modèles Whisper MIT | publié (i7-12700K, `small`, beam 5) : int8 1 min 42 s, int8 batch 8 = 51 s ; **mesuré ici : `small` int8 beam 1 = 1014 s pour 661 s** | déjà installé ; wheel pur + ctranslate2 `cp313-win_amd64` | pas de release depuis 12 mois ; horodatage par mot en mode batch à vérifier | **adopter**, à régler (§ 0.3) |
| whisper.cpp | Whisper en C/C++ (ggml) ; VAD Silero via `--vad` ; OpenVINO pour l'encodeur ; modèles quantifiés | https://github.com/ggml-org/whisper.cpp | v1.9.5 (2026-10-07) ; commit 2026-11-10 | MIT | publié (même tableau faster-whisper) : fp32 2 min 05 s, OpenVINO 1 min 45 s ; i5-1135G7 `medium` encodeur ≈ 24,9 s/passe (issue #89) | README : Windows pris en charge (MSVC, MinGW) ; binaires Windows précompilés non mentionnés dans le README | horodatage par mot (`-ml 1`) marqué expérimental ; compilation si on veut OpenVINO | **tester** via pywhispercpp |
| pywhispercpp | binding Python de whisper.cpp | https://github.com/absadiki/pywhispercpp | v1.5.1 (2026-08-22) | MIT | à mesurer | wheel `cp313-win_amd64` sur PyPI (« Basic Pre-built CPU wheels ») ; dépendances légères (numpy, requests, tqdm, platformdirs) | 351 étoiles, mainteneur unique ; version de whisper.cpp embarquée non précisée ; le wheel CPU de base n'inclut pas OpenVINO ; VAD intégré non documenté | **tester** |
| large-v3-turbo (`turbo`) | modèle Whisper 809 M, décodeur 4 couches | https://huggingface.co/openai/whisper-large-v3-turbo ; conversion CT2 `mobiuslabsgmbh/faster-whisper-large-v3-turbo` | alias `turbo` présent dans faster-whisper (`utils.py`) | MIT | à mesurer ; « way faster » que large-v3 selon la fiche, sans chiffre CPU | `WhisperModel("turbo", compute_type="int8")` (poids stockés en FP16, convertis au chargement) | encodeur de taille large : risque d'être plus lent que `small` sur 4 cœurs | **tester** |
| distil-whisper (large-v3, large-v3.5) | Whisper distillé | https://huggingface.co/distil-whisper/distil-large-v3.5 | alias présents dans faster-whisper | MIT | publié : ≈ 1,5× plus rapide que turbo (sans précision CPU) | compatible faster-whisper | **anglais uniquement** | **rejeter** (français/arabe requis) |
| Parakeet TDT 0.6b v3 via onnx-asr | ASR non-Whisper, ONNX Runtime seul | https://github.com/istupakov/onnx-asr ; modèle https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3 | onnx-asr 0.12.0 (2026-07-15) ; commit 2026-10-21 ; modèle publié 2025-08-14 | code MIT ; **modèle CC-BY-4.0** (usage commercial permis avec attribution) | publié (README onnx-asr) : RTFx 36 sur Ryzen 9800X3D, 1,0 sur Cortex-A53 | wheel pur ; dépend de numpy + onnxruntime (déjà installé) ; pas de PyTorch | **pas d'arabe** ; audio > 20–30 s : VAD obligatoire ; horodatage au niveau jeton (à regrouper en mots) | **tester** (français/anglais) |
| sherpa-onnx | boîte à outils ASR/VAD/diarisation ONNX (Parakeet, Whisper, Moonshine, etc.) | https://github.com/k2-fsa/sherpa-onnx | v2.0.1 (2026-10-27) ; commit 2026-11-10 | Apache-2.0 | à mesurer | wheel `cp313-win_amd64` | API plus bas niveau ; modèles à télécharger à part ; liste exacte des modèles et langues non vérifiée dans cette session | **tester** (alternative à onnx-asr) |
| Moonshine (`moonshine-voice`) | ASR embarqué orienté flux | https://github.com/moonshine-ai/moonshine | v0.1.6 (2026-11-06) | code MIT ; modèles MIT **sauf** anciens modèles non-streaming hors anglais (Moonshine Community License, non commerciale) | à mesurer ; aucun chiffre CPU publié dans le README | wheel `py3-none-win_amd64` | **pas de français en STT** ; version 0.1.x ; horodatage par mot non mentionné ; vérifier la licence du modèle arabe précis | **tester** uniquement pour l'arabe, priorité basse |
| WhisperX | alignement forcé wav2vec2 + diarisation | https://github.com/m-bain/whisperX | 3.8.6 (2026-05-25, PyPI) ; commit 2026-10-22 | BSD-2-Clause | à mesurer | **impose `torch~=2.8.0`, torchaudio, torchvision, pyannote-audio, transformers** ; `requires_python <3.14` | installation très lourde sur CPU ; modèles d'alignement par langue | **rejeter** (trop lourd) |
| stable-ts | horodatages par mot stabilisés | https://pypi.org/project/stable-ts/ | 2.19.1 (2025-08-16, PyPI) | MIT | à mesurer | sdist seul ; dépend de torch, torchaudio, openai-whisper | > 12 mois sans release ; tire PyTorch | **rejeter** |
| whisper-timestamped | horodatage par mot | https://pypi.org/project/whisper-timestamped/ | 1.15.9 (2025-09-09) | **GPLv3** (champ licence PyPI) | — | — | licence | **rejeter** |

Horodatage par mot pour le karaoké : `word_timestamps=True` de faster-whisper reste l'option la plus simple (aucune dépendance supplémentaire). À mesurer : son surcoût, et sa disponibilité en mode batch.

### 2.3 VAD et silences

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| Silero VAD intégré à faster-whisper | filtre de silence avant transcription | https://github.com/SYSTRAN/faster-whisper | cf. faster-whisper | MIT | à mesurer | `vad_filter=True` ; passe par onnxruntime, déjà installé | — | **adopter** |
| silero-vad (paquet) | VAD autonome | https://github.com/snakers4/silero-vad | v6.2.3 (2026-09-23) ; commit 2026-10-22 | MIT (le README affiche aussi un badge « CC BY-NC 4.0 » : incohérence à lever en lisant le fichier LICENSE) | publié : < 1 ms par bloc de 30 ms sur un thread CPU | **dépend de `torch>=1.12.0`** ; ONNX en extra | tire PyTorch pour rien si on a déjà la version intégrée | **rejeter** (doublon) |
| auto-editor | coupe des silences par niveau audio ou mouvement | https://github.com/WyattBlue/auto-editor | 31.8.0 (2026-10-30, GitHub) ; commit 2026-11-10 | Unlicense | à mesurer | **le projet est désormais écrit en Nim** (API GitHub) ; le paquet PyPI est resté à 29.3.1 (2025-11-04) → installer le binaire depuis les releases, pas par pip (procédure exacte sur auto-editor.com/installing : non consultée) | binaire externe à télécharger ; exports orientés logiciels de montage | **tester** (ou réimplémenter : voir ci-dessous) |
| ffmpeg `silencedetect` | liste des silences | https://ffmpeg.org/ffmpeg-filters.html#silencedetect | ffmpeg 8.1 | — | à mesurer | subprocess, sortie texte à parser | seuil en dB à régler | **adopter** (suffit pour une liste de coupes) |

### 2.4 Détection de visages pour le recadrage 9:16

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| OpenCV YuNet (`cv2.FaceDetectorYN`) | détecteur de visages léger | https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet | opencv_zoo : commit 2026-10-20 ; modèles `2023mar` (taille fixe) et `2026may` (dimensions dynamiques) | **modèles MIT**, dépôt Apache-2.0 | publié (opencv_zoo, Intel i7-12700K, entrée 160×120) : 0,69 ms en moyenne ; int8 0,79 ms | aucune installation : OpenCV 4.13 déjà présent ; un fichier .onnx à télécharger. Avec OpenCV 4.x utiliser `2023mar` ; le README indique que `2026may` vise le moteur ONNX Runtime d'OpenCV 5 | visages détectés de ≈ 10×10 à 300×300 px → réduire l'image avant détection ; pas de suivi ni d'identité | **adopter** (à confirmer par mesure) |
| MediaPipe | détection de visages, points du visage | https://github.com/google-ai-edge/mediapipe | v1.2.2 (2026-11-03) ; commit 2026-11-10 | Apache-2.0 | à mesurer | **Python 3.13 Windows pris en charge** : doc officielle « Python 3.9–3.14 », Windows x86_64 ; wheel `mediapipe-1.2.2-py3-none-win_amd64.whl` (25 Mo). **Dépendances : `opencv-contrib-python`, matplotlib, sounddevice** | `opencv-contrib-python` entre en conflit avec `opencv-python-headless` (même module `cv2`) ; version 1.x récente : API à revérifier | **tester** dans un venv séparé |
| InsightFace / SCRFD | détection + reconnaissance | https://github.com/deepinsight/insightface | paquet 2.1 (2026-10-03, PyPI) ; commit 2026-10-19 | code MIT ; **modèles préentraînés : usage de recherche non commercial uniquement** (README) | — | wheel pur ; dépend de onnx, scipy, scikit-image | licence des modèles incompatible avec un usage commercial sans accord | **rejeter** |
| Ultralytics YOLO | détection de personnes | https://github.com/ultralytics/ultralytics | v8.4.209 (2026-11-10) | **AGPL-3.0** | — | wheel pur ; tire PyTorch | AGPL (ou licence commerciale payante) ; PyTorch | **rejeter** |

### 2.5 Locuteur actif

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| LR-ASD | détection audio-visuelle du locuteur actif (IJCV 2025) | https://github.com/Junhua-Liao/LR-ASD | commit 2025-03-23 ; pas de release | MIT (API GitHub) | à mesurer ; aucun chiffre CPU publié | code de recherche (script `Columbia_test.py`), PyTorch ; pas de paquet pip | inactif depuis 20 mois ; chaîne complète (détection + suivi + ASD) coûteuse sur CPU ; licence des jeux d'entraînement non vérifiée | **rejeter** pour l'instant |
| TalkNet-ASD | idem (2021) | https://github.com/TaoRuijie/TalkNet-ASD | commit 2023-10-23 | MIT (API GitHub) | à mesurer | code de recherche, PyTorch | inactif depuis 3 ans | **rejeter** |
| Heuristique « bouche + énergie audio » | choisir le visage qui parle | à écrire (YuNet donne les coins de la bouche ; énergie audio par ffmpeg/numpy) | — | — | à mesurer | aucune dépendance nouvelle | précision limitée à 2–3 visages bien visibles | **tester** après le recadrage simple |

Le projet clipify (§ 6) fait exactement ce choix : énergie de mouvement sur les zones des locuteurs, sans modèle d'apprentissage.

### 2.6 Choix des moments forts

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| LLM via API sur la transcription | classement de fenêtres de transcription | méthode commune aux projets du § 6 | — | selon fournisseur | sans objet (réseau) | appel HTTP ; sortie JSON validée par schéma | coût par vidéo, dépendance réseau, données envoyées à un tiers | **tester** (méthode dominante dans les projets de référence) |
| LLM local (serveur compatible OpenAI) | idem, hors ligne | — | — | selon modèle | à mesurer ; sur 4 cœurs sans GPU, un modèle 7–8 B sera lent | OpenShorts note que les modèles 7–8 B rendent un JSON valide, pas les 3 B | lenteur CPU, concurrence avec la transcription | **rejeter** par défaut, option avancée |
| fastembed | embeddings locaux par ONNX Runtime | https://pypi.org/project/fastembed/ | 0.9.1 (2026-10-24) | Apache-2.0 | à mesurer | wheel pur, Python ≥ 3.10 ; s'appuie sur onnxruntime déjà installé (dépendances complètes non vérifiées) | licence de chaque modèle d'embedding à vérifier ; qualité en arabe/darija inconnue | **tester** |
| model2vec | embeddings statiques très rapides | https://pypi.org/project/model2vec/ | 0.10.0 (2026-10-11) | MIT | à mesurer | wheel pur | qualité multilingue non vérifiée | **tester** (priorité basse) |
| sentence-transformers | embeddings | https://pypi.org/project/sentence-transformers/ | 6.2.0 (2026-10-21) | Apache-2.0 | à mesurer | tire PyTorch | poids de l'installation | **rejeter** au profit de fastembed |
| Heuristiques audio | pics d'énergie, débit de parole, rires | ffmpeg (`astats`, `ebur128`) + numpy ; librosa 1.0.0 (2026-08-11, ISC) | — | — | à mesurer | ffmpeg + numpy suffisent ; librosa facultatif | signal faible seul | **adopter** comme complément au score texte |
| spaCy (actuel) | score lexical | déjà installé | — | MIT | — | — | pas de modèle darija | **garder** en repli hors ligne |

---

## 3. Production

### 3.1 Découpe

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| ffmpeg copie de flux (`-ss … -c copy`) | découpe sans ré-encodage | https://ffmpeg.org/ffmpeg.html | ffmpeg 8.1 | — | à mesurer (attendu : quasi instantané) | subprocess | coupe sur image clé seulement → début imprécis ; inutile dès qu'on recadre en 9:16, puisqu'il faut ré-encoder | **adopter** pour l'extraction brute et les proxies |
| ffmpeg une seule passe (découpe + recadrage + sous-titres + encodage) | rendu final | idem | ffmpeg 8.1 | — | à mesurer (§ 8.4) | subprocess, `-progress pipe:1` | temps d'encodage x264 sur 4 cœurs | **adopter** |
| smartcut | « smart cut » : ré-encode seulement autour des points de coupe | https://github.com/skeskinen/smartcut | PyPI 1.7 (2025-12-20) ; GitHub 2.0.0 (2026-01-21) ; commit 2026-02-17 | MIT | « seconds » selon le README, sans chiffre | **épingle `av==16.0.1`** (wheel cp313 Windows existant) → incompatible avec av 17/19 du venv ; pas d'API Python documentée (CLI) | **dépôt gelé depuis février 2026** (README : les correctifs vont à l'application fermée Smart Media Cutter) | **rejeter** (ou venv isolé pour un test ponctuel) |
| LosslessCut | référence d'interface pour la découpe sans perte | https://github.com/mifi/lossless-cut | 3.70.2 (2026-10-28) ; commit 2026-11-03 | **GPL-2.0** | — | application Electron, non intégrable | GPL : ne pas copier de code ; s'en inspirer pour l'ergonomie seulement | **référence** uniquement |
| PyAV remux | découpe par paquets en Python | https://pypi.org/project/av/ | 19.0.2 | BSD-3-Clause | à mesurer | déjà installé | plus de code à écrire que ffmpeg CLI pour le même résultat | **rejeter** pour la découpe |

### 3.2 Sous-titres animés

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| libass via filtre ffmpeg `ass` / `subtitles` | incrustation de sous-titres stylés, balises karaoké `\k` | https://ffmpeg.org/ffmpeg-filters.html#ass | ffmpeg 8.1 (build full) | ISC (libass), non vérifié dans cette session | à mesurer | dans la même passe que le recadrage ; attention à l'échappement des chemins Windows (`C\:/…`) dans le filtre | rendu de l'arabe (droite à gauche, ligatures) à valider sur un échantillon : dépend de HarfBuzz/FriBidi dans le build | **adopter** |
| pysubs2 | lecture/écriture ASS, SRT, VTT ; styles | https://github.com/tkarabela/pysubs2 | 1.9.1 (2026-10-30) | MIT | sans objet | wheel pur, **Python ≥ 3.12** | — | **adopter** (génération de l'ASS karaoké) |
| MoviePy v2 | composition vidéo en Python | https://github.com/Zulko/moviepy | 2.2.1 (2025-05-21) ; commit 2026-08-26 | MIT | à mesurer ; aucun chiffre publié consulté. Architecture : images traitées en numpy puis envoyées à ffmpeg, donc plus lent qu'un filtre ffmpeg natif | wheel pur ; classifieurs Python 3.9–3.11 seulement ; `pillow<12` | pas de release depuis 18 mois ; contrainte pillow | **rejeter** pour le rendu |
| Remotion | rendu vidéo par React/Chromium | https://github.com/remotion-dev/remotion | v4.0.542 (2026-11-09) | **licence propre, non open source** : gratuit pour particuliers, organisations ≤ 3 employés et associations ; licence société payante au-delà | à mesurer ; rendu par navigateur sans GPU = lent | Node ; ajoute Chromium | licence ; coût CPU | **rejeter** |

### 3.3 Wrappers ffmpeg

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| ffmpeg-python | construction de commandes | https://github.com/kkroening/ffmpeg-python | **0.2.0 du 2019-07-06** ; dernier commit 2022-07-11 (atom) | Apache-2.0 | sans objet | installé | **abandonné confirmé** : aucune release depuis 7 ans | **rejeter** (à retirer) |
| subprocess direct + `-progress pipe:1 -nostats` | commande explicite, progression par lignes `clé=valeur` | https://ffmpeg.org/ffmpeg.html (option `-progress`) | ffmpeg 8.1 | — | surcoût nul | bibliothèque standard ; listes d'arguments (pas de shell) | écrire soi-même l'analyse de la progression (≈ 30 lignes) et l'annulation | **adopter** |
| ffmpeg-progress-yield | lance ffmpeg et produit le pourcentage | https://github.com/slhck/ffmpeg-progress-yield | v1.1.4 (2026-10-11) | MIT | surcoût attendu nul | wheel pur, Python ≥ 3.10 | petite dépendance ; mainteneur unique | **tester** (si on ne veut pas écrire l'analyseur) |
| better-ffmpeg-progress | idem avec barre de progression | https://pypi.org/project/better-ffmpeg-progress/ | 7.0.0 (2026-11-08) | MIT | — | wheel pur, Python ≥ 3.11 | orienté terminal | **rejeter** |
| typed-ffmpeg | graphe de filtres typé, paquets par version majeure de ffmpeg | https://github.com/livingbio/typed-ffmpeg (redirige vers lucemia/typed-ffmpeg) | v4.6.2 (2026-10-21) ; commit 2026-11-05 | MIT | sans objet | wheel pur ; `pip install typed-ffmpeg` installe les liaisons **v9** par défaut ; pour ffmpeg 8.1 le README propose des paquets par version (`typed-ffmpeg-v8` : nom déduit du schéma `-v5` à `-v9`, à confirmer sur PyPI) ; bibliothèque standard seule | progression non mentionnée dans le README ; couche d'abstraction à apprendre | **tester** (utile seulement si les graphes de filtres deviennent complexes) |
| python-ffmpeg | wrapper asynchrone avec événements de progression | https://github.com/jonghwanhyeon/python-ffmpeg | v2.0.12 (2024-04-15) | MIT | — | wheel pur | pas de release depuis 31 mois | **rejeter** |

---

## 4. Orchestration

Contrainte : Windows, pas de Redis, PostgreSQL déjà présent, Django 6.

| nom | rôle | lien | dernier commit/release | licence | perf CPU | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| `django.tasks` (Django 6.0) | API standard : `@task`, `.enqueue()`, `TaskResult` | https://docs.djangoproject.com/en/6.0/topics/tasks/ | Django 6.1.3 (2026-11-03) | BSD-3-Clause | sans objet | intégré | **aucun worker fourni** : backends intégrés `ImmediateBackend` (exécution dans le processus) et `DummyBackend` seulement ; arguments et résultats sérialisables en JSON | **adopter** comme API, avec un backend ci-dessous |
| django-tasks-db | backend base de données + worker `manage.py db_worker` pour `django.tasks` | https://github.com/RealOrangeOne/django-tasks-db | 0.13.0 (2026-08-28, PyPI) | BSD-3-Clause | à mesurer (latence de prise en charge) | wheel pur ; s'appuie sur la base Django (PostgreSQL) ; `"BACKEND": "django_tasks_db.DatabaseBackend"` | version 0.x ; bases prises en charge et comportement sous Windows non explicités dans le README ; rechargement automatique en `DEBUG` | **tester en premier** |
| Huey | file légère ; stockages `SqliteHuey`, `PostgresHuey` (psycopg ≥ 3.2), `FileHuey`, Redis | https://github.com/coleifer/huey | 3.5.4 (2026-11-01) ; commit 2026-11-05 | MIT | à mesurer | wheel pur ; `manage.py run_huey` ; **Windows : workers « process » indisponibles** (doc : « Multiprocess support is not available for Windows ») → workers threads | threads + GIL : acceptable si le travail lourd est dans des sous-processus ffmpeg ou du code natif ; à valider pour la transcription | **tester** (second choix) |
| Procrastinate | file sur PostgreSQL (LISTEN/NOTIFY), verrous, reprises, tâches périodiques, intégration Django | https://github.com/procrastinate-org/procrastinate | 3.10.0 (2026-09-23) ; commit 2026-11-10 | MIT | à mesurer | wheel pur, Python ≥ 3.10, PostgreSQL ≥ 13 | support Windows non mentionné (non vérifié) ; orienté asynchrone | **tester** (troisième choix) |
| django-q2 | file avec broker ORM Django | https://github.com/django-q2/django-q2 | v1.11.1 (2026-08-26) ; commit 2026-10-31 | MIT | à mesurer | wheel pur, Python ≥ 3.10 | support Windows non mentionné (non vérifié ; repose sur multiprocessing) | **rejeter** faute de garantie Windows |
| Dramatiq | file de tâches | https://github.com/Bogdanp/dramatiq | v2.2.1 (2026-09-02) | LGPL-3.0 | — | **brokers RabbitMQ ou Redis uniquement** (doc) ; `dramatiq-pg` (broker PostgreSQL tiers) sans release depuis 2024-07-24 | exige un broker absent | **rejeter** |
| RQ | file sur Redis | https://github.com/rq/rq | v3.0 (2026-10-28) | BSD-2-Clause | — | **incompatible Windows** : la doc indique que les workers exigent `fork()` et ne tournent pas sous Windows hors WSL ; exige Redis/Valkey | bloquant | **rejeter** |
| Celery (actuel) | file distribuée | https://github.com/celery/celery | v5.7.0 (2026-11-05) | BSD-3-Clause | — | **Windows non pris en charge depuis Celery 4** (FAQ officielle) ; SQLAlchemy n'apparaît que comme backend de résultats, pas comme broker, dans la table officielle ; transport « filesystem » absent de cette table | hors support sur notre plateforme ; le repli actuel sur threads perd les tâches au redémarrage | **rejeter** (à remplacer) |
| diskcache | cache disque (SQLite + fichiers) | https://github.com/grantjenks/python-diskcache | **v5.6.3 du 2023-08-31** ; dernier commit 2024-03-03 | Apache-2.0 | à mesurer | wheel pur | inactif depuis plus de 2 ans | **rejeter** : préférer un cache maison (dossier + clé SHA-256 du contenu et des paramètres, index en base) |
| SQLite en mode WAL | état local | bibliothèque standard | — | domaine public | — | PostgreSQL est déjà en place | deux bases à maintenir | **rejeter** (garder PostgreSQL) sauf pour `SqliteHuey` |

---

## 5. Interface

Rappel : le projet est en React 18.

| nom | rôle | lien | dernier commit/release | licence | perf | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|---|
| Vidstack (`@vidstack/react`) | lecteur vidéo React | https://github.com/vidstack/player | 1.15.7 (2026-10-06, npm) ; commit 2026-10-07 | MIT | sans objet | pair : React ^18 ou ^19 | rythme de release ralenti (à surveiller) | **tester** |
| video.js 10 (`@videojs/react`) | lecteur vidéo, refonte v10 | https://github.com/videojs/video.js | 10.3.0 (2026-11-04) ; commit 2026-11-10 | Apache-2.0 | sans objet | pair : React ^18 ou ^19 ; nombreux paquets pair optionnels (hls, dash, etc. — caractère optionnel non vérifié) | v10 récente, API nouvelle | **tester** |
| media-chrome | contrôles en web components autour de `<video>` | https://github.com/muxinc/media-chrome | v4.19.4 (2026-10-23) ; commit 2026-11-09 | MIT | sans objet | aucune dépendance pair | — | **tester** |
| Plyr | lecteur simple | https://github.com/sampotts/plyr | v3.8.5 (2026-10-06) | MIT | sans objet | pas de liaison React officielle | peu adapté à un éditeur image par image | **rejeter** |
| `<video>` natif + contrôles maison | lecture de proxy, pas image par image | — | — | — | — | aucune dépendance ; `requestVideoFrameCallback` pour la synchronisation | à écrire | **adopter** par défaut pour l'éditeur ; un lecteur complet n'apporte que l'habillage |
| wavesurfer.js | timeline / forme d'onde, régions | https://github.com/katspaugh/wavesurfer.js | 8.0.5 (2026-11-02) | BSD-3-Clause | sans objet | npm | cf. § 1 | **adopter** |
| `@xzdarcy/react-timeline-editor` | timeline multipiste | https://github.com/xzdarcy/react-timeline-editor | 1.0.0 (2026-01-25) | MIT | sans objet | pair : React ≥ 18 | activité du dépôt non vérifiée | **tester** (priorité basse) |
| cmdk | palette de commandes | https://github.com/pacocoursey/cmdk (redirige vers dip/cmdk) | v1.1.1 (2025-03-14) ; commit 2025-10-29 | MIT | sans objet | pair : React ^18 ou ^19 | pas de release depuis 20 mois, dernier commit > 12 mois | **adopter** quand même (composant stable et petit) ou kbar |
| kbar | palette de commandes | https://github.com/timc1/kbar | 1.0.0 (2026-08-10) | MIT | sans objet | pair : React ^17/^18/^19 | — | **tester** |
| Zustand | état client | https://github.com/pmndrs/zustand | v5.1.0 (2026-11-06) | MIT | sans objet | pair : React ≥ 18 | — | **adopter** (état de l'éditeur) |
| Jotai | état atomique | https://github.com/pmndrs/jotai | 3.0.2 (2026-11-09) | MIT | sans objet | pair : React ≥ 18 | v3 récente | **rejeter** (un seul gestionnaire suffit) |
| TanStack Query | état serveur | https://github.com/TanStack/query | 5.107.1 (2026-11-06) | MIT | sans objet | déjà présent | — | **garder** |
| react-hotkeys-hook | raccourcis clavier | https://github.com/JohannesKlauss/react-hotkeys-hook | v5.4.0 (2026-11-09) | MIT | sans objet | pair : React ≥ 16.8 | — | **adopter** |
| tinykeys | raccourcis, sans React | https://github.com/jamiebuilds/tinykeys | v4.0.1 (2026-09-25) | MIT | sans objet | aucune dépendance | — | **tester** (alternative minimale) |
| `@tanstack/react-hotkeys` | raccourcis | https://github.com/TanStack/hotkeys | 0.23.1 (2026-11-10) | MIT | sans objet | pair : React ≥ 18 | version 0.x | **rejeter** pour l'instant |
| react-router | routeur | https://github.com/remix-run/react-router | v8.5.1 (2026-10-27) : **exige React ≥ 19.2.7** ; v7.18.5 (2026-10-27) : React ≥ 18 ; v6.30.6 (2026-08-18) | MIT | sans objet | v6 en place | **la v8 impose React 19** : ne pas monter en v8 sans migrer React | **rester en v6 ou passer en v7** |
| nuqs | état dans l'URL, typé | https://github.com/47ng/nuqs | v2.10.3 (2026-11-10) | MIT | sans objet | pair : `react-router` ^5 à ^8, React ≥ 18.2 | — | **adopter** (filtres, sélection, position) |
| TanStack Router | routeur avec paramètres de recherche typés | https://github.com/TanStack/router | 1.170.46 (2026-10-22) | MIT | sans objet | pair : React ≥ 18 | réécriture complète du routage | **rejeter** (coût de migration) |
| zundo | annuler/rétablir pour Zustand | https://github.com/charkour/zundo | v2.3.0 (2024-11-17) ; commit 2025-04-29 | MIT | sans objet | pair : zustand ^4.3 ou ^5 | inactif depuis 18 mois ; compatibilité avec zustand 5.1 à vérifier par essai | **tester** |
| immer (patches) | annuler/rétablir par correctifs inverses | https://github.com/immerjs/immer | 11.2.10 (2026-11-10) | MIT | sans objet | middleware `immer` de Zustand | un peu de code à écrire (pile de correctifs) | **adopter** si zundo échoue |

### Temps réel pour la progression

| nom | rôle | lien | dernier commit/release | licence | intégration | risques | verdict |
|---|---|---|---|---|---|---|---|
| Interrogation périodique (TanStack Query `refetchInterval`) | lecture de la progression en base toutes les 1–2 s | déjà présent | — | MIT | fonctionne en WSGI, avec un worker séparé, sans rien installer | latence 1–2 s | **adopter** (premier choix) |
| `StreamingHttpResponse` en SSE | flux `text/event-stream` qui relit la progression | Django | — | BSD | sous WSGI/runserver, chaque flux occupe un thread ; correct pour un seul utilisateur local | connexions longues sous WSGI | **tester** si l'interrogation paraît trop saccadée |
| django-eventstream | SSE avec canaux, reprise, intégration DRF | https://github.com/fanout/django-eventstream | 5.3.4 (2026-05-29) ; commit 2026-07-23 | MIT | exige `daphne` + ASGI ; **`send_event` doit être appelé dans le processus serveur** : depuis un worker séparé il faut Redis ou un proxy GRIP (README) | bloquant sans Redis dès que les tâches tournent dans un worker | **rejeter** |
| Django Channels (WebSocket) | bidirectionnel | https://github.com/django/channels | 4.3.2 (2025-11-20) ; commit 2026-08-06 | BSD | ASGI + couche de canaux (Redis en pratique pour plusieurs processus : non vérifié) | disproportionné pour une barre de progression | **rejeter** |

---

## 6. Projets de référence

Étoiles, licences et dates : API GitHub et flux `commits.atom`, relevés le 10–11 novembre 2026.

| projet | étoiles | dernier commit | licence | stack | nature |
|---|---|---|---|---|---|
| [mutonby/openshorts](https://github.com/mutonby/openshorts) | 7 652 | 2026-11-10 | MIT (dossier `cloud/` sous licence commerciale séparée) | Python 3.11, FastAPI, faster-whisper, PySceneDetect, MediaPipe, ultralytics YOLOv8, OpenCV, yt-dlp, ffmpeg ; React 18 + Vite + Tailwind | clippeur complet, le plus proche de ClipFarm |
| [Anil-matcha/AI-Youtube-Shorts-Generator](https://github.com/Anil-matcha/AI-Youtube-Shorts-Generator) (ex-SamurAIGPT) | 5 900 | 2026-11-10 | MIT | Python CLI ; mode API hébergée (MuAPI) ou mode local : yt-dlp, faster-whisper, ffmpeg, OpenCV, LLM OpenAI/Gemini | clippeur en ligne de commande |
| [FujiwaraChoki/supoclip](https://github.com/FujiwaraChoki/supoclip) | 2 789 | 2026-11-10 | **AGPL-3.0** | FastAPI + worker ARQ, Next.js ; transcription AssemblyAI par défaut (Whisper en local) ; LLM Gemini/GPT/Claude/Ollama | clippeur complet (ne pas copier de code : AGPL) |
| [louisedesadeleer/clipify](https://github.com/louisedesadeleer/clipify) | 640 | 2026-08-24 | MIT | Python + ffmpeg, sous forme de « skill » pour agent | clippeur léger sans modèle de suivi |
| [artbyjazi/autoclip](https://github.com/artbyjazi/autoclip) | 252 | 2026-08-01 | MIT | Python ; Whisper + Ollama, hors ligne | clippeur local |
| [NaufalRizqullah/opensource-clipping](https://github.com/NaufalRizqullah/opensource-clipping) | 233 | 2026-11-10 | MIT | Python ; Whisper, Gemini, MediaPipe, Pyannote | clippeur avec sous-titres karaoké |
| [nmbrthirteen/podcli](https://github.com/nmbrthirteen/podcli) | 87 | 2026-11-03 | **AGPL-3.0** | Python ; CLI + serveur MCP + application web | clippeur de podcasts |
| [ClipsAI/clipsai](https://github.com/ClipsAI/clipsai) | 565 | 2024-01-17 | MIT | bibliothèque Python | **inactif** depuis près de 3 ans, cité pour mémoire |
| [harry0703/MoneyPrinterTurbo](https://github.com/harry0703/MoneyPrinterTurbo) | 141 940 | 2026-11-10 | MIT | Python ≥ 3.11, WebUI Streamlit + API ; edge-tts ou faster-whisper pour les sous-titres | **générateur** à partir de banques d'images, pas un clippeur |
| [FujiwaraChoki/MoneyPrinterV2](https://github.com/FujiwaraChoki/MoneyPrinterV2) | 32 374 | 2026-09-15 | **AGPL-3.0** | Python | générateur, hors sujet pour la découpe |
| [tmoroney/auto-subs](https://github.com/tmoroney/auto-subs) | 4 535 | 2026-10-29 | MIT | application de bureau (bibliothèques Rust : whisper-rs, transcribe-rs, pyannote-rs) ; Whisper, Parakeet v3 int8 ONNX, Moonshine, etc. | sous-titrage local, référence pour le choix des moteurs ASR |

Le projet « KwaiVGI/… » cité dans la demande n'a pas été identifié (nom incomplet) : non vérifié.

### Leçons d'architecture

**Choix des moments (OpenShorts, `docs/architecture/clip-selection.md`)**
- Deux passes LLM sur la transcription seule (jamais la vidéo) : une passe de **notation** de fenêtres d'environ 90 s, traitées par lots, puis une passe de **détail** sur la présélection. La documentation insiste : la passe de notation classe, elle ne sélectionne pas ; la présélection est le top N global (`min(10, durée/90 + 2)`, plancher 3).
- Les réponses sont validées par des schémas pydantic identiques quel que soit le fournisseur ; un point d'accès compatible OpenAI (`LLM_BASE_URL`) permet un modèle local. Avec un modèle local, les lots sont réduits à 3 fenêtres pour ne pas tronquer le contexte.
- Une réponse vide est acceptée plutôt que du remplissage. Pas de sélecteur sans LLM.
- AI-Youtube-Shorts-Generator ajoute trois idées simples : classer d'abord le **type de contenu** (podcast, tutoriel, vlog) pour adapter l'invite ; découper les vidéos de plus de 30 min en blocs de 20 min avec 60 s de recouvrement ; dédoublonner les candidats qui se recouvrent à plus de 50 % en gardant le meilleur score.
- Pour ClipFarm : garder le score spaCy/heuristique comme repli hors ligne, et structurer le chemin LLM en « fenêtres → notes → présélection → bornes précises », avec recalage des bornes sur les horodatages de mots et les silences.

**Recadrage 9:16 (OpenShorts, `docs/architecture/layouts-and-reframing.md`)**
- Décision **par scène**, pas par image : chaque scène reçoit une mise en page — suivi du visage (TRACK), fond flouté avec image entière (GENERAL), deux locuteurs empilés (SPLIT), capture d'écran + présentateur (SCREENCAST). Une source déjà verticale est passée telle quelle.
- Stabilisation explicite du cadre : un « caméraman lissé » avec zone de sécurité, un mode « trépied lourd », et un suivi de locuteur qui interdit les bascules rapides. Le cadre ne suit pas chaque détection.
- SPLIT n'est choisi que si deux visages sont présents ensemble dans au moins la moitié des images échantillonnées.
- Le rendu passe par des graphes de filtres ffmpeg (`general_filtergraph`, commandes de recadrage par image), pas par une boucle OpenCV image par image : c'est le point de performance à retenir sur CPU.
- OpenShorts s'appuie sur ultralytics (AGPL) et sur Gemini pour choisir la mise en page : **à ne pas reprendre**. YuNet + règles simples couvrent TRACK/GENERAL/SPLIT sans ces dépendances.
- clipify montre l'option minimale : énergie de mouvement sur les zones des locuteurs pour décider du panoramique, ou écran partagé, sans modèle d'apprentissage.

**Sous-titres**
- OpenShorts et opensource-clipping incrustent des sous-titres ASS (karaoké par mot) avec ffmpeg ; SupoClip s'appuie sur les horodatages par mot du fournisseur de transcription et des gabarits de style (`caption_templates.py`, `media/captions.py`). Aucun de ces projets n'utilise Remotion.
- Pour ClipFarm : gabarits = styles ASS paramétrés (police, couleurs, contour, position, mot actif), générés par pysubs2.

**Passes ffmpeg et file de tâches**
- OpenShorts : file à sémaphore en mémoire (`MAX_CONCURRENT_JOBS`), purge des travaux après une heure ; encodeur détecté automatiquement avec repli x264. Chiffre publié : **5 à 8 minutes sur CPU pour une vidéo de 8 minutes**, 8 Go de RAM minimum. Ce chiffre donne l'ordre de grandeur réaliste d'un pipeline complet sur CPU.
- SupoClip : worker ARQ séparé de l'API, progression diffusée au navigateur, points de reprise par tâche (`task_checkpoint_repository.py`).
- AI-Youtube-Shorts-Generator : **cache par fichier** (source `source_<id>.mp4`, transcription `.srt` réutilisée si plus récente que la source). MoneyPrinterTurbo : reconstruction limitée aux étapes affectées par une révision.
- Pour ClipFarm : chaque étape (téléchargement, audio, transcription, scènes, visages) écrit un artefact adressé par hash ; une relance ne refait que ce qui manque. C'est le gain de temps le plus sûr, la transcription pesant 80 %.

**Moteurs de transcription**
- OpenShorts propose Parakeet en option (« environ deux fois plus rapide », avec repli automatique sur Whisper) ; auto-subs embarque Parakeet v3 int8 ONNX, Moonshine (dont un modèle arabe) et Whisper, et utilise un modèle d'alignement forcé MMS sous **CC BY-NC 4.0** pour les horodatages par mot (à ne pas reprendre en usage commercial).

---

## 7. Points bloquants

| Sujet | Constat | Source |
|---|---|---|
| RQ | workers impossibles sous Windows (exigent `fork()`) | python-rq.org/docs |
| Celery | Windows non pris en charge depuis la 4.x | FAQ Celery |
| Dramatiq | RabbitMQ ou Redis obligatoires | dramatiq.io |
| Huey | pas de workers « process » sous Windows (threads seulement) | doc Huey, consumer |
| django-eventstream | `send_event` limité au processus serveur sans Redis/GRIP | README |
| react-router 8 | exige React ≥ 19.2.7 (projet en React 18) | npm |
| InsightFace | modèles réservés à la recherche non commerciale | README |
| Ultralytics | AGPL-3.0 | PyPI |
| SupoClip, podcli, MoneyPrinterV2 | AGPL-3.0 : lecture pour s'inspirer, pas de reprise de code | API GitHub |
| LosslessCut | GPL-2.0 | API GitHub |
| audiowaveform | GPL-3.0 | API GitHub |
| Remotion | licence société payante au-delà de 3 employés | LICENSE.md |
| whisper-timestamped | GPLv3 | PyPI |
| Parakeet v3 | CC-BY-4.0 (attribution) ; pas d'arabe | fiche HF |
| Moonshine | pas de français en transcription ; anciens modèles non anglais sous licence non commerciale | README |
| distil-whisper | anglais uniquement | fiche HF |
| smartcut | gelé depuis février 2026 ; épingle `av==16.0.1` | README, PyPI |
| MediaPipe | installe `opencv-contrib-python`, en conflit avec `opencv-python-headless` | PyPI |
| PySceneDetect | installe `opencv-python`, même conflit | PyPI |
| silero-vad, WhisperX, stable-ts, TransNetV2, sentence-transformers | tirent PyTorch | PyPI |
| auto-editor | le paquet pip (29.3.1) n'est plus la version courante (31.8.0, binaire Nim) | PyPI, GitHub |
| yt-dlp | runtime JS + yt-dlp-ejs requis pour YouTube | wiki EJS |

---

## 8. Shortlist à benchmarker sur la machine

Préparation commune (PowerShell, à la racine du dépôt, venv activé). `SRC.mp4` = une vidéo longue représentative ; faire les mesures sur secteur, machine au repos, et lancer chaque mesure deux fois (garder la seconde, modèles déjà en cache).

```powershell
# Extraits de test : 3 min d'audio 16 kHz mono par langue, et 2 min de vidéo
ffmpeg -y -ss 120 -t 180 -i SRC_AR.mp4 -vn -ac 1 -ar 16000 bench_ar.wav
ffmpeg -y -ss 120 -t 180 -i SRC_FR.mp4 -vn -ac 1 -ar 16000 bench_fr.wav
ffmpeg -y -ss 120 -t 120 -i SRC.mp4 -c copy bench.mp4
```

### 8.1 Transcription (décisif)

Candidats : (a) faster-whisper réglé, (b) pywhispercpp, (c) Parakeet v3 via onnx-asr pour le français/anglais.

```powershell
pip install -U "ctranslate2==4.9.0"          # facultatif : mesurer avant et après
pip install pywhispercpp
pip install "onnx-asr[cpu,hub]"
```

Script `bench_asr.py` (faster-whisper ; une ligne de résultat par configuration) :

```python
import sys, time
from faster_whisper import WhisperModel, BatchedInferencePipeline

audio, lang = sys.argv[1], sys.argv[2]            # ex. bench_ar.wav ar
CONFIGS = [
    # nom, modèle, threads, lots, options de transcription
    ("small-defaut-beam1", "small", 0, 0, dict(beam_size=1)),
    ("small-t4",           "small", 4, 0, dict(beam_size=1)),
    ("small-t4-rapide",    "small", 4, 0, dict(beam_size=1, temperature=0.0,
                                               condition_on_previous_text=False, vad_filter=True)),
    ("small-t4-lots4",     "small", 4, 4, dict(beam_size=1)),
    ("small-t4-lots8",     "small", 4, 8, dict(beam_size=1)),
    ("small-t4-mots",      "small", 4, 0, dict(beam_size=1, temperature=0.0,
                                               condition_on_previous_text=False, vad_filter=True,
                                               word_timestamps=True)),
    ("base-t4-lots8",      "base",  4, 8, dict(beam_size=1)),
    ("turbo-t4-lots4",     "turbo", 4, 4, dict(beam_size=1)),
]
for name, model_id, threads, batch, opts in CONFIGS:
    model = WhisperModel(model_id, device="cpu", compute_type="int8", cpu_threads=threads)
    t0 = time.perf_counter()
    if batch:
        segs, info = BatchedInferencePipeline(model).transcribe(audio, language=lang, batch_size=batch, **opts)
    else:
        segs, info = model.transcribe(audio, language=lang, **opts)
    text = " ".join(s.text for s in segs)          # le générateur fait le travail ici
    dt = time.perf_counter() - t0
    print(f"{name}\t{dt:.1f}s\tRTF={dt / info.duration:.2f}\t{len(text)} car.")
    open(f"out_{name}_{lang}.txt", "w", encoding="utf-8").write(text)
    del model
```

```powershell
$env:CT2_VERBOSE = "1"      # première exécution : relever l'ISA détectée (AVX2 ou AVX512)
python bench_asr.py bench_ar.wav ar
python bench_asr.py bench_fr.wav fr
```

pywhispercpp (les noms de paramètres `n_threads` et `language` sont ceux de whisper.cpp ; leur passage tel quel par pywhispercpp est à confirmer au premier essai) :

```python
import time
from pywhispercpp.model import Model
m = Model("small", n_threads=4)
t0 = time.perf_counter(); segs = m.transcribe("bench_ar.wav", language="ar")
print(f"pywhispercpp small\t{time.perf_counter() - t0:.1f}s\tRTF={(time.perf_counter() - t0) / 180:.2f}")
```

onnx-asr / Parakeet v3 (français ; l'appel VAD pour les audios longs est à reprendre du README d'onnx-asr, non recopié ici) :

```python
import time, onnx_asr
m = onnx_asr.load_model("nemo-parakeet-tdt-0.6b-v3")
t0 = time.perf_counter(); print(m.recognize("bench_fr_30s.wav")); print(time.perf_counter() - t0)
```

Métriques à relever : **RTF** (temps de calcul / durée audio ; objectif < 0,5), RAM maximale (Gestionnaire des tâches), et qualité par lecture comparée des fichiers `out_*.txt` sur les mêmes 3 minutes (noter les hallucinations et les passages manquants, surtout en darija). Décision : la configuration la plus rapide dont le texte reste utilisable.

### 8.2 Détection de visages

Candidats : (a) YuNet / `cv2.FaceDetectorYN` (aucune installation), (b) MediaPipe dans un venv séparé.

```powershell
curl.exe -L -o yunet.onnx https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx
py -3.13 -m venv .venv-mp ; .\.venv-mp\Scripts\pip install mediapipe      # venv isolé (conflit OpenCV)
```

```python
import cv2, time
W, H, STEP = 320, 180, 5                       # détection sur image réduite, 1 image sur 5
det = cv2.FaceDetectorYN.create("yunet.onnx", "", (W, H), score_threshold=0.6)
cap = cv2.VideoCapture("bench.mp4"); n = hits = 0; t_det = 0.0; i = 0; t0 = time.perf_counter()
while True:
    ok, frame = cap.read()
    if not ok: break
    i += 1
    if i % STEP: continue
    small = cv2.resize(frame, (W, H)); t = time.perf_counter()
    _, faces = det.detect(small); t_det += time.perf_counter() - t
    n += 1; hits += faces is not None
print(f"{n} images, {1000 * t_det / n:.2f} ms/détection, visage sur {100 * hits / n:.0f} %, total {time.perf_counter() - t0:.1f}s")
```

Métriques : ms par détection, taux d'images avec visage, et **temps total incluant le décodage** (le décodage domine probablement : comparer `STEP` 5 et 15, et 320×180 contre 640×360). Même boucle avec MediaPipe dans `.venv-mp`.

### 8.3 Détection de scènes

Candidats : (a) ffmpeg `select=gt(scene,…)`, (b) ffmpeg `scdet`, (c) PySceneDetect.

```powershell
pip install --no-deps scenedetect ; pip install click platformdirs tqdm   # --no-deps : ne pas installer opencv-python par-dessus la version headless
Measure-Command { ffmpeg -hide_banner -i bench.mp4 -an -vf "scale=320:-2,select='gt(scene,0.3)',showinfo" -f null - 2> scenes_select.txt }
Measure-Command { ffmpeg -hide_banner -i bench.mp4 -an -vf "scale=320:-2,scdet=threshold=10" -f null - 2> scenes_scdet.txt }
Measure-Command { scenedetect -i bench.mp4 -d 4 detect-adaptive list-scenes }
```

Métriques : temps total, nombre de coupes trouvées, et accord avec un comptage manuel sur les 2 minutes (faux positifs / coupes manquées). L'option `--no-deps` est une précaution de ma part, à valider (PySceneDetect doit trouver `cv2` fourni par la version headless).

### 8.4 Découpe et rendu

Candidats : (a) copie de flux, (b) rendu final en une passe, à plusieurs préréglages x264, (c) deux passes (extraction puis rendu) pour comparaison.

```powershell
# (a) extraction sans ré-encodage
Measure-Command { ffmpeg -y -ss 30 -t 45 -i bench.mp4 -c copy -avoid_negative_ts make_zero cut_copy.mp4 }
# (b) une passe : découpe + recadrage 9:16 + sous-titres + encodage (subs.ass dans le dossier courant)
foreach ($p in "ultrafast","veryfast","faster","medium") {
  Measure-Command { ffmpeg -y -ss 30 -t 45 -i bench.mp4 -vf "crop=ih*9/16:ih,scale=1080:1920,ass=subs.ass" -c:v libx264 -preset $p -crf 20 -c:a aac -b:a 128k "out_$p.mp4" } | Select-Object TotalSeconds
}
# proxy de lecture
Measure-Command { ffmpeg -y -i bench.mp4 -vf "scale=-2:360" -c:v libx264 -preset veryfast -crf 28 -g 30 -c:a aac -b:a 96k proxy.mp4 }
```

Métriques : secondes d'encodage par seconde de clip pour chaque préréglage, taille du fichier, contrôle visuel de la qualité et du rendu des sous-titres arabes ; pour (a), décalage du début (`ffprobe -show_entries format=start_time,duration cut_copy.mp4`). Variante à mesurer : sortie 720×1280 au lieu de 1080×1920.

### 8.5 Wrapper ffmpeg

Candidats : (a) `subprocess` + `-progress pipe:1`, (b) ffmpeg-progress-yield, (c) typed-ffmpeg.

```powershell
pip install ffmpeg-progress-yield typed-ffmpeg
```

```python
import subprocess, time
cmd = ["ffmpeg", "-y", "-ss", "30", "-t", "45", "-i", "bench.mp4", "-vf", "crop=ih*9/16:ih,scale=1080:1920",
       "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-progress", "pipe:1", "-nostats", "w.mp4"]
t0 = time.perf_counter()
p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
for line in p.stdout:
    if line.startswith("out_time_us="):
        v = line.split("=")[1].strip()
        if v.isdigit(): print(f"{int(v) / 45e6:.0%}", end="\r")
p.wait(); print(f"\nsubprocess : {time.perf_counter() - t0:.1f}s, code {p.returncode}")
```

Même commande avec `FfmpegProgress(cmd).run_command_with_progress()` de ffmpeg-progress-yield (API à confirmer dans son README). Métrique : le temps total doit être identique à (a) à ± 2 % ; le critère de choix est donc la lisibilité du code, la gestion de l'annulation (`p.terminate()`) et la remontée des erreurs ffmpeg, pas la vitesse.

### 8.6 File de tâches (essai fonctionnel, pas un benchmark)

```powershell
pip install django-tasks-db          # puis INSTALLED_APPS += ["django_tasks_db"], TASKS = {"default": {"BACKEND": "django_tasks_db.DatabaseBackend"}}
python manage.py migrate ; python manage.py db_worker
pip install huey                     # second choix : SqliteHuey ou PostgresHuey, python manage.py run_huey
```

À vérifier : le worker démarre sous Windows, une tâche longue (ffmpeg) s'exécute, la progression écrite en base est lisible par l'API pendant l'exécution, l'arrêt par Ctrl+C puis le redémarrage ne perdent pas les tâches en attente, et l'annulation d'une tâche en cours tue bien le sous-processus ffmpeg.

### 8.7 yt-dlp

```powershell
pip install -U "yt-dlp[default,deno]"
yt-dlp -v -F "<URL YouTube de test>"       # le journal -v doit lister le runtime JS détecté et yt-dlp-ejs
yt-dlp -v --js-runtimes node -F "<URL>"    # variante avec Node 22 déjà installé
```

Critère : disparition du 403 et liste complète des formats.

---

## 9. Sources

Registres et API (interrogés par script le 10–11 novembre 2026)
- https://pypi.org/pypi/<paquet>/json pour : yt-dlp, yt-dlp-ejs, deno, pymediainfo, av, scenedetect, transnetv2-pytorch, faster-whisper, ctranslate2, pywhispercpp, sherpa-onnx, useful-moonshine-onnx, moonshine-voice, silero-vad, onnxruntime, opencv-python-headless, mediapipe, insightface, ultralytics, auto-editor, smartcut, pysubs2, moviepy, ffmpeg-python, typed-ffmpeg, python-ffmpeg, ffmpeg-progress-yield, better-ffmpeg-progress, huey, dramatiq, rq, procrastinate, django-tasks, django-tasks-db, django-tasks-rq, django-q2, celery, kombu, diskcache, django-eventstream, channels, daphne, sentence-transformers, fastembed, whisperx, stable-ts, onnx-asr, model2vec, django-huey, openvino, whisper-timestamped, static-ffmpeg, Django, librosa, pyannote-audio, django-dramatiq, dramatiq-pg, uvicorn, granian ; et https://pypi.org/pypi/av/16.0.1/json
- https://registry.npmjs.org/<paquet> pour : wavesurfer.js, peaks.js, vidstack, @vidstack/react, video.js, @videojs/react, plyr, media-chrome, cmdk, kbar, zustand, jotai, @tanstack/react-query, react-hotkeys-hook, tinykeys, react-router, @tanstack/react-router, nuqs, zundo, immer, remotion, waveform-data, hls.js, @microsoft/fetch-event-source, @xzdarcy/react-timeline-editor, mediabunny, react-player, @tanstack/hotkeys, @tanstack/react-hotkeys, @tanstack/pacer
- https://api.github.com/repos/<owner>/<repo>, https://github.com/<owner>/<repo>/commits.atom et /releases.atom pour : bbc/audiowaveform, Breakthrough/PySceneDetect, soCzech/TransNetV2, SYSTRAN/faster-whisper, ggml-org/whisper.cpp, absadiki/pywhispercpp, k2-fsa/sherpa-onnx, moonshine-ai/moonshine, snakers4/silero-vad, opencv/opencv_zoo, google-ai-edge/mediapipe, deepinsight/insightface, Junhua-Liao/LR-ASD, TaoRuijie/TalkNet-ASD, WyattBlue/auto-editor, mifi/lossless-cut, skeskinen/smartcut, kkroening/ffmpeg-python, livingbio/typed-ffmpeg, jonghwanhyeon/python-ffmpeg, coleifer/huey, Bogdanp/dramatiq, procrastinate-org/procrastinate, RealOrangeOne/django-tasks, grantjenks/python-diskcache, Zulko/moviepy, remotion-dev/remotion, charkour/zundo, pacocoursey/cmdk, fanout/django-eventstream, SamurAIGPT/AI-Youtube-Shorts-Generator, mutonby/openshorts, FujiwaraChoki/MoneyPrinterV2, harry0703/MoneyPrinterTurbo, tmoroney/auto-subs, FujiwaraChoki/supoclip, louisedesadeleer/clipify, artbyjazi/autoclip, nmbrthirteen/podcli, ClipsAI/clipsai, r2hu1/skate, NaufalRizqullah/opensource-clipping
- flux atom seuls : yt-dlp/yt-dlp, katspaugh/wavesurfer.js, tkarabela/pysubs2, slhck/ffmpeg-progress-yield, rq/rq, django-q2/django-q2, celery/celery, vidstack/player, videojs/video.js, sampotts/plyr, muxinc/media-chrome, timc1/kbar, pmndrs/zustand, JohannesKlauss/react-hotkeys-hook, jamiebuilds/tinykeys, 47ng/nuqs, django/channels, m-bain/whisperX, istupakov/onnx-asr, ultralytics/ultralytics, bbc/peaks.js
- https://api.github.com/repos/denoland/deno/releases/latest
- https://api.github.com/repos/mutonby/openshorts/git/trees/HEAD?recursive=1 et idem pour FujiwaraChoki/supoclip

Pages lues
- https://github.com/yt-dlp/yt-dlp/wiki/EJS
- https://raw.githubusercontent.com/yt-dlp/yt-dlp/HEAD/README.md (100 000 premiers caractères)
- https://raw.githubusercontent.com/SYSTRAN/faster-whisper/HEAD/README.md
- https://raw.githubusercontent.com/SYSTRAN/faster-whisper/HEAD/faster_whisper/transcribe.py
- https://raw.githubusercontent.com/SYSTRAN/faster-whisper/HEAD/faster_whisper/utils.py
- https://opennmt.net/CTranslate2/performance.html
- https://opennmt.net/CTranslate2/quantization.html
- https://raw.githubusercontent.com/ggml-org/whisper.cpp/HEAD/README.md
- https://github.com/ggml-org/whisper.cpp/issues/89
- https://raw.githubusercontent.com/absadiki/pywhispercpp/HEAD/README.md
- https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3
- https://huggingface.co/openai/whisper-large-v3-turbo
- https://huggingface.co/mobiuslabsgmbh/faster-whisper-large-v3-turbo
- https://huggingface.co/distil-whisper/distil-large-v3.5
- https://raw.githubusercontent.com/moonshine-ai/moonshine/HEAD/README.md
- https://raw.githubusercontent.com/istupakov/onnx-asr/HEAD/README.md
- https://raw.githubusercontent.com/snakers4/silero-vad/HEAD/README.md
- https://raw.githubusercontent.com/opencv/opencv_zoo/HEAD/models/face_detection_yunet/README.md
- https://raw.githubusercontent.com/opencv/opencv_zoo/HEAD/benchmark/README.md
- https://raw.githubusercontent.com/deepinsight/insightface/HEAD/README.md
- https://developers.google.com/edge/mediapipe/solutions/setup_python
- https://raw.githubusercontent.com/Junhua-Liao/LR-ASD/HEAD/README.md
- https://raw.githubusercontent.com/WyattBlue/auto-editor/HEAD/README.md
- https://raw.githubusercontent.com/skeskinen/smartcut/HEAD/README.md
- https://www.scenedetect.com/changelog/
- https://raw.githubusercontent.com/livingbio/typed-ffmpeg/HEAD/README.md
- https://raw.githubusercontent.com/remotion-dev/remotion/HEAD/LICENSE.md
- https://raw.githubusercontent.com/fanout/django-eventstream/HEAD/README.md
- https://docs.djangoproject.com/en/6.0/topics/tasks/
- https://raw.githubusercontent.com/RealOrangeOne/django-tasks/HEAD/README.md
- https://raw.githubusercontent.com/RealOrangeOne/django-tasks-db/HEAD/README.md
- https://python-rq.org/docs/
- https://huey.readthedocs.io/en/latest/api.html (100 000 premiers caractères)
- https://huey.readthedocs.io/en/latest/consumer.html
- https://raw.githubusercontent.com/procrastinate-org/procrastinate/HEAD/README.md
- https://django-q2.readthedocs.io/en/master/brokers.html
- https://docs.celeryq.dev/en/stable/faq.html
- https://docs.celeryq.dev/en/stable/getting-started/backends-and-brokers/index.html
- https://dramatiq.io/installation.html
- https://raw.githubusercontent.com/mutonby/openshorts/HEAD/README.md
- https://raw.githubusercontent.com/mutonby/openshorts/HEAD/docs/architecture/layouts-and-reframing.md
- https://raw.githubusercontent.com/mutonby/openshorts/HEAD/docs/architecture/clip-selection.md
- https://raw.githubusercontent.com/Anil-matcha/AI-Youtube-Shorts-Generator/HEAD/README.md
- https://raw.githubusercontent.com/FujiwaraChoki/supoclip/HEAD/README.md
- https://raw.githubusercontent.com/harry0703/MoneyPrinterTurbo/HEAD/README-en.md
- https://raw.githubusercontent.com/tmoroney/auto-subs/HEAD/README.md
- Recherches web (résultats de moteur, non lus en détail) : alternatives open source à Opus Clip ; « podcast clipper » ; fine-tunes Whisper darija sur Hugging Face (https://huggingface.co/Ayoub-Laachir/MaghrebVoice, https://huggingface.co/oddadmix/whisper-large-v3-arabic-dialectal-v2, https://huggingface.co/KandirResearch/Whisper-Small-Darija)

Les pages de documentation ffmpeg citées en lien (filtres `scdet`, `silencedetect`, `showwavespic`, `ass`) n'ont pas été relues pendant la session : les commandes du § 8 qui les utilisent sont à valider à la première exécution.
