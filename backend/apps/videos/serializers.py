from pathlib import Path
from rest_framework import serializers
from django.conf import settings
from .models import Video, Moment, Clip, ClipEdit, Folder


class VideoFolderSerializer(serializers.ModelSerializer):
    """Seul champ modifiable d'une vidéo depuis la bibliothèque : son dossier."""
    folder = serializers.PrimaryKeyRelatedField(queryset=Folder.objects.all(), allow_null=True)

    class Meta:
        model = Video
        fields = ('folder',)


class FolderSerializer(serializers.ModelSerializer):
    path = serializers.CharField(read_only=True)
    video_count = serializers.IntegerField(read_only=True, default=0)

    class Meta:
        model = Folder
        fields = ('id', 'name', 'parent', 'path', 'video_count', 'created_at')
        read_only_fields = ('id', 'created_at')

    def validate_name(self, value):
        value = (value or '').strip()
        if not value or '/' in value:
            raise serializers.ValidationError('Nom de dossier vide ou contenant « / ».')
        return value

    def validate(self, attrs):
        parent = attrs.get('parent', getattr(self.instance, 'parent', None))
        if self.instance is not None and parent is not None and parent.pk in self.instance.descendant_ids():
            raise serializers.ValidationError({'parent': 'Un dossier ne peut pas être déplacé dans lui-même.'})
        name = attrs.get('name', getattr(self.instance, 'name', None))
        clash = Folder.objects.filter(parent=parent, name__iexact=name)
        if self.instance is not None:
            clash = clash.exclude(pk=self.instance.pk)
        if clash.exists():
            raise serializers.ValidationError({'name': 'Un dossier porte déjà ce nom ici.'})
        return attrs


