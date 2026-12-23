import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ArrowLeft,
  Smartphone,
  Play,
  Square,
  Trash2,
  Paintbrush,
  ExternalLink,
  Copy,
  Download,
  Mic2,
  Search,
  Scissors,
  MonitorSmartphone,
  Sparkles,
  Check,
  Loader2,
  ChevronDown,
  Clapperboard,
  SlidersHorizontal,
} from 'lucide-react'
import { mediaUrl } from '../api/media'
import { cancelVideoProcess, deleteVideo, fetchMoments, fetchVideo, fetchVideoClips, fetchVideoStatus, runVideoStep } from '../api/videos'
import { createWholeClip, deleteClip, regenerateClipMetadata } from '../api/clips'
import ClipCard from '../components/clips/ClipCard'
import { ClipBulkActions, SelectionBar, useSelection } from '../components/common/Selection'
import StatusBadge from '../components/common/StatusBadge'
import TranscriptionPanel from '../components/transcript/TranscriptionPanel'
import MomentPicker from '../components/videos/MomentPicker'
import TranscriptViewer from '../components/transcript/TranscriptViewer'
import VideoThumb from '../components/videos/VideoThumb'
import { EmptyState, ErrorState, ProgressBar, Spinner, formatDuration, isRunning, useToast } from '../components/common/ui'
import { cn } from '../lib/utils'

const STEP_LABELS = {
  download: 'Téléchargement',
  transcribe: 'Transcription',
  analyze: 'Analyse des moments',
  cut: 'Découpe des clips',
  render: 'Rendu vertical',
  metadata: 'Titres et hashtags',
  pipeline: 'Pipeline complet',
  done: 'Terminé',
}

const STEP_ICONS = { download: Download, transcribe: Mic2, analyze: Search, cut: Scissors, render: MonitorSmartphone, metadata: Sparkles }

const OPTIONS_KEY = 'clipfarm.stepOptions'
const DEFAULT_OPTIONS = { model_size: 'darija', top_k: 5, window_size: 5, clip_count: 5, clip_duration: 30, render_mode: 'blur', speed: 1 }
const TRANSCRIPTION_MODE_KEY = 'clipfarm.transcriptionMode'

const readStored = (key, fallback) => {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}
const writeStored = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* stockage indisponible */
  }
}

