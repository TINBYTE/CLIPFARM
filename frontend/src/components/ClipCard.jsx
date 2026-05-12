import React from 'react'
import { motion } from 'framer-motion'
import {
  Download,
  Sparkles,
  Trash2,
  Film,
  Clock,
} from 'lucide-react'
import StatusBadge from './StatusBadge'
import client from '../api/client'

const mediaBase = (client.defaults.baseURL || '').replace('/api', '')

const ClipCard = ({ clip, onDownload, onRegenerate, onDelete, compact = false }) => {
  const videoSrc = clip.video_url ? `${mediaBase}${clip.video_url}` : null
  const duration = clip.metadata?.duration ? Math.round(clip.metadata.duration) : null

  return (
    <motion.div
      whileHover={{ y: -2 }}
      transition={{ type: 'spring', stiffness: 400, damping: 22 }}
      className="panel-surface flex flex-col overflow-hidden"
    >
      {/* Video preview */}
      <div
        className={`relative w-full overflow-hidden bg-slate-100 ${
          compact ? 'aspect-[9/16] max-h-40' : 'aspect-[9/16]'
        }`}
      >
        {videoSrc ? (
          <video
            src={videoSrc}
            controls
            className="h-full w-full object-contain"
            preload="metadata"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 text-slate-400">
            <Film size={24} />
            <span className="text-[10px] font-bold uppercase tracking-[0.2em]">Clip</span>
          </div>
        )}

        {/* Duration badge */}
        {duration && (
          <div className="absolute bottom-2 right-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white backdrop-blur-sm">
            <span className="flex items-center gap-1">
              <Clock size={9} />
              {duration}s
            </span>
          </div>
        )}
      </div>

      {/* Content */}
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <h4 className="line-clamp-2 text-sm font-bold text-slate-900">
            {clip.ai_title || 'Clip sans titre'}
          </h4>
        </div>

        {clip.file_path && (
          <p
            className="mt-1.5 line-clamp-1 text-[10px] font-medium text-slate-400"
            title={clip.file_path}
          >
            {clip.file_path}
          </p>
        )}

        <div className="mt-auto flex items-center justify-between gap-2 pt-3">
          <StatusBadge status={clip.status} size="sm" />

          <div className="flex items-center gap-1">
            <button
              onClick={() => onDownload(clip)}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
              title="Télécharger"
            >
              <Download size={14} />
            </button>
            <button
              onClick={() => onRegenerate(clip)}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-amber-50 hover:text-amber-600"
              title="Regénérer les metadata"
            >
              <Sparkles size={14} />
            </button>
            {onDelete && (
              <button
                onClick={() => onDelete(clip)}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                title="Supprimer"
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    </motion.div>
  )
}

export default ClipCard