class VideoSerializer(serializers.ModelSerializer):
    moments_count = serializers.SerializerMethodField()
    clips_count = serializers.SerializerMethodField()
    segments_count = serializers.SerializerMethodField()
    whole_clip_id = serializers.SerializerMethodField()
    video_url = serializers.SerializerMethodField()
    thumbnail = serializers.SerializerMethodField()
    duration = serializers.SerializerMethodField()
    folder = serializers.PrimaryKeyRelatedField(queryset=Folder.objects.all(), allow_null=True, required=False)
    folder_path = serializers.SerializerMethodField()

    # Clés volumineuses de yt-dlp (formats, miniatures, sous-titres...) : jamais
    # utilisées par l'interface, elles faisaient ~9 600 lignes par réponse.
    HEAVY_METADATA_KEYS = (
        'formats', 'requested_formats', 'thumbnails', 'automatic_captions', 'subtitles',
        'requested_subtitles', 'heatmap', 'chapters', 'http_headers', 'description', 'tags',
        'categories', '_format_sort_fields', 'requested_downloads', 'entries',
    )

    class Meta:
        model = Video
        fields = [
            'id', 'source_url', 'title', 'video_id', 'platform', 'status',
            'downloads_path', 'metadata', 'created_at', 'updated_at',
            'is_playlist', 'playlist_size', 'progress_percentage', 'downloaded_count',
            'celery_task_id', 'language', 'moments_count', 'clips_count', 'segments_count',
            'video_url', 'thumbnail', 'duration', 'captions_offset', 'folder', 'folder_path',
            'whole_clip_id',
        ]
        read_only_fields = [
            'id', 'title', 'video_id', 'status', 'downloads_path', 'metadata',
            'created_at', 'updated_at', 'progress_percentage', 'downloaded_count', 'celery_task_id',
            'captions_offset',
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

    def get_folder_path(self, obj):
        return obj.folder.path if obj.folder_id else ''

    def get_thumbnail(self, obj):
        meta = obj.metadata or {}
        return meta.get('thumbnail') or None

    def get_duration(self, obj):
        meta = obj.metadata or {}
        try:
            return float(meta['duration']) if meta.get('duration') else None
        except (TypeError, ValueError):
            return None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if isinstance(data.get('metadata'), dict):
            data['metadata'] = {k: v for k, v in data['metadata'].items() if k not in self.HEAVY_METADATA_KEYS}
        return data

    def get_moments_count(self, obj):
        return obj.moments.count()

    def get_clips_count(self, obj):
        return obj.clips.count()

    def get_segments_count(self, obj):
        return obj.segments.count()

    def get_whole_clip_id(self, obj):
        """Clip « vidéo entière » : la vidéo est traitée comme un clip à habiller."""
        return obj.clips.filter(metadata__whole_video=True).values_list('pk', flat=True).first()


from .models import Moment, Clip


class MomentSerializer(serializers.ModelSerializer):
    clip_id = serializers.SerializerMethodField()

    class Meta:
        model = Moment
        fields = ('id', 'rank', 'score', 'start_time', 'end_time', 'transcript_excerpt', 'selected', 'source', 'clip_id')

    def get_clip_id(self, obj):
        # Clip déjà découpé pour ce moment (hors échecs), sinon None.
        clips = [c for c in obj.clips.all() if c.status != 'error']
        return clips[0].pk if clips else None


class ClipSerializer(serializers.ModelSerializer):
    video_url = serializers.SerializerMethodField()
    is_rendered = serializers.SerializerMethodField()
    video_title = serializers.SerializerMethodField()
    moment = serializers.SerializerMethodField()
    segments = serializers.SerializerMethodField()
    youtube = serializers.SerializerMethodField()

    class Meta:
        model = Clip
        fields = ('id', 'video', 'video_title', 'moment', 'status', 'file_path', 'file_name', 'is_deployed', 'deployed_at', 'ai_title', 'ai_description', 'ai_hashtags', 'video_url', 'segments', 'metadata', 'rendered_at', 'is_rendered', 'youtube', 'created_at')

    def get_youtube(self, obj):
        """Dernier envoi YouTube du clip (statut, lien), ou None."""
        uploads = list(obj.youtube_uploads.all())  # préchargé par la liste des clips
        if not uploads:
            return None
        last = max(uploads, key=lambda u: u.created_at)
        return {'status': last.status, 'progress': last.progress, 'message': last.message, 'url': last.youtube_url, 'planned_at': last.planned_at, 'publish_at': last.publish_at}

    def get_video_title(self, obj):
        return obj.video.title if obj.video_id else ''

    def get_is_rendered(self, obj):
        path = (obj.file_path or '').replace('\\', '/')
        rendered = bool(obj.rendered_at) or '/rendered/' in path
        # Fichier effacé du disque : le clip est à rendre de nouveau.
        return rendered and bool(obj.file_path) and Path(obj.file_path).exists()

    def get_video_url(self, obj):
        if not obj.file_path or not Path(obj.file_path).exists():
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
        # Fenêtre réellement découpée (start_offset + cut_duration), sinon le moment.
        meta = obj.metadata or {}
        if meta.get('start_offset') is not None and meta.get('cut_duration'):
            start = float(meta['start_offset'])
            end = start + float(meta['cut_duration'])
        elif obj.moment:
            start, end = obj.moment.start_time, obj.moment.end_time
        else:
            return []
        # Contexte avant/après le clip, pour recaler la transcription dans l'éditeur
        # (fenêtre tenant compte du décalage de la vidéo).
        offset = float(obj.video.captions_offset or 0.0)
        context = 30.0
        segments = obj.video.segments.filter(
            start__lt=end - offset + context, end__gt=start - offset - context
        ).order_by('start')
        return [{'start': s.start, 'end': s.end, 'text': s.text} for s in segments]


class ClipDetailSerializer(serializers.ModelSerializer):
    video_url = serializers.SerializerMethodField()
    moment = serializers.SerializerMethodField()
    segments = serializers.SerializerMethodField()

    class Meta:
        model = Clip
        fields = ('id', 'video', 'moment', 'status', 'file_path', 'file_name', 'is_deployed', 'deployed_at', 'rendered_at', 'ai_title', 'ai_description', 'ai_hashtags', 'metadata', 'created_at', 'video_url', 'segments')
        read_only_fields = ('id', 'video', 'moment', 'status', 'file_path', 'file_name', 'is_deployed', 'deployed_at', 'rendered_at', 'created_at')

    def get_video_url(self, obj):
        if not obj.file_path or not Path(obj.file_path).exists():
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
        # Fenêtre réellement découpée (start_offset + cut_duration), sinon le moment.
        meta = obj.metadata or {}
        if meta.get('start_offset') is not None and meta.get('cut_duration'):
            start = float(meta['start_offset'])
            end = start + float(meta['cut_duration'])
        elif obj.moment:
            start, end = obj.moment.start_time, obj.moment.end_time
        else:
            return []
        # Contexte avant/après le clip, pour recaler la transcription dans l'éditeur
        # (fenêtre tenant compte du décalage de la vidéo).
        offset = float(obj.video.captions_offset or 0.0)
        context = 30.0
        segments = obj.video.segments.filter(
            start__lt=end - offset + context, end__gt=start - offset - context
        ).order_by('start')
        return [{'start': s.start, 'end': s.end, 'text': s.text} for s in segments]


class ClipUpdateSerializer(serializers.ModelSerializer):
    # Bascule « déployé » : true pose deployed_at (conservé s'il existait), false l'efface.
    is_deployed = serializers.BooleanField(required=False)

    class Meta:
        model = Clip
        fields = ('ai_title', 'ai_description', 'ai_hashtags', 'is_deployed', 'deployed_at')
        read_only_fields = ('deployed_at',)

    def update(self, instance, validated_data):
        if 'is_deployed' in validated_data:
            from django.utils import timezone
            deployed = validated_data.pop('is_deployed')
            instance.deployed_at = (instance.deployed_at or timezone.now()) if deployed else None
        title_changed = 'ai_title' in validated_data and validated_data['ai_title'] != instance.ai_title
        instance = super().update(instance, validated_data)
        if title_changed:
            # Le fichier rendu porte le titre du clip : on le renomme.
            from .rendered_paths import relocate_rendered
            try:
                relocate_rendered([instance])
            except OSError:
                pass  # fichier ouvert ailleurs (lecteur) : renommé au prochain rendu
        return instance


class PipelineTriggerSerializer(serializers.Serializer):
    options = serializers.JSONField(required=False)


class ClipEditSerializer(serializers.ModelSerializer):
    settings = serializers.SerializerMethodField()
    rendered_file_url = serializers.SerializerMethodField()
    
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
    
    def get_rendered_file_url(self, obj):
        """URL du fichier rendu (A2-09 : était une @property -> ImproperlyConfigured)."""
        if not obj.rendered_file:
            return None
        return f"{settings.MEDIA_URL}{obj.rendered_file}"
    
    def get_settings(self, obj):
        """Convert ClipEdit fields to a settings dictionary."""
        return {
            'captions_position_v': obj.captions_position_v,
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
            'extras': obj.extras or {},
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
