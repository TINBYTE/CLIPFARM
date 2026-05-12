import React, { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Link2, ListVideo, X, Loader2, Film } from 'lucide-react'
import { createVideo } from '../api/videos'

const AddVideoModal = ({ onClose, onSuccess, onVideoCreated }) => {
  const [url, setUrl] = useState('')
  const [isPlaylist, setIsPlaylist] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)

  const submit = async () => {
    setLoading(true)
    setError(null)
    try {
      const response = await createVideo(url, isPlaylist)
      setUrl('')
      if (onVideoCreated) {
        onVideoCreated(response.id)
      }
      onSuccess && onSuccess()
      onClose()
    } catch (e) {
      console.error('Error creating video:', e)
      setError(e.response?.data?.detail || 'Erreur lors de la création de la vidéo')
      setLoading(false)
    }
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
                <Film size={16} className="text-indigo-600" />
              </div>
              <h3 className="text-base font-bold text-slate-900">Nouvelle vidéo</h3>
            </div>
            <button
              onClick={onClose}
              disabled={loading}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            >
              <X size={18} />
            </button>
          </div>

          {/* Body */}
          <div className="space-y-4 px-5 py-5">
            <div className="field-group">
              <span>URL de la vidéo</span>
              <div className="relative">
                <Link2 size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 shadow-sm outline-none transition focus:border-indigo-400 focus:ring-2 focus:ring-indigo-100"
                  placeholder="https://youtube.com/watch?v=..."
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  disabled={loading}
                  onKeyDown={(e) => e.key === 'Enter' && url.trim() && submit()}
                />
              </div>
            </div>

            {/* Playlist toggle */}
            <div
              className={`cursor-pointer rounded-xl border p-3.5 transition ${
                isPlaylist
                  ? 'border-indigo-200 bg-indigo-50/60'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
              }`}
              onClick={() => !loading && setIsPlaylist(!isPlaylist)}
            >
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    isPlaylist ? 'bg-indigo-100 text-indigo-600' : 'bg-white text-slate-500'
                  }`}
                >
                  <ListVideo size={18} />
                </div>
                <div className="flex-1">
                  <div className="text-sm font-semibold text-slate-900">
                    {isPlaylist ? 'Playlist complète' : 'Vidéo seule'}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {isPlaylist
                      ? 'Toutes les vidéos de la playlist seront téléchargées.'
                      : 'Seule cette vidéo sera téléchargée.'}
                  </p>
                </div>
                <div
                  className={`relative h-5 w-9 rounded-full transition-colors ${
                    isPlaylist ? 'bg-indigo-500' : 'bg-slate-300'
                  }`}
                >
                  <div
                    className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
                      isPlaylist ? 'translate-x-4' : 'translate-x-0.5'
                    }`}
                  />
                </div>
              </div>
            </div>

            {error && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 ring-1 ring-rose-500/10"
              >
                {error}
              </motion.div>
            )}
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-5 py-4">
            <button
              className="action-button-ghost text-xs"
              onClick={onClose}
              disabled={loading}
            >
              Annuler
            </button>
            <button
              className="action-button-primary text-xs"
              onClick={submit}
              disabled={loading || !url.trim()}
            >
              {loading ? (
                <>
                  <Loader2 size={13} className="animate-spin" />
                  Ajout...
                </>
              ) : (
                <>
                  <Film size={13} />
                  Ajouter
                </>
              )}
            </button>
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}

export default AddVideoModal
