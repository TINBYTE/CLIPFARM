import hashlib
import uuid
from pathlib import Path
from django.db import models
from django.utils import timezone


class Folder(models.Model):
    """Dossier de vidéos, imbricable (ex. kharraz / reels)."""
    id = models.BigAutoField(primary_key=True)
    name = models.CharField(max_length=120)
    parent = models.ForeignKey('self', related_name='children', on_delete=models.CASCADE, null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['name']
        constraints = [models.UniqueConstraint(fields=['parent', 'name'], name='unique_folder_name_per_parent')]

    def __str__(self):
        return self.path

    @property
    def path(self):
        parts, node, seen = [], self, set()
        while node is not None and node.pk not in seen:
            seen.add(node.pk)
            parts.append(node.name)
            node = node.parent
        return '/'.join(reversed(parts))

    def descendant_ids(self):
        """Ce dossier et tous ses sous-dossiers."""
        ids, frontier = [self.pk], [self.pk]
        while frontier:
            frontier = list(Folder.objects.filter(parent_id__in=frontier).values_list('pk', flat=True))
            ids.extend(frontier)
        return ids


class SocialSource(models.Model):
    """Profil Instagram synchronisé : ses nouvelles vidéos arrivent dans « folder »."""
    id = models.BigAutoField(primary_key=True)
    platform = models.CharField(max_length=20, default='instagram')
    url = models.URLField(max_length=1024)
    username = models.CharField(max_length=64)
    folder = models.ForeignKey('Folder', related_name='sources', on_delete=models.SET_NULL, null=True, blank=True)
    status = models.CharField(max_length=16, default='idle')  # idle | syncing | error
    message = models.CharField(max_length=500, blank=True)
    # « Seulement les N dernières vidéos » (vide = toutes). La 1re synchronisation en déduit
    # « since » : seules les vidéos publiées depuis cette date sont téléchargées.
    max_videos = models.PositiveIntegerField(null=True, blank=True)
    since = models.DateTimeField(null=True, blank=True)
    last_synced_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['username']

    def __str__(self):
        return f'{self.platform}:{self.username}'

    def videos_count(self):
        return Video.objects.filter(platform=self.platform, metadata__instagram__username=self.username).count()


class Video(models.Model):
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('downloading', 'Downloading'),
        ('downloaded', 'Downloaded'),
        ('processing', 'Processing'),
        ('done', 'Done'),
        ('error', 'Error'),
        ('cancelled', 'Cancelled'),
    ]

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    source_url = models.URLField(max_length=1024)
    title = models.CharField(max_length=1024, blank=True)
    video_id = models.CharField(max_length=255, blank=True)
    platform = models.CharField(max_length=50, blank=True)
    folder = models.ForeignKey(Folder, related_name='videos', on_delete=models.SET_NULL, null=True, blank=True)
    language = models.CharField(max_length=10, blank=True)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default='pending')
    metadata = models.JSONField(null=True, blank=True)
    downloads_path = models.CharField(max_length=2048, blank=True)
    is_playlist = models.BooleanField(default=False)
    playlist_size = models.IntegerField(default=1)
    # Décalage de toute la transcription, en secondes (> 0 : sous-titres plus tard).
    captions_offset = models.FloatField(default=0.0)
    progress_percentage = models.IntegerField(default=0)
    celery_task_id = models.CharField(max_length=255, blank=True)
    downloaded_count = models.IntegerField(default=0)
    cancel_requested = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return f"{self.title or self.source_url} ({self.id})"


