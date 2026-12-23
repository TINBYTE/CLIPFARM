import React from 'react'
import { cn } from '../../lib/utils'

/* Libellés français uniques pour vidéos et clips (A3-28). */
const STATUS_CONFIG = {
  pending: { label: 'En attente', dot: 'bg-zinc-400', tone: 'bg-zinc-100 text-zinc-600' },
  downloading: { label: 'Téléchargement', dot: 'bg-amber-500 animate-pulse', tone: 'bg-amber-50 text-amber-700' },
  downloaded: { label: 'Source prête', dot: 'bg-sky-500', tone: 'bg-sky-50 text-sky-700' },
  processing: { label: 'En cours', dot: 'bg-amber-500 animate-pulse', tone: 'bg-amber-50 text-amber-700' },
  rendering: { label: 'Rendu en cours', dot: 'bg-amber-500 animate-pulse', tone: 'bg-amber-50 text-amber-700' },
  rendered: { label: 'Prêt', dot: 'bg-emerald-500', tone: 'bg-emerald-50 text-emerald-700' },
  done: { label: 'Terminé', dot: 'bg-emerald-500', tone: 'bg-emerald-50 text-emerald-700' },
  cut: { label: 'À rendre', dot: 'bg-zinc-400', tone: 'bg-zinc-100 text-zinc-600' },
  error: { label: 'Erreur', dot: 'bg-rose-500', tone: 'bg-rose-50 text-rose-700' },
  cancelled: { label: 'Arrêtée', dot: 'bg-zinc-400', tone: 'bg-zinc-100 text-zinc-500' },
}

export const statusLabel = (status) => (STATUS_CONFIG[(status || '').toLowerCase()] || STATUS_CONFIG.pending).label

export default function StatusBadge({ status, size = 'md', className }) {
  const config = STATUS_CONFIG[(status || '').toLowerCase()] || STATUS_CONFIG.pending
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md font-medium',
        size === 'sm' ? 'px-1.5 py-0.5 text-[11px]' : 'px-2 py-0.5 text-xs',
        config.tone,
        className
      )}
    >
      <span className={cn('h-1.5 w-1.5 rounded-full', config.dot)} />
      {config.label}
    </span>
  )
}
