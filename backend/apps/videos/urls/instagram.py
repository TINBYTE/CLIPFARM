"""Comptes Instagram suivis et stories."""
from django.urls import path

from ..views import sources, stories

urlpatterns = [
    path('sources/', sources.SourceListCreateView.as_view(), name='source-list-create'),
    path('sources/bulk/', sources.SourceBulkView.as_view(), name='source-bulk'),
    path('sources/cookies/', sources.InstagramCookiesView.as_view(), name='source-cookies'),
    path('sources/<int:pk>/', sources.SourceDetailView.as_view(), name='source-detail'),
    path('sources/<int:pk>/sync/', sources.SourceSyncView.as_view(), name='source-sync'),
    path('sources/stories/clips/', stories.StoryClipsView.as_view(), name='story-clips'),
    path('sources/stories/delete/', stories.StoryDeleteView.as_view(), name='story-delete'),
    path('sources/stories/', stories.InstagramStoriesView.as_view(), name='source-stories'),
]
