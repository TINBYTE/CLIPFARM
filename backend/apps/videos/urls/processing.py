"""Traitement d'une vidéo : pipeline, transcription, moments."""
from django.urls import path

from ..views import moments, pipeline, transcripts

urlpatterns = [
    path('<uuid:pk>/pipeline/', pipeline.VideoPipelineView.as_view(), name='video-pipeline'),
    path('<uuid:pk>/steps/<str:step>/', pipeline.VideoStepActionView.as_view(), name='video-step-action'),
    path('<uuid:pk>/status/', pipeline.VideoStatusView.as_view(), name='video-status'),
    path('<uuid:pk>/progress/', pipeline.VideoProgressView.as_view(), name='video-progress'),
    path('<uuid:pk>/cancel/', pipeline.VideoCancelDownloadView.as_view(), name='video-cancel'),
    path('<uuid:pk>/clips/generate/', pipeline.VideoGenerateClipsView.as_view(), name='video-generate-clips'),
    path('<uuid:pk>/transcript/', transcripts.VideoTranscriptView.as_view(), name='video-transcript'),
    path('<uuid:pk>/captions-offset/', transcripts.VideoCaptionsOffsetView.as_view(), name='video-captions-offset'),
    path('<uuid:pk>/transcript/import/', transcripts.VideoTranscriptImportView.as_view(), name='video-transcript-import'),
    path('<uuid:pk>/transcript/audio/', transcripts.VideoTranscriptionAudioView.as_view(), name='video-transcript-audio'),
    path('<uuid:pk>/moments/', moments.VideoMomentsListView.as_view(), name='video-moments'),
    path('moments/<int:pk>/', moments.MomentDetailView.as_view(), name='moment-detail'),
    path('<uuid:pk>/moments/selection/', moments.VideoMomentSelectionView.as_view(), name='video-moments-selection'),
]
