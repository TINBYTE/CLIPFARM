import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, AudioLines, CheckCircle2, Copy, Download, FileAudio, Loader2, Pencil, RotateCcw, Trash2, Upload, X } from 'lucide-react'
import {
  cancelTranscription,
  deleteTranscription,
  fetchTranscription,
  fetchTranscriptionOptions,
  fetchTranscriptions,
  retryTranscription,
  updateTranscription,
  uploadTranscription,
} from '../api/transcriptions'
import { EmptyState, Modal, PageHeader, ProgressBar, formatDate, formatDuration, useToast } from '../components/common/ui'
import { BulkButton, SelectBox, SelectToggle, SelectionBar, useSelection } from '../components/common/Selection'
import { cn } from '../lib/utils'

const LANGUAGES = [
  { id: 'ar', label: 'العربية', name: 'Arabe' },
  { id: 'fr', label: 'Français', name: 'Français' },
  { id: 'en', label: 'English', name: 'Anglais' },
]
const ENHANCE = [
  { id: 'none', label: 'Aucune', hint: 'Le son tel quel. Le bon choix pour un son déjà propre (studio, podcast, micro-cravate).' },
  { id: 'light', label: 'Légère', hint: 'Coupe les graves parasites et égalise le volume. Sans risque : recommandé par défaut.' },
  { id: 'clean', label: 'Débruitage doux', hint: 'Retire un bruit de fond constant : souffle, ventilateur, rue, climatisation.' },
  { id: 'strong', label: 'Débruitage fort', hint: 'Seulement pour un son très bruité : peut abîmer la voix et faire perdre des mots.' },
]
const RUNNING = ['queued', 'preparing', 'transcribing']
const STATUS = {
  queued: 'En attente',
  preparing: 'Préparation',
  transcribing: 'Transcription',
  done: 'Terminée',
  error: 'Erreur',
  cancelled: 'Annulée',
}
const ACCEPT = 'audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.amr,.webm,.mp4,.mkv,.mov,.avi,.3gp'
const STORE_KEY = 'clipfarm.transcribe.options'

const errorText = (error, fallback) => error?.response?.data?.error || fallback
const langName = (id) => LANGUAGES.find((l) => l.id === id)?.name || id

/* ------------------------------------------------------------------ export */

const stamp = (seconds, sep) => {
  const ms = Math.max(0, Math.round((seconds || 0) * 1000))
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0')
  const m = String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')
  const s = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')
  return `${h}:${m}:${s}${sep}${String(ms % 1000).padStart(3, '0')}`
}
const plainText = (segments) => segments.map((s) => s.text).join('\n')
const EXPORTS = {
  txt: { label: 'Texte (.txt)', mime: 'text/plain', build: plainText },
  srt: {
    label: 'Sous-titres (.srt)',
    mime: 'application/x-subrip',
    build: (segs) => segs.map((s, i) => `${i + 1}\n${stamp(s.start, ',')} --> ${stamp(s.end, ',')}\n${s.text}\n`).join('\n'),
  },
  vtt: {
    label: 'Sous-titres (.vtt)',
    mime: 'text/vtt',
    build: (segs) => `WEBVTT\n\n${segs.map((s) => `${stamp(s.start, '.')} --> ${stamp(s.end, '.')}\n${s.text}\n`).join('\n')}`,
  },
  json: { label: 'Données (.json)', mime: 'application/json', build: (segs) => JSON.stringify(segs, null, 2) },
}

