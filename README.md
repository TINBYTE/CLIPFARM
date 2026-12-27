# CLIPFARM

Application locale (Windows, sans Docker) qui transforme des vidéos longues en clips verticaux :
téléchargement (YouTube, Instagram…), transcription avec Whisper (dont darija), choix des moments,
découpe, habillage, montage et envoi sur YouTube.

| Composant | Rôle | Obligatoire |
|---|---|---|
| Python 3.12+ / Django | API et traitements | Oui |
| Node.js 20+ / React (Vite) | Interface | Oui |
| PostgreSQL 15+ | Base de données | Oui |
| ffmpeg et ffprobe | Découpe et rendu | Oui |
| Modèle Whisper darija (~0,8 Go) | Transcription locale en darija | Conseillé |
| Redis (Memurai) + Celery | File de tâches | Non : sans Redis, Django exécute les tâches lui-même |
| Cookies Instagram | Synchroniser des comptes et des stories | Non |
| Identifiants Google OAuth | Envoyer des clips sur YouTube | Non |

Version testée : Python 3.13, Node.js 22, PostgreSQL 17, ffmpeg 8.1.

## Installation

Toutes les commandes sont pour **PowerShell**, à lancer depuis la racine du projet sauf indication contraire.

### 1. Installer les logiciels

```powershell
winget install -e --id Git.Git
winget install -e --id Python.Python.3.13
winget install -e --id OpenJS.NodeJS.LTS
winget install -e --id Gyan.FFmpeg
winget install -e --id PostgreSQL.PostgreSQL.17 --interactive
```

L'installateur de PostgreSQL demande un mot de passe pour le compte `postgres` : notez-le, il sert à l'étape 3.

Fermez puis rouvrez PowerShell, et vérifiez :

```powershell
python --version
node --version
ffmpeg -version
ffprobe -version
```

### 2. Récupérer le code

```powershell
git clone -b refonte/audit-perf https://github.com/TINBYTE/CLIPFARM.git
cd CLIPFARM
```

Le dépôt est privé : il faut un compte GitHub qui y a accès.

### 3. Créer la base de données

```powershell
& "C:\Program Files\PostgreSQL\17\bin\psql.exe" -U postgres
```

Puis, avec votre propre mot de passe :

```sql
CREATE USER clipfarm WITH PASSWORD 'votre-mot-de-passe';
CREATE DATABASE clipfarm OWNER clipfarm;
\q
```

### 4. Configurer `.env`

```powershell
Copy-Item .env.example .env
notepad .env
```

Le fichier reste **à la racine du projet**. À renseigner :

| Variable | Valeur |
|---|---|
| `SECRET_KEY` | une longue chaîne aléatoire : `python -c "import secrets; print(secrets.token_urlsafe(50))"` |
| `DB_PASSWORD` | le mot de passe choisi à l'étape 3 |
| `DB_NAME`, `DB_USER`, `DB_HOST`, `DB_PORT` | à changer seulement si votre base est différente |
| `ANTHROPIC_API_KEY` | laisser vide : les titres et descriptions sont alors générés localement |

Les médias sont toujours enregistrés dans `backend/media/` ; `MEDIA_ROOT` n'est pas lu depuis `.env`.

### 5. Installer le backend

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r backend\requirements.txt
.venv\Scripts\python backend\manage.py migrate
```

Cette étape installe aussi yt-dlp, gallery-dl, faster-whisper et les modèles spaCy français et anglais.

### 6. Installer le frontend

```powershell
cd frontend
npm install
cd ..
```

### 7. Installer le modèle Whisper darija (conseillé)

« darija » est le modèle de transcription par défaut. Le modèle n'est pas dans le dépôt : il faut le
préparer **une fois**, dans un environnement séparé. Prévoyez plusieurs Go de téléchargement et d'espace disque.

```powershell
.venv\Scripts\python -c "import ctranslate2; print(ctranslate2.__version__)"

python -m venv .venv-convert
.venv-convert\Scripts\python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
.venv-convert\Scripts\python -m pip install transformers peft accelerate ctranslate2==VERSION
.venv-convert\Scripts\python backend\tools\convert_darija_whisper.py
```

Remplacez `VERSION` par le numéro affiché par la première commande. Le résultat est écrit dans
`backend/models/whisper-darija-turbo-ct2/`. `.venv-convert` peut ensuite être supprimé.

Sans ce modèle, choisissez dans l'application les sous-titres YouTube, l'import d'une transcription
ou un modèle générique (`tiny`, `base`, `small`), téléchargé au premier usage.

Le modèle « voix seule », qui retire la musique (67 Mo), se télécharge aussi au premier usage.

## Lancement

Double-cliquez sur `start.bat`, ou :

```powershell
.\start.bat
```

Le lanceur vérifie l'environnement, applique les migrations, démarre les services et affiche un tableau
de bord (`Q` pour tout arrêter). `.\start.bat classic` ouvre une fenêtre par service.

| Adresse | Contenu |
|---|---|
| http://localhost:5173 | Application |
| http://localhost:8000 | API Django |
| http://localhost:8000/admin | Administration (créer un compte : `.venv\Scripts\python backend\manage.py createsuperuser`) |

### Lancement manuel

Dans deux terminaux :

```powershell
# Terminal 1 : API (le PATH donne accès aux outils du venv : deno, gallery-dl)
$env:PATH = "$PWD\.venv\Scripts;$env:PATH"
python backend\manage.py runserver

