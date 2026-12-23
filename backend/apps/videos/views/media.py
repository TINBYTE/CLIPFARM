"""Fichiers /media avec lecture partielle (Range), pour avancer dans les vidéos en développement."""
import mimetypes
import os

from django.conf import settings
from django.http import FileResponse, HttpResponse, StreamingHttpResponse


def _file_iterator(path, offset=0, length=None, chunk_size=8192):
    with open(path, 'rb') as f:
        f.seek(offset)
        remaining = length
        while True:
            read_size = chunk_size if remaining is None else min(chunk_size, remaining)
            data = f.read(read_size)
            if not data:
                break
            yield data
            if remaining is not None:
                remaining -= len(data)
                if remaining <= 0:
                    break


def serve_media_range(request, path):
    """Serve media files with HTTP Range support (use only when DEBUG).

    URL pattern should capture the file path under MEDIA_ROOT without leading '/'.
    """
    from django.utils._os import safe_join
    try:
        full_path = safe_join(settings.MEDIA_ROOT, path)  # A2-15 : bloque ../
    except Exception:
        return HttpResponse(status=404)
    if not os.path.exists(full_path) or not os.path.isfile(full_path):
        return HttpResponse(status=404)

    file_size = os.path.getsize(full_path)
    content_type, _ = mimetypes.guess_type(full_path)
    content_type = content_type or 'application/octet-stream'

    range_header = request.headers.get('Range') or request.META.get('HTTP_RANGE')
    if range_header:
        try:
            unit, range_spec = range_header.split('=', 1)
            if unit.strip() != 'bytes':
                raise ValueError('unité de range non gérée')
            start_str, end_str = range_spec.split(',', 1)[0].strip().split('-', 1)
            if not start_str:  # bytes=-500 : les 500 derniers octets
                start = max(0, file_size - int(end_str))
                end = file_size - 1
            else:
                start = int(start_str)
                end = int(end_str) if end_str else file_size - 1
            end = min(end, file_size - 1)
            if start > end or start >= file_size:
                raise ValueError('range hors fichier')
            length = end - start + 1

            response = StreamingHttpResponse(_file_iterator(full_path, offset=start, length=length), status=206, content_type=content_type)
            response['Content-Range'] = f'bytes {start}-{end}/{file_size}'
            response['Accept-Ranges'] = 'bytes'
            response['Content-Length'] = str(length)
            return response
        except Exception:
            return HttpResponse(status=416)

    # No range header: full file
    response = FileResponse(open(full_path, 'rb'), content_type=content_type)
    response['Content-Length'] = str(file_size)
    response['Accept-Ranges'] = 'bytes'
    return response
