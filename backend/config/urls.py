from django.contrib import admin
from django.urls import path, include
from django.conf import settings
from django.conf.urls.static import static
from django.urls import re_path
urlpatterns = [
    path('admin/', admin.site.urls),
    path('api/', include('rest_framework.urls')),
    path('api/videos/', include('apps.videos.urls')),
]

if settings.DEBUG:
    # Use a range-capable media view in development to support video seeking
    from apps.videos.views.media import serve_media_range

    # Serve media files with Range support at /media/*
    urlpatterns += [
        re_path(r'^%s(?P<path>.*)$' % settings.MEDIA_URL.lstrip('/'), serve_media_range),
    ]
