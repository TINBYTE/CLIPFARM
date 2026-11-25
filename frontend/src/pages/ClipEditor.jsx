import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Download, Loader2, Play, RotateCcw, Check, AlertTriangle, Clapperboard, Copy, FileText, FolderDown, Sparkles } from 'lucide-react'
import { fetchVideo, fetchVideoClips, mediaUrl, updateCaptionsOffset } from '../api/videos'
import { applyClipEdits, downloadClipUrl, videoScriptsUrl, fetchClipEdit, regenerateClipMetadata, updateClip } from '../api/clips'
import ClipPreview, { clipWindow, wrapTitle } from '../components/ClipPreview'
import StatusBadge from '../components/StatusBadge'
import TranscriptSync from '../components/TranscriptSync'
import { ClipFileName, DeployToggle } from '../components/ClipDeploy'
import ClipScriptViewer from '../components/ClipScriptViewer'
import { EmptyState, ErrorState, Spinner, formatDuration, useToast } from '../components/ui'
import { cn } from '../lib/utils'

/* ------------------------------------------------------------------ Réglages */

const DEFAULTS = {
  render_mode: 'blur',
  captions_enabled: true,
  captions_style: 'bold_bottom',
  captions_font_size: 64,
  captions_color: '#ffffff',
  captions_bg_color: '#000000',
  captions_position_v: 420,
  title_enabled: true,
  title_from_ai: true,
  title_text: '',
  title_font_size: 64,
  title_position_y: 220,
  title_color: '#ffffff',
  title_bg_color: '#000000b3',
  speed_enabled: false,
  speed_factor: 1,
  mirror_enabled: false,
  mirror_direction: 'horizontal',
}

const PRESETS = [
  {
    id: 'classic',
    label: 'Classique',
    values: { captions_enabled: true, captions_style: 'bold_bottom', captions_font_size: 64, captions_color: '#ffffff', captions_bg_color: '#000000', captions_position_v: 420, title_enabled: true, title_from_ai: true, title_font_size: 64, title_position_y: 220, title_color: '#ffffff', title_bg_color: '#000000b3', render_mode: 'blur' },
  },
  {
    id: 'minimal',
    label: 'Minimal',
    values: { captions_enabled: true, captions_style: 'bold_bottom', captions_font_size: 52, captions_color: '#ffffff', captions_bg_color: '#18181b', captions_position_v: 300, title_enabled: false, render_mode: 'blur' },
  },
  {
    id: 'impact',
    label: 'Impact',
    values: { captions_enabled: true, captions_style: 'bold_bottom', captions_font_size: 84, captions_color: '#facc15', captions_bg_color: '#000000', captions_position_v: 560, title_enabled: true, title_from_ai: true, title_font_size: 76, title_position_y: 260, title_color: '#ffffff', title_bg_color: '#e11d48ff', render_mode: 'blur' },
  },
  {
    id: 'bars',
    label: 'Bandes',
    values: { captions_enabled: true, captions_style: 'bold_bottom', captions_font_size: 60, captions_color: '#ffffff', captions_bg_color: '#000000', captions_position_v: 360, title_enabled: true, title_from_ai: true, title_font_size: 60, title_position_y: 300, title_color: '#ffffff', title_bg_color: '#00000000', render_mode: 'bars' },
  },
]

const CAPTION_COLORS = ['#ffffff', '#facc15', '#22d3ee', '#000000']
const BG_COLORS = ['#000000', '#18181b', '#e11d48', '#4f46e5']

const fromSavedEdit = (edit, clip) => {
  const saved = edit?.settings || {}
  const next = { ...DEFAULTS }
  Object.keys(DEFAULTS).forEach((key) => {
    if (saved[key] !== undefined && saved[key] !== null) next[key] = saved[key]
  })
  next.render_mode = clip?.metadata?.render_mode || DEFAULTS.render_mode
  // Titre identique au titre IA (ou vide) : on reste en mode « titre IA par clip ».
  next.title_from_ai = !saved.title_text || saved.title_text === clip?.ai_title
  if (next.title_from_ai) next.title_text = ''
  return next
}