function NumberField({ label, value, onChange, min, max, step = 1, hint }) {
  return (
    <label className="field-group" title={hint}>
      <span>{label}</span>
      <input type="number" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

function StepRow({ step, label, summary, done, active, disabled, onRun, children }) {
  const Icon = STEP_ICONS[step] || Play
  return (
    <li className="px-5 py-3.5">
      <div className="flex items-center gap-3">
        <div
          className={cn(
            'flex h-7 w-7 shrink-0 items-center justify-center rounded-full border',
            done ? 'border-emerald-200 bg-emerald-50 text-emerald-600' : active ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 text-zinc-400'
          )}
        >
          {active ? <Loader2 size={13} className="animate-spin" /> : done ? <Check size={13} /> : <Icon size={13} />}
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium text-zinc-900">{label}</div>
          <div className="truncate text-xs text-zinc-500">{summary}</div>
        </div>
        <button className="action-button-ghost btn-sm" onClick={onRun} disabled={disabled}>
          {done ? 'Relancer' : 'Lancer'}
        </button>
      </div>
      {children && <div className="ml-10 mt-3">{children}</div>}
    </li>
  )
}

/** Lien de la vidéo source, affiché en entier, avec copie dans le presse-papiers. */
function SourceLink({ url }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* presse-papiers indisponible */
    }
  }
  return (
    <div className="mt-1 flex min-w-0 items-center gap-1.5 text-xs">
      <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 items-center gap-1 text-sky-700 hover:text-sky-900 hover:underline" title="Ouvrir la vidéo source">
        <ExternalLink size={12} className="shrink-0" />
        <span className="truncate">{url}</span>
      </a>
      <button type="button" onClick={copy} className="shrink-0 text-zinc-400 hover:text-zinc-700" aria-label="Copier le lien" title="Copier le lien">
        {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
      </button>
    </div>
  )
}

export default function VideoDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const clipSelection = useSelection()
  const sourceRef = useRef(null)

  const [options, setOptionsState] = useState(() => ({ ...DEFAULT_OPTIONS, ...readStored(OPTIONS_KEY, {}) }))
  const setOptions = (patch) =>
    setOptionsState((prev) => {
      const next = { ...prev, ...patch }
      writeStored(OPTIONS_KEY, next)
      return next
    })
  const [transcriptionMode, setTranscriptionModeState] = useState(() => {
    const stored = readStored(TRANSCRIPTION_MODE_KEY, 'youtube')
    return ['youtube', 'local', 'import'].includes(stored) ? stored : 'youtube'
  })
  const setTranscriptionMode = (value) => {
    setTranscriptionModeState(value)
    writeStored(TRANSCRIPTION_MODE_KEY, value)
  }

  // A3-01 : le statut pilote le sondage ; tout est rechargé à chaque changement d'étape.
  const statusQuery = useQuery({
    queryKey: ['video', 'status', id],
    queryFn: () => fetchVideoStatus(id),
    refetchInterval: (q) => (isRunning(q.state.data?.status) ? 2000 : false),
  })
  const status = statusQuery.data
  const running = isRunning(status?.status)

  const videoQuery = useQuery({ queryKey: ['video', id], queryFn: () => fetchVideo(id), refetchInterval: running ? 4000 : false })
  const momentsQuery = useQuery({ queryKey: ['video', 'moments', id], queryFn: () => fetchMoments(id) })
  const clipsQuery = useQuery({
    queryKey: ['video', 'clips', id],
    queryFn: () => fetchVideoClips(id),
    refetchInterval: (q) => ((q.state.data?.results || []).some((c) => c.status === 'rendering') ? 3000 : false),
  })

  const video = videoQuery.data
  const clips = clipsQuery.data?.results || []
  const moments = momentsQuery.data?.results || []

  const refreshAll = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['video'] }),
      queryClient.invalidateQueries({ queryKey: ['videos'] }),
      queryClient.invalidateQueries({ queryKey: ['clips'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ])

  const lastStep = useRef(null)
  useEffect(() => {
    const key = `${status?.status}:${status?.current_step}`
    if (lastStep.current && lastStep.current !== key) refreshAll()
    lastStep.current = key
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.status, status?.current_step])

  const runMutation = useMutation({
    mutationFn: ({ step }) => runVideoStep(id, step, { ...options, transcription_mode: transcriptionMode }),
    onSuccess: (_, { step }) => {
      notify(`${STEP_LABELS[step] || step} : lancé.`, 'info')
      refreshAll()
    },
    onError: (error) => notify(error.response?.data?.error || 'Impossible de lancer cette étape.', 'error'),
  })

  const cancelMutation = useMutation({
    mutationFn: () => cancelVideoProcess(id),
    onSuccess: () => {
      notify('Arrêt demandé : le traitement s’interrompt dès que possible.', 'info')
      refreshAll()
    },
  })

  // Retour au dossier de la vidéo, pas à la racine de la bibliothèque.
  const backTo = video?.folder ? `/videos?folder=${video.folder}` : '/videos'

  const deleteMutation = useMutation({
    mutationFn: () => deleteVideo(id),
    onSuccess: async () => {
      notify('Vidéo supprimée.', 'success')
      await queryClient.invalidateQueries({ queryKey: ['videos'] })
      navigate(backTo)
    },
    onError: (error) => notify(error.response?.data?.error || 'Suppression impossible.', 'error'),
  })

  // Vidéo déjà verticale (TikTok, Reels, Shorts, Snap…) : un seul clip = la vidéo
  // entière, sans analyse ni découpe, et on passe directement à l'habillage.
  const wholeMutation = useMutation({
    mutationFn: () => createWholeClip(id),
    onSuccess: (clip) => {
      refreshAll()
      navigate(`/videos/${id}/editor?clip=${clip.id}`)
    },
    onError: (error) => notify(error.response?.data?.error || 'Impossible de créer le clip.', 'error'),
  })

  const deleteClipMutation = useMutation({
    mutationFn: deleteClip,
    onSuccess: () => {
      notify('Clip supprimé.', 'success')
      refreshAll()
    },
    onError: (error) => notify(error.response?.data?.error || 'Suppression impossible.', 'error'),
  })

  const playMoment = (moment) => seekSource(moment.start_time)

  const seekSource = (seconds) => {
    const player = sourceRef.current
    if (!player) return
    player.currentTime = seconds
    player.play().catch(() => {})
    player.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const runStep = (step) => {
    const needsImport = transcriptionMode === 'import' && !(video?.segments_count > 0)
    if (needsImport && (step === 'transcribe' || step === 'pipeline')) {
      notify('Mode « site externe » : importe d’abord la transcription.', 'info')
      document.getElementById('transcription-panel')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      return
    }
    runMutation.mutate({ step })
  }

  const steps = useMemo(() => {
    const rendered = clips.filter((c) => c.is_rendered).length
    const titled = clips.filter((c) => c.ai_title).length
    const chosen = moments.filter((m) => m.selected).length
    return [
      { key: 'download', done: Boolean(video?.downloads_path), summary: video?.downloads_path ? 'Source téléchargée' : 'Récupère la vidéo depuis YouTube' },
      {
        key: 'transcribe',
        done: (video?.segments_count || 0) > 0,
        summary: video?.segments_count ? `${video.segments_count} segments` : transcriptionMode === 'import' ? 'Import depuis un site externe' : transcriptionMode === 'youtube' ? 'Sous-titres YouTube (langue originale)' : 'Whisper sur cette machine',
      },
      {
        key: 'analyze',
        done: moments.length > 0,
        summary: moments.length ? `${moments.length} moments · coche ceux à découper ou ajoute les tiens` : 'Repère les meilleurs passages, ou ajoute tes moments à la main',
      },
      {
        key: 'cut',
        done: clips.length > 0,
        summary: [clips.length ? `${clips.length} clips découpés` : 'Découpe les moments retenus', chosen ? `${chosen} moments choisis` : null].filter(Boolean).join(' · '),
      },
      { key: 'render', done: clips.length > 0 && rendered === clips.length, summary: clips.length ? `${rendered}/${clips.length} clips en 9:16` : 'Format vertical, fond flou' },
      { key: 'metadata', done: clips.length > 0 && titled === clips.length, summary: clips.length ? `${titled}/${clips.length} titres` : 'Titre, description, hashtags' },
    ]
  }, [video, moments, clips, transcriptionMode])

  if (videoQuery.isError) return <ErrorState error={videoQuery.error} onRetry={videoQuery.refetch} />
  if (videoQuery.isLoading)
    return (
      <div className="flex h-72 items-center justify-center">
        <Spinner size={20} />
      </div>
    )

  const currentStep = status?.current_step
  const progress = Math.max(0, Math.min(100, Number(status?.progress ?? video?.progress_percentage ?? 0)))
  const sourceUrl = mediaUrl(video?.video_url)
  const meta = video?.metadata || {}
  const isVerticalSource =
    video?.platform === 'instagram' || /tiktok|snapchat|shorts/i.test(video?.source_url || '') || (meta.width && meta.height && meta.height > meta.width)

  return (
    <div className="space-y-6">
      <Link to={backTo} className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900">
        <ArrowLeft size={13} /> {video?.folder_path || 'Vidéos brutes'}
      </Link>

      {/* En-tête */}
      <header className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <VideoThumb video={video} className="w-full sm:w-48" />
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-semibold leading-snug text-zinc-900">{video?.title || 'Nouvelle vidéo'}</h1>
          {video?.source_url && <SourceLink url={video.source_url} />}
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-zinc-500">
            <StatusBadge status={status?.status || video?.status} />
            {video?.duration && <span className="soft-pill">{formatDuration(video.duration)}</span>}
            <span className="soft-pill">{video?.segments_count || 0} segments</span>
            <span className="soft-pill">{moments.length} moments</span>
            <span className="soft-pill">{clips.length} clips</span>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {running ? (
              <button className="action-button-secondary" onClick={() => cancelMutation.mutate()} disabled={cancelMutation.isPending}>
                <Square size={13} fill="currentColor" /> Arrêter
              </button>
            ) : (
              <button className="action-button-primary" onClick={() => runStep('pipeline')} disabled={runMutation.isPending}>
                <Play size={13} fill="currentColor" /> Tout lancer
              </button>
            )}
            {video?.downloads_path && (
              <button
                className={cn(isVerticalSource ? 'action-button-primary' : 'action-button-secondary')}
                onClick={() => wholeMutation.mutate()}
                disabled={wholeMutation.isPending || running}
                title="Vidéo déjà verticale (TikTok, Reels, Shorts, Snap…) : pas d’analyse ni de découpe, on passe directement à l’habillage"
              >
                {wholeMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Smartphone size={14} />} Habiller la vidéo entière
              </button>
            )}
            {clips.length > 0 && (
              <Link to={`/videos/${id}/editor`} className="action-button-secondary">
                <Paintbrush size={14} /> Éditer les clips
              </Link>
            )}
            <button
              className="action-button-danger ml-auto"
              onClick={() => window.confirm('Supprimer cette vidéo, ses clips et ses fichiers ?') && deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
              aria-label="Supprimer la vidéo"
            >
              <Trash2 size={14} />
            </button>
          </div>
        </div>
      </header>

      {/* Progression */}
      {(running || status?.error) && (
        <div className={cn('card px-5 py-4', status?.error && !running && 'border-rose-200 bg-rose-50/40')}>
          <div className="mb-2 flex items-center justify-between gap-3 text-sm">
            <span className="font-medium text-zinc-900">
              {running ? STEP_LABELS[currentStep] || 'Traitement en cours' : 'Le traitement s’est arrêté sur une erreur'}
            </span>
            {running && <span className="tabular-nums text-zinc-500">{progress}%</span>}
          </div>
          {running && <ProgressBar value={progress} />}
          {status?.message && running && <p className="mt-2 text-xs text-zinc-500">{status.message}</p>}
          {status?.error && <p className="mt-2 text-xs text-rose-700">{status.error}</p>}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {/* Clips */}
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="section-title">Clips</h2>
              {clips.length > 1 && (
                <button
                  className={cn('ml-auto mr-3 text-xs font-medium', clipSelection.selecting ? 'text-zinc-900' : 'text-zinc-500 hover:text-zinc-900')}
                  onClick={() => (clipSelection.selecting ? clipSelection.stop() : clipSelection.start())}
                >
                  {clipSelection.selecting ? 'Terminer la sélection' : 'Sélectionner'}
                </button>
              )}
              {clips.length > 0 && (
                <Link to={`/clips?video=${id}&state=`} className="text-xs font-medium text-zinc-500 hover:text-zinc-900">
                  Ouvrir dans la bibliothèque
                </Link>
              )}
            </div>
            {clipsQuery.isLoading ? (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="skeleton aspect-[9/16]" />
                ))}
              </div>
            ) : clips.length === 0 ? (
              <EmptyState icon={Clapperboard} title="Pas encore de clips">
                Lance « Tout lancer » ou les étapes ci-dessous une à une. Vidéo déjà verticale ? « Habiller la vidéo entière » passe directement à l’éditeur.
              </EmptyState>
            ) : (
              <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
                {clips.map((clip, index) => (
                  <ClipCard
                    key={clip.id}
                    clip={clip}
                    index={index}
                    videoId={id}
                    onRegenerate={async (c) => {
                      await regenerateClipMetadata(c.id)
                      notify('Titre et hashtags en cours de régénération.', 'info')
                      window.setTimeout(refreshAll, 3000)
                    }}
                    onDelete={(c) => window.confirm('Supprimer ce clip ?') && deleteClipMutation.mutate(c.id)}
                    selectable={clipSelection.selecting}
                    selected={clipSelection.has(clip.id)}
                    onToggleSelect={clipSelection.toggle}
                  />
                ))}
              </div>
            )}
            <SelectionBar selection={clipSelection} pageIds={clips.map((c) => c.id)}>
              <ClipBulkActions selection={clipSelection} notify={notify} onDone={refreshAll} />
            </SelectionBar>
          </section>

          {/* Pipeline */}
          <section className="card">
            <div className="card-header">
              <h2 className="card-title">Étapes</h2>
              <span className="text-xs text-zinc-400">Chaque étape peut être relancée seule</span>
            </div>
            <ol className="divide-y divide-zinc-100">
              {steps.map((step) => (
                <StepRow
                  key={step.key}
                  step={step.key}
                  label={STEP_LABELS[step.key]}
                  summary={step.summary}
                  done={step.done}
                  active={running && currentStep === step.key}
                  disabled={running || runMutation.isPending}
                  onRun={() => runStep(step.key)}
                >
                  {step.key === 'analyze' && (moments.length > 0 || video?.downloads_path) && (
                    <MomentPicker
                      videoId={id}
                      moments={moments}
                      clipCount={options.clip_count}
                      disabled={running}
                      onPlay={playMoment}
                      getCurrentTime={sourceUrl ? () => sourceRef.current?.currentTime ?? null : undefined}
                      onCut={() => runStep('cut')}
                    />
                  )}
                  {step.key === 'transcribe' && (
                    <TranscriptionPanel
                      videoId={id}
                      mode={transcriptionMode}
                      onModeChange={setTranscriptionMode}
                      modelSize={options.model_size}
                      onModelSizeChange={(value) => setOptions({ model_size: value })}
                      hasSource={Boolean(video?.downloads_path)}
                      segmentsCount={video?.segments_count || 0}
                      transcriptSource={video?.metadata?.transcript_source}
                      disabled={running}
                      onImported={(data) => {
                        notify(`Transcription importée : ${data.segments} segments.`, 'success')
                        refreshAll()
                      }}
                    />
                  )}
                </StepRow>
              ))}
            </ol>

            <details className="group border-t border-zinc-100">
              <summary className="flex cursor-pointer list-none items-center gap-2 px-5 py-3 text-xs font-medium text-zinc-500 hover:text-zinc-900">
                <SlidersHorizontal size={13} /> Réglages de génération
                <ChevronDown size={13} className="ml-auto transition group-open:rotate-180" />
              </summary>
              <div className="grid gap-3 px-5 pb-5 sm:grid-cols-3">
                <NumberField label="Moments retenus" value={options.top_k} min={1} max={20} onChange={(v) => setOptions({ top_k: v })} hint="Nombre de passages candidats après l’analyse." />
                <NumberField label="Fenêtre d’analyse" value={options.window_size} min={1} max={20} onChange={(v) => setOptions({ window_size: v })} hint="Petite fenêtre : passages courts. Grande : moments plus longs." />
                <NumberField label="Nombre de clips" value={options.clip_count} min={1} max={20} onChange={(v) => setOptions({ clip_count: v })} />
                <NumberField label="Durée d’un clip (s)" value={options.clip_duration} min={5} max={180} onChange={(v) => setOptions({ clip_duration: v })} />
                <label className="field-group">
                  <span>Fond du rendu</span>
                  <select value={options.render_mode} onChange={(e) => setOptions({ render_mode: e.target.value })}>
                    <option value="blur">Fond flou</option>
                    <option value="bars">Bandes noires</option>
                  </select>
                </label>
                <NumberField label="Vitesse" value={options.speed} min={0.5} max={2} step={0.05} onChange={(v) => setOptions({ speed: v })} />
              </div>
            </details>
          </section>

          <TranscriptViewer videoId={id} onSeek={sourceUrl ? seekSource : undefined} />
        </div>

        {/* Colonne latérale : vidéo source */}
        <aside className="space-y-6">
          <section className="card overflow-hidden">
            <div className="card-header">
              <h2 className="card-title">Vidéo source</h2>
            </div>
            {sourceUrl ? (
              <video ref={sourceRef} src={sourceUrl} controls preload="metadata" className="aspect-video w-full bg-black" />
            ) : (
              <p className="px-5 py-6 text-xs text-zinc-500">Disponible après le téléchargement.</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
