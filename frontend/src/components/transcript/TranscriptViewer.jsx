import React, { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown, Copy, ExternalLink, FileText, Search } from 'lucide-react'
import { mediaUrl } from '../../api/media'
import { fetchTranscript } from '../../api/videos'
import { formatDuration } from '../common/ui'

const SOURCE_LABELS = {
  youtube: 'Sous-titres YouTube',
  'youtube-vtt': 'Sous-titres YouTube (ancien import)',
  whisper: 'Whisper local',
  import: 'Import d’un site externe',
}

const formatSize = (bytes) => (bytes == null ? '' : bytes > 1e6 ? `${(bytes / 1e6).toFixed(1)} Mo` : `${Math.max(1, Math.round(bytes / 1e3))} Ko`)
const stamp = (s) => {
  const t = Math.max(0, Number(s) || 0)
  const h = Math.floor(t / 3600)
  const m = Math.floor((t % 3600) / 60)
  const sec = (t % 60).toFixed(1).padStart(4, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

function CopyButton({ text, label = 'Copier' }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="shrink-0 text-zinc-400 hover:text-zinc-700"
      title={label}
      aria-label={label}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        } catch {
          /* presse-papiers indisponible */
        }
      }}
    >
      {copied ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
    </button>
  )
}

function FileRow({ file, badge }) {
  return (
    <li className="flex min-w-0 items-center gap-2 py-1.5 text-xs">
      {badge && <span className="shrink-0 rounded bg-zinc-100 px-1.5 text-[10px] font-medium text-zinc-600">{badge}</span>}
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-zinc-700" title={file.path}>
        {file.path}
      </span>
      <span className="shrink-0 text-[11px] text-zinc-400">{formatSize(file.size)}</span>
      <CopyButton text={file.path} label="Copier le chemin relatif" />
      {file.url && (
        <a href={mediaUrl(file.url)} target="_blank" rel="noreferrer" className="shrink-0 text-zinc-400 hover:text-zinc-700" title="Ouvrir le fichier">
          <ExternalLink size={12} />
        </a>
      )}
    </li>
  )
}

/** Transcription détaillée de la vidéo : origine, fichiers, pistes YouTube et segments horodatés. */
export default function TranscriptViewer({ videoId, onSeek }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const transcriptQuery = useQuery({ queryKey: ['video', 'transcript', videoId], queryFn: () => fetchTranscript(videoId) })
  const data = transcriptQuery.data
  const segments = data?.segments || []

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return q ? segments.filter((s) => s.text.toLowerCase().includes(q)) : segments
  }, [segments, query])

  return (
    <section className="card">
      <div className="card-header">
        <h2 className="card-title flex items-center gap-2">
          <FileText size={14} /> Transcription
        </h2>
        {data?.segments_count > 0 && (
          <span className="text-xs text-zinc-400">
            {data.segments_count} segments · {formatDuration(data.duration)}
          </span>
        )}
      </div>

      {transcriptQuery.isLoading ? (
        <p className="px-5 py-4 text-xs text-zinc-500">Chargement…</p>
      ) : !data || data.segments_count === 0 ? (
        <p className="px-5 py-4 text-xs text-zinc-500">Pas encore de transcription : lance l’étape « Transcription ».</p>
      ) : (
        <div className="space-y-4 px-5 pb-5">
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="soft-pill">Origine : {SOURCE_LABELS[data.source] || data.source || '—'}</span>
            {data.track && <span className="soft-pill">Piste : {data.track}</span>}
            {data.model && data.model !== 'youtube' && <span className="soft-pill">Modèle : {data.model}</span>}
            {data.language && <span className="soft-pill">Langue : {data.language}</span>}
            {Number(data.captions_offset) !== 0 && <span className="soft-pill">Décalage : {Number(data.captions_offset).toFixed(1)} s</span>}
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-400">Fichiers de la transcription</div>
            <ul className="divide-y divide-zinc-100">
              {data.files.map((f) => (
                <FileRow key={f.path} file={f} />
              ))}
            </ul>
          </div>

          {data.subtitle_tracks.length > 0 && (
            <div>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-400">Sous-titres YouTube téléchargés</div>
              <ul className="divide-y divide-zinc-100">
                {data.subtitle_tracks.map((t) => (
                  <FileRow key={t.path} file={t} badge={`${t.kind === 'manual' ? 'manuel' : 'auto'} · ${t.lang}`} />
                ))}
              </ul>
            </div>
          )}

          <div>
            <button
              type="button"
              className="flex w-full items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-zinc-400 hover:text-zinc-700"
              onClick={() => setOpen((v) => !v)}
              aria-expanded={open}
            >
              Segments ({data.segments_count})
              <ChevronDown size={13} className={open ? 'rotate-180 transition' : 'transition'} />
            </button>
            {open && (
              <div className="mt-2 rounded-lg border border-zinc-200">
                <label className="flex items-center gap-2 border-b border-zinc-100 px-3 py-2">
                  <Search size={13} className="text-zinc-400" />
                  <input
                    className="min-w-0 flex-1 bg-transparent text-xs outline-none"
                    placeholder="Rechercher dans la transcription…"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    dir="auto"
                  />
                  {query && <span className="text-[11px] text-zinc-400">{filtered.length} résultat{filtered.length > 1 ? 's' : ''}</span>}
                </label>
                <ol className="max-h-[480px] divide-y divide-zinc-50 overflow-y-auto">
                  {filtered.map((s, i) => (
                    <li key={s.id} className="flex gap-3 px-3 py-1.5 text-xs hover:bg-zinc-50">
                      <span className="w-8 shrink-0 pt-0.5 text-right text-[10px] tabular-nums text-zinc-300">{query ? '' : i + 1}</span>
                      <button
                        type="button"
                        className="shrink-0 pt-0.5 font-mono text-[11px] tabular-nums text-sky-700 hover:underline disabled:text-zinc-400 disabled:no-underline"
                        onClick={() => onSeek?.(s.start)}
                        disabled={!onSeek}
                        title="Lire à partir d’ici dans la vidéo source"
                      >
                        {stamp(s.start)} → {stamp(s.end)}
                      </button>
                      <span className="min-w-0 flex-1 leading-relaxed text-zinc-800" dir="auto">
                        {s.text}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
