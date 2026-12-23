import React, { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link2, Loader2 } from 'lucide-react'
import { fetchFolders } from '../../api/folders'
import { createVideo } from '../../api/videos'
import { Modal } from '../common/ui'
import AlreadyDownloadedModal, { alreadyDownloadedInfo } from './AlreadyDownloadedModal'

/**
 * Ajout d'une vidéo (URL YouTube ou playlist). Le champ est focalisé à
 * l'ouverture, Entrée valide, Échap ferme (A3-20, A3-29).
 */
export default function AddVideoModal({ onClose, onCreated, defaultFolder = null }) {
  const [url, setUrl] = useState('')
  const [folder, setFolder] = useState(defaultFolder ? String(defaultFolder) : '')
  const foldersQuery = useQuery({ queryKey: ['folders'], queryFn: fetchFolders })
  const [isPlaylist, setIsPlaylist] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [duplicate, setDuplicate] = useState(null) // lien déjà dans l'historique des téléchargements

  const looksLikePlaylist = /[?&]list=/.test(url)

  const submit = async (event, force = false) => {
    event?.preventDefault()
    if (!url.trim() || (loading && !force)) return
    setLoading(true)
    setError(null)
    try {
      const video = await createVideo(url.trim(), isPlaylist, folder ? Number(folder) : null, force)
      setDuplicate(null)
      onCreated?.(video)
    } catch (e) {
      const info = alreadyDownloadedInfo(e)
      if (info && !force) {
        setDuplicate(info)
        setLoading(false)
        return
      }
      setDuplicate(null)
      const data = e.response?.data
      setError(data?.source_url?.[0] || data?.detail || data?.error || 'Impossible d’ajouter cette vidéo.')
      setLoading(false)
    }
  }

  // Déjà téléchargée : on remplace la fenêtre par la question ; refuser ferme tout.
  if (duplicate) {
    return <AlreadyDownloadedModal info={duplicate} busy={loading} onAccept={() => submit(null, true)} onRefuse={onClose} />
  }

  return (
    <Modal
      title="Nouvelle vidéo"
      onClose={onClose}
      busy={loading}
      footer={
        <>
          <button className="action-button-ghost btn-sm" onClick={onClose} disabled={loading}>
            Annuler
          </button>
          <button className="action-button-primary btn-sm" onClick={submit} disabled={loading || !url.trim()}>
            {loading && <Loader2 size={13} className="animate-spin" />}
            Ajouter et télécharger
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <label className="field-group">
          <span>URL YouTube</span>
          <div className="relative">
            <Link2 size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              autoFocus
              className="input !pl-9"
              placeholder="https://www.youtube.com/watch?v=…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={loading}
            />
          </div>
        </label>

        <label className="field-group">
          <span>Dossier</span>
          <select className="input" value={folder} onChange={(e) => setFolder(e.target.value)} disabled={loading}>
            <option value="">Aucun dossier</option>
            {(foldersQuery.data || []).map((f) => (
              <option key={f.id} value={f.id}>
                {f.path}
              </option>
            ))}
          </select>
        </label>

        <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-zinc-200 px-3 py-2.5 hover:bg-zinc-50">
          <input type="checkbox" className="mt-0.5" checked={isPlaylist} onChange={(e) => setIsPlaylist(e.target.checked)} disabled={loading} />
          <span>
            <span className="block text-sm font-medium text-zinc-900">Télécharger toute la playlist</span>
            <span className="block text-xs text-zinc-500">
              {looksLikePlaylist && !isPlaylist ? 'Ce lien contient une playlist : seule la vidéo sera prise.' : 'Sinon, seule la vidéo du lien est téléchargée.'}
            </span>
          </span>
        </label>

        {error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
      </form>
    </Modal>
  )
}
