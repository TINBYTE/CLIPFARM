import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { AlertTriangle, Download, Film, Loader2, Pencil, Play, Plus, Scissors, X } from 'lucide-react'
import { montageDownloadUrl } from '../../api/montages'
import { mediaUrl } from '../../api/media'
import { EmptyState, formatDate, formatDuration } from '../common/ui'

/** Rendus de la page Montage, affichés dans Montages > Rendus. */
export default function MontageResults({ montages, loading }) {
  const [watching, setWatching] = useState(null)
  // Rendus d'abord (les plus récents), puis ceux en cours / en erreur.
  const list = montages
    .filter((m) => m.output_url || ['queued', 'rendering', 'error'].includes(m.status))
    .sort((a, b) => String(b.rendered_at || b.updated_at).localeCompare(String(a.rendered_at || a.updated_at)))

  if (loading) {
    return (
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="skeleton aspect-[9/16]" />
        ))}
      </div>
    )
  }

  if (!list.length) {
    return (
      <EmptyState
        icon={Scissors}
        title="Aucun montage rendu"
        action={
          <Link className="action-button-primary btn-sm" to="/montage">
            <Plus size={14} /> Créer un montage
          </Link>
        }
      >
        Ouvre un projet et lance son rendu : la vidéo apparaîtra ici.
      </EmptyState>
    )
  }

  return (
    <>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        {list.map((m) => {
          const busy = ['queued', 'rendering'].includes(m.status)
          const cover = m.first_item
          return (
            <article key={m.id} className="card group overflow-hidden">
              <button
                type="button"
                className="relative block aspect-[9/16] w-full bg-zinc-900"
                onClick={() => m.output_url && setWatching(m)}
                disabled={!m.output_url}
                title={m.output_url ? 'Regarder' : undefined}
              >
                {m.output_url ? (
                  <video
                    src={`${mediaUrl(m.output_url)}#t=0.5`}
                    preload="metadata"
                    muted
                    playsInline
                    className="h-full w-full object-cover"
                    onMouseEnter={(e) => e.currentTarget.play().catch(() => {})}
                    onMouseLeave={(e) => {
                      e.currentTarget.pause()
                      e.currentTarget.currentTime = 0.5
                    }}
                  />
                ) : cover?.kind === 'image' ? (
                  <img src={mediaUrl(cover.url)} alt="" className="h-full w-full object-cover opacity-60" loading="lazy" />
                ) : cover ? (
                  <video src={`${mediaUrl(cover.url)}#t=${Number(cover.in || 0) + 0.5}`} preload="metadata" muted className="pointer-events-none h-full w-full object-cover opacity-60" />
                ) : (
                  <div className="flex h-full items-center justify-center text-zinc-600">
                    <Film size={28} />
                  </div>
                )}
                <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-white">
                  {busy ? (
                    <>
                      <Loader2 size={10} className="animate-spin" /> Rendu {m.progress || 0} %
                    </>
                  ) : m.status === 'error' && !m.output_url ? (
                    <>
                      <AlertTriangle size={10} className="text-rose-400" /> Erreur
                    </>
                  ) : (
                    <>
                      <Scissors size={10} /> Montage
                    </>
                  )}
                </div>
                {m.output_url && (
                  <span className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
                    <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white">
                      <Play size={18} fill="currentColor" />
                    </span>
                  </span>
                )}
                {m.duration ? (
                  <span className="absolute bottom-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] tabular-nums text-white">{formatDuration(m.duration)}</span>
                ) : null}
              </button>
              <div className="space-y-1 p-3">
                <div className="line-clamp-1 text-sm font-medium text-zinc-900" dir="auto" title={m.name}>
                  {m.name}
                </div>
                <div className="text-[11px] text-zinc-500">
                  {m.items_count} élément{m.items_count > 1 ? 's' : ''} · {formatDate(m.rendered_at || m.updated_at)}
                </div>
                {m.status === 'error' && m.message && (
                  <div className="line-clamp-2 text-[11px] text-rose-600" title={m.message}>
                    {m.message}
                  </div>
                )}
                <div className="flex items-center gap-1 pt-1">
                  {m.output_url && (
                    <a className="icon-button !h-7 !w-7" href={montageDownloadUrl(m.id)} download title="Télécharger" aria-label="Télécharger">
                      <Download size={13} />
                    </a>
                  )}
                  <Link className="icon-button !h-7 !w-7" to={`/montage/${m.id}`} title="Modifier le montage" aria-label="Modifier le montage">
                    <Pencil size={13} />
                  </Link>
                </div>
              </div>
            </article>
          )
        })}
      </div>

      {watching && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/80 p-4" onClick={() => setWatching(null)}>
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -right-3 -top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white text-zinc-900 shadow" onClick={() => setWatching(null)} aria-label="Fermer">
              <X size={16} />
            </button>
            <video src={mediaUrl(watching.output_url)} controls autoPlay className="max-h-[85vh] max-w-[90vw] rounded-xl bg-black" />
            <div className="mt-2 flex items-center justify-center gap-3 text-xs text-white/80">
              <span dir="auto">{watching.name}</span>
              <a className="underline" href={montageDownloadUrl(watching.id)} download>
                Télécharger
              </a>
              <Link className="underline" to={`/montage/${watching.id}`}>
                Modifier
              </Link>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
