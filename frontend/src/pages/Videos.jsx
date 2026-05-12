import React from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { motion } from 'framer-motion'
import {
  Film,
  Trash2,
  ExternalLink,
  Clock,
  Layers,
  Sparkles,
} from 'lucide-react'
import { deleteVideo, fetchVideoList } from '../api/videos'
import StatusBadge from '../components/StatusBadge'

const container = {
  hidden: { opacity: 0 },
  show: { opacity: 1, transition: { staggerChildren: 0.05 } },
}

const cardItem = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 300, damping: 24 } },
}

const fetchList = async () => fetchVideoList(1)

export default function Videos() {
  const queryClient = useQueryClient()
  const { data } = useQuery({
    queryKey: ['videos', 'list'],
    queryFn: fetchList,
    refetchInterval: 5000,
  })
  const list = data?.results || []

  const deleteMutation = useMutation({
    mutationFn: deleteVideo,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['videos'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
  })

  const handleDelete = async (videoId) => {
    if (!window.confirm('Supprimer cette vidéo et tous ses clips ?')) {
      return
    }
    await deleteMutation.mutateAsync(videoId)
  }

  return (
    <motion.div variants={container} initial="hidden" animate="show" className="space-y-6">
      <motion.div variants={cardItem} className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Toutes les vidéos</h1>
          <p className="mt-1 text-sm text-slate-500">
            {list.length} vidéo{list.length > 1 ? 's' : ''} dans la bibliothèque
          </p>
        </div>
      </motion.div>

      {list.length === 0 ? (
        <motion.div variants={cardItem} className="panel-surface flex flex-col items-center justify-center py-20 text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-100">
            <Film size={28} className="text-slate-400" />
          </div>
          <h3 className="mt-5 text-lg font-semibold text-slate-900">Aucune vidéo</h3>
          <p className="mt-1 max-w-sm text-sm text-slate-500">
            Ajoute une vidéo depuis YouTube pour commencer à générer des clips.
          </p>
        </motion.div>
      ) : (
        <motion.div variants={container} className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((video) => (
            <motion.div
              key={video.id}
              variants={cardItem}
              className="panel-surface group flex flex-col overflow-hidden p-0"
            >
              {/* Thumbnail area */}
              <div className="relative flex h-40 items-center justify-center bg-gradient-to-br from-slate-100 to-slate-200">
                <Film size={32} className="text-slate-400 transition group-hover:scale-110" />
                <div className="absolute bottom-3 left-3">
                  <StatusBadge status={video.status} size="sm" />
                </div>
                <div className="absolute right-3 top-3 flex gap-1.5">
                  <span className="soft-pill">
                    <Layers size={10} />
                    {video.moments_count || 0}
                  </span>
                  <span className="soft-pill">
                    <Sparkles size={10} />
                    {video.clips_count || 0}
                  </span>
                </div>
              </div>

              {/* Content */}
              <div className="flex flex-1 flex-col p-4">
                <h3 className="line-clamp-2 text-sm font-bold text-slate-900">
                  {video.title || video.source_url}
                </h3>
                <p className="mt-1 text-xs text-slate-500 line-clamp-1">{video.source_url}</p>

                <div className="mt-3 flex items-center gap-2 text-xs text-slate-400">
                  <Clock size={12} />
                  {new Date(video.created_at).toLocaleDateString('fr-FR', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                  })}
                </div>

                <div className="mt-auto flex items-center gap-2 pt-4">
                  <Link
                    to={`/videos/${video.id}`}
                    className="action-button-secondary flex-1 text-xs"
                  >
                    <ExternalLink size={13} />
                    Ouvrir
                  </Link>
                  <button
                    className="action-button-danger text-xs px-3"
                    onClick={() => handleDelete(video.id)}
                    disabled={deleteMutation.isPending}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            </motion.div>
          ))}
        </motion.div>
      )}
    </motion.div>
  )
}
