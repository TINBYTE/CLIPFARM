import os
from celery import Celery

os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.development')

app = Celery('config')
app.config_from_object('django.conf:settings', namespace='CELERY')
app.autodiscover_tasks()


@app.on_after_configure.connect
def setup_loggers(sender, **kwargs):
    """Force Celery to use Django LOGGING configuration so all logs go to the same file."""
    import logging.config
    from django.conf import settings
    if getattr(settings, 'LOGGING', None):
        logging.config.dictConfig(settings.LOGGING)
