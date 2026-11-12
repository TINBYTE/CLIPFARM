"""Réglages isolés pour le banc de mesure (backend/bench/run_pipeline.py).

Base SQLite et dossier média séparés : le banc ne touche ni à la base
PostgreSQL de travail ni à backend/media.
"""
import os

from .base import *  # noqa: F401,F403
from .base import BASE_DIR

DEBUG = True
ALLOWED_HOSTS = ['localhost', '127.0.0.1']

BENCH_ROOT = Path(os.environ.get('CLIPFARM_BENCH_ROOT', BASE_DIR.parent / '.bench'))  # noqa: F405
BENCH_ROOT.mkdir(parents=True, exist_ok=True)

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.sqlite3',
        'NAME': BENCH_ROOT / 'bench.sqlite3',
    }
}

MEDIA_ROOT = BENCH_ROOT / 'media'

# Broker volontairement injoignable : on mesure le chemin "threads/inline",
# celui réellement utilisé sur cette machine (Redis non installé).
CELERY_BROKER_URL = ''
CELERY_RESULT_BACKEND = None
CELERY_TASK_ALWAYS_EAGER = True
