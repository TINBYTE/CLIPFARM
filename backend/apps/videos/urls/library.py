"""Vidéos sources et dossiers."""
from django.urls import path

from ..views import folders, videos

urlpatterns = [
    path('', videos.VideoListCreateView.as_view(), name='video-list-create'),
    path('<uuid:pk>/', videos.VideoDetailView.as_view(), name='video-detail'),
    path('<uuid:pk>/delete/', videos.VideoDeleteView.as_view(), name='video-delete'),
    path('bulk/', videos.VideoBulkView.as_view(), name='video-bulk'),
    path('dashboard/', videos.DashboardView.as_view(), name='dashboard'),
    path('folders/', folders.FolderListCreateView.as_view(), name='folder-list-create'),
    path('folders/<int:pk>/', folders.FolderDetailView.as_view(), name='folder-detail'),
    path('folders/<int:pk>/clips.zip', folders.FolderClipsZipView.as_view(), name='folder-clips-zip'),
]
