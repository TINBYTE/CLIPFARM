# Module 1 — Téléchargement

Télécharge des vidéos depuis YouTube, Twitch et Kick via `yt-dlp`.

## Installation

```bash
pip install -r requirements.txt

# Installer ffmpeg (nécessaire pour le merge audio/vidéo)
# Ubuntu/Debian
sudo apt install ffmpeg

# macOS
brew install ffmpeg
```

## Structure des fichiers

```
module_1_download/
├── config.py               ← Configuration globale (qualité, chemins, limites)
├── downloader.py           ← Classe VideoDownloader (1 vidéo)
├── batch_downloader.py     ← Classe BatchDownloader (plusieurs vidéos)
├── main.py                 ← CLI (point d'entrée)
├── urls.txt                ← Exemple de fichier d'URLs pour batch
├── requirements.txt
├── utils/
│   ├── platform_detector.py ← Détection automatique YouTube/Twitch/Kick
│   └── logger.py            ← Logger console + fichier
├── downloads/              ← Vidéos téléchargées (créé automatiquement)
│   ├── youtube/
│   │   ├── CtaBU_w0rU0/         ← CHAQUE VIDÉO DANS SON DOSSIER
│   │   │   ├── Video Title_CtaBU_w0rU0.mp4          ← VIDÉO PRINCIPALE
│   │   │   ├── Video Title_CtaBU_w0rU0.info.json    ← Métadonnées yt-dlp
│   │   │   ├── Video Title_CtaBU_w0rU0.jpg          ← Thumbnail
│   │   │   ├── Video Title_CtaBU_w0rU0.fr.vtt       ← Sous-titres FR
│   │   │   ├── Video Title_CtaBU_w0rU0.en.vtt       ← Sous-titres EN
│   │   │   └── metadata.json                         ← Métadonnées consolidées (pour MODULE2)
│   │   │
│   │   └── DXpNvEBjZbx/         ← AUTRE VIDÉO
│   │       ├── Another Video_DXpNvEBjZbx.mp4
│   │       ├── Another Video_DXpNvEBjZbx.info.json
│   │       ├── Another Video_DXpNvEBjZbx.jpg
│   │       ├── Another Video_DXpNvEBjZbx.fr.vtt
│   │       ├── Another Video_DXpNvEBjZbx.en.vtt
│   │       └── metadata.json
│   │
│   ├── twitch/
│   │   └── 123456789/
│   │       ├── Stream Title_123456789.mp4
│   │       ├── Stream Title_123456789.info.json
│   │       ├── Stream Title_123456789.jpg
│   │       └── metadata.json
│   │
│   ├── instagram/
│   │   └── AB12CD34EF/
│   │       ├── Post Title_AB12CD34EF.mp4
│   │       ├── Post Title_AB12CD34EF.info.json
│   │       ├── Post Title_AB12CD34EF.jpg
│   │       └── metadata.json
│   │
│   └── [autres platefomes]/
│
└── logs/                   ← Logs et rapports (créé automatiquement)
```

### Convención de nombres de archivos
- **Fichier vidéo**: `{Titre}_{VideoID}.mp4`
- **Métadonnées yt-dlp**: `{Titre}_{VideoID}.info.json`
- **Thumbnail**: `{Titre}_{VideoID}.jpg`
- **Sous-titres**: `{Titre}_{VideoID}.{LANG}.vtt` (fr, en, etc.)
- **Métadonnées JSON**: `metadata.json` (archivo de referencia estandarizado para MODULE2)

## Utilisation

### 1. Télécharger une seule vidéo

```bash
# YouTube
python main.py download "https://www.youtube.com/watch?v=xxx"

# Avec qualité spécifique
python main.py download "https://youtu.be/xxx" --quality 720p

# Twitch VOD
python main.py download "https://www.twitch.tv/videos/123456789"

# Kick
python main.py download "https://kick.com/streamer/clips/xyz"
```

### 2. Télécharger plusieurs vidéos (batch)

