from pathlib import Path
from rest_framework import serializers
from django.conf import settings
from .models import Video, Moment, Clip, ClipEdit


class VideoSerializer(serializers.ModelSerializer):
    moments_count = serializers.SerializerMethodField()
    clips_count = serializers.SerializerMethodField()
    segments_count = serializers.SerializerMethodField()
    video_url = serializers.SerializerMethodField()

    class Meta:
        model = Video
        fields = [
            'id', 'source_url', 'title', 'video_id', 'platform', 'status',
            'downloads_path', 'metadata', 'created_at', 'updated_at',
            'is_playlist', 'playlist_size', 'progress_percentage', 'downloaded_count',
            'celery_task_id', 'language', 'moments_count', 'clips_count', 'segments_count',
            'video_url',
        ]
        read_only_fields = [
            'id', 'title', 'video_id', 'status', 'downloads_path', 'metadata',
            'created_at', 'updated_at', 'progress_percentage', 'downloaded_count', 'celery_task_id',
        ]

    def get_video_url(self, obj):
        """Return a playable URL for the downloaded video if available.

        This will look for common media files inside the `downloads_path` folder
        and return the first matching file's MEDIA_URL path.
        """
        from pathlib import Path
        from django.conf import settings

        if not obj.downloads_path:
            return None
        try:
            dest = Path(obj.downloads_path)
            # look for common container formats
            for ext in ('*.mp4', '*.mkv', '*.webm'):
                files = list(dest.glob(ext))
                if files:
                    rel = files[0].relative_to(settings.MEDIA_ROOT).as_posix()
                    return f"{settings.MEDIA_URL}{rel}"
        except Exception:
            return None
        return None

    def get_moments_count(self, obj):
        return obj.moments.count()

    def get_clips_count(self, obj):
        return obj.clips.count()

    def get_segments_count(self, obj):
        return obj.segments.count()


from .models import Moment, Clip


class MomentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Moment
        fields = ('id', 'rank', 'score', 'start_time', 'end_time', 'transcript_excerpt')


class ClipSerializer(serializers.ModelSerializer):
    video_url = serializers.SerializerMethodField()
    moment = serializers.SerializerMethodField()
    segments = serializers.SerializerMethodField()

    class Meta:
        model = Clip
        fields = ('id', 'moment', 'status', 'file_path', 'ai_title', 'ai_hashtags', 'video_url', 'segments', 'metadata')

    def get_video_url(self, obj):
        if not obj.file_path:
            return None
        try:
            rel = Path(obj.file_path).relative_to(settings.MEDIA_ROOT)
            return f"{settings.MEDIA_URL}{rel.as_posix()}"
        except ValueError:
            return None

    def get_moment(self, obj):
        if obj.moment:
            return {
                'id': obj.moment.id,
                'start_time': obj.moment.start_time,
                'end_time': obj.moment.end_time,
                'transcript_excerpt': obj.moment.transcript_excerpt,
            }
        return None

    def get_segments(self, obj):
        if obj.moment and obj.video:
            segments = obj.video.segments.filter(
                start__lt=obj.moment.end_time,
                end__gt=obj.moment.start_time
            ).order_by('start')
            return [{'start': s.start, 'end': s.end, 'text': s.text} for s in segments]
        return []


class ClipDetailSerializer(serializers.ModelSerializer):
    video_url = serializers.SerializerMethodField()
    moment = serializers.SerializerMethodField()
    segments = serializers.SerializerMethodField()

    class Meta:
        model = Clip
        fields = ('id', 'video', 'moment', 'status', 'file_path', 'rendered_at', 'ai_title', 'ai_description', 'ai_hashtags', 'metadata', 'created_at', 'video_url', 'segments')
        read_only_fields = ('id', 'video', 'moment', 'status', 'file_path', 'rendered_at', 'created_at')

    def get_video_url(self, obj):
        if not obj.file_path:
            return None
        try:
            rel = Path(obj.file_path).relative_to(settings.MEDIA_ROOT)
            return f"{settings.MEDIA_URL}{rel.as_posix()}"
        except ValueError:
            return None

    def get_moment(self, obj):
        if obj.moment:
            return {
                'id': obj.moment.id,
                'start_time': obj.moment.start_time,
                'end_time': obj.moment.end_time,
                'transcript_excerpt': obj.moment.transcript_excerpt,
            }
        return None

    def get_segments(self, obj):
        if obj.moment and obj.video:
            segments = obj.video.segments.filter(
                start__lt=obj.moment.end_time,
                end__gt=obj.moment.start_time
            ).order_by('start')
            return [{'start': s.start, 'end': s.end, 'text': s.text} for s in segments]
        return []


