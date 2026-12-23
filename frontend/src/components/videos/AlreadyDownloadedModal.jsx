import React from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Download, Loader2 } from 'lucide-react'
import { Modal, formatDate } from '../common/ui'

/** Réponse 409 de POST /videos/ : ce lien est dans l'historique global des téléchargements. */
export const alreadyDownloadedInfo = (error) => {
  const data = error?.response?.status === 409 ? error.response.data : null
  return data?.already_downloaded ? data : null
}

/**
 * Le lien a déjà été téléchargé (même si la vidéo ou ses fichiers ont été supprimés) :
 * l'utilisateur accepte (nouveau téléchargement) ou refuse.
 */
export default function AlreadyDownloadedModal({ info, onAccept, onRefuse, busy = false }) {
  const count = info.download_count || 1
  const inApp = info.video
  return (
    <Modal
      title="Vidéo déjà téléchargée"
      onClose={onRefuse}
      busy={busy}
      footer={
        <>
          <button className="action-button-ghost btn-sm" onClick={onRefuse} disabled={busy}>
            Refuser
          </button>
          <button className="action-button-primary btn-sm" onClick={onAccept} disabled={busy} autoFocus>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            Télécharger quand même
          </button>
        </>
      }
    >
      <div className="flex gap-3">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-amber-500" />
        <div className="min-w-0 space-y-2 text-sm text-zinc-700">
          <p>
            Cette vidéo a déjà été téléchargée {count > 1 ? `${count} fois` : 'une fois'}
            {info.first_downloaded_at && <> (la première fois le {formatDate(info.first_downloaded_at)})</>}.
          </p>
          {info.title && (
            <p className="truncate font-medium text-zinc-900" dir="auto" title={info.title}>
              {info.title}
            </p>
          )}
          <p className="text-xs text-zinc-500">
            {inApp ? (
              <>
                Elle est encore dans l’app :{' '}
                <Link to={`/videos/${inApp.id}`} className="text-zinc-900 underline" onClick={onRefuse}>
                  ouvrir la vidéo
                </Link>
                .
              </>
            ) : (
              'Elle n’est plus dans l’app (vidéo ou fichiers supprimés).'
            )}
          </p>
        </div>
      </div>
    </Modal>
  )
}