```bash
# Depuis un fichier (une URL par ligne)
python main.py batch --file urls.txt

# Directement en argument
python main.py batch --urls "https://youtu.be/xxx" "https://twitch.tv/videos/yyy"

# Avec qualité forcée
python main.py batch --file urls.txt --quality 1080p
```

### 3. Voir les métadonnées sans télécharger

```bash
python main.py info "https://www.youtube.com/watch?v=xxx"

# Sauvegarder en JSON
python main.py info "https://www.youtube.com/watch?v=xxx" --json
```

### 4. Lister les formats disponibles

```bash
python main.py formats "https://www.youtube.com/watch?v=xxx"
```

### 5. Utilisation dans un script Python

```python
from downloader import VideoDownloader
from batch_downloader import BatchDownloader

# Une vidéo
dl = VideoDownloader()
result = dl.download("https://www.youtube.com/watch?v=xxx")
print(result["metadata"]["title"])
print(result["files"])

# Plusieurs vidéos
batch = BatchDownloader()
results = batch.run([
    "https://www.youtube.com/watch?v=aaa",
    "https://www.twitch.tv/videos/123456",
])
batch.save_report(results)
```

## Intégration avec MODULE2

MODULE2 utilise automatiquement les fichiers produits par MODULE1 pour la transcription et la détection de moments clés.

### Structure de détection par MODULE2

Pour chaque vidéo téléchargée dans `downloads/platform/video_id/`, MODULE2 détectera automatiquement:

```bash
# Cherche le fichier vidéo principal (*.mp4)
python main.py moments --video "downloads/youtube/CtaBU_w0rU0/Video_Title_CtaBU_w0rU0.mp4"

# OU Utilise les sous-titres existants (*.vtt)
python main.py moments --subtitles "downloads/youtube/CtaBU_w0rU0/Video_Title_CtaBU_w0rU0.fr.vtt"

# Voir metadata.json pour les infos complètes
cat "downloads/youtube/CtaBU_w0rU0/metadata.json"
```

### Recommandations

1. **Habilitez les sous-titres** pour les vidéos YouTube (plus rapide que Whisper)
   - Modifiez `config.py`: `"write_subtitles": True` pour YouTube
   
2. **Les fichiers sont organisés par video_id**
   - Facile à référencer et automatiser
   - Chaque vidéo isolée = aucun mélange de fichiers
   
3. **metadata.json contient tout ce qu'il faut**
   - Titre, durée, description, tags
   - URL origina
   - ID vidéo (pour les références entre modules)

## Fichiers de sortie

Chaque téléchargement produit :
- `*.mp4` — la vidéo
- `*.info.json` — toutes les métadonnées (titre, durée, tags, description…)
- `*.jpg` ou `*.webp` — la miniature (thumbnail)
- `*.vtt` — les sous-titres si disponibles (YouTube uniquement, utile pour le Module 2 NLP)

## Configuration (config.py)

| Paramètre | Défaut | Description |
|---|---|---|
| `DEFAULT_QUALITY` | `1080p` | Qualité par défaut |
| `OUTPUT_FORMAT` | `mp4` | Format de sortie |
| `RATE_LIMIT` | `5M` | Bande passante max (5 Mo/s) |
| `MAX_RETRIES` | `3` | Tentatives en cas d'erreur |
| `SLEEP_BETWEEN_DL` | `2` | Pause entre téléchargements (secondes) |

## Plateformes supportées

| Plateforme | Vidéo | VOD | Clip | Playlist |
|---|---|---|---|---|
| YouTube | ✓ | ✓ | ✓ | ✓ |
| YouTube Shorts | ✓ | — | — | — |
| Twitch | — | ✓ | ✓ | — |
| Kick | ✓ | ✓ | ✓ | — |

## Note sur Twitch

Les streams Twitch en direct ne peuvent pas être téléchargés via yt-dlp
(droits réservés). Utilisez les VODs (replay) disponibles après le stream.