class Segment(models.Model):
    id = models.BigAutoField(primary_key=True)
    video = models.ForeignKey(Video, related_name='segments', on_delete=models.CASCADE)
    start = models.FloatField()
    end = models.FloatField()
    text = models.TextField()
    language = models.CharField(max_length=32, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        indexes = [models.Index(fields=['video', 'start'])]

    def __str__(self):
        return f"Segment {self.video_id if hasattr(self, 'video_id') else self.video.pk} [{self.start}-{self.end}]"


class Moment(models.Model):
    id = models.BigAutoField(primary_key=True)
    video = models.ForeignKey(Video, related_name='moments', on_delete=models.CASCADE)
    rank = models.IntegerField(default=0)
    score = models.FloatField(default=0.0)
    start_time = models.FloatField()
    end_time = models.FloatField()
    transcript_excerpt = models.TextField(blank=True)
    summary = models.TextField(blank=True)
    # Choisi par l'utilisateur pour être découpé. Si au moins un moment de la vidéo
    # est coché, l'étape « Découper » ne traite que ceux-là.
    selected = models.BooleanField(default=False)
    # 'auto' : trouvé par l'analyse (recalculé à chaque analyse) ;
    # 'manual' : saisi à la main, conservé et découpé à ses bornes exactes.
    source = models.CharField(max_length=10, default='auto')
    created_at = models.DateTimeField(default=timezone.now)

    @property
    def is_manual(self):
        return self.source == 'manual'

    @staticmethod
    def renumber(video):
        """Rang = ordre chronologique, moments auto et manuels confondus."""
        for rank, m in enumerate(Moment.objects.filter(video=video).order_by('start_time', 'pk'), start=1):
            if m.rank != rank:
                Moment.objects.filter(pk=m.pk).update(rank=rank)

    def fill_excerpt(self):
        """Extrait de la transcription couvrant [start_time, end_time] (décalage de la vidéo pris en compte)."""
        offset = float(self.video.captions_offset or 0.0)
        texts = self.video.segments.filter(
            start__lt=self.end_time - offset, end__gt=self.start_time - offset
        ).order_by('start').values_list('text', flat=True)
        self.transcript_excerpt = ' '.join(t.strip() for t in texts if t and t.strip())[:4000]

    def __str__(self):
        return f"Moment {self.pk} ({self.start_time}-{self.end_time})"


class Clip(models.Model):
    id = models.BigAutoField(primary_key=True)
    video = models.ForeignKey(Video, related_name='clips', on_delete=models.CASCADE)
    moment = models.ForeignKey(Moment, related_name='clips', on_delete=models.SET_NULL, null=True, blank=True)
    file_path = models.CharField(max_length=2048, blank=True)
    status = models.CharField(max_length=32, default='pending')
    metadata = models.JSONField(null=True, blank=True)
    rendered_at = models.DateTimeField(null=True, blank=True)
    ai_title = models.CharField(max_length=256, blank=True)
    ai_description = models.TextField(blank=True)
    ai_hashtags = models.JSONField(null=True, blank=True)
    # Date à laquelle le clip a été marqué « déployé » (publié) ; vide = pas encore déployé.
    deployed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)

    @property
    def is_deployed(self):
        return self.deployed_at is not None

    @property
    def file_name(self):
        return Path(self.file_path).name if self.file_path else ''

    def __str__(self):
        return f"Clip {self.pk} for video {self.video_id if hasattr(self, 'video_id') else self.video.pk}"


class ClipLot(models.Model):
    """Sélection de clips ouverte dans l'éditeur en lot : lien court /editor/<key>."""
    MAX_CLIPS = 500

    key = models.CharField(max_length=16, primary_key=True)
    name = models.CharField(max_length=255, blank=True)
    clip_ids = models.JSONField(default=list)
    back = models.CharField(max_length=512, blank=True)  # page où revenir en quittant l'éditeur
    created_at = models.DateTimeField(default=timezone.now)

    @staticmethod
    def key_for(ids):
        """Même sélection = même lien (pas de doublon en rouvrant les mêmes clips)."""
        return hashlib.sha256(','.join(map(str, ids)).encode()).hexdigest()[:10]

    def __str__(self):
        return f'{self.name or "Lot"} ({len(self.clip_ids)} clips)'


