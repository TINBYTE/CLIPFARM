## Plan de travail structuré

### Phase 0 — Étude de faisabilité (Semaine 1–2)

Avant de coder, il faut valider trois points critiques :

**Légalité et copyright** : même une vidéo publique reste protégée par le droit d'auteur. Les techniques que vous prévoyez (accélération, fond, musique) réduisent le risque mais ne l'éliminent pas totalement. Il faut cibler des créateurs qui ont explicitement accordé des droits de réutilisation, ou travailler avec vos propres sources. Le modèle le plus sûr est d'utiliser ce pipeline avec votre propre contenu ou des streams sous licence Creative Commons.

**Disponibilité des APIs** : TikTok, Instagram et YouTube ont des APIs de publication dont l'accès est limité ou payant. Il faut vérifier les quotas et conditions d'utilisation dès le début.

**Qualité de la détection automatique** : les heatmaps YouTube ne sont pas toujours accessibles via API. Il faudra tester les deux méthodes (engagement + NLP) pour voir laquelle donne les meilleurs clips.

---

### Phase 1 — Scripts Python (Semaine 3–8)

**Module 1 : Téléchargement** — `yt-dlp` gère YouTube, Twitch et Kick. Simple à implémenter, c'est votre base.

**Module 2 : Analyse des moments clés** — deux approches combinées :
- Récupération de la heatmap YouTube via `pytube` ou scraping de l'élément SVG de la barre de progression
- Transcription automatique avec `Whisper` d'OpenAI, puis scoring des segments par densité d'information (entités nommées, questions, exclamations) avec `spaCy` ou `transformers`

**Module 3 : Découpage et montage** — `ffmpeg` via `ffmpeg-python` pour tout le traitement vidéo. Les opérations principales : découpage temporel, ajout d'un background vertical (format 9:16 / 1080×1920), overlay de musique libre de droits, légère accélération (1.05×–1.15×), et compression finale.

**Module 4 : Génération de metadata** — à partir du transcript du clip, appel à l'API Claude ou OpenAI pour générer titre optimisé, description, hashtags viraux. Pour les thumbnails : extraction du meilleur frame avec `OpenCV` ou génération via API image.

**Module 5 : Publication** — utiliser les APIs officielles où possible (YouTube Data API v3, Meta Content Publishing API). Pour TikTok, l'API est plus restrictive ; des solutions tierces comme `ayrshare` ou `buffer` existent pour centraliser.

---

### Phase 2 — Application web Django + React (Semaine 9–16)

Une fois les scripts testés et validés manuellement, vous encapsulez tout dans une app :

- **Backend Django** : API REST, modèles PostgreSQL (projets, vidéos, clips, comptes sociaux, métriques), Celery pour les tâches asynchrones (téléchargement et traitement en arrière-plan), Django Q ou Redis comme broker
- **Frontend React** : dashboard de gestion des projets, lecteur de clips avec timeline des moments détectés, formulaire de paramétrage (durée, style, plateformes cibles), tableau de bord analytics
- **Base de données** : PostgreSQL pour stocker l'historique des clips, les métadonnées générées, les performances par plateforme

---

### Améliorations suggérées

Plusieurs idées pour renforcer le projet :

**Scoring combiné** : pondérer la heatmap YouTube (signal d'engagement réel) avec le score NLP (signal d'information) pour obtenir un ranking des segments plus fiable que chaque méthode seule.

**A/B testing automatique** : publier deux variantes d'un même clip (thumbnail différente, premier plan différent) et mesurer le CTR pour apprendre quels formats performent le mieux sur chaque plateforme.

**Watermark invisible** : en plus du background, ajouter un watermark discret avec votre logo, ce qui renforce votre marque tout en différenciant davantage le clip de la source originale.

**Queue de traitement** : avec Celery + Redis, vous pouvez traiter plusieurs vidéos en parallèle et gérer les erreurs (téléchargement raté, quota API dépassé) proprement.

**Tableau de bord ROI** : suivre le ratio vues/clips publiés par source pour savoir quels streamers ou créateurs génèrent les meilleurs clips, et automatiquement prioriser ces sources.

---

### Stack technique recommandé

| Besoin | Outil |
|---|---|
| Téléchargement | `yt-dlp` |
| Transcription | `openai-whisper` |
| NLP | `spaCy` + `transformers` |
| Traitement vidéo | `ffmpeg-python` + `OpenCV` |
| Génération IA | API Anthropic / OpenAI |
| Backend | Django + Django REST Framework + Celery |
| Frontend | React + TanStack Query |
| Base de données | PostgreSQL |
| Cache/Queue | Redis |
| Publication | APIs officielles + Ayrshare |

