"""Montages."""
from django.urls import path

from ..views import montages

urlpatterns = [
    path('montages/', montages.MontageListView.as_view(), name='montage-list'),
    path('montages/library/', montages.MontageLibraryView.as_view(), name='montage-library'),
    path('montages/<int:pk>/', montages.MontageDetailView.as_view(), name='montage-detail'),
    path('montages/<int:pk>/render/', montages.MontageRenderView.as_view(), name='montage-render'),
    path('montages/<int:pk>/download/', montages.MontageDownloadView.as_view(), name='montage-download'),
]