class ClipEdit(models.Model):
    """Store editing settings (captions, title, logo, music, speed, mirror) for clips."""
    id = models.BigAutoField(primary_key=True)
    clip = models.OneToOneField(Clip, related_name='edit', on_delete=models.CASCADE)
    
    # Captions settings
    captions_enabled = models.BooleanField(default=True)
    captions_style = models.CharField(max_length=50, default='bold_bottom')
    captions_font_size = models.IntegerField(default=48)
    captions_color = models.CharField(max_length=7, default='#ffffff')
    captions_bg_color = models.CharField(max_length=9, default='#000000')
    captions_position_v = models.IntegerField(default=80)
    
    # Title settings
    title_enabled = models.BooleanField(default=True)
    title_text = models.CharField(max_length=80, blank=True)
    title_font_size = models.IntegerField(default=32)
    title_position_y = models.IntegerField(default=50)
    title_color = models.CharField(max_length=7, default='#ffffff')
    title_bg_color = models.CharField(max_length=9, default='#000000cc')
    
    # Logo settings
    logo_enabled = models.BooleanField(default=False)
    logo_path = models.CharField(max_length=2048, blank=True)
    logo_position = models.CharField(max_length=20, default='top_right')
    logo_size = models.IntegerField(default=80)
    logo_opacity = models.FloatField(default=1.0)
    
    # Music settings
    music_enabled = models.BooleanField(default=False)
    music_path = models.CharField(max_length=2048, blank=True)
    music_volume = models.FloatField(default=0.7)
    music_fade_in = models.FloatField(default=0.5)
    music_fade_out = models.FloatField(default=0.5)
    
    # Speed settings
    speed_enabled = models.BooleanField(default=False)
    speed_factor = models.FloatField(default=1.0)
    
    # Mirror settings
    mirror_enabled = models.BooleanField(default=False)
    mirror_direction = models.CharField(max_length=20, default='horizontal')
    
    # Réglages avancés de l'éditeur : format de sortie, musique, images/emojis/textes,
    # effets (barre de progression, zoom, fondus, volume). Cf. clip_assets.render_settings.
    extras = models.JSONField(default=dict, blank=True)

    # Render status
    render_status = models.CharField(max_length=20, default='idle')  # idle, rendering, done
    rendered_file = models.CharField(max_length=2048, blank=True)
    rendered_at = models.DateTimeField(null=True, blank=True)
    
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = 'Clip Edit'
        verbose_name_plural = 'Clip Edits'

    def __str__(self):
        return f"ClipEdit for Clip {self.clip_id}"

    def to_dict(self):
        """Convert to dictionary for serialization."""
        return {
            'captions_enabled': self.captions_enabled,
            'captions_style': self.captions_style,
            'captions_font_size': self.captions_font_size,
            'captions_color': self.captions_color,
            'captions_bg_color': self.captions_bg_color,
            'captions_position_v': self.captions_position_v,
            'title_enabled': self.title_enabled,
            'title_text': self.title_text,
            'title_font_size': self.title_font_size,
            'title_position_y': self.title_position_y,
            'title_color': self.title_color,
            'title_bg_color': self.title_bg_color,
            'logo_enabled': self.logo_enabled,
            'logo_position': self.logo_position,
            'logo_size': self.logo_size,
            'logo_opacity': self.logo_opacity,
            'music_enabled': self.music_enabled,
            'music_volume': self.music_volume,
            'music_fade_in': self.music_fade_in,
            'music_fade_out': self.music_fade_out,
            'speed_enabled': self.speed_enabled,
            'speed_factor': self.speed_factor,
            'mirror_enabled': self.mirror_enabled,
            'mirror_direction': self.mirror_direction,
            'render_status': self.render_status,
            'extras': self.extras or {},
            'rendered_file': self.rendered_file,
            'rendered_file_url': f'/media/{self.rendered_file}' if self.rendered_file else None,
        }


