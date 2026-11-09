import React, { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import {
  Play,
  Trash2,
  AlertOctagon,
  Settings2,
  Scissors,
  Download,
  RotateCcw,
  ChevronLeft,
  BarChart3,
  Film,
} from 'lucide-react'
import { deleteClip, downloadClipUrl, regenerateClipMetadata } from '../api/clips'
import {
  cancelVideoProcess,
  deleteVideo,
  fetchVideo,
  fetchVideoClips,
  fetchVideoStatus,
  fetchMoments,
  runVideoStep,
} from '../api/videos'
import ClipCard from '../components/ClipCard'
import client from '../api/client'
import PipelineSteps from '../components/PipelineSteps'
import StatusBadge from '../components/StatusBadge'
import VideoStepPanel from '../components/VideoStepPanel'

const STEP_INDEX = {
  download: 0,
  transcribe: 1,
  analyze: 2,
  cut: 3,
  render: 4,
  metadata: 4,
  pipeline: 0,
}

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
}

const itemAnim = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 26 } },
}

export default function VideoDetail() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [busyStep, setBusyStep] = useState(null)
  const [feedback, setFeedback] = useState('')
  const [stepOptions, setStepOptions] = useState({
    model_size: 'small',
    top_k: 5,
    window_size: 5,
    clip_count: 5,
    clip_duration: 30,
    render_mode: 'blur',
    speed: 1,
  })

  const { data: video } = useQuery({
    queryKey: ['video', id],
    queryFn: () => fetchVideo(id),
  })

  const mediaBase = (client.defaults.baseURL || '').replace('/api', '')

  const normalizePath = (p) => {
    if (!p) return null
    // If already a URL path starting with /, just normalize slashes
    if (p.startsWith('/')) return p.replaceAll('\\', '/')
    // If contains a `media` segment, extract from there and convert backslashes
    const idx = p.toLowerCase().indexOf('media')
    if (idx !== -1) {
      const rel = p.slice(idx).replaceAll('\\', '/')
      return rel.startsWith('/') ? rel : `/${rel}`
    }
    // Otherwise assume it's a relative file_path like "videos/..."
    return `/media/${p.replaceAll('\\', '/')}`
  }

  const videoSrc = (() => {
    if (!video) return null
    if (video.video_url) return `${mediaBase}${video.video_url}`
    if (video.file_path) return `${mediaBase}${normalizePath(video.file_path)}`
    if (video.downloads_path) return `${mediaBase}${normalizePath(video.downloads_path)}`
    return null
  })()

  const { data: status } = useQuery({
    queryKey: ['video', 'status', id],
    queryFn: () => fetchVideoStatus(id),
    refetchInterval: video?.status === 'processing' ? 3000 : false,
  })

  const { data: moments } = useQuery({
    queryKey: ['video', 'moments', id],
    queryFn: () => fetchMoments(id),
    enabled: !!id,
  })

  const { data: clips } = useQuery({
    queryKey: ['video', 'clips', id],
    queryFn: () => fetchVideoClips(id),
    enabled: !!id,
  })

  const refreshAll = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['video', id] }),
      queryClient.invalidateQueries({ queryKey: ['video', 'status', id] }),
      queryClient.invalidateQueries({ queryKey: ['video', 'moments', id] }),
      queryClient.invalidateQueries({ queryKey: ['video', 'clips', id] }),
      queryClient.invalidateQueries({ queryKey: ['videos'] }),
      queryClient.invalidateQueries({ queryKey: ['dashboard'] }),
    ])
  }

  const runStepMutation = useMutation({
    mutationFn: ({ step, options }) => runVideoStep(id, step, options),
    onSuccess: async (_, variables) => {
      setBusyStep(null)
      setFeedback(`Étape "${variables.step}" lancée.`)
      await refreshAll()
    },
    onError: (error) => {
      setBusyStep(null)
      setFeedback(error.response?.data?.error || 'Impossible de lancer cette étape.')
    },
  })

  const deleteVideoMutation = useMutation({
    mutationFn: deleteVideo,
    onSuccess: async () => {
      await refreshAll()
      navigate('/videos')
    },
  })

  const deleteClipMutation = useMutation({
    mutationFn: deleteClip,
    onSuccess: async () => {
      setFeedback('Clip supprimé.')
      await refreshAll()
    },
  })

  const cancelMutation = useMutation({
    mutationFn: cancelVideoProcess,
    onSuccess: async () => {
      setBusyStep(null)
      setFeedback('Arrêt demandé. Le pipeline s’interrompt dès que possible.')
      await refreshAll()
    },
  })

  const steps = ['Download', 'Transcribe', 'Analyze', 'Cut', 'Render & Metadata']
  const currentStep = useMemo(() => {
    if (status?.current_step && Object.prototype.hasOwnProperty.call(STEP_INDEX, status.current_step)) {
      return STEP_INDEX[status.current_step]
    }
    if (video?.clips_count > 0) return 4
    if (video?.moments_count > 0) return 2
    if (video?.segments_count > 0) return 1
    if (video?.downloads_path) return 0
    return 0
  }, [status?.current_step, video])

  const manualSteps = useMemo(
    () => [
      { key: 'download', ready: Boolean(video?.downloads_path), summary: video?.downloads_path ? 'Source disponible' : 'Source absente' },
      { key: 'transcribe', ready: (video?.segments_count || 0) > 0, summary: `${video?.segments_count || 0} segments` },
      { key: 'analyze', ready: (video?.moments_count || 0) > 0, summary: `${video?.moments_count || 0} moments` },
      { key: 'cut', ready: (video?.clips_count || 0) > 0, summary: `${video?.clips_count || 0} clips` },
      { key: 'render', ready: (clips?.results || []).some((clip) => clip.status === 'rendered' || clip.status === 'done'), summary: `${clips?.results?.length || 0} clips à rendre` },
      { key: 'metadata', ready: (clips?.results || []).some((clip) => clip.ai_title), summary: `${(clips?.results || []).filter((clip) => clip.ai_title).length} titres générés` },
      { key: 'pipeline', ready: video?.status === 'done', summary: 'Flux complet automatique' },
    ],
    [video, clips]
  )

  const handleRunStep = async (step) => {
    setBusyStep(step)
    await runStepMutation.mutateAsync({ step, options: stepOptions })
  }

  const handleDeleteVideo = async () => {
    if (!window.confirm('Supprimer cette vidéo, ses clips et ses fichiers ?')) return
    await deleteVideoMutation.mutateAsync(id)
  }

  const handleDeleteClip = async (clip) => {
    if (!window.confirm('Supprimer ce clip ?')) return
    await deleteClipMutation.mutateAsync(clip.id)
  }

  const handleRegenerate = async (clip) => {
    await regenerateClipMetadata(clip.id)
    setFeedback('Regénération des metadata lancée.')
    await refreshAll()
  }

  const handleCancelProcess = async () => {
    if (!window.confirm('Arrêter le pipeline en cours ?')) return
    await cancelMutation.mutateAsync(id)
  }

  const progressValue = Math.max(0, Math.min(100, Number(status?.progress ?? video?.progress_percentage ?? 0)))
  const isProcessRunning = ['processing', 'downloading'].includes(status?.status || video?.status)

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-6">
      {/* Header / back */}
      <motion.div variants={itemAnim}>
        <button
          onClick={() => navigate('/videos')}
          className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-slate-500 transition hover:text-slate-800"
        >
          <ChevronLeft size={16} />
          Retour aux vidéos
        </button>
      </motion.div>

      {/* Hero */}
      <motion.div variants={itemAnim} className="hero-panel">
        {/* Large centered video at top */}
        <div className="mb-6">
          <div className="mx-auto max-w-5xl rounded-xl overflow-hidden bg-black shadow-lg">
            {videoSrc ? (
              <video
                controls
                preload="metadata"
                className="w-full h-72 md:h-96 lg:h-[28rem] object-cover"
                src={videoSrc}
              />
            ) : (
              <div className="w-full h-72 md:h-96 lg:h-[28rem] flex items-center justify-center bg-slate-100">
                <Film size={64} className="text-slate-400" />
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
          <div className="flex flex-1 items-start gap-4">
            <div className="min-w-0 space-y-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
                  Console vidéo
                </p>
                <h1 className="mt-1 text-2xl font-bold leading-tight text-slate-900">
                  {video?.title || 'Vidéo'}
                </h1>
                <p className="mt-1 max-w-2xl truncate text-xs text-slate-500">{video?.source_url}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={status?.status || video?.status} />
                <span className="soft-pill">{video?.segments_count || 0} segments</span>
                <span className="soft-pill">{video?.moments_count || 0} moments</span>
                <span className="soft-pill">{video?.clips_count || 0} clips</span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              className="action-button-primary"
              onClick={() => handleRunStep('pipeline')}
              disabled={busyStep === 'pipeline' || isProcessRunning}
            >
              <Play size={14} fill="currentColor" />
              Lancer tout
            </button>
            {isProcessRunning && (
              <button
                className="action-button-secondary"
                onClick={handleCancelProcess}
                disabled={cancelMutation.isPending}
              >
                <AlertOctagon size={14} />
                Arrêter
              </button>
            )}
            <button
              className="action-button-danger"
              onClick={handleDeleteVideo}
              disabled={deleteVideoMutation.isPending}
            >
              <Trash2 size={14} />
              Supprimer
            </button>
          </div>
        </div>

        {feedback && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            className="mt-4 rounded-xl bg-indigo-50 px-4 py-3 text-sm font-medium text-indigo-800"
          >
            {feedback}
          </motion.div>
        )}
      </motion.div>

      {/* Progress */}
      <motion.div variants={itemAnim} className="panel-surface p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <BarChart3 size={18} className="text-slate-400" />
            <h3 className="text-base font-bold text-slate-900">Progression</h3>
          </div>
          <StatusBadge status={status?.status || video?.status} />
        </div>

        <div className="mb-5 rounded-xl bg-slate-50 p-4">
          <div className="mb-2 flex items-center justify-between text-sm font-medium">
            <span className="text-slate-600">{status?.message || 'Prêt à démarrer'}</span>
            <span className="text-slate-900">{progressValue}%</span>
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-200">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-slate-800 to-indigo-600"
              initial={{ width: 0 }}
              animate={{ width: `${progressValue}%` }}
              transition={{ duration: 0.6, ease: 'easeOut' }}
            />
          </div>
          <div className="mt-2 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            {status?.current_step || 'idle'}
          </div>
          {status?.error && (
            <div className="mt-2 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{status.error}</div>
          )}
        </div>

        <PipelineSteps steps={steps} currentStep={currentStep} />
      </motion.div>

      {/* Manual actions + Moments */}
      <div className="grid gap-6 xl:grid-cols-[1.1fr_0.9fr]">
        <motion.div variants={itemAnim} className="panel-surface p-5">
          <div className="mb-4 flex items-center gap-2">
            <Settings2 size={18} className="text-slate-400" />
            <h3 className="text-base font-bold text-slate-900">Actions manuelles</h3>
          </div>
          <p className="mb-5 text-sm text-slate-500">
            Ajuste les paramètres puis exécute seulement l’étape voulue.
          </p>

          <div className="mb-5 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <label className="field-group">
              <span>Modèle Whisper</span>
              <select
                value={stepOptions.model_size}
                onChange={(e) => setStepOptions((prev) => ({ ...prev, model_size: e.target.value }))}
              >
                <option value="tiny">tiny</option>
                <option value="small">small</option>
                <option value="base">base</option>
              </select>
            </label>
            <label className="field-group">
              <span>Top moments</span>
              <input type="number" min="1" max="20" value={stepOptions.top_k} onChange={(e) => setStepOptions((prev) => ({ ...prev, top_k: Number(e.target.value) }))} />
            </label>
            <label className="field-group">
              <span>Fenêtre</span>
              <input type="number" min="1" max="20" value={stepOptions.window_size} onChange={(e) => setStepOptions((prev) => ({ ...prev, window_size: Number(e.target.value) }))} />
            </label>
            <label className="field-group">
              <span>Nombre de clips</span>
              <input type="number" min="1" max="20" value={stepOptions.clip_count} onChange={(e) => setStepOptions((prev) => ({ ...prev, clip_count: Number(e.target.value) }))} />
            </label>
            <label className="field-group">
              <span>Durée clip (s)</span>
              <input type="number" min="5" max="180" value={stepOptions.clip_duration} onChange={(e) => setStepOptions((prev) => ({ ...prev, clip_duration: Number(e.target.value) }))} />
            </label>
            <label className="field-group">
              <span>Mode rendu</span>
              <select value={stepOptions.render_mode} onChange={(e) => setStepOptions((prev) => ({ ...prev, render_mode: e.target.value }))}>
                <option value="blur">blur</option>
                <option value="bars">bars</option>
              </select>
            </label>
            <label className="field-group">
              <span>Vitesse</span>
              <input type="number" min="0.5" max="2" step="0.05" value={stepOptions.speed} onChange={(e) => setStepOptions((prev) => ({ ...prev, speed: Number(e.target.value) }))} />
            </label>
          </div>

          <VideoStepPanel
            steps={manualSteps}
            busyStep={busyStep || (isProcessRunning ? (status?.current_step || 'pipeline') : null)}
            onRun={handleRunStep}
            disabledAll={isProcessRunning}
          />
        </motion.div>

        <motion.div variants={itemAnim} className="panel-surface p-5">
          <div className="mb-4 flex items-center gap-2">
            <Scissors size={18} className="text-slate-400" />
            <h3 className="text-base font-bold text-slate-900">Moments détectés</h3>
          </div>
          <div className="space-y-3">
            {moments?.results?.length === 0 && (
              <div className="rounded-xl bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
                Aucun moment détecté. Lance l’étape <strong>Analyse</strong>.
              </div>
            )}
            {moments?.results?.map((moment) => (
              <div
                key={moment.id}
                className="rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition hover:border-indigo-200 hover:shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="text-xs font-bold uppercase tracking-wider text-indigo-600">
                    Moment {moment.rank}
                  </div>
                  <div className="shrink-0 text-xs font-semibold text-slate-500">
                    Score {moment.score.toFixed(1)}
                  </div>
                </div>
                <p className="mt-2 text-sm leading-relaxed text-slate-700">{moment.transcript_excerpt}</p>
                <div className="mt-3 inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2 py-1 text-[10px] font-bold text-slate-500">
                  <Film size={10} />
                  {moment.start_time.toFixed(1)}s — {moment.end_time.toFixed(1)}s
                </div>
              </div>
            ))}
          </div>
        </motion.div>
      </div>

      {/* Clips */}
      <motion.div variants={itemAnim} className="panel-surface p-5">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Download size={18} className="text-slate-400" />
            <h3 className="text-base font-bold text-slate-900">Clips générés</h3>
          </div>
          <span className="text-sm font-medium text-slate-500">{clips?.results?.length || 0} clip(s)</span>
        </div>

        {clips?.results?.length === 0 ? (
          <div className="rounded-xl bg-slate-50 px-4 py-10 text-center text-sm text-slate-500">
            Aucun clip. Lance l’étape <strong>Cut</strong> ou le pipeline complet.
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {clips?.results?.map((clip) => (
              <ClipCard
                key={clip.id}
                clip={clip}
                compact
                onDownload={(item) => window.open(downloadClipUrl(item.id), '_blank')}
                onRegenerate={handleRegenerate}
                onDelete={handleDeleteClip}
              />
            ))}
          </div>
        )}
      </motion.div>

      {/* Help */}
      <motion.div variants={itemAnim} className="panel-surface p-5">
        <h3 className="text-base font-bold text-slate-900">Aide sur les paramètres</h3>
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {[
            { title: 'Modèle Whisper', desc: 'Choisit la précision de transcription. tiny est plus rapide, small est un bon équilibre, base est plus lent mais peut mieux comprendre.' },
            { title: 'Top moments', desc: 'Nombre maximum de passages intéressants à retenir après l’analyse. Plus la valeur est grande, plus tu obtiens de candidats.' },
            { title: 'Fenêtre', desc: 'Taille du regroupement de segments pendant l’analyse. Une petite fenêtre cible des passages courts, une grande fenêtre privilégie des moments plus longs.' },
            { title: 'Nombre de clips', desc: 'Nombre de clips finaux à découper à partir des meilleurs moments détectés.' },
            { title: 'Durée clip (s)', desc: 'Durée cible de chaque clip. Si le moment détecté est plus court, le clip reste limité à ce moment.' },
            { title: 'Mode rendu et vitesse', desc: 'blur crée un fond flou vertical, bars ajoute des bandes. La vitesse permet d’accélérer légèrement le clip si tu veux un rendu plus dynamique.' },
          ].map((h) => (
            <div key={h.title} className="rounded-xl border border-slate-200 p-4 transition hover:border-indigo-200 hover:shadow-sm">
              <div className="text-sm font-bold text-slate-900">{h.title}</div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">{h.desc}</p>
            </div>
          ))}
        </div>
      </motion.div>
    </motion.div>
  )
}