/* ------------------------------------------------------------------ Petits contrôles */

function Section({ title, enabled, onToggle, children }) {
  return (
    <section className="border-b border-zinc-100 px-5 py-4 last:border-b-0">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-zinc-900">{title}</h3>
        {onToggle && <Switch checked={enabled} onChange={onToggle} label={title} />}
      </div>
      {(enabled ?? true) && <div className="mt-3.5 space-y-3.5">{children}</div>}
    </section>
  )
}

function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn('relative h-5 w-9 shrink-0 rounded-full transition', checked ? 'bg-zinc-900' : 'bg-zinc-200')}
    >
      <span className={cn('absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  )
}

function Slider({ label, value, min, max, step = 1, onChange, format = (v) => v }) {
  return (
    <label className="block">
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="text-zinc-600">{label}</span>
        <span className="tabular-nums text-zinc-400">{format(value)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

function Segmented({ value, options, onChange, label }) {
  return (
    <div className="segmented w-full" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} className="flex-1">
          {o.label}
        </button>
      ))}
    </div>
  )
}

function ColorRow({ label, value, swatches, onChange, alpha = false }) {
  const base = String(value || '#000000').slice(0, 7)
  const suffix = alpha ? String(value || '').slice(7) : ''
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-zinc-600">{label}</span>
      <div className="flex items-center gap-1.5">
        {swatches.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={c}
            onClick={() => onChange(c + suffix)}
            className={cn('h-5 w-5 rounded-full ring-1 ring-zinc-200 transition', base.toLowerCase() === c ? 'ring-2 ring-zinc-900 ring-offset-1' : 'hover:scale-110')}
            style={{ background: c }}
          />
        ))}
        <label className="relative h-5 w-5 cursor-pointer overflow-hidden rounded-full ring-1 ring-zinc-200" title="Autre couleur" style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' }}>
          <input type="color" value={base} onChange={(e) => onChange(e.target.value + suffix)} className="absolute inset-0 cursor-pointer opacity-0" />
        </label>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ Titre et hashtags du clip */

const formatTags = (tags) =>
  (Array.isArray(tags) ? tags : []).map((t) => (String(t).startsWith('#') ? String(t) : `#${t}`)).join(' ')

