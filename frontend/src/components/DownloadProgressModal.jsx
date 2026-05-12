import React, { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Download, X, Loader2, CheckCircle2, AlertCircle, FolderOpen } from 'lucide-react'
import { getDownloadProgress, cancelDownload } from '../api/videos'

const DownloadProgressModal = ({ videoId, onClose, onComplete }) => {
  const [progress, setProgress] = useState(null)
  const [error, setError] = useState(null)
  const [isCancelling, setIsCancelling] = useState(false)

  useEffect(() => {
    let intervalId = null
    let cancelled = false

    const fetchProgress = async () => {
      try {
        const data = await getDownloadProgress(videoId)
        if (cancelled) return
        setProgress(data)

        if (data.status === 'downloaded') {
          if (intervalId) clearInterval(intervalId)
          setTimeout(() => onComplete && onComplete(), 1500)
        }
        if (data.status === 'cancelled' || data.status === 'error') {
          if (intervalId) clearInterval(intervalId)
        }
      } catch (e) {
        console.error('Error fetching progress:', e)
        if (!cancelled) setError('Erreur lors du chargement de la progression')
      }
    }

    fetchProgress()
    intervalId = setInterval(fetchProgress, 1000)

    return () => {
      cancelled = true
      if (intervalId) clearInterval(intervalId)
    }
  }, [videoId, onComplete])

  const handleCancel = async () => {
    setIsCancelling(true)
    try {
      await cancelDownload(videoId)
      setProgress((prev) => ({ ...prev, status: 'cancelled' }))
      setTimeout(() => onClose(), 1000)
    } catch (e) {
      console.error('Error cancelling download:', e)
      setError('Erreur lors de l\'annulation du téléchargement')
      setIsCancelling(false)
    }
  }

  if (!progress) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
        <div className="panel-surface w-full max-w-md p-6">
          <div className="flex items-center gap-2 text-slate-600">
            <Loader2 size={16} className="animate-spin" />
            <span className="text-sm">Chargement...</span>
          </div>
        </div>
      </div>
    )
  }

  const isDone = progress.status === 'downloaded'
  const isError = progress.status === 'error' || progress.status === 'cancelled'
  const isBusy = progress.status === 'downloading' || progress.status === 'pending'

  const statusIcons = {
    downloading: <Loader2 size={18} className="animate-spin text-amber-500" />,
    pending: <Loader2 size={18} className="animate-spin text-slate-400" />,
    downloaded: <CheckCircle2 size={18} className="text-emerald-500" />,
    cancelled: <AlertCircle size={18} className="text-rose-500" />,
    error: <AlertCircle size={18} className="text-rose-500" />,
  }

  const statusLabels = {
    downloading: 'Téléchargement en cours...',
    pending: 'En attente...',
    downloaded: 'Téléchargement terminé',
    cancelled: 'Téléchargement annulé',
    error: 'Erreur lors du téléchargement',
  }

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 12 }}
          transition={{ type: 'spring', stiffness: 350, damping: 25 }}
          className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50">
                {progress.is_playlist ? (
                  <FolderOpen size={16} className="text-indigo-600" />
                ) : (
                  <Download size={16} className="text-indigo-600" />
                )}
              </div>
              <h3 className="text-base font-bold text-slate-900">
                {progress.is_playlist ? 'Playlist' : 'Téléchargement'}
              </h3>
            </div>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            >
              <X size={18} />
            </button>
          </div>

          {/* Body */}
          <div className="px-5 py-5 space-y-5">
            {/* Video info */}
            <div className="rounded-xl bg-slate-50 p-3.5">
              <p className="text-sm font-semibold text-slate-900 line-clamp-1">
                {progress.title || 'Vidéo'}
              </p>
              {progress.is_playlist && (
                <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                  <span className="inline-flex items-center gap-1 rounded-md bg-white px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-200/60">
                    {progress.downloaded_count} / {progress.playlist_size} vidéos
                  </span>
                </div>
              )}
            </div>

            {/* Progress bar */}
            <div>
              <div className="mb-2 flex items-center justify-between text-xs font-semibold text-slate-600">
                <span>Progression</span>
                <span className="text-slate-900">{progress.progress_percentage}%</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                <motion.div
                  className={`h-full rounded-full ${
                    isDone ? 'bg-emerald-500' : isError ? 'bg-rose-500' : 'bg-indigo-500'
                  }`}
                  initial={{ width: 0 }}
                  animate={{ width: `${progress.progress_percentage}%` }}
                  transition={{ duration: 0.4, ease: 'easeOut' }}
                />
              </div>
            </div>

            {/* Status */}
            <div className="flex items-center justify-center gap-2 rounded-xl bg-slate-50 py-3">
              {statusIcons[progress.status]}
              <span className="text-sm font-semibold text-slate-700">
                {statusLabels[progress.status]}
              </span>
            </div>

            {/* Error */}
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 ring-1 ring-rose-500/10"
                >
                  {error}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">
            {isBusy && (
              <button
                className="action-button-danger text-xs"
                onClick={handleCancel}
                disabled={isCancelling}
              >
                {isCancelling ? 'Annulation...' : 'Annuler'}
              </button>
            )}
            {isDone && (
              <button className="action-button-primary text-xs" onClick={onClose}>
                <CheckCircle2 size={13} />
                Terminé
              </button>
            )}
            {isError && (
              <button className="action-button-secondary text-xs" onClick={onClose}>
                <X size={13} />
                Fermer
              </button>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}

export default DownloadProgressModal