# Terminal 2 : interface
cd frontend
npm run dev
```

## Composants facultatifs

### Redis et Celery

```powershell
winget install -e --id Memurai.MemuraiDeveloper
```

Dès que Redis répond sur le port 6379, `start.bat` lance aussi le worker Celery. **Celery ne lit pas `.env`** :
enregistrez le mot de passe de la base dans les variables d'environnement Windows, puis rouvrez vos terminaux.

```powershell
[Environment]::SetEnvironmentVariable('DB_PASSWORD', 'votre-mot-de-passe', 'User')
```

Faites de même pour toute autre variable de `.env` modifiée (`DB_NAME`, `DB_USER`…).

Lancement manuel du worker (sous Windows, `-P threads` est obligatoire) :

```powershell
cd backend
..\.venv\Scripts\celery -A config worker -l info -c 2 -P threads
```

### Instagram

1. Connectez-vous à Instagram dans votre navigateur.
2. Exportez les cookies au format Netscape (`cookies.txt`), par exemple avec l'extension « Get cookies.txt LOCALLY ».
3. Importez le fichier dans la page **Comptes** de l'application.

Seuls les cookies Instagram sont gardés, dans `backend/secrets/`.

### Envoi sur YouTube

1. Dans [Google Cloud Console](https://console.cloud.google.com/), créez un projet et activez **YouTube Data API v3**.
2. Configurez l'écran de consentement OAuth en type « Externe » et ajoutez votre compte Google comme utilisateur test.
3. Créez un ID client OAuth de type « Application Web », avec cette URI de redirection :
   `http://localhost:8000/api/videos/youtube/oauth/callback/`
4. Téléchargez le JSON et enregistrez-le sous `backend/secrets/youtube_client_secret.json`.
5. Dans l'application : **Clips > Sélectionner > YouTube > Connecter la chaîne**.

Tant que Google n'a pas audité le projet, YouTube force les vidéos envoyées en mode privé.

### Réglages avancés

Variables à ajouter dans `.env` si besoin :

| Variable | Effet |
|---|---|
| `FASTER_WHISPER_DEVICE` | `cpu` ou `cuda` (détecté automatiquement par défaut) |
| `FASTER_WHISPER_COMPUTE_TYPE` | `int8` sur processeur, `float16` sur carte graphique par défaut |
| `WHISPER_DARIJA_MODEL` | autre emplacement du modèle darija |
| `FFMPEG_BINARY` | chemin de ffmpeg s'il n'est pas dans le PATH |
| `CLIPFARM_X264_PRESET` | qualité du rendu, `veryfast` par défaut (`medium` : meilleur, plus lent) |

## Problèmes fréquents

| Symptôme | Solution |
|---|---|
| Les migrations échouent au démarrage | Vérifiez que le service PostgreSQL est démarré et que `DB_PASSWORD` est correct dans le `.env` de la racine |
| `permission denied for schema public` | La base n'appartient pas à `clipfarm` : `ALTER DATABASE clipfarm OWNER TO clipfarm;` |
| Erreur 403 sur YouTube | `.venv\Scripts\python -m pip install -U "yt-dlp[default,deno]"` |
| `Modèle Whisper darija introuvable` | Faites l'étape 7 ou choisissez un autre mode de transcription |
| Les tâches échouent seulement quand Redis est démarré | Le worker n'a pas le mot de passe de la base : voir [Redis et Celery](#redis-et-celery) |
| Autre erreur | Consultez `backend/logs/clipfarm.log` |

## Tests

```powershell
cd backend
..\.venv\Scripts\python manage.py test apps.videos --settings=config.settings.bench
```

Les tests utilisent une base et un dossier média temporaires.

## Fichiers à ne jamais publier

`.env`, `backend/secrets/`, `cookies.txt`, `backend/media/` (vidéos) et `backend/models/` sont exclus par
`.gitignore`. N'utilisez pas `git add -f` sur ces fichiers et ne mettez aucune vraie clé dans `.env.example`.

## Organisation du code

Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
