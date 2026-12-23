"""Clips : bibliothèque et éditeur."""
from django.urls import path

from ..views import clip_editor, clips

urlpatterns = [
    path('<uuid:pk>/clips/whole/', clips.VideoWholeClipView.as_view(), name='video-whole-clip'),
    path('clips/whole/', clips.BulkWholeClipView.as_view(), name='clips-whole-bulk'),
    path('<uuid:pk>/clips/', clips.VideoClipsListView.as_view(), name='video-clips'),
    path('clips/', clips.ClipListView.as_view(), name='clip-list'),
    path('clips/lots/', clips.ClipLotCreateView.as_view(), name='clip-lot-create'),
    path('clips/lots/<slug:key>/', clips.ClipLotDetailView.as_view(), name='clip-lot-detail'),
    path('clips/bulk/', clips.ClipBulkView.as_view(), name='clip-bulk'),
    path('clips/zip/', clips.ClipsZipView.as_view(), name='clips-zip'),
    path('clips/folder-counts/', clips.ClipFolderCountsView.as_view(), name='clip-folder-counts'),
    path('clips/<int:pk>/', clips.ClipDetailView.as_view(), name='clip-detail'),
    path('clips/<int:pk>/regenerate/', clips.ClipRegenerateView.as_view(), name='clip-regenerate'),
    path('clips/<int:pk>/download/', clips.ClipDownloadView.as_view(), name='clip-download'),
    path('clips/<int:pk>/script/', clips.ClipScriptDataView.as_view(), name='clip-script-data'),
    path('clips/<int:pk>/script.txt', clips.ClipScriptView.as_view(), name='clip-script'),
    path('<uuid:pk>/scripts.zip', clips.VideoScriptsZipView.as_view(), name='video-scripts'),
    path('assets/', clip_editor.ClipAssetsView.as_view(), name='clip-assets'),
    path('clips/<int:pk>/window/', clip_editor.ClipWindowView.as_view(), name='clip-window'),
    path('clips/vocals/', clip_editor.ClipVocalsBulkView.as_view(), name='clip-vocals-bulk'),
    path('clips/<int:pk>/vocals/', clip_editor.ClipVocalsView.as_view(), name='clip-vocals'),
    path('clips/batch-edit/', clip_editor.ClipEditBatchUpdateView.as_view(), name='clip-edit-batch-lot'),
    path('clips/render/stop/', clip_editor.ClipRenderStopView.as_view(), name='clip-render-stop'),
    path('clips/<int:clip_id>/edit/', clip_editor.ClipEditDetailView.as_view(), name='clip-edit-detail'),
    path('<uuid:video_id>/clips/batch-edit/', clip_editor.ClipEditBatchUpdateView.as_view(), name='clip-edit-batch'),
]
