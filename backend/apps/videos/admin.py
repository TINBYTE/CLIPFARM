from django.contrib import admin
from .models import Video


@admin.register(Video)
class VideoAdmin(admin.ModelAdmin):
    list_display = ('id', 'title', 'video_id', 'platform', 'status', 'created_at')
    list_filter = ('status', 'platform')
    search_fields = ('title', 'video_id', 'source_url')


from .models import Segment, Moment, Clip


@admin.register(Segment)
class SegmentAdmin(admin.ModelAdmin):
    list_display = ('id', 'video', 'start', 'end')
    search_fields = ('text',)


@admin.register(Moment)
class MomentAdmin(admin.ModelAdmin):
    list_display = ('id', 'video', 'start_time', 'end_time', 'score')


@admin.register(Clip)
class ClipAdmin(admin.ModelAdmin):
    list_display = ('id', 'video', 'moment', 'file_path', 'status')
    readonly_fields = ('rendered_at', 'ai_title', 'ai_description')
