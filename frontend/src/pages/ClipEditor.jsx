import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Download, Loader2, Play, RotateCcw, Square, Check, AlertTriangle, Clapperboard, Copy, FileText, FolderDown, Sparkles, Trash2, Type } from 'lucide-react'
import { mediaUrl } from '../api/media'
import { fetchVideo, fetchVideoClips, updateCaptionsOffset } from '../api/videos'
import { applyClipEdits, clipBulkAction, stopAllRenders, downloadClipUrl, fetchClipLot, videoScriptsUrl, fetchClipEdit, fetchClipVocals, regenerateClipMetadata, updateClip } from '../api/clips'
import ClipPreview, { clipWindow, titleLines as wrapTitleLines } from '../components/clips/ClipPreview'
import TextStyleControls, { TimingControls } from '../components/editor/TextStyleControls'
import StatusBadge from '../components/common/StatusBadge'
import TranscriptSync from '../components/transcript/TranscriptSync'
import { ClipFileName, DeployToggle } from '../components/clips/ClipDeploy'
import ClipScriptViewer from '../components/clips/ClipScriptViewer'
import { EmptyState, ErrorState, Spinner, formatDuration, useToast } from '../components/common/ui'
import { cn, keptByMontage } from '../lib/utils'
import { ColorRow, Section, Segmented, Slider, Switch } from '../components/editor/controls'
import {
  EffectsSection,
  FormatSection,
  MusicSection,
  OverlaysSection,
  TrimSection,
  OriginalSoundSection,
  normalizeExtras,
  outputSize,
} from '../components/editor/EditorTools'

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
  extras: normalizeExtras(),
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
  next.extras = normalizeExtras(saved.extras)
  next.render_mode = saved.extras?.output?.fit || clip?.metadata?.render_mode || DEFAULTS.render_mode
  next.extras.output.fit = next.render_mode
  // Titre identique au titre IA (ou vide) : on reste en mode « titre IA par clip ».
  // Le serveur enregistre le titre coupé à 80 caractères (et sans espaces autour) :
  // on compare donc au titre IA coupé pareil, sinon un titre long basculait en
  // « texte libre » et ce titre-là était incrusté sur TOUS les clips du rendu.
  const aiTitle80 = Array.from(clip?.ai_title || '').slice(0, 80).join('').trim()
  next.title_from_ai = !saved.title_text || saved.title_text.trim() === aiTitle80
  if (next.title_from_ai) next.title_text = ''
  return next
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
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label htmlFor={`clip-title-${clip.id}`} className="text-xs text-zinc-600">Titre <span className="text-zinc-400">(= nom du fichier téléchargé)</span></label>
            {clip.video_title && (
              <button
                type="button"
                className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 disabled:opacity-40"
                onClick={() => setTitle(clip.video_title.slice(0, 256))}
                disabled={title.trim() === clip.video_title.trim()}
                title={`Reprendre le titre de la vidéo : ${clip.video_title}`}
              >
                <Type size={12} /> Titre de la vidéo
              </button>
            )}
          </div>
          <textarea
            id={`clip-title-${clip.id}`}
            className="input min-h-[60px] resize-y"
            dir="auto"
            rows={2}
            maxLength={256}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Titre du clip"
          />
        </div>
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

function ClipListItem({ clip, index, active, selected, selectable, onSelect, onToggle, onDelete, showVideo }) {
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
          {showVideo && clip.video_title && clip.video_title !== clip.ai_title && (
            <div className="truncate text-[11px] text-zinc-400">{clip.video_title}</div>
          )}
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
        <button
          type="button"
          className={cn('icon-button !h-7 !w-7 shrink-0 hover:!text-rose-600 focus:opacity-100 group-hover:opacity-100', active ? 'opacity-100' : 'opacity-0')}
          onClick={(e) => {
            e.stopPropagation()
            onDelete(clip.id)
          }}
          aria-label={`Supprimer le clip ${index + 1}`}
          title="Supprimer du disque"
        >
          <Trash2 size={13} />
        </button>
      </div>
    </li>
  )
}

/** Ferme les fichiers que la page lit encore : Windows refuse de supprimer un fichier ouvert. */
function releaseVideos(urls) {
  document.querySelectorAll('video').forEach((el) => {
    if (!urls.some((url) => el.src.startsWith(url))) return
    el.pause()
    el.removeAttribute('src')
    el.load()
  })
}

/* ------------------------------------------------------------------ Page */

