# CLIPFARM

Installation locale sur Windows, sans Docker.

## Prérequis
- Python 3.11+ (3.13 ok)
- Node.js 20+
- PostgreSQL 15 installé et démarré
- Redis pour Windows via Memurai ou WSL2 + Redis
- ffmpeg dans le PATH système

## Setup PostgreSQL
Dans pgAdmin ou `psql` :

```sql
CREATE DATABASE clipfarm;
CREATE USER clipfarm WITH PASSWORD 'changeme';
GRANT ALL PRIVILEGES ON DATABASE clipfarm TO clipfarm;
```

## Installation

```bash
# Backend
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
python manage.py migrate

# Frontend
cd ../frontend
npm install
```

## Lancement

Ouvrez 4 terminaux :

```bash
# Terminal 1 — Django
cd backend && venv\Scripts\activate && python manage.py runserver

# Terminal 2 — Celery worker
cd backend && venv\Scripts\activate && celery -A config worker -l info -c 2 -P threads

# Terminal 3 — Celery beat
cd backend && venv\Scripts\activate && celery -A config beat -l info

# Terminal 4 — React
cd frontend && npm run dev
```

> Important Windows : Celery worker doit utiliser `-P threads`.

## URLs
- Frontend : http://localhost:5173
- API Django : http://localhost:8000
- Admin Django : http://localhost:8000/admin

## Organisation du code
Voir [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
