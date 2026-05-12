#!/usr/bin/env python
"""
Test transcription performance on a YouTube video.
Usage: python test_transcribe.py (from backend directory)
"""
import os
import sys
import django
from pathlib import Path

# Setup Django
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'config.settings.development')
backend_dir = Path(__file__).parent
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))

django.setup()

from apps.videos.models import Video
from apps.videos.tasks import (
    download_video_task,
    transcribe_video_task,
)
from django.utils import timezone
import time

# Test URL
TEST_URL = 'https://www.youtube.com/watch?v=qlw8GQkFrLU'

print("=" * 80)
print("TRANSCRIPTION PERFORMANCE TEST")
print("=" * 80)
print(f"URL: {TEST_URL}")
print()

# Create test video
video = Video.objects.create(
    source_url=TEST_URL,
    status='pending',
    language='en',
)
print(f"✓ Created Video entry (PK={video.pk})")

# Run download
print("\n[1/2] Starting download...")
t0 = time.time()
try:
    download_result = download_video_task.apply(args=(str(video.pk),)).result
    t1 = time.time()
    print(f"✓ Download completed in {t1 - t0:.1f}s")
    print(f"  Result: {download_result}")
except Exception as e:
    print(f"✗ Download failed: {e}")
    sys.exit(1)

# Refresh video to get updated downloads_path
video.refresh_from_db()
if not video.downloads_path:
    print("✗ No downloads_path set after download")
    sys.exit(1)

print(f"  Downloads path: {video.downloads_path}")

# Run transcription
print("\n[2/2] Starting transcription (tiny model, GPU auto-detect)...")
t0 = time.time()
try:
    transcribe_result = transcribe_video_task.apply(args=(str(video.pk), 'tiny')).result
    t1 = time.time()
    elapsed = t1 - t0
    print(f"✓ Transcription completed in {elapsed:.1f}s ({elapsed / 60:.2f} min)")
    print(f"  Result: {transcribe_result}")
except Exception as e:
    print(f"✗ Transcription failed: {e}")
    import traceback
    traceback.print_exc()
    sys.exit(1)

# Show results
video.refresh_from_db()
print("\n" + "=" * 80)
print("FINAL VIDEO STATE")
print("=" * 80)
print(f"Status: {video.status}")
print(f"Video ID: {video.video_id}")
if video.segments.exists():
    seg_count = video.segments.count()
    print(f"Segments: {seg_count}")
    first_seg = video.segments.first()
    last_seg = video.segments.last()
    total_duration = (last_seg.end - first_seg.start) if (first_seg and last_seg) else 0
    print(f"  Duration: {total_duration:.1f}s")
    print(f"  Avg segment length: {total_duration / seg_count:.2f}s")
else:
    print("Segments: 0 (no transcription)")

if video.metadata:
    print(f"Metadata: {video.metadata}")

print("\n" + "=" * 80)
print("✓ TEST COMPLETE")
print("=" * 80)
