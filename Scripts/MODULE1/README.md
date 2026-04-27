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
│   ├── twitch/
│   └── kick/
└── logs/                   ← Logs et rapports (créé automatiquement)
```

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