export default function ClipEditor() {
  const { videoId: routeVideoId, lotId } = useParams()
  const [params, setParams] = useSearchParams()
  // Mode lot : /editor/<lot> — clips de plusieurs vidéos (vidéos habillées comme clips).
  const isLot = !routeVideoId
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
  const [offsetFor, setOffsetFor] = useState(null)
  const [previewTime, setPreviewTime] = useState(0)
  const [scriptOpen, setScriptOpen] = useState(false)
  const [selectedOverlayId, setSelectedOverlayId] = useState(null)
  const [previewElapsed, setPreviewElapsed] = useState(0)
  const [showSafeZones, setShowSafeZones] = useState(false)

  const clipsKey = useMemo(() => (isLot ? ['clips', 'lot', lotId] : ['video', 'clips', routeVideoId]), [isLot, lotId, routeVideoId])
  const clipsQuery = useQuery({
    queryKey: clipsKey,
    queryFn: () => (isLot ? fetchClipLot(lotId) : fetchVideoClips(routeVideoId)),
    refetchInterval: (query) => ((query.state.data?.results || []).some((c) => c.status === 'rendering') ? 2000 : false),
  })

  const [deleting, setDeleting] = useState(() => new Set()) // clips en cours de suppression, déjà masqués
  const clips = useMemo(() => (clipsQuery.data?.results || []).filter((c) => !deleting.has(c.id)), [clipsQuery.data, deleting])
  const clipIds = useMemo(() => clips.map((c) => c.id), [clips])
  const lotName = isLot ? clipsQuery.data?.name : ''
  const backTo = isLot ? clipsQuery.data?.back || '/videos' : `/videos/${routeVideoId}`
  const activeId = Number(params.get('clip')) || clips[0]?.id
  const activeIndex = Math.max(0, clips.findIndex((c) => c.id === activeId))
  const activeClip = clips[activeIndex]
  // En lot, la vidéo source suit le clip affiché.
  const videoId = routeVideoId || activeClip?.video
  const videoQuery = useQuery({ queryKey: ['video', videoId], queryFn: () => fetchVideo(videoId), enabled: Boolean(videoId) })
  const video = videoQuery.data
  const refreshClips = useCallback(() => queryClient.invalidateQueries({ queryKey: clipsKey }), [queryClient, clipsKey])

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

  // Décalage de toute la transcription (le même sur toute la vidéo ; relu à chaque vidéo en lot).
  useEffect(() => {
    if (!video || offsetFor === video.id) return
    setCaptionsOffset(Number(video.captions_offset) || 0)
    setOffsetFor(video.id)
  }, [video, offsetFor])

  const commitOffset = useCallback(
    async (value) => {
      try {
        await updateCaptionsOffset(videoId, value)
        // Les segments envoyés avec les clips suivent le décalage : on les relit.
        refreshClips()
        queryClient.invalidateQueries({ queryKey: ['video', videoId] })
      } catch (err) {
        notify(err.response?.data?.error || 'Décalage non enregistré.', 'error')
      }
    },
    [videoId, queryClient, notify, refreshClips]
  )

  const changeOffset = useCallback((value) => {
    setCaptionsOffset(value)
    setDirty(true)
  }, [])

  const update = (patch) => {
    setSettings((s) => {
      const next = { ...s, ...patch }
      // Les styles rapides changent render_mode : le cadrage avancé suit.
      if (patch.render_mode && !patch.extras) next.extras = { ...next.extras, output: { ...next.extras.output, fit: patch.render_mode } }
      return next
    })
    setDirty(true)
  }
  const updateExtras = useCallback((extras) => {
    setSettings((s) => ({ ...s, extras }))
    setDirty(true)
  }, [])
  const changeOverlay = useCallback((id, patch) => {
    setSettings((s) => ({ ...s, extras: { ...s.extras, overlays: s.extras.overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)) } }))
    setDirty(true)
  }, [])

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
    queryClient.invalidateQueries({ queryKey: ['video'] })
    queryClient.invalidateQueries({ queryKey: ['videos'] })
  }, [clips, renderBatch, notify, queryClient, clipsQuery.dataUpdatedAt])

  // Voix sans musique du clip affiché (aperçu) ; relu pendant le calcul.
  const removeMusic = Boolean(settings.extras.effects.remove_music && !settings.extras.effects.mute_original)
  const vocalsQuery = useQuery({
    queryKey: ['clip-vocals', activeClip?.id],
    queryFn: () => fetchClipVocals(activeClip.id),
    enabled: removeMusic && Boolean(activeClip),
    refetchInterval: (query) => (query.state.data?.status === 'processing' ? 2000 : false),
  })
  // Extrait raccourci / allongé ou rendu terminé : l'état de la voix a pu changer.
  const vocalsKey = `${activeClip?.status}|${activeClip?.metadata?.start_offset}|${activeClip?.metadata?.cut_duration}`
  useEffect(() => {
    queryClient.invalidateQueries({ queryKey: ['clip-vocals'] })
  }, [vocalsKey, queryClient])

  const rendering = clips.some((c) => c.status === 'rendering')
  const batchDone = renderBatch ? clips.filter((c) => renderBatch.ids.includes(c.id) && c.status !== 'rendering').length : 0

  const render = useCallback(async () => {
    if (!targetIds.length || submitting || rendering) return
    setSubmitting(true)
    try {
      const payload = { ...settings, render_mode: settings.extras.output.fit }
      if (!payload.title_from_ai) payload.title_text = (payload.title_text || '').slice(0, 80)
      payload.speed_enabled = Number(payload.speed_factor) !== 1
      const result = isLot
        ? await applyClipEdits(null, { clipIds: targetIds, settings: payload })
        : await applyClipEdits(routeVideoId, { clipIds: scope === 'all' ? null : targetIds, settings: payload })
      if (result.errors?.length) notify(result.errors.join(' · '), 'error')
      if (result.render_triggered) {
        setRenderBatch({ ids: (result.tasks || []).map((t) => t.target_clip), startedAt: Date.now() })
        setDirty(false)
        notify(`Rendu lancé pour ${result.render_triggered} clip(s).`, 'info')
      }
      await refreshClips()
    } catch (err) {
      notify(err.response?.data?.error || 'Impossible de lancer le rendu.', 'error')
    } finally {
      setSubmitting(false)
    }
  }, [targetIds, submitting, rendering, settings, isLot, routeVideoId, scope, notify, refreshClips])

  const deleteClips = useCallback(async (ids) => {
    const doomed = clips.filter((c) => ids.includes(c.id))
    if (!doomed.length || deleting.size) return
    const cut = doomed.filter((c) => !c.metadata?.whole_video).length
    const question = [
      doomed.length === 1 ? `Supprimer définitivement « ${doomed[0].ai_title || 'ce clip'} » ?` : `Supprimer définitivement ${doomed.length} clips ?`,
      cut < doomed.length ? 'La vidéo d’origine et le fichier rendu seront effacés du disque.' : 'Le fichier rendu sera effacé du disque.',
      cut ? `${cut === doomed.length ? 'La' : `${cut} clip(s) découpé(s) : la`} vidéo longue d’origine est gardée, car d’autres clips peuvent en dépendre.` : '',
      'Impossible à annuler.',
    ]
    if (!window.confirm(question.filter(Boolean).join('\n\n'))) return
    // Clip voisin affiché à la place de celui qui part.
    if (activeClip && ids.includes(activeClip.id)) {
      const next = clips.slice(activeIndex).find((c) => !ids.includes(c.id)) || clips.slice(0, activeIndex).reverse().find((c) => !ids.includes(c.id))
      if (next) selectClip(next.id)
    }
    const urls = doomed.map((c) => c.video_url)
    if (activeClip && ids.includes(activeClip.id)) urls.push(video?.video_url)
    releaseVideos(urls.filter(Boolean).map((url) => new URL(mediaUrl(url), window.location.href).href))
    setDeleting(new Set(ids))
    try {
      const result = await clipBulkAction('delete_source', ids)
      const gone = result.deleted.length
      if (gone) notify(`${gone} clip(s) supprimé(s) du disque${result.sources ? `, dont ${result.sources} vidéo(s) d’origine` : ''}.`, 'success')
      if (result.busy) notify(`${result.busy} clip(s) gardé(s) : rendu, envoi ou traitement en cours.`, 'error')
      if (result.in_use) notify(keptByMontage(result), 'error')
      if (result.locked) notify(`${result.locked} clip(s) gardé(s) : fichier ouvert dans un autre programme.`, 'error')
      setSelection((s) => new Set([...s].filter((id) => !result.deleted.includes(id))))
    } catch (err) {
      notify(err.response?.data?.error || 'Suppression impossible.', 'error')
    } finally {
      await refreshClips()
      setDeleting(new Set())
      queryClient.invalidateQueries({ queryKey: ['clips'] })
      queryClient.invalidateQueries({ queryKey: ['videos'] })
    }
  }, [clips, deleting, activeClip, activeIndex, video, selectClip, notify, refreshClips, queryClient])

  const [stopping, setStopping] = useState(false)
  const stopRenders = useCallback(async () => {
    if (stopping) return
    setStopping(true)
    try {
      const { stopped } = await stopAllRenders()
      setRenderBatch(null) // pas de faux « clips rendus » à la fin du lot
      notify(stopped ? `Rendu arrêté pour ${stopped} clip(s).` : 'Aucun rendu en cours.', 'info')
      await refreshClips()
      queryClient.invalidateQueries({ queryKey: ['video'] })
      queryClient.invalidateQueries({ queryKey: ['videos'] })
    } catch (err) {
      notify(err.response?.data?.error || 'Impossible d’arrêter les rendus.', 'error')
    } finally {
      setStopping(false)
    }
  }, [stopping, notify, refreshClips, queryClient])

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

  // En lot, changer de clip recharge seulement sa vidéo source (pas toute la page).
  const videoLoading = Boolean(videoId) && videoQuery.isLoading
  if (clipsQuery.isLoading || (!isLot && videoLoading)) {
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
          action={<Link className="action-button-secondary btn-sm" to={backTo}>{isLot ? 'Retour aux vidéos' : 'Retour à la vidéo'}</Link>}
        >
          {isLot
            ? 'Sélectionne des vidéos dans un dossier puis « Éditer comme clips ».'
            : 'Génère d’abord des clips depuis la page de la vidéo (étapes Analyser puis Découper).'}
        </EmptyState>
      </div>
    )
  }

  const titleText = settings.title_from_ai ? activeClip?.ai_title || video?.title || '' : settings.title_text
  const titleLines = settings.title_enabled && titleText ? wrapTitleLines(titleText, settings.title_font_size, outputSize(settings.extras)[0], settings.extras?.title) : []
  const updateTitleStyle = (patch) => updateExtras({ ...settings.extras, title: { ...(settings.extras?.title || {}), ...patch } })
  const titleTruncated = titleLines.length === 3 && titleLines[2].endsWith('…') && !titleText.endsWith('…')
  const win = clipWindow(activeClip)
  const canPreviewSettings = win.fromSource && Boolean(video?.video_url)
  const effectiveMode = canPreviewSettings ? previewMode : 'rendered'

  return (
    <div className="flex min-h-[calc(100vh-3rem)] flex-col bg-white lg:h-screen lg:min-h-0">
      {/* En-tête */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-zinc-200 px-4">
        <Link to={backTo} className="icon-button" aria-label="Retour" title={isLot ? 'Retour aux vidéos' : 'Retour à la vidéo'}>
          <ArrowLeft size={16} />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="eyebrow">{isLot ? `${lotName || 'Édition en lot'} · ${clips.length} vidéo${clips.length > 1 ? 's' : ''}` : 'Éditeur de clips'}</div>
          <div className="truncate text-sm font-medium text-zinc-900">
            {video?.title || 'Vidéo'}
            {isLot && video && (
              <Link to={`/videos/${video.id}`} className="ml-2 text-[11px] font-normal text-zinc-400 hover:text-zinc-900">ouvrir la vidéo</Link>
            )}
          </div>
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
        {!isLot && (
          <a className="action-button-secondary btn-sm" href={videoScriptsUrl(routeVideoId)} download title="Exporter les scripts de tous les clips (.zip de fichiers .txt)">
            <FolderDown size={14} />
            <span className="hidden sm:inline">Tous les scripts</span>
          </a>
        )}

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
            {scope !== 'selected' ? (
              <button className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => setScope('selected')}>Sélectionner</button>
            ) : (
              <div className="flex gap-1">
                <button className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => setSelection(new Set(clips.map((c) => c.id)))}>Tous</button>
                <button className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => setSelection(new Set())}>Aucun</button>
                <button className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => setScope('all')}>Terminer</button>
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
                showVideo={isLot}
                onDelete={(id) => deleteClips([id])}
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
          {scope === 'selected' && selection.size > 0 && (
            <div className="border-t border-zinc-100 px-3 py-2.5">
              <button type="button" className="action-button-secondary btn-sm w-full !text-rose-600 hover:!bg-rose-50" onClick={() => deleteClips([...selection])} disabled={deleting.size > 0}>
                <Trash2 size={13} /> Supprimer la sélection ({selection.size})
              </button>
            </div>
          )}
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
            {videoLoading && (
              <div className="flex h-full min-h-[300px] items-center justify-center">
                <Spinner size={18} />
              </div>
            )}
            {activeClip && !videoLoading && (
              <ClipPreview
                clip={activeClip}
                sourceUrl={mediaUrl(video?.video_url)}
                renderedUrl={mediaUrl(activeClip.video_url)}
                settings={settings}
                extras={settings.extras}
                vocalsUrl={removeMusic && vocalsQuery.data?.status === 'ready' ? mediaUrl(vocalsQuery.data.url) : null}
                titleText={titleText}
                captionsOffset={captionsOffset}
                onTimeChange={setPreviewTime}
                onElapsedChange={setPreviewElapsed}
                selectedOverlayId={selectedOverlayId}
                onSelectOverlay={setSelectedOverlayId}
                onOverlayChange={changeOverlay}
                showSafeZones={showSafeZones}
                mode={effectiveMode}
                maxHeight={720}
              />
            )}
            </div>
            {activeClip && effectiveMode === 'preview' && canPreviewSettings && (activeClip.segments || []).length > 0 && (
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
          {!canPreviewSettings && !videoLoading && (
            <p className="mt-3 max-w-sm text-center text-xs text-zinc-500">
              Ce clip a été créé avant la mise à jour : l’aperçu montre le fichier actuel. Le prochain rendu repartira de la vidéo source.
            </p>
          )}
          {effectiveMode === 'preview' && canPreviewSettings && (
            <p className="mt-3 text-center text-[11px] text-zinc-400">Aperçu à l’échelle du rendu {outputSize(settings.extras).join('×')}{settings.extras.output.fit === 'original' ? ' (taille de la source)' : ''}. Le fichier final peut différer légèrement (police, flou).</p>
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
                onSaved={refreshClips}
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

            <FormatSection
              extras={settings.extras}
              onExtras={updateExtras}
              settings={settings}
              onSettings={update}
              showSafeZones={showSafeZones}
              onSafeZones={setShowSafeZones}
            />

            {activeClip && (
              <TrimSection
                clip={activeClip}
                sourceDuration={Number(video?.duration) || Number(activeClip.metadata?.source_duration) || null}
                previewTime={effectiveMode === 'preview' && canPreviewSettings ? previewTime : null}
                notify={notify}
                onSaved={refreshClips}
              />
            )}

            <OriginalSoundSection extras={settings.extras} onExtras={updateExtras} clipId={activeClip?.id} clipIds={clipIds} vocals={vocalsQuery.data} notify={notify} />

            <MusicSection extras={settings.extras} onExtras={updateExtras} clipDuration={win.duration / (Number(settings.speed_factor) || 1)} notify={notify} />

            <Section title="Sous-titres" enabled={settings.captions_enabled} onToggle={(v) => update({ captions_enabled: v })}>
              {activeClip?.metadata?.whole_video && !(activeClip.segments || []).length && (
                <p className="rounded-md bg-amber-50 px-2.5 py-2 text-[11px] text-amber-800">
                  Cette vidéo n’a pas de transcription : aucun sous-titre ne sera incrusté.{' '}
                  {video && <Link to={`/videos/${video.id}`} className="underline">Transcrire depuis la page de la vidéo</Link>}
                </p>
              )}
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
              <TextStyleControls
                value={settings.extras?.title}
                defaults={{ bold: false, stroke: 0 }}
                hasBox={String(settings.title_bg_color).slice(7) !== '00'}
                onChange={updateTitleStyle}
              />
              <TimingControls
                start={settings.extras?.title?.start}
                end={settings.extras?.title?.end}
                onChange={updateTitleStyle}
                previewElapsed={previewElapsed}
                duration={win.duration / (Number(settings.speed_factor) || 1)}
              />
            </Section>

            <OverlaysSection
              extras={settings.extras}
              onExtras={updateExtras}
              selectedId={selectedOverlayId}
              onSelect={setSelectedOverlayId}
              previewElapsed={previewElapsed}
              clipDuration={win.duration / (Number(settings.speed_factor) || 1)}
              notify={notify}
            />

            <EffectsSection extras={settings.extras} onExtras={updateExtras} />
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
            {(rendering || submitting || renderBatch) && (
              <button
                type="button"
                onClick={stopRenders}
                disabled={stopping}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium text-red-700 transition hover:bg-red-100 disabled:opacity-60"
              >
                {stopping ? <Loader2 size={14} className="animate-spin" /> : <Square size={12} fill="currentColor" />}
                {stopping ? 'Arrêt…' : 'Arrêter tous les rendus'}
              </button>
            )}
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
