import django.utils.timezone
from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('videos', '0013_transcription_jobs'),
    ]

    operations = [
        migrations.CreateModel(
            name='ClipLot',
            fields=[
                ('key', models.CharField(max_length=16, primary_key=True, serialize=False)),
                ('name', models.CharField(blank=True, max_length=255)),
                ('clip_ids', models.JSONField(default=list)),
                ('back', models.CharField(blank=True, max_length=512)),
                ('created_at', models.DateTimeField(default=django.utils.timezone.now)),
            ],
        ),
        migrations.AddField(
            model_name='socialsource',
            name='max_videos',
            field=models.PositiveIntegerField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='socialsource',
            name='since',
            field=models.DateTimeField(blank=True, null=True),
        ),
    ]
