import React, { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import {
  Film,
  RefreshCw,
  Wand2,
  ChevronDown,
  Scissors,
  Clock,
  LayoutGrid,
  Paintbrush,
} from 'lucide-react'
import client from '../api/client'
import ClipCard from '../components/ClipCard'
import StatusBadge from '../components/StatusBadge'
import { deleteClip, downloadClipUrl, generateClips, regenerateClipMetadata } from '../api/clips'

const fetchVideos = async () => {
  const res = await client.get('/videos/?page=1')
  return res.data
}

const fetchVideoClips = async (videoId) => {
  const res = await client.get(`/videos/${videoId}/clips/?page=1`)
  return res.data
}

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.04 } },
}

const itemAnim = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 26 } },
}

export default function Clips() {
  const queryClient = useQueryClient()
  const [selectedVideoId, setSelectedVideoId] = useState('')
  const [clipCount, setClipCount] = useState(5)
  const [clipDuration, setClipDuration] = useState(30)
  const [windowSize, setWindowSize] = useState(5)
  const [statusMessage, setStatusMessage] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const { data: videosData, refetch: refetchVideos } = useQuery({
    queryKey: ['clips', 'videos'],
    queryFn: fetchVideos,
    refetchInterval: 5000,
  })

  const videos = videosData?.results || []
  const selectedVideo = useMemo(
    () => videos.find((video) => video.id === selectedVideoId),
    [videos, selectedVideoId]
  )

  const { data: clipsData, refetch: refetchClips } = useQuery({
    queryKey: ['clips', 'video', selectedVideoId],
    queryFn: () => fetchVideoClips(selectedVideoId),
    enabled: !!selectedVideoId,
    refetchInterval: selectedVideo?.status === 'processing' ? 3000 : false,
  })
  const clips = clipsData?.results || []

  const deleteMutation = useMutation({
    mutationFn: deleteClip,
    onSuccess: async () => {
      setStatusMessage('Clip supprimé.')
      await refetchClips()
      await refetchVideos()
      queryClient.invalidateQueries({ queryKey: ['video'] })
      queryClient.invalidateQueries({ queryKey: ['videos'] })
    },
  })

  const onDownload = (clip) => {
    window.open(downloadClipUrl(clip.id), '_blank')
  }

  const onRegenerate = async (clip) => {
    await regenerateClipMetadata(clip.id)
    setStatusMessage('Regénération lancée pour ce clip.')
  }

  const onDelete = async (clip) => {
    if (!window.confirm('Supprimer ce clip ?')) return
    await deleteMutation.mutateAsync(clip.id)
  }

  const handleGenerate = async () => {
    if (!selectedVideoId) {
      setStatusMessage('Choisis une vidéo d’abord.')
      return
    }
    setSubmitting(true)
    setStatusMessage('Lancement de la génération des clips...')
    try {
      await generateClips(selectedVideoId, {
        clip_count: Number(clipCount),
        clip_duration: Number(clipDuration),
        window_size: Number(windowSize),
      })
      setStatusMessage('Génération lancée. Les clips apparaîtront après traitement.')
      await refetchVideos()
      await refetchClips()
    } catch (error) {
      setStatusMessage(error.response?.data?.error || 'Impossible de lancer la génération des clips.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={itemAnim} className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Bibliothèque de clips</h1>
          <p className="mt-1 text-sm text-slate-500">
            Génère, visionne et télécharge tes clips verticaux.
          </p>
        </div>
      </motion.div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[380px_1fr]">
        {/* Sidebar */}
        <motion.div variants={itemAnim} className="space-y-4">
          <div className="panel-surface p-5">
            <div className="mb-4 flex items-center gap-2">
              <Wand2 size={18} className="text-indigo-500" />
              <h3 className="text-sm font-bold text-slate-900">Génération</h3>
            </div>

            <div className="space-y-4">
              <label className="field-group">
                <span>Vidéo source</span>
                <div className="relative">
                  <select
                    className="w-full appearance-none rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                    value={selectedVideoId}
                    onChange={(e) => setSelectedVideoId(e.target.value)}
                  >
                    <option value="">Sélectionner une vidéo</option>
                    {videos.map((video) => (
                      <option key={video.id} value={video.id}>
                        {video.title || video.source_url}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
                </div>
              </label>

              {selectedVideo && (
                <div className="rounded-xl bg-slate-50 p-3 text-sm">
                  <div className="font-semibold text-slate-900 line-clamp-1">
                    {selectedVideo.title || selectedVideo.source_url}
                  </div>
                  <div className="mt-2 flex items-center gap-3">
                    <StatusBadge status={selectedVideo.status} size="sm" />
                    <span className="text-xs text-slate-500">
                      {selectedVideo.clips_count || 0} clips existants
                    </span>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <label className="field-group">
                  <span>Nombre</span>
                  <input type="number" min="1" max="20" value={clipCount} onChange={(e) => setClipCount(e.target.value)} />
                </label>
                <label className="field-group">
                  <span>Durée (s)</span>
                  <input type="number" min="5" max="180" value={clipDuration} onChange={(e) => setClipDuration(e.target.value)} />
                </label>
              </div>

              <label className="field-group">
                <span>Fenêtre d’analyse</span>
                <input type="number" min="3" max="15" value={windowSize} onChange={(e) => setWindowSize(e.target.value)} />
              </label>

              <button
                className="action-button-primary w-full"
                onClick={handleGenerate}
                disabled={submitting || !selectedVideoId}
              >
                <Scissors size={14} />
                {submitting ? 'Génération en cours...' : 'Générer les clips'}
              </button>

              {statusMessage && (
                <div className="rounded-xl bg-indigo-50 px-3 py-2.5 text-xs font-medium text-indigo-800">
                  {statusMessage}
                </div>
              )}
            </div>
          </div>

          {/* Mini stat card */}
          <div className="panel-surface p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-50">
                <LayoutGrid size={18} className="text-violet-600" />
              </div>
              <div>
                <div className="text-lg font-bold text-slate-900">{clips.length}</div>
                <div className="text-xs text-slate-500">Clips affichés</div>
              </div>
            </div>
          </div>
        </motion.div>

        {/* Clips grid */}
        <motion.div variants={itemAnim} className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900">Clips</h2>
            <div className="flex gap-2">
              <button
                className="action-button-ghost text-xs"
                onClick={() => refetchClips()}
                disabled={!selectedVideoId}
              >
                <RefreshCw size={13} />
                Rafraîchir
              </button>
              {selectedVideoId && (
                <Link
                  to={`/videos/${selectedVideoId}/clips/batch-editor`}
                  className="action-button-primary text-xs inline-flex items-center gap-1"
                >
                  <Paintbrush size={13} />
                  Éditer
                </Link>
              )}
            </div>
          </div>

          {!selectedVideoId ? (
            <div className="panel-surface flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100">
                <Film size={24} className="text-slate-400" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-900">Aucune vidéo sélectionnée</h3>
              <p className="mt-1 max-w-xs text-sm text-slate-500">
                Choisis une vidéo dans le panneau de gauche pour voir ses clips.
              </p>
            </div>
          ) : clips.length === 0 ? (
            <div className="panel-surface flex flex-col items-center justify-center py-16 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-slate-100">
                <Clock size={24} className="text-slate-400" />
              </div>
              <h3 className="mt-4 text-base font-semibold text-slate-900">Aucun clip</h3>
              <p className="mt-1 max-w-xs text-sm text-slate-500">
                Cette vidéo n’a pas encore de clips. Lance la génération.
              </p>
            </div>
          ) : (
            <motion.div variants={container} className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {clips.map((clip) => (
                <motion.div key={clip.id} variants={itemAnim}>
                  <ClipCard
                    clip={clip}
                    onDownload={onDownload}
                    onRegenerate={onRegenerate}
                    onDelete={onDelete}
                  />
                </motion.div>
              ))}
            </motion.div>
          )}
        </motion.div>
      </div>
    </motion.div>
  )
}
