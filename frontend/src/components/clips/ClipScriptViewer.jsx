import React, { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AlignLeft, Check, Copy, Download, ListOrdered, X } from 'lucide-react'
import { fetchClipScript } from '../../api/clips'
import { ErrorState, Spinner, useToast } from '../common/ui'
import { cn } from '../../lib/utils'

const clock = (seconds) => {
  const s = Math.max(0, Number(seconds) || 0)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = (s % 60).toFixed(1).padStart(4, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`
}

/** Téléchargement généré dans la page : le nom et l'extension sont imposés par le lien. */
const saveText = (content, filename) => {
  const blob = new Blob(['﻿' + content], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename.endsWith('.txt') ? filename : `${filename}.txt`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function CopyButton({ value, label }) {
  const { notify } = useToast()
  const [done, setDone] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setDone(true)
      setTimeout(() => setDone(false), 1500)
    } catch {
      notify?.('Copie impossible.', 'error')
    }
  }
  return (
    <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={copy} disabled={!value} title={`Copier ${label}`}>
      {done ? <Check size={13} className="text-emerald-600" /> : <Copy size={13} />}
      {done ? 'Copié' : 'Copier'}
    </button>
  )
}

function Block({ title, extra, children }) {
  return (
    <section className="rounded-lg border border-zinc-200">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-100 bg-zinc-50/70 px-3.5 py-2">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">{title}</h4>
        <div className="flex items-center gap-1">{extra}</div>
      </div>
      <div className="px-3.5 py-3">{children}</div>
    </section>
  )
}

/** Fenêtre « Titre, hashtags et script » d'un clip. */
export default function ClipScriptViewer({ clipId, onClose }) {
  const [view, setView] = useState('timed')
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['clip-script', clipId],
    queryFn: () => fetchClipScript(clipId),
  })

  React.useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const timedText = (data?.cues || []).map((c) => `[${clock(c.start)} → ${clock(c.end)}] ${c.text}`).join('\n')
  const hashtags = (data?.hashtags || []).join(' ')
  const publishText = [data?.title, hashtags].filter(Boolean).join('\n\n')

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Titre, hashtags et script"
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-pop"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between gap-3 border-b border-zinc-100 px-5 py-3.5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-zinc-900">Clip {data?.number ?? ''} · titre, hashtags et script</h3>
            {data && (
              <p className="mt-0.5 text-[11px] text-zinc-500">
                Source {clock(data.source_start)} → {clock(data.source_end)} ({Math.round(data.source_end - data.source_start)} s)
                {data.captions_offset ? ` · décalage ${data.captions_offset > 0 ? '+' : ''}${data.captions_offset.toFixed(1)} s` : ''}
                {data.speed !== 1 ? ` · vitesse ${data.speed.toFixed(2)}×` : ''}
              </p>
            )}
          </div>
          <button className="icon-button -mr-2" onClick={onClose} aria-label="Fermer">
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {isLoading && (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          )}
          {error && <ErrorState error={error} onRetry={refetch} />}
          {data && (
            <>
              <Block title="Titre" extra={<CopyButton value={data.title} label="le titre" />}>
                <p dir="auto" className="text-[15px] font-medium leading-relaxed text-zinc-900">
                  {data.title || <span className="text-zinc-400">Aucun titre</span>}
                </p>
              </Block>

              <Block title={`Hashtags (${data.hashtags.length})`} extra={<CopyButton value={hashtags} label="les hashtags" />}>
                {data.hashtags.length ? (
                  <div dir="auto" className="flex flex-wrap gap-1.5">
                    {data.hashtags.map((tag) => (
                      <span key={tag} className="rounded-full bg-indigo-50 px-2.5 py-1 text-[13px] text-indigo-700">
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span className="text-sm text-zinc-400">Aucun hashtag</span>
                )}
              </Block>

              <Block
                title={`Script (${data.cues.length} lignes)`}
                extra={
                  <>
                    <div className="segmented mr-1" role="tablist" aria-label="Affichage du script">
                      <button role="tab" aria-selected={view === 'timed'} onClick={() => setView('timed')} title="Lignes horodatées">
                        <ListOrdered size={13} />
                      </button>
                      <button role="tab" aria-selected={view === 'plain'} onClick={() => setView('plain')} title="Texte continu">
                        <AlignLeft size={13} />
                      </button>
                    </div>
                    <CopyButton value={view === 'timed' ? timedText : data.text} label="le script" />
                  </>
                }
              >
                {!data.cues.length ? (
                  <span className="text-sm text-zinc-400">Aucune transcription sur la durée de ce clip.</span>
                ) : view === 'timed' ? (
                  <ol className="space-y-0.5">
                    {data.cues.map((cue, i) => (
                      <li key={i} className="flex gap-3 rounded px-1 py-1 hover:bg-zinc-50">
                        <span className="shrink-0 pt-0.5 font-mono text-[11px] tabular-nums text-zinc-400">
                          {clock(cue.start)} → {clock(cue.end)}
                        </span>
                        <span dir="auto" className={cn('flex-1 text-[14px] leading-relaxed text-zinc-800')}>
                          {cue.text}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p dir="auto" className="whitespace-pre-wrap text-[15px] leading-loose text-zinc-800">
                    {data.text}
                  </p>
                )}
              </Block>
            </>
          )}
        </div>

        {data && (
          <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-zinc-100 bg-zinc-50/60 px-5 py-3">
            <CopyButton value={[publishText, data.text].filter(Boolean).join('\n\n')} label="tout" />
            <button type="button" className="action-button-secondary btn-sm" onClick={() => saveText(data.script_txt, data.filename)}>
              <Download size={13} />
              Télécharger .txt
            </button>
          </footer>
        )}
      </div>
    </div>
  )
}
