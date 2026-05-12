import React, { useState, lazy, Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Film,
  Scissors,
  CheckCircle2,
  Loader2,
  Plus,
  ArrowRight,
  Clock,
} from 'lucide-react'
import { fetchVideoList } from '../api/videos'
import AddVideoModal from '../components/AddVideoModal'
import StatusBadge from '../components/StatusBadge'
import client from '../api/client'

const DownloadProgressModal = lazy(() => import('../components/DownloadProgressModal'))

const fetchDashboardData = async () => {
  const res = await client.get('/videos/dashboard/')
  return res.data
}

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.06 },
  },
}

const item = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 24 } },
}

const statCards = [
  { key: 'total_videos', label: 'Vidéos', icon: Film, color: 'text-indigo-600', bg: 'bg-indigo-50' },
  { key: 'total_clips', label: 'Clips', icon: Scissors, color: 'text-violet-600', bg: 'bg-violet-50' },
  { key: 'clips_ready', label: 'Prêts', icon: CheckCircle2, color: 'text-emerald-600', bg: 'bg-emerald-50' },
  { key: 'videos_processing', label: 'En cours', icon: Loader2, color: 'text-amber-600', bg: 'bg-amber-50' },
]

export default function Dashboard() {
  const [open, setOpen] = useState(false)
  const [downloadingVideoId, setDownloadingVideoId] = useState(null)

  const { data: videosData, refetch: refetchVideos } = useQuery({
    queryKey: ['videos', 'latest'],
    queryFn: () => fetchVideoList(1),
  })

  const { data: dash, refetch: refetchDash } = useQuery({
    queryKey: ['dashboard'],
    queryFn: fetchDashboardData,
  })

  const latest = videosData?.results || []

  const handleSuccess = () => {
    refetchVideos()
    refetchDash()
  }

  const handleVideoCreated = (videoId) => {
    setDownloadingVideoId(videoId)
    setOpen(false)
  }

  const handleProgressComplete = () => {
    setDownloadingVideoId(null)
    handleSuccess()
  }

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-8">
      {/* Header */}
      <motion.div variants={item} className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Tableau de bord</h1>
          <p className="mt-1 text-sm text-slate-500">Vue d’ensemble de ton pipeline de création.</p>
        </div>
        <button
          className="action-button-primary self-start"
          onClick={() => setOpen(true)}
        >
          <Plus size={16} strokeWidth={2.5} />
          Ajouter une vidéo
        </button>
      </motion.div>

      {/* Stats */}
      <motion.div variants={item} className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {statCards.map((s) => {
          const Icon = s.icon
          return (
            <div
              key={s.key}
              className="panel-surface flex items-center gap-4 p-5 transition-all duration-200 hover:-translate-y-0.5"
            >
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${s.bg}`}>
                <Icon size={20} className={s.color} strokeWidth={2} />
              </div>
              <div>
                <div className="text-2xl font-bold tabular-nums text-slate-900">
                  {dash?.[s.key] ?? '-'}
                </div>
                <div className="text-xs font-medium text-slate-500">{s.label}</div>
              </div>
            </div>
          )
        })}
      </motion.div>

      {/* Latest videos */}
      <motion.div variants={item} className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-slate-900">Dernières vidéos</h2>
          <Link
            to="/videos"
            className="inline-flex items-center gap-1 text-sm font-semibold text-indigo-600 transition hover:text-indigo-700"
          >
            Voir tout <ArrowRight size={14} />
          </Link>
        </div>

        {latest.length === 0 ? (
          <div className="panel-surface flex flex-col items-center justify-center py-16 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100">
              <Film size={24} className="text-slate-400" />
            </div>
            <h3 className="mt-4 text-base font-semibold text-slate-900">Aucune vidéo encore</h3>
            <p className="mt-1 max-w-sm text-sm text-slate-500">
              Ajoute ta première vidéo YouTube pour commencer à générer des clips verticaux.
            </p>
            <button
              className="action-button-primary mt-5"
              onClick={() => setOpen(true)}
            >
              <Plus size={16} />
              Ajouter une vidéo
            </button>
          </div>
        ) : (
          <div className="grid gap-3">
            {latest.map((v) => (
              <Link
                key={v.id}
                to={`/videos/${v.id}`}
                className="panel-surface flex items-center gap-4 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-indigo-200"
              >
                <div className="flex h-14 w-24 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-slate-100">
                  <Film size={20} className="text-slate-400" />
                </div>
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-sm font-semibold text-slate-900">
                    {v.title || v.source_url}
                  </h3>
                  <div className="mt-1 flex items-center gap-3 text-xs text-slate-500">
                    <span className="flex items-center gap-1">
                      <Clock size={12} />
                      {new Date(v.created_at).toLocaleDateString('fr-FR', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                    <span className="capitalize">{v.platform || 'Inconnu'}</span>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusBadge status={v.status} />
                  <ArrowRight size={16} className="text-slate-300" />
                </div>
              </Link>
            ))}
          </div>
        )}
      </motion.div>

      {open && (
        <AddVideoModal
          onClose={() => setOpen(false)}
          onSuccess={handleSuccess}
          onVideoCreated={handleVideoCreated}
        />
      )}

      {downloadingVideoId && (
        <Suspense fallback={<div>Chargement...</div>}>
          <DownloadProgressModal
            videoId={downloadingVideoId}
            onClose={() => setDownloadingVideoId(null)}
            onComplete={handleProgressComplete}
          />
        </Suspense>
      )}
    </motion.div>
  )
}
