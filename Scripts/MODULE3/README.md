# Module 3 - Montage vertical 9:16

Ce module transforme des clips horizontaux en videos verticales `1080x1920`
en preservant toute l'image source.

Modes disponibles:
- `blur` (defaut): copie agrandie + flou en arriere-plan, video complete au centre
- `bars`: video complete avec bandes noires

## Utilisation

```bash
python main.py render --input "../MODULE2/outputs/clips"
```

Avec options:

```bash
python main.py render \
  --input "../MODULE2/outputs/clips" \
  --background blur \
  --speed 1.08 \
  --music "C:/path/music.mp3" \
  --music-volume 0.10
```

## Sortie

Par defaut dans:
- `outputs/vertical/*.mp4`

Chaque fichier est exporte en:
- resolution `1080x1920`
- codec video `libx264`
- audio `aac`
- optimisation web `+faststart`