const parseTags = (text) => {
  const seen = new Set()
  const result = []
  for (const raw of (text || '').split(/[\s,;]+/)) {
    const tag = raw.replace(/^#+/, '').trim()
    if (!tag || seen.has(tag.toLowerCase())) continue
    seen.add(tag.toLowerCase())
    result.push(`#${tag}`)
  }
  return result
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function ClipPublishPanel({ clip, index, onSaved, notify, onOpenScript }) {
  const serverTitle = clip.ai_title || ''
  const serverTags = formatTags(clip.ai_hashtags)
  const [title, setTitle] = useState(serverTitle)
  const [tags, setTags] = useState(serverTags)
  const [saving, setSaving] = useState(false)
  const [regenerating, setRegenerating] = useState(false)

  // Autre clip, ou valeurs changées côté serveur (regénération) : on recharge.
  useEffect(() => {
    setTitle(serverTitle)
    setTags(serverTags)
  }, [clip.id, serverTitle, serverTags])

  const changed = title.trim() !== serverTitle || formatTags(parseTags(tags)) !== serverTags

  const save = async () => {
    setSaving(true)
    try {
      await updateClip(clip.id, { ai_title: title.trim().slice(0, 256), ai_hashtags: parseTags(tags) })
      await onSaved()
      notify('Titre et hashtags enregistrés.', 'success')
    } catch (err) {
      notify(err.response?.data?.error || 'Enregistrement impossible.', 'error')
    } finally {
      setSaving(false)
    }
  }

  const regenerate = async () => {
    setRegenerating(true)
    try {
      await regenerateClipMetadata(clip.id)
      notify('Regénération lancée…', 'info')
      // Tâche en arrière-plan : on relit les clips quelques secondes plus tard.
      await wait(4000)
      await onSaved()
      await wait(6000)
      await onSaved()
    } catch (err) {
      notify(err.response?.data?.error || 'Regénération impossible.', 'error')
    } finally {
      setRegenerating(false)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText([title.trim(), parseTags(tags).join(' ')].filter(Boolean).join('\n\n'))
      notify('Titre et hashtags copiés.', 'success')
    } catch {
      notify('Copie impossible.', 'error')
    }
  }

  return (
    <section className="border-b border-zinc-100 px-5 py-4">
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-zinc-900">Publication · clip {index + 1}</h3>
        <div className="flex gap-1">
          <button type="button" className="icon-button !h-7 !w-7" onClick={onOpenScript} aria-label="Voir le script" title="Voir le titre, les hashtags et le script">
            <FileText size={13} />
          </button>
          <button type="button" className="icon-button !h-7 !w-7" onClick={copy} aria-label="Copier titre et hashtags" title="Copier titre et hashtags">
            <Copy size={13} />
          </button>
          <button type="button" className="icon-button !h-7 !w-7" onClick={regenerate} disabled={regenerating} aria-label="Regénérer titre et hashtags" title="Regénérer avec l’IA">
            {regenerating ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
          </button>
        </div>
      </div>
      <div className="mt-3.5 space-y-3">
        <label className="block">
          <span className="mb-1.5 block text-xs text-zinc-600">Titre</span>
          <textarea
            className="input min-h-[60px] resize-y"
            dir="auto"
            rows={2}
            maxLength={256}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Titre du clip"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs text-zinc-600">Hashtags</span>
          <textarea
            className="input min-h-[52px] resize-y text-[12px]"
            dir="auto"
            rows={2}
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="#clip #shorts"
          />
        </label>
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-zinc-400">{parseTags(tags).length} hashtag(s)</span>
          <button type="button" className="action-button-secondary btn-sm" onClick={save} disabled={!changed || saving}>
            {saving ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
            Enregistrer
          </button>
        </div>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ Liste des clips */

function ClipListItem({ clip, index, active, selected, selectable, onSelect, onToggle }) {
  const duration = clip.metadata?.duration
  return (
    <li>
      <div
        className={cn(
          'group flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 transition',
          active ? 'bg-zinc-100' : 'hover:bg-zinc-50'
        )}
        onClick={() => onSelect(clip.id)}
      >
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            onChange={() => onToggle(clip.id)}
            onClick={(e) => e.stopPropagation()}
            aria-label={`Sélectionner le clip ${index + 1}`}
          />
        )}
        <div className="relative h-14 w-8 shrink-0 overflow-hidden rounded bg-zinc-200">
          {clip.video_url && (
            <video src={`${mediaUrl(clip.video_url)}#t=1`} preload="metadata" muted className="h-full w-full object-cover" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className={cn('line-clamp-2 text-[13px] leading-snug', active ? 'font-medium text-zinc-900' : 'text-zinc-700')}>
            {clip.ai_title || `Clip ${index + 1}`}
          </div>
          <div className="mt-1 flex items-center gap-2 text-[11px] text-zinc-400">
            <span className="tabular-nums">{formatDuration(duration)}</span>
            {clip.status === 'rendering' ? (
              <span className="inline-flex items-center gap-1 text-amber-600">
                <Loader2 size={10} className="animate-spin" /> rendu
              </span>
            ) : clip.status === 'error' ? (
              <span className="text-rose-600">erreur</span>
            ) : clip.is_rendered ? (
              <span className="text-emerald-600">prêt</span>
            ) : (
              <span>à rendre</span>
            )}
            {clip.is_deployed && <span className="font-medium text-emerald-700">· déployé</span>}
          </div>
        </div>
      </div>
    </li>
  )
}

/* ------------------------------------------------------------------ Page */

export default function ClipEditor() {
  const { videoId } = useParams()
  const [params, setParams] = useSearchParams()
  const queryClient = useQueryClient()
  const { notify } = useToast()

  const [settings, setSettings] = useState(DEFAULTS)
  const [loadedFor, setLoadedFor] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [scope, setScope] = useState('all')
  const [selection, setSelection] = useState(() => new Set())
  const [previewMode, setPreviewMode] = useState('preview')
  const [submitting, setSubmitting] = useState(false)
  const [renderBatch, setRenderBatch] = useState(null) // { ids: [...], startedAt }
  const [captionsOffset, setCaptionsOffset] = useState(0)
  const [offsetLoaded, setOffsetLoaded] = useState(false)
  const [previewTime, setPreviewTime] = useState(0)
  const [scriptOpen, setScriptOpen] = useState(false)

  const videoQuery = useQuery({ queryKey: ['video', videoId], queryFn: () => fetchVideo(videoId) })
  const clipsQuery = useQuery({
    queryKey: ['video', 'clips', videoId],
    queryFn: () => fetchVideoClips(videoId),
    refetchInterval: (query) => ((query.state.data?.results || []).some((c) => c.status === 'rendering') ? 2000 : false),
  })

  const video = videoQuery.data
  const clips = useMemo(() => clipsQuery.data?.results || [], [clipsQuery.data])
  const activeId = Number(params.get('clip')) || clips[0]?.id
  const activeIndex = Math.max(0, clips.findIndex((c) => c.id === activeId))
  const activeClip = clips[activeIndex]

  const selectClip = useCallback(
    (id) => setParams((p) => {
      const next = new URLSearchParams(p)
      next.set('clip', String(id))
      return next
    }, { replace: true }),
    [setParams]
  )

  // Réglages enregistrés du premier clip ouvert (A3-15 : plus jamais perdus).
  useEffect(() => {
    if (!activeClip || loadedFor) return
    setLoadedFor(activeClip.id)
    fetchClipEdit(activeClip.id)
      .then((edit) => setSettings(fromSavedEdit(edit, activeClip)))
      .catch(() => setSettings({ ...DEFAULTS }))
  }, [activeClip, loadedFor])

  // Décalage de toute la transcription (le même sur toute la vidéo).
  useEffect(() => {
    if (!video || offsetLoaded) return
    setCaptionsOffset(Number(video.captions_offset) || 0)
    setOffsetLoaded(true)
  }, [video, offsetLoaded])

  const commitOffset = useCallback(
    async (value) => {
      try {
        await updateCaptionsOffset(videoId, value)
        // Les segments envoyés avec les clips suivent le décalage : on les relit.
        queryClient.invalidateQueries({ queryKey: ['video', 'clips', videoId] })
        queryClient.invalidateQueries({ queryKey: ['video', videoId] })
      } catch (err) {
        notify(err.response?.data?.error || 'Décalage non enregistré.', 'error')
      }
    },
    [videoId, queryClient, notify]
  )

  const changeOffset = useCallback((value) => {
    setCaptionsOffset(value)
    setDirty(true)
  }, [])

  const update = (patch) => {
    setSettings((s) => ({ ...s, ...patch }))
    setDirty(true)
  }

  const targetIds = useMemo(() => {
    if (scope === 'current') return activeClip ? [activeClip.id] : []
    if (scope === 'selected') return clips.filter((c) => selection.has(c.id)).map((c) => c.id)
    return clips.map((c) => c.id)
  }, [scope, activeClip, clips, selection])

  // Fin d'un lot de rendu : succès / erreurs (A3-05 : plus de faux « appliqué »).
  useEffect(() => {
    if (!renderBatch || clipsQuery.dataUpdatedAt <= renderBatch.startedAt) return
    const batch = clips.filter((c) => renderBatch.ids.includes(c.id))
    if (!batch.length || batch.some((c) => c.status === 'rendering')) return
    const failed = batch.filter((c) => c.status === 'error')
    if (failed.length) {
      const reason = failed[0].metadata?.render_error || failed[0].metadata?.render_exception
      notify(`${failed.length} clip(s) en erreur${reason ? ` : ${reason}` : ''}`, 'error')
    } else {
      notify(`${batch.length} clip(s) rendu(s).`, 'success')
      setPreviewMode('rendered')
    }
    setRenderBatch(null)
    queryClient.invalidateQueries({ queryKey: ['video', videoId] })
  }, [clips, renderBatch, notify, queryClient, videoId, clipsQuery.dataUpdatedAt])

  const rendering = clips.some((c) => c.status === 'rendering')
  const batchDone = renderBatch ? clips.filter((c) => renderBatch.ids.includes(c.id) && c.status !== 'rendering').length : 0

  const render = useCallback(async () => {
    if (!targetIds.length || submitting || rendering) return
    setSubmitting(true)
    try {
      const payload = { ...settings }
      if (!payload.title_from_ai) payload.title_text = (payload.title_text || '').slice(0, 80)
      payload.speed_enabled = Number(payload.speed_factor) !== 1
      const result = await applyClipEdits(videoId, { clipIds: scope === 'all' ? null : targetIds, settings: payload })
      if (result.errors?.length) notify(result.errors.join(' · '), 'error')
      if (result.render_triggered) {
        setRenderBatch({ ids: (result.tasks || []).map((t) => t.target_clip), startedAt: Date.now() })
        setDirty(false)
        notify(`Rendu lancé pour ${result.render_triggered} clip(s).`, 'info')
      }
      await queryClient.invalidateQueries({ queryKey: ['video', 'clips', videoId] })
    } catch (err) {
      notify(err.response?.data?.error || 'Impossible de lancer le rendu.', 'error')
    } finally {
      setSubmitting(false)
    }
  }, [targetIds, submitting, rendering, settings, videoId, scope, notify, queryClient])

  // Raccourcis : Ctrl+Entrée = rendre, J/K = clip suivant/précédent.
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault()
        render()
        return
      }
      if (['input', 'textarea', 'select'].includes(tag)) return
      if ((e.key === 'j' || e.key === 'ArrowDown') && clips[activeIndex + 1]) selectClip(clips[activeIndex + 1].id)
      if ((e.key === 'k' || e.key === 'ArrowUp') && clips[activeIndex - 1]) selectClip(clips[activeIndex - 1].id)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [render, clips, activeIndex, selectClip])

  // Prévenir avant de quitter avec des réglages non rendus.
  useEffect(() => {
    if (!dirty) return undefined
    const onBeforeUnload = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [dirty])

  if (videoQuery.isError || clipsQuery.isError) {
    return (
      <div className="p-6">
        <ErrorState error={videoQuery.error || clipsQuery.error} onRetry={() => { videoQuery.refetch(); clipsQuery.refetch() }} />
      </div>
    )
  }

  if (videoQuery.isLoading || clipsQuery.isLoading) {
    return (
      <div className="flex h-[70vh] items-center justify-center">
        <Spinner size={20} />
      </div>
    )
  }

  if (!clips.length) {
    return (
      <div className="mx-auto max-w-xl p-6">
        <EmptyState
          icon={Clapperboard}
          title="Aucun clip à habiller"
          action={<Link className="action-button-secondary btn-sm" to={`/videos/${videoId}`}>Retour à la vidéo</Link>}
        >
          Génère d’abord des clips depuis la page de la vidéo (étapes Analyser puis Découper).
        </EmptyState>
      </div>
    )
  }

  const titleText = settings.title_from_ai ? activeClip?.ai_title || video?.title || '' : settings.title_text
  const titleLines = settings.title_enabled && titleText ? wrapTitle(titleText, settings.title_font_size) : []
  const titleTruncated = titleLines.length === 3 && titleLines[2].endsWith('…') && !titleText.endsWith('…')
  const win = clipWindow(activeClip)
  const canPreviewSettings = win.fromSource && Boolean(video?.video_url)
  const effectiveMode = canPreviewSettings ? previewMode : 'rendered'

  return (
    <div className="flex min-h-[calc(100vh-3rem)] flex-col bg-white lg:h-screen lg:min-h-0">
      {/* En-tête */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-zinc-200 px-4">
        <Link to={`/videos/${videoId}`} className="icon-button" aria-label="Retour à la vidéo" title="Retour à la vidéo">
          <ArrowLeft size={16} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="eyebrow">Éditeur de clips</div>
          <div className="truncate text-sm font-medium text-zinc-900">{video?.title || 'Vidéo'}</div>
        </div>

        {renderBatch && (
          <div className="hidden items-center gap-2 text-xs text-zinc-500 sm:flex">
            <Loader2 size={13} className="animate-spin" />
            Rendu {batchDone}/{renderBatch.ids.length}
          </div>
        )}
        {dirty && !renderBatch && <span className="hidden text-xs text-amber-600 sm:inline">Modifications non rendues</span>}

        {activeClip && (
          <button type="button" className="action-button-secondary btn-sm" onClick={() => setScriptOpen(true)} title="Voir le titre, les hashtags et le script de ce clip">
            <FileText size={14} />
            <span className="hidden sm:inline">Script</span>
          </button>
        )}
        <a className="action-button-secondary btn-sm" href={videoScriptsUrl(videoId)} download title="Exporter les scripts de tous les clips (.zip de fichiers .txt)">
          <FolderDown size={14} />
          <span className="hidden sm:inline">Tous les scripts</span>
        </a>

        {activeClip && <DeployToggle clip={activeClip} />}

        {activeClip?.is_rendered && (
          <a className="action-button-secondary btn-sm" href={downloadClipUrl(activeClip.id)} download title="Télécharger ce clip">
            <Download size={14} />
            <span className="hidden sm:inline">Télécharger</span>
          </a>
        )}
      </header>

      {scriptOpen && activeClip && <ClipScriptViewer clipId={activeClip.id} onClose={() => setScriptOpen(false)} />}

      <div className="flex flex-1 flex-col lg:min-h-0 lg:flex-row">
        {/* Liste des clips */}
        <aside className="flex max-h-56 shrink-0 flex-col border-b border-zinc-200 lg:max-h-none lg:w-72 lg:border-b-0 lg:border-r">
          <div className="flex items-center justify-between px-4 pb-2 pt-3.5">
            <span className="text-xs font-medium text-zinc-500">{clips.length} clips</span>
            {scope === 'selected' && (
              <div className="flex gap-1">
                <button className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => setSelection(new Set(clips.map((c) => c.id)))}>Tous</button>
                <button className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => setSelection(new Set())}>Aucun</button>
              </div>
            )}
          </div>
          <ul className="flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
            {clips.map((clip, index) => (
              <ClipListItem
                key={clip.id}
                clip={clip}
                index={index}
                active={clip.id === activeClip?.id}
                selectable={scope === 'selected'}
                selected={selection.has(clip.id)}
                onSelect={selectClip}
                onToggle={(id) =>
                  setSelection((s) => {
                    const next = new Set(s)
                    next.has(id) ? next.delete(id) : next.add(id)
                    return next
                  })
                }
              />
            ))}
          </ul>
          <div className="hidden border-t border-zinc-100 px-4 py-2.5 text-[11px] text-zinc-400 lg:block">
            <span className="kbd">J</span> <span className="kbd">K</span> naviguer · <span className="kbd">Espace</span> lecture
          </div>
        </aside>

        {/* Aperçu */}
        <section className="flex min-h-[420px] min-w-0 flex-1 flex-col items-center bg-zinc-50 px-4 py-5">
          <div className="mb-4 flex items-center gap-3">
            <div className="segmented" role="tablist" aria-label="Mode d’aperçu">
              <button role="tab" aria-selected={effectiveMode === 'preview'} disabled={!canPreviewSettings} onClick={() => setPreviewMode('preview')} className="disabled:opacity-40">
                Aperçu des réglages
              </button>
              <button role="tab" aria-selected={effectiveMode === 'rendered'} disabled={!activeClip?.video_url} onClick={() => setPreviewMode('rendered')} className="disabled:opacity-40">
                Fichier actuel
              </button>
            </div>
            {activeClip && <StatusBadge status={activeClip.status === 'rendering' ? 'rendering' : activeClip.is_rendered ? 'rendered' : 'cut'} size="sm" />}
            {activeClip && <ClipFileName clip={activeClip} className="max-w-[16rem]" />}
          </div>

          <div className="flex min-h-0 w-full flex-1 justify-center gap-4">
            <div className="min-h-0 min-w-0 flex-1">
            {activeClip && (
              <ClipPreview
                clip={activeClip}
                sourceUrl={mediaUrl(video?.video_url)}
                renderedUrl={mediaUrl(activeClip.video_url)}
                settings={settings}
                titleText={titleText}
                captionsOffset={captionsOffset}
                onTimeChange={setPreviewTime}
                mode={effectiveMode}
                maxHeight={720}
              />
            )}
            </div>
            {activeClip && effectiveMode === 'preview' && canPreviewSettings && (
              <TranscriptSync
                className="hidden w-72 shrink-0 md:flex"
                segments={activeClip.segments || []}
                time={previewTime}
                offset={captionsOffset}
                clipStart={win.start}
                clipEnd={win.start + win.duration}
                onChange={changeOffset}
                onCommit={commitOffset}
                onOpenScript={() => setScriptOpen(true)}
              />
            )}
          </div>
          {!canPreviewSettings && (
            <p className="mt-3 max-w-sm text-center text-xs text-zinc-500">
              Ce clip a été créé avant la mise à jour : l’aperçu montre le fichier actuel. Le prochain rendu repartira de la vidéo source.
            </p>
          )}
          {effectiveMode === 'preview' && canPreviewSettings && (
            <p className="mt-3 text-center text-[11px] text-zinc-400">Aperçu à l’échelle du rendu 1080×1920. Le fichier final peut différer légèrement (police, flou).</p>
          )}
        </section>

        {/* Réglages */}
        <aside className="flex min-h-0 shrink-0 flex-col border-t border-zinc-200 lg:w-[340px] lg:border-l lg:border-t-0">
          <div className="flex-1 overflow-y-auto">
            {activeClip && (
              <ClipPublishPanel
                clip={activeClip}
                index={activeIndex}
                notify={notify}
                onOpenScript={() => setScriptOpen(true)}
                onSaved={() => queryClient.invalidateQueries({ queryKey: ['video', 'clips', videoId] })}
              />
            )}

            <div className="border-b border-zinc-100 px-5 py-4">
              <div className="mb-2 text-xs font-medium text-zinc-500">Style rapide</div>
              <div className="grid grid-cols-4 gap-1.5">
                {PRESETS.map((preset) => (
                  <button key={preset.id} type="button" className="action-button-secondary btn-sm !px-1" onClick={() => update(preset.values)}>
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <Section title="Format">
              <Segmented
                label="Fond"
                value={settings.render_mode}
                onChange={(v) => update({ render_mode: v })}
                options={[{ value: 'blur', label: 'Fond flou' }, { value: 'bars', label: 'Bandes noires' }]}
              />
              <Slider label="Vitesse" value={settings.speed_factor} min={0.75} max={1.5} step={0.05} onChange={(v) => update({ speed_factor: v })} format={(v) => `${Number(v).toFixed(2)}×`} />
              <label className="flex items-center justify-between text-xs text-zinc-600">
                Effet miroir
                <Switch checked={settings.mirror_enabled} onChange={(v) => update({ mirror_enabled: v, mirror_direction: 'horizontal' })} label="Effet miroir" />
              </label>
            </Section>

            <Section title="Sous-titres" enabled={settings.captions_enabled} onToggle={(v) => update({ captions_enabled: v })}>
              <Segmented
                label="Placement"
                value={settings.captions_style === 'minimal_top' ? 'minimal_top' : 'bold_bottom'}
                onChange={(v) => update({ captions_style: v })}
                options={[{ value: 'bold_bottom', label: 'En bas, gras' }, { value: 'minimal_top', label: 'En haut, fin' }]}
              />
              <Slider label="Taille" value={settings.captions_font_size} min={32} max={110} onChange={(v) => update({ captions_font_size: v })} format={(v) => `${v}px`} />
              <Slider
                label={settings.captions_style === 'minimal_top' ? 'Distance du haut' : 'Distance du bas'}
                value={settings.captions_position_v}
                min={40}
                max={900}
                step={10}
                onChange={(v) => update({ captions_position_v: v })}
                format={(v) => `${v}px`}
              />
              <ColorRow label="Texte" value={settings.captions_color} swatches={CAPTION_COLORS} onChange={(v) => update({ captions_color: v })} />
              <ColorRow label="Fond" value={settings.captions_bg_color} swatches={BG_COLORS} onChange={(v) => update({ captions_bg_color: v })} />
            </Section>

            <Section title="Titre" enabled={settings.title_enabled} onToggle={(v) => update({ title_enabled: v })}>
              <Segmented
                label="Texte du titre"
                value={settings.title_from_ai ? 'ai' : 'custom'}
                onChange={(v) => update({ title_from_ai: v === 'ai', title_text: v === 'ai' ? '' : settings.title_text || titleText })}
                options={[{ value: 'ai', label: 'Titre IA de chaque clip' }, { value: 'custom', label: 'Texte libre' }]}
              />
              {!settings.title_from_ai && (
                <input className="input" value={settings.title_text} maxLength={80} placeholder="Titre affiché sur tous les clips" onChange={(e) => update({ title_text: e.target.value })} />
              )}
              {titleTruncated && (
                <p className="flex items-start gap-1.5 text-[11px] text-amber-700">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0" /> Titre coupé à 3 lignes : réduis la taille ou raccourcis-le.
                </p>
              )}
              <Slider label="Taille" value={settings.title_font_size} min={32} max={120} onChange={(v) => update({ title_font_size: v })} format={(v) => `${v}px`} />
              <Slider label="Distance du haut" value={settings.title_position_y} min={40} max={900} step={10} onChange={(v) => update({ title_position_y: v })} format={(v) => `${v}px`} />
              <ColorRow label="Texte" value={settings.title_color} swatches={CAPTION_COLORS} onChange={(v) => update({ title_color: v })} />
              <ColorRow label="Fond" value={settings.title_bg_color} swatches={BG_COLORS} alpha onChange={(v) => update({ title_bg_color: v.length === 7 ? `${v}b3` : v })} />
              <label className="flex items-center justify-between text-xs text-zinc-600">
                Fond transparent
                <Switch
                  checked={String(settings.title_bg_color).slice(7) === '00'}
                  onChange={(v) => update({ title_bg_color: `${String(settings.title_bg_color).slice(0, 7)}${v ? '00' : 'b3'}` })}
                  label="Fond transparent"
                />
              </label>
            </Section>
          </div>

          {/* Barre d'action */}
          <div className="shrink-0 space-y-3 border-t border-zinc-200 bg-white px-5 py-4">
            <Segmented
              label="Appliquer à"
              value={scope}
              onChange={setScope}
              options={[
                { value: 'current', label: 'Ce clip' },
                { value: 'selected', label: `Sélection${selection.size ? ` (${selection.size})` : ''}` },
                { value: 'all', label: `Tous (${clips.length})` },
              ]}
            />
            <button className="action-button-primary w-full" onClick={render} disabled={!targetIds.length || submitting || rendering}>
              {submitting || rendering ? <Loader2 size={15} className="animate-spin" /> : dirty ? <Play size={14} fill="currentColor" /> : <RotateCcw size={14} />}
              {rendering ? 'Rendu en cours…' : `Rendre ${targetIds.length} clip${targetIds.length > 1 ? 's' : ''}`}
              <span className="ml-1 rounded bg-white/15 px-1 font-mono text-[10px] text-white/70">Ctrl ↵</span>
            </button>
            {!dirty && !renderBatch && clips.every((c) => c.is_rendered) && (
              <p className="flex items-center justify-center gap-1 text-[11px] text-zinc-400">
                <Check size={12} /> Tous les clips sont rendus
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  )
}
