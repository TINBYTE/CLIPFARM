# Module 2 - Transcription et moments cles

Ce module detecte automatiquement les segments les plus interessants d'une video:
- source 1: sous-titres existants (`.vtt`/`.srt`) produits par le Module 1
- source 2: transcription Whisper (`faster-whisper`) directement depuis une video

Puis il applique un scoring NLP heuristique (densite de mots, questions, exclamations,
entites simples, mots declencheurs) et retourne un top des meilleurs moments.

## Structure des outputs

```
outputs/
└── {video_id}/                         ← CHAQUE VIDEO DANS SON DOSSIER
    ├── input_metadata.json             ← Copie des métadonnées de MODULE1
    ├── transcripts/
    │   ├── segments.json               ← Segments sans score
    │   ├── segments_scored.json        ← Segments avec scores NLP
    │   ├── source.vtt                  ← Copie du fichier VTT original
    │   └── source_{lang}.vtt           ← Autres langues si disponibles
    ├── moments/
    │   ├── config.json                 ← Paramètres utilisés (window, step, top)
    │   ├── moments.json                ← Meilleurs moments (timestamps + scores)
    │   └── moments.csv                 ← Même contenu en CSV
    └── clips/
        ├── clip_001_[00:00-00:25].mp4  ← Clip vidéo (avec timestamps)
        ├── clip_002_[00:30-00:45].mp4
        ├── clip_003_[00:50-01:10].mp4
        └── info.json                    ← Metadata des clips générés
```

### Convention de noms

- **Moments JSON/CSV**: `moments.json` et `moments.csv` (réutilisables)
- **Clips vidéo**: `clip_XXX_[HH:MM:SS-HH:MM:SS].mp4`
- **Segments**: `segments.json` (bruts) et `segments_scored.json` (avec scores)
- **Metadata**: `input_metadata.json` (copie de MODULE1), `config.json` (paramètres)

## Installation

```bash
pip install -r requirements.txt
```

Prerequis:
- `ffmpeg` installe dans le systeme (necessaire pour Whisper sur video)

## Commandes

### 1) Transcrire / parser les sous-titres

```bash
# Depuis un fichier vtt/srt
python main.py transcribe --subtitles "C:/path/video.vtt"

# Depuis une video (Whisper)
python main.py transcribe --video "C:/path/video.mp4"
```

Les segments seront sauvegardés dans:
- `outputs/{video_id}/transcripts/segments.json`

### 2) Scorer les segments

```bash
python main.py score --subtitles "C:/path/video.vtt"
python main.py score --video "C:/path/video.mp4"
```

Sortie: `outputs/{video_id}/transcripts/segments_scored.json`

### 3) Extraire les meilleurs moments

```bash
# Parametres par defaut: window=60s, step=20s, top=8
python main.py moments --subtitles "C:/path/video.vtt"

# Avec parametres custom
python main.py moments --video "C:/path/video.mp4" --window 25 --step 8 --top 10
```

Sorties:
- `outputs/{video_id}/moments/moments.json`
- `outputs/{video_id}/moments/moments.csv`
- `outputs/{video_id}/moments/config.json` (params utilisés)

### 4) Decouper automatiquement en clips video

```bash
# A partir d'un fichier moments deja genere
python main.py cut --video "C:/path/video.mp4" --moments "outputs/{video_id}/moments/moments.json"

# Ou en recalculant les moments depuis les sous-titres
python main.py cut --video "C:/path/video.mp4" --subtitles "C:/path/video.vtt"
```

Sorties:
- `outputs/{video_id}/clips/clip_001_[...].mp4`
- `outputs/{video_id}/clips/clip_002_[...].mp4`
- `outputs/{video_id}/clips/info.json`

## Integration avec Module 1

Workflow recommande:
1. Telecharger avec Module 1 (avec `--subtitles` si dispo).
2. Donner le `.vtt` au Module 2 pour une analyse rapide:

```bash
python main.py moments --subtitles "../MODULE1/downloads/youtube/video_id/Video_Title_video_id.fr.vtt"
```

Les résultats seront automatiquement organisés dans `outputs/video_id/`

## Integration avec Module 3

MODULE3 peut trouver facilement les clips:

```python
from utils.results_finder import ResultsLocator, get_clips

# Obtenir tous les résultats d'une vidéo
locator = ResultsLocator()
results = locator.get_video_results("CtaBU_w0rU0")

# Accéder aux clips
clips = get_clips("CtaBU_w0rU0")
for clip_path in clips:
    print(clip_path)  # /path/to/clip_001_[...].mp4

# Obtenir les moments avec scores
moments = results['moments']['json']
```