class TranscriptionJob(models.Model):
    """Transcription d'un fichier audio ou vidéo envoyé depuis la page « Transcrire »."""

    id = models.BigAutoField(primary_key=True)
    title = models.CharField(max_length=255, blank=True)
    original_name = models.CharField(max_length=255, blank=True)
    source_path = models.CharField(max_length=2048, blank=True)
    prepared_path = models.CharField(max_length=2048, blank=True)
    language = models.CharField(max_length=5, default='ar')  # ar | fr | en
    engine = models.CharField(max_length=20, default='turbo')  # darija | turbo
    enhance = models.CharField(max_length=20, default='light')  # none | light | clean | strong
    beam_size = models.IntegerField(default=5)  # 1 rapide, 5 précis
    status = models.CharField(max_length=16, default='queued')  # queued | preparing | transcribing | done | error | cancelled
    progress = models.IntegerField(default=0)
    message = models.CharField(max_length=500, blank=True)
    duration = models.FloatField(default=0)
    segments = models.JSONField(default=list, blank=True)
    cancel_requested = models.BooleanField(default=False)
    created_at = models.DateTimeField(default=timezone.now)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return self.title or self.original_name or f'Transcription {self.pk}'

class DownloadRecord(models.Model):
    """Historique global : un lien déjà téléchargé, même si la vidéo ou ses fichiers ont été supprimés."""
    key = models.CharField(max_length=512, unique=True)  # clé normalisée (download_history.download_key)
    url = models.URLField(max_length=1024)
    title = models.CharField(max_length=1024, blank=True)
    platform = models.CharField(max_length=50, blank=True)
    download_count = models.PositiveIntegerField(default=1)
    first_downloaded_at = models.DateTimeField(default=timezone.now)
    last_downloaded_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ['-last_downloaded_at']

    def __str__(self):
        return self.title or self.url


class Montage(models.Model):
    """Projet de la page « Montage » : suite de médias (vidéos, clips, stories, imports) rendue en une vidéo.

    timeline : [{id, path (relatif à MEDIA_ROOT), kind: video|image, in, out, speed, …}] (voir montage.py)
    settings : réglages du projet (extras de l'éditeur de clips, titre, vitesse, miroir…)
    """
    name = models.CharField(max_length=200, default='Montage')
    timeline = models.JSONField(default=list, blank=True)
    settings = models.JSONField(default=dict, blank=True)
    status = models.CharField(max_length=16, default='draft')  # draft | queued | rendering | done | error
    message = models.CharField(max_length=500, blank=True)
    progress = models.PositiveSmallIntegerField(default=0)
    output_path = models.CharField(max_length=1024, blank=True)
    duration = models.FloatField(null=True, blank=True)
    rendered_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ['-updated_at']

    def __str__(self):
        return self.name


class YouTubeUpload(models.Model):
    """Envoi d'un clip sur YouTube (page Clips > Déployer sur YouTube).

    Un clic sur « Déployer » crée un lot (``batch``) : les clips partent dans
    l'ordre de ``position``. ``planned_at`` est l'heure de publication prévue
    (départ + n × intervalle) ; ``publish_at`` n'est rempli que si YouTube doit
    publier lui-même la vidéo à cette heure (mode « programmé »).
    """

    STATUSES = ('queued', 'uploading', 'done', 'error', 'cancelled')

    id = models.BigAutoField(primary_key=True)
    clip = models.ForeignKey(Clip, related_name='youtube_uploads', on_delete=models.CASCADE)
    batch = models.CharField(max_length=16, db_index=True)
    position = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=16, default='queued')
    progress = models.PositiveSmallIntegerField(default=0)
    message = models.CharField(max_length=500, blank=True)
    title = models.CharField(max_length=100)
    description = models.TextField(blank=True)
    tags = models.JSONField(default=list, blank=True)
    category_id = models.CharField(max_length=4, default='22')
    privacy = models.CharField(max_length=10, default='private')  # private | unlisted | public
    made_for_kids = models.BooleanField(default=False)
    planned_at = models.DateTimeField(null=True, blank=True)
    publish_at = models.DateTimeField(null=True, blank=True)
    youtube_id = models.CharField(max_length=32, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    finished_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ('batch', 'position')

    @property
    def youtube_url(self):
        return f'https://youtube.com/shorts/{self.youtube_id}' if self.youtube_id else ''

    def __str__(self):
        return f'YouTube {self.status} — clip {self.clip_id}'
