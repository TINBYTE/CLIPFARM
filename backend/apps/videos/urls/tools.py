"""Transcription de fichiers et publication YouTube."""
from django.urls import path

from ..views import transcriptions, youtube

urlpatterns = [
    path('transcriptions/', transcriptions.TranscriptionListView.as_view(), name='transcription-list'),
    path('transcriptions/options/', transcriptions.TranscriptionOptionsView.as_view(), name='transcription-options'),
    path('transcriptions/<int:pk>/', transcriptions.TranscriptionDetailView.as_view(), name='transcription-detail'),
    path('transcriptions/<int:pk>/<str:action>/', transcriptions.TranscriptionActionView.as_view(), name='transcription-action'),
    path('youtube/status/', youtube.YouTubeStatusView.as_view(), name='youtube-status'),
    path('youtube/connect/', youtube.YouTubeConnectView.as_view(), name='youtube-connect'),
    path('youtube/oauth/callback/', youtube.YouTubeCallbackView.as_view(), name='youtube-callback'),
    path('youtube/disconnect/', youtube.YouTubeDisconnectView.as_view(), name='youtube-disconnect'),
    path('youtube/preview/', youtube.YouTubePreviewView.as_view(), name='youtube-preview'),
    path('youtube/deploy/', youtube.YouTubeDeployView.as_view(), name='youtube-deploy'),
    path('youtube/uploads/', youtube.YouTubeUploadsView.as_view(), name='youtube-uploads'),
]
