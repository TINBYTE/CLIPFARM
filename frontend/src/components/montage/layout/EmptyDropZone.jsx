import React, { useState } from 'react'
import { Clapperboard, Upload } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { MEDIA_MIME } from '../Timeline'

/** Grande zone de dépôt affichée au centre tant que la timeline est vide. */
export default function EmptyDropZone({ onDropMedia, onOpenLibrary, libraryOpen }) {
  const [over, setOver] = useState(false)

  const accepts = (e) => Array.from(e.dataTransfer?.types || []).includes(MEDIA_MIME)

  return (
    <div
      className={cn(
        'flex h-full w-full max-w-2xl flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed px-8 text-center transition',
        over ? 'border-sky-500 bg-sky-50 text-sky-700' : 'border-zinc-300 bg-white/60 text-zinc-500'
      )}
      onDragOver={(e) => {
        if (!accepts(e)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const raw = e.dataTransfer.getData(MEDIA_MIME)
        if (!raw) return
        e.preventDefault()
        try {
          onDropMedia(JSON.parse(raw))
        } catch {
          /* glisser externe invalide */
        }
      }}
    >
      <div className={cn('flex h-14 w-14 items-center justify-center rounded-2xl', over ? 'bg-sky-100' : 'bg-zinc-100')}>
        <Clapperboard size={26} />
      </div>
      <div className="text-base font-semibold text-zinc-900">Commence ton montage</div>
      <p className="max-w-md text-sm">
        Glisse ici des vidéos, stories ou photos depuis la bibliothèque, ou survole une vignette et clique sur <b>+</b>. Coche plusieurs vignettes pour les ajouter d’un coup.
      </p>
      {!libraryOpen && (
        <button type="button" className="action-button-secondary btn-sm mt-1" onClick={onOpenLibrary}>
          <Upload size={13} /> Ouvrir la bibliothèque
        </button>
      )}
    </div>
  )
}
