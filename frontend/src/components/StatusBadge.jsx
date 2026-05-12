import React from 'react'
import clsx from 'clsx'
import {
  Loader2,
  Clock,
  Download,
  CheckCircle2,
  AlertCircle,
  XCircle,
} from 'lucide-react'

const STATUS_CONFIG = {
  downloading: {
    label: 'Téléchargement',
    class: 'bg-amber-50 text-amber-700 ring-amber-500/20',
    icon: Download,
    animate: true,
  },
  processing: {
    label: 'Traitement',
    class: 'bg-amber-50 text-amber-700 ring-amber-500/20',
    icon: Loader2,
    animate: true,
  },
  transcribing: {
    label: 'Transcription',
    class: 'bg-amber-50 text-amber-700 ring-amber-500/20',
    icon: Loader2,
    animate: true,
  },
  analyzing: {
    label: 'Analyse',
    class: 'bg-amber-50 text-amber-700 ring-amber-500/20',
    icon: Loader2,
    animate: true,
  },
  rendering: {
    label: 'Rendu',
    class: 'bg-amber-50 text-amber-700 ring-amber-500/20',
    icon: Loader2,
    animate: true,
  },
  meta_generating: {
    label: 'Metadata',
    class: 'bg-amber-50 text-amber-700 ring-amber-500/20',
    icon: Loader2,
    animate: true,
  },
  pending: {
    label: 'En attente',
    class: 'bg-slate-100 text-slate-600 ring-slate-500/10',
    icon: Clock,
    animate: false,
  },
  downloaded: {
    label: 'Téléchargée',
    class: 'bg-cyan-50 text-cyan-700 ring-cyan-500/20',
    icon: Download,
    animate: false,
  },
  done: {
    label: 'Prête',
    class: 'bg-emerald-50 text-emerald-700 ring-emerald-500/20',
    icon: CheckCircle2,
    animate: false,
  },
  rendered: {
    label: 'Rendu',
    class: 'bg-emerald-50 text-emerald-700 ring-emerald-500/20',
    icon: CheckCircle2,
    animate: false,
  },
  error: {
    label: 'Erreur',
    class: 'bg-rose-50 text-rose-700 ring-rose-500/20',
    icon: AlertCircle,
    animate: false,
  },
  cancelled: {
    label: 'Annulée',
    class: 'bg-slate-100 text-slate-500 ring-slate-500/10',
    icon: XCircle,
    animate: false,
  },
}

const StatusBadge = ({ status, size = 'md' }) => {
  const normalized = (status || '').toLowerCase()
  const config = STATUS_CONFIG[normalized] || STATUS_CONFIG.pending
  const Icon = config.icon

  const sizeClass = size === 'sm'
    ? 'px-2 py-0.5 text-[10px] gap-1'
    : 'px-2.5 py-1 text-xs gap-1.5'

  return (
    <span
      className={clsx(
        'inline-flex items-center rounded-full font-semibold ring-1',
        sizeClass,
        config.class
      )}
    >
      <Icon
        size={size === 'sm' ? 10 : 12}
        strokeWidth={2.5}
        className={config.animate ? 'animate-spin' : ''}
      />
      {config.label}
    </span>
  )
}

export default StatusBadge