class ClipUpdateSerializer(serializers.ModelSerializer):
    class Meta:
        model = Clip
        fields = ('ai_title', 'ai_description', 'ai_hashtags')


class PipelineTriggerSerializer(serializers.Serializer):
    options = serializers.JSONField(required=False)


class ClipEditSerializer(serializers.ModelSerializer):
    settings = serializers.SerializerMethodField()
    
    class Meta:
        model = ClipEdit
        fields = (
            'id', 'clip', 'captions_enabled', 'captions_style', 'captions_font_size',
            'captions_color', 'captions_bg_color', 'title_enabled', 'title_text',
            'title_font_size', 'title_position_y', 'title_color', 'title_bg_color',
            'logo_enabled', 'logo_position', 'logo_size', 'logo_opacity',
            'music_enabled', 'music_volume', 'music_fade_in', 'music_fade_out',
            'speed_enabled', 'speed_factor', 'mirror_enabled', 'mirror_direction',
            'render_status', 'rendered_file', 'rendered_file_url', 'created_at', 'updated_at', 'settings'
        )
        read_only_fields = ('id', 'clip', 'created_at', 'updated_at')
    
    @property
    def rendered_file_url(self):
        """Get the URL for the rendered file."""
        if not self.rendered_file:
            return None
        return f"{settings.MEDIA_URL}{self.rendered_file}"
    
    def get_settings(self, obj):
        """Convert ClipEdit fields to a settings dictionary."""
        return {
            'captions_enabled': obj.captions_enabled,
            'captions_style': obj.captions_style,
            'captions_font_size': obj.captions_font_size,
            'captions_color': obj.captions_color,
            'captions_bg_color': obj.captions_bg_color,
            'title_enabled': obj.title_enabled,
            'title_text': obj.title_text,
            'title_font_size': obj.title_font_size,
            'title_position_y': obj.title_position_y,
            'title_color': obj.title_color,
            'title_bg_color': obj.title_bg_color,
            'logo_enabled': obj.logo_enabled,
            'logo_position': obj.logo_position,
            'logo_size': obj.logo_size,
            'logo_opacity': obj.logo_opacity,
            'music_enabled': obj.music_enabled,
            'music_volume': obj.music_volume,
            'music_fade_in': obj.music_fade_in,
            'music_fade_out': obj.music_fade_out,
            'speed_enabled': obj.speed_enabled,
            'speed_factor': obj.speed_factor,
            'mirror_enabled': obj.mirror_enabled,
            'mirror_direction': obj.mirror_direction,
        }


class ClipEditUpdateSerializer(serializers.ModelSerializer):
    """Serializer to update ClipEdit settings from a settings dict."""
    settings = serializers.JSONField(write_only=True, required=False)
    
    class Meta:
        model = ClipEdit
        fields = (
            'captions_enabled', 'captions_style', 'captions_font_size',
            'captions_color', 'captions_bg_color', 'captions_position_v', 'title_enabled', 'title_text',
            'title_font_size', 'title_position_y', 'title_color', 'title_bg_color',
            'logo_enabled', 'logo_position', 'logo_size', 'logo_opacity',
            'music_enabled', 'music_volume', 'music_fade_in', 'music_fade_out',
            'speed_enabled', 'speed_factor', 'mirror_enabled', 'mirror_direction', 'settings'
        )
    
    def update(self, instance, validated_data):
        """Update ClipEdit with either individual fields or settings dict."""
        settings_dict = validated_data.pop('settings', None)
        
        if settings_dict:
            # Map settings dict keys to model fields
            for key, value in settings_dict.items():
                if hasattr(instance, key):
                    setattr(instance, key, value)
        
        # Update any direct fields
        for attr, value in validated_data.items():
            setattr(instance, attr, value)
        
        instance.save()
        return instance