function download(job, format) {
  const { build, mime } = EXPORTS[format]
  const blob = new Blob([build(job.segments || [])], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${(job.title || 'transcription').replace(/[\\/:*?"<>|]+/g, '-')}.${format}`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/* ------------------------------------------------------------------ réglages */

function loadOptions() {
  try {
    return { language: 'ar', engine: '', enhance: 'light', beam_size: 5, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') }
  } catch {
    return { language: 'ar', engine: '', enhance: 'light', beam_size: 5 }
  }
}

function OptionsForm({ value, onChange, darijaAvailable }) {
  const set = (patch) => onChange({ ...value, ...patch })
  const engine = value.language !== 'ar' ? 'turbo' : value.engine || (darijaAvailable ? 'darija' : 'turbo')
  return (
    <div className="space-y-4">
      <div className="field-group">
        <span>Langue parlée</span>
        <div className="segmented w-fit">
          {LANGUAGES.map((l) => (
            <button key={l.id} type="button" aria-pressed={value.language === l.id} onClick={() => set({ language: l.id })}>
              {l.label}
            </button>
          ))}
        </div>
      </div>

      {value.language === 'ar' && (
        <div className="field-group">
          <span>Modèle pour l’arabe</span>
          <div className="segmented w-fit">
            <button type="button" aria-pressed={engine === 'darija'} disabled={!darijaAvailable} onClick={() => set({ engine: 'darija' })} title={darijaAvailable ? '' : 'Modèle darija non installé'}>
              Darija (marocain)
            </button>
            <button type="button" aria-pressed={engine === 'turbo'} onClick={() => set({ engine: 'turbo' })}>
              Arabe standard / autres dialectes
            </button>
          </div>
        </div>
      )}

      <div className="field-group">
        <span>Préparation du son avant transcription</span>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {ENHANCE.map((o) => (
            <button
              key={o.id}
              type="button"
              onClick={() => set({ enhance: o.id })}
              className={cn(
                'rounded-lg border px-3 py-2 text-left transition',
                value.enhance === o.id ? 'border-zinc-900 bg-zinc-50 ring-1 ring-zinc-900' : 'border-zinc-200 hover:border-zinc-300'
              )}
            >
              <div className="text-xs font-semibold text-zinc-900">
                {o.label}
                {o.id === 'light' && <span className="ml-1.5 font-normal text-zinc-400">recommandé</span>}
              </div>
              <div className="mt-0.5 text-[11px] font-normal leading-snug text-zinc-500">{o.hint}</div>
            </button>
          ))}
        </div>
      </div>

      <div className="field-group">
        <span>Précision</span>
        <div className="segmented w-fit">
          <button type="button" aria-pressed={Number(value.beam_size) !== 1} onClick={() => set({ beam_size: 5 })}>
            Précise
          </button>
          <button type="button" aria-pressed={Number(value.beam_size) === 1} onClick={() => set({ beam_size: 1 })}>
            Rapide
          </button>
        </div>
        <span className="text-[11px] font-normal text-zinc-400">« Rapide » va environ deux fois plus vite, avec un peu plus d’erreurs.</span>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ nouvelle transcription */

function NewTranscription({ darijaAvailable, onUploaded }) {
  const { notify } = useToast()
  const input = useRef(null)
  const [options, setOptions] = useState(loadOptions)
  const [files, setFiles] = useState([])
  const [drag, setDrag] = useState(false)
  const [uploads, setUploads] = useState([]) // {name, progress, error}

  useEffect(() => localStorage.setItem(STORE_KEY, JSON.stringify(options)), [options])

  const addFiles = (list) => setFiles((prev) => [...prev, ...Array.from(list || []).filter((f) => /^(audio|video)\//.test(f.type) || /\.(mp3|wav|m4a|aac|ogg|opus|flac|amr|webm|mp4|mkv|mov|avi|3gp|wma|m4v)$/i.test(f.name))])

  const busy = uploads.some((u) => u.progress < 100 && !u.error)

  const start = async () => {
    const queue = files
    setFiles([])
    setUploads(queue.map((f) => ({ name: f.name, progress: 0 })))
    const payload = { ...options, engine: options.language === 'ar' ? options.engine || (darijaAvailable ? 'darija' : 'turbo') : 'turbo' }
    for (const [i, file] of queue.entries()) {
      try {
        const job = await uploadTranscription(file, payload, (p) => setUploads((prev) => prev.map((u, k) => (k === i ? { ...u, progress: Math.min(p, 99) } : u))))
        setUploads((prev) => prev.map((u, k) => (k === i ? { ...u, progress: 100 } : u)))
        onUploaded(job, i === 0)
      } catch (error) {
        setUploads((prev) => prev.map((u, k) => (k === i ? { ...u, error: errorText(error, 'Envoi impossible.') } : u)))
        notify(`${file.name} : ${errorText(error, 'envoi impossible.')}`, 'error')
      }
    }
    setTimeout(() => setUploads((prev) => prev.filter((u) => u.error)), 1500)
  }

  return (
    <section className="panel-surface">
      <div className="card-header">
        <h2 className="section-title">Nouvelle transcription</h2>
      </div>
      <div className="space-y-4 p-5">
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setDrag(true)
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDrag(false)
            addFiles(e.dataTransfer.files)
          }}
          onClick={() => input.current?.click()}
          className={cn(
            'flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-7 text-center transition',
            drag ? 'border-zinc-900 bg-zinc-50' : 'border-zinc-200 hover:border-zinc-300'
          )}
        >
          <Upload size={20} className="text-zinc-400" />
          <div className="mt-2 text-sm font-medium text-zinc-800">Dépose tes fichiers audio ou vidéo</div>
          <div className="text-xs text-zinc-500">ou clique pour choisir · plusieurs fichiers possibles · MP3, WAV, M4A, OGG, MP4, MOV…</div>
          <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => (addFiles(e.target.files), (e.target.value = ''))} />
        </div>

        {files.length > 0 && (
          <ul className="space-y-1">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md bg-zinc-50 px-2.5 py-1.5 text-xs">
                <FileAudio size={13} className="shrink-0 text-zinc-400" />
                <span className="truncate text-zinc-800">{f.name}</span>
                <span className="ml-auto shrink-0 tabular-nums text-zinc-400">{(f.size / 1024 / 1024).toFixed(1)} Mo</span>
                <button className="icon-button !h-6 !w-6" onClick={() => setFiles((prev) => prev.filter((_, k) => k !== i))} aria-label={`Retirer ${f.name}`}>
                  <X size={12} />
                </button>
              </li>
            ))}
          </ul>
        )}

        {uploads.length > 0 && (
          <ul className="space-y-1.5">
            {uploads.map((u, i) => (
              <li key={`${u.name}-${i}`} className="text-xs">
                <div className="flex justify-between gap-2">
                  <span className="truncate text-zinc-700">{u.name}</span>
                  <span className={cn('shrink-0', u.error ? 'text-rose-600' : 'text-zinc-400')}>{u.error || (u.progress >= 100 ? 'Envoyé' : `Envoi ${u.progress} %`)}</span>
                </div>
                {!u.error && <ProgressBar value={u.progress} className="mt-1" />}
              </li>
            ))}
          </ul>
        )}

        <OptionsForm value={options} onChange={setOptions} darijaAvailable={darijaAvailable} />

        <button className="action-button-primary w-full" disabled={!files.length || busy} onClick={start}>
          {busy ? <Loader2 size={15} className="animate-spin" /> : <AudioLines size={15} />}
          {files.length ? `Transcrire ${files.length} fichier${files.length > 1 ? 's' : ''} en ${langName(options.language).toLowerCase()}` : 'Transcrire'}
        </button>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ liste */

function StatusPill({ job }) {
  if (job.status === 'done') return <span className="soft-pill-success"><CheckCircle2 size={11} /> {job.segment_count} segments</span>
  if (job.status === 'error') return <span className="soft-pill-warn"><AlertTriangle size={11} /> Erreur</span>
  if (RUNNING.includes(job.status))
    return (
      <span className="soft-pill">
        <Loader2 size={11} className="animate-spin" /> {STATUS[job.status]} {job.status === 'transcribing' ? `${job.progress} %` : ''}
      </span>
    )
  return <span className="soft-pill">{STATUS[job.status] || job.status}</span>
}

function JobList({ jobs, activeId, selection }) {
  return (
    <ul className="divide-y divide-zinc-100">
      {jobs.map((job) => {
        const inner = (
          <>
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-medium text-zinc-900" dir="auto">
                {job.title}
              </span>
              <span className="ml-auto shrink-0 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-zinc-500">{job.language}</span>
            </div>
            <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400">
              <StatusPill job={job} />
              {job.duration > 0 && <span className="tabular-nums">{formatDuration(job.duration)}</span>}
              <span className="ml-auto">{formatDate(job.created_at)}</span>
            </div>
            {RUNNING.includes(job.status) && <ProgressBar value={job.progress} className="mt-2" />}
          </>
        )
        const cls = cn('block px-4 py-3 transition', String(job.id) === String(activeId) ? 'bg-zinc-100/70' : 'hover:bg-zinc-50')
        return (
          <li key={job.id} className="relative">
            {selection.selecting ? (
              <button type="button" className={cn(cls, 'w-full pl-11 text-left', selection.has(job.id) && 'bg-zinc-100')} onClick={() => selection.toggle(job.id)}>
                <SelectBox checked={selection.has(job.id)} onChange={() => selection.toggle(job.id)} label={`Sélectionner ${job.title}`} className="left-2.5 top-3" />
                {inner}
              </button>
            ) : (
              <Link to={`/transcribe/${job.id}`} className={cls}>
                {inner}
              </Link>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/* ------------------------------------------------------------------ détail */

function Player({ job, mediaRef, onTime }) {
  const [mode, setMode] = useState('source')
  const resume = useRef(0)
  const canCompare = job.prepared_url && job.enhance !== 'none'
  const src = mode === 'prepared' && canCompare ? job.prepared_url : job.source_url
  const showVideo = job.is_video && src === job.source_url
  const switchTo = (next) => {
    resume.current = mediaRef.current?.currentTime || 0
    setMode(next)
  }
  const props = {
    ref: mediaRef,
    src,
    controls: true,
    preload: 'metadata',
    onTimeUpdate: (e) => onTime(e.currentTarget.currentTime),
    onLoadedMetadata: (e) => {
      if (resume.current) e.currentTarget.currentTime = resume.current
    },
  }
  return (
    <div className="space-y-2">
      {showVideo ? <video {...props} className="max-h-72 w-full rounded-lg bg-black" /> : <audio {...props} className="w-full" />}
      {canCompare && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
          <span>Écouter :</span>
          <div className="segmented">
            <button aria-pressed={mode === 'source'} onClick={() => switchTo('source')}>
              Son d’origine
            </button>
            <button aria-pressed={mode === 'prepared'} onClick={() => switchTo('prepared')}>
              Son préparé ({ENHANCE.find((e) => e.id === job.enhance)?.label.toLowerCase()})
            </button>
          </div>
          <span className="text-zinc-400">Compare les deux : si la voix sonne abîmée, relance avec une préparation plus légère.</span>
        </div>
      )}
    </div>
  )
}

function JobDetail({ id, darijaAvailable, onDeleted }) {
  const { notify } = useToast()
  const queryClient = useQueryClient()
  const mediaRef = useRef(null)
  const [time, setTime] = useState(0)
  const [view, setView] = useState('segments')
  const [editing, setEditing] = useState(null) // segments en cours de correction
  const [retryOpen, setRetryOpen] = useState(false)
  const [retryOptions, setRetryOptions] = useState(null)
  const [title, setTitle] = useState('')

  const query = useQuery({
    queryKey: ['transcription', id],
    queryFn: () => fetchTranscription(id),
    refetchInterval: (q) => (RUNNING.includes(q.state.data?.status) ? 2000 : false),
  })
  const job = query.data
  useEffect(() => setTitle(job?.title || ''), [job?.id, job?.title])
  useEffect(() => setEditing(null), [id])

  const refresh = (data) => {
    if (data) queryClient.setQueryData(['transcription', id], data)
    queryClient.invalidateQueries({ queryKey: ['transcriptions'] })
  }
  const save = useMutation({
    mutationFn: (data) => updateTranscription(id, data),
    onSuccess: (data, vars) => {
      refresh(data)
      if (vars.segments) {
        setEditing(null)
        notify('Corrections enregistrées.', 'success')
      }
    },
    onError: (error) => notify(errorText(error, 'Enregistrement impossible.'), 'error'),
  })
  const cancel = useMutation({ mutationFn: () => cancelTranscription(id), onSuccess: refresh })
  const retry = useMutation({
    mutationFn: (options) => retryTranscription(id, options),
    onSuccess: (data) => {
      setRetryOpen(false)
      refresh(data)
      notify('Transcription relancée.', 'success')
    },
    onError: (error) => notify(errorText(error, 'Relance impossible.'), 'error'),
  })
  const remove = useMutation({
    mutationFn: () => deleteTranscription(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['transcriptions'] })
      onDeleted()
    },
  })

  const segments = job?.segments || []
  const activeIndex = useMemo(() => segments.findIndex((s) => time >= s.start && time < s.end), [segments, time])
  const seek = (t) => {
    if (!mediaRef.current) return
    mediaRef.current.currentTime = t
    mediaRef.current.play?.().catch(() => {})
  }

  if (query.isLoading) return <div className="flex h-60 items-center justify-center"><Loader2 className="animate-spin text-zinc-400" /></div>
  if (!job) return <EmptyState icon={AudioLines} title="Transcription introuvable">Elle a peut-être été supprimée.</EmptyState>

  const running = RUNNING.includes(job.status)
  const engineLabel = job.engine === 'darija' ? 'Darija' : 'Whisper turbo'

  return (
    <section className="panel-surface overflow-hidden">
      <div className="space-y-3 border-b border-zinc-100 p-5">
        <input
          className="w-full bg-transparent text-lg font-semibold text-zinc-900 outline-none focus:underline"
          dir="auto"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onBlur={() => title.trim() && title !== job.title && save.mutate({ title: title.trim() })}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          aria-label="Titre"
        />
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <StatusPill job={job} />
          <span className="soft-pill">{langName(job.language)}</span>
          <span className="soft-pill">{engineLabel}</span>
          <span className="soft-pill">Préparation : {ENHANCE.find((e) => e.id === job.enhance)?.label.toLowerCase()}</span>
          <span className="soft-pill">{job.beam_size === 1 ? 'Rapide' : 'Précise'}</span>
          {job.duration > 0 && <span className="soft-pill tabular-nums">{formatDuration(job.duration)}</span>}
        </div>

        {running && (
          <div className="space-y-1.5">
            <ProgressBar value={job.progress} />
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>{job.message}</span>
              <button className="action-button-ghost btn-sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
                Annuler
              </button>
            </div>
          </div>
        )}
        {job.status === 'error' && <div className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{job.message}</div>}

        {job.source_url && <Player key={job.id} job={job} mediaRef={mediaRef} onTime={setTime} />}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            className="action-button-secondary btn-sm"
            disabled={!segments.length}
            onClick={() => navigator.clipboard.writeText(plainText(segments)).then(() => notify('Texte copié.', 'success'))}
          >
            <Copy size={13} /> Copier le texte
          </button>
          {Object.entries(EXPORTS).map(([format, { label }]) => (
            <button key={format} className="action-button-secondary btn-sm" disabled={!segments.length} onClick={() => download(job, format)} title={label}>
              <Download size={13} /> .{format}
            </button>
          ))}
          <div className="ml-auto flex gap-2">
            <button
              className="action-button-secondary btn-sm"
              disabled={running}
              onClick={() => {
                setRetryOptions({ language: job.language, engine: job.engine, enhance: job.enhance, beam_size: job.beam_size })
                setRetryOpen(true)
              }}
              title="Relancer avec une autre langue, un autre modèle ou une autre préparation du son"
            >
              <RotateCcw size={13} /> Relancer
            </button>
            <button className="action-button-danger btn-sm" onClick={() => window.confirm('Supprimer cette transcription et son fichier ?') && remove.mutate()} disabled={remove.isPending}>
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-b border-zinc-100 px-5 py-2.5">
        <div className="segmented">
          <button aria-pressed={view === 'segments'} onClick={() => setView('segments')}>
            Segments
          </button>
          <button aria-pressed={view === 'text'} onClick={() => setView('text')}>
            Texte continu
          </button>
        </div>
        {editing ? (
          <div className="flex gap-2">
            <button className="action-button-ghost btn-sm" onClick={() => setEditing(null)}>
              Annuler
            </button>
            <button className="action-button-primary btn-sm" disabled={save.isPending} onClick={() => save.mutate({ segments: editing })}>
              {save.isPending && <Loader2 size={13} className="animate-spin" />} Enregistrer
            </button>
          </div>
        ) : (
          <button className="action-button-ghost btn-sm" disabled={running || !segments.length} onClick={() => (setEditing(segments.map((s) => ({ ...s }))), setView('segments'))}>
            <Pencil size={13} /> Corriger
          </button>
        )}
      </div>

      <div className="max-h-[60vh] overflow-y-auto p-3">
        {!segments.length ? (
          <div className="py-10 text-center text-sm text-zinc-400">
            {running ? 'Le texte apparaîtra ici au fil de la transcription…' : job.status === 'done' ? 'Aucune parole détectée.' : 'Pas de texte.'}
          </div>
        ) : view === 'text' && !editing ? (
          <p className="whitespace-pre-wrap px-2 text-[15px] leading-relaxed text-zinc-800" dir="auto">
            {segments.map((s) => s.text).join(' ')}
          </p>
        ) : (
          <ol className="space-y-0.5">
            {(editing || segments).map((s, i) => (
              <li key={i} className={cn('flex gap-3 rounded-lg px-2 py-1.5', i === activeIndex && !editing ? 'bg-amber-50' : 'hover:bg-zinc-50')}>
                <button className="mt-0.5 shrink-0 font-mono text-[11px] tabular-nums text-zinc-400 hover:text-zinc-900" onClick={() => seek(s.start)} title="Écouter depuis ici">
                  {formatDuration(s.start)}
                </button>
                {editing ? (
                  <textarea
                    className="input min-h-0 flex-1 resize-y !py-1 text-[15px]"
                    dir="auto"
                    rows={1}
                    value={s.text}
                    onFocus={() => seek(s.start)}
                    onChange={(e) => setEditing((prev) => prev.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))}
                  />
                ) : (
                  <span className="flex-1 cursor-pointer text-[15px] leading-relaxed text-zinc-800" dir="auto" onClick={() => seek(s.start)}>
                    {s.text}
                  </span>
                )}
              </li>
            ))}
          </ol>
        )}
      </div>

      {retryOpen && (
        <Modal
          title="Relancer la transcription"
          width="max-w-lg"
          onClose={() => setRetryOpen(false)}
          busy={retry.isPending}
          footer={
            <>
              <button className="action-button-ghost btn-sm" onClick={() => setRetryOpen(false)}>
                Annuler
              </button>
              <button className="action-button-primary btn-sm" disabled={retry.isPending} onClick={() => retry.mutate(retryOptions)}>
                {retry.isPending && <Loader2 size={13} className="animate-spin" />} Relancer
              </button>
            </>
          }
        >
          <p className="mb-4 text-xs text-zinc-500">Le texte actuel et tes corrections seront remplacés.</p>
          <OptionsForm value={retryOptions} onChange={setRetryOptions} darijaAvailable={darijaAvailable} />
        </Modal>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ page */

export default function Transcribe() {
  const { id } = useParams()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const selection = useSelection()

  const optionsQuery = useQuery({ queryKey: ['transcription-options'], queryFn: fetchTranscriptionOptions, staleTime: 60_000 })
  const listQuery = useQuery({
    queryKey: ['transcriptions'],
    queryFn: fetchTranscriptions,
    refetchInterval: (q) => ((q.state.data?.results || []).some((j) => RUNNING.includes(j.status)) ? 2000 : false),
  })
  const jobs = listQuery.data?.results || []
  const darijaAvailable = optionsQuery.data?.darija_available ?? true

  const bulkDelete = useMutation({
    mutationFn: async (ids) => {
      for (const jobId of ids) await deleteTranscription(jobId)
      return ids
    },
    onSuccess: (ids) => {
      notify(`${ids.length} transcription(s) supprimée(s).`, 'success')
      if (ids.map(String).includes(String(id))) navigate('/transcribe')
      selection.clear()
      queryClient.invalidateQueries({ queryKey: ['transcriptions'] })
    },
    onError: (error) => notify(errorText(error, 'Suppression impossible.'), 'error'),
  })

  const onUploaded = (job, first) => {
    queryClient.invalidateQueries({ queryKey: ['transcriptions'] })
    if (first) navigate(`/transcribe/${job.id}`)
  }

  return (
    <div>
      <PageHeader title="Transcrire" subtitle="Transforme un audio ou une vidéo en texte et en sous-titres : arabe (darija ou standard), français ou anglais.">
        {jobs.length > 1 && <SelectToggle selection={selection} title="Choisir des transcriptions à supprimer en une fois" />}
      </PageHeader>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
        <div className="space-y-6">
          <NewTranscription darijaAvailable={darijaAvailable} onUploaded={onUploaded} />
          {jobs.length > 0 && (
            <section className="panel-surface overflow-hidden">
              <div className="card-header">
                <h2 className="section-title">Mes transcriptions</h2>
                <span className="text-xs text-zinc-400">{jobs.length}</span>
              </div>
              <JobList jobs={jobs} activeId={id} selection={selection} />
            </section>
          )}
        </div>

        <div className="min-w-0">
          {id ? (
            <JobDetail key={id} id={id} darijaAvailable={darijaAvailable} onDeleted={() => navigate('/transcribe')} />
          ) : (
            <EmptyState icon={AudioLines} title={jobs.length ? 'Choisis une transcription' : 'Aucune transcription'}>
              {jobs.length
                ? 'Ouvre une transcription de la liste pour lire, corriger et télécharger le texte.'
                : 'Dépose un fichier audio ou vidéo à gauche, choisis la langue, puis lance la transcription.'}
            </EmptyState>
          )}
        </div>
      </div>

      <SelectionBar selection={selection} pageIds={jobs.map((j) => j.id)}>
        <BulkButton
          icon={Trash2}
          danger
          disabled={!selection.size}
          busy={bulkDelete.isPending}
          onClick={() => window.confirm(`Supprimer ${selection.size} transcription(s) et leurs fichiers ?`) && bulkDelete.mutate(selection.ids)}
        >
          Supprimer
        </BulkButton>
      </SelectionBar>
    </div>
  )
}
