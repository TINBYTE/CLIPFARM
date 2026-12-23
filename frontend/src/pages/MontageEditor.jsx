import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Check, CircleAlert, Clapperboard, Crop, Diamond, Download, Eye, Library, Loader2, Music2, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Play, Redo2, SlidersHorizontal, Square, Type, Undo2, X } from 'lucide-react'
import { fetchMontage, montageDownloadUrl, renderMontage, stopMontage, updateMontage } from '../api/montages'
import { mediaUrl } from '../api/media'
import { ErrorState, Spinner, formatDuration, useToast } from '../components/common/ui'
import { cn } from '../lib/utils'
import { ColorRow, Section, Segmented, Slider, Switch } from '../components/editor/controls'
import { EffectsSection, FormatSection, MusicSection, OverlaysSection, OriginalSoundSection } from '../components/editor/EditorTools'
import MontagePreview from '../components/montage/MontagePreview'
import Timeline from '../components/montage/Timeline'
import LibraryPanel from '../components/montage/LibraryPanel'
import { ClipInspector, TransitionInspector } from '../components/montage/Inspector'
import { TRANSITIONS, indexAt, itemDuration, layoutTimeline, makeItem, newId, normalizeItem, normalizeProject, sourceTime } from '../lib/montage'
import { titleLines as wrapTitleLines } from '../components/clips/ClipPreview'
import TextStyleControls, { TimingControls } from '../components/editor/TextStyleControls'
import { outputSize } from '../components/editor/EditorTools'
import ResizeHandle from '../components/montage/layout/ResizeHandle'
import ShortcutsPopover from '../components/montage/layout/ShortcutsPopover'
import EmptyDropZone from '../components/montage/layout/EmptyDropZone'
import { usePanelSize, useStoredState, useViewport } from '../components/montage/layout/usePanelSize'

const TITLE_COLORS = ['#ffffff', '#facc15', '#22d3ee', '#000000']
const TITLE_BG = ['#000000', '#18181b', '#e11d48', '#4f46e5']

/* ------------------------------------------------------------------ Historique (annuler / rétablir) */

function useHistoryState() {
  const [state, setState] = useState({ past: [], present: null, future: [] })
  const last = useRef({ key: null, at: 0 })
  const set = useCallback((updater, key) => {
    const now = Date.now()
    // Réglages glissés (curseurs) : une seule étape d'historique par geste.
    const coalesce = Boolean(key) && last.current.key === key && now - last.current.at < 900
    last.current = { key, at: now }
    setState((s) => {
      const next = typeof updater === 'function' ? updater(s.present) : updater
      if (next === s.present) return s
      return { past: coalesce ? s.past : [...s.past.slice(-100), s.present], present: next, future: [] }
    })
  }, [])
  const undo = useCallback(() => {
    last.current = { key: null, at: 0 }
    setState((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s))
  }, [])
  const redo = useCallback(() => {
    last.current = { key: null, at: 0 }
    setState((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s))
  }, [])
  const reset = useCallback((value) => setState({ past: [], present: value, future: [] }), [])
  return { present: state.present, canUndo: state.past.length > 0, canRedo: state.future.length > 0, set, undo, redo, reset }
}

const RIGHT_TABS = [
  { id: 'clip', label: 'Clip', icon: Clapperboard },
  { id: 'transition', label: 'Transition', icon: Diamond },
  { id: 'texts', label: 'Textes', icon: Type },
  { id: 'audio', label: 'Son & effets', icon: Music2 },
  { id: 'format', label: 'Format', icon: Crop },
]

// Bornes des panneaux redimensionnables (px).
const LIB = { def: 320, min: 220, max: 640 }
const INSP = { def: 340, min: 280, max: 560 }
const TL = { def: 230, min: 140, max: 640 }
const CENTER_MIN = 380
const HEADER_H = 56
const PREVIEW_MIN = 240

/** Largeurs effectives : on rétrécit les panneaux latéraux si la fenêtre est trop étroite. */
function fitWidths(vw, lib, insp) {
  const over = lib.w + insp.w + CENTER_MIN - vw
  if (over <= 0) return [lib.w, insp.w]
  const slackL = lib.w ? lib.w - LIB.min : 0
  const slackR = insp.w ? insp.w - INSP.min : 0
  const ratio = Math.min(1, over / Math.max(1, slackL + slackR))
  return [Math.round(lib.w - slackL * ratio), Math.round(insp.w - slackR * ratio)]
}

export default function MontageEditor() {
  const { id } = useParams()
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const history = useHistoryState()
  const doc = history.present
  const previewRef = useRef(null)

  const [name, setName] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [saveState, setSaveState] = useState('saved') // saved | dirty | saving | error
  const [selectedId, setSelectedId] = useState(null)
  const [selectedTransition, setSelectedTransition] = useState(null)
  const [tab, setTab] = useState('clip')
  const [playhead, setPlayhead] = useState(0)
  const [pps, setPps] = useState(40)
  const [selectedOverlayId, setSelectedOverlayId] = useState(null)
  const [showSafeZones, setShowSafeZones] = useState(false)
  const [viewer, setViewer] = useState(false)
  const [starting, setStarting] = useState(false)

  // Disposition (persistée).
  const viewport = useViewport()
  const [libOpen, setLibOpen] = useStoredState('montage.layout.libraryOpen', true)
  const [inspOpen, setInspOpen] = useStoredState('montage.layout.inspectorOpen', true)
  const [libW, setLibW, resetLibW] = usePanelSize('montage.layout.libraryWidth', LIB.def, LIB.min, LIB.max)
  const [inspW, setInspW, resetInspW] = usePanelSize('montage.layout.inspectorWidth', INSP.def, INSP.min, INSP.max)
  const [tlH, setTlH, resetTlH] = usePanelSize('montage.layout.timelineHeight', TL.def, TL.min, TL.max)

  const query = useQuery({
    queryKey: ['montage', id],
    queryFn: () => fetchMontage(id),
    refetchInterval: (q) => (['queued', 'rendering'].includes(q.state.data?.status) ? 1500 : false),
  })
  const server = query.data

  // Premier chargement : le projet devient l'état local (source de vérité ensuite).
  useEffect(() => {
    if (!server || loaded) return
    history.reset({ timeline: (server.timeline || []).map(normalizeItem), project: normalizeProject(server.settings) })
    setName(server.name)
    setLoaded(true)
    setSelectedId(server.timeline?.[0]?.id || null)
  }, [server, loaded, history])

  const timeline = useMemo(() => doc?.timeline || [], [doc])
  const project = doc?.project
  const layout = useMemo(() => layoutTimeline(timeline), [timeline])
  const selectedIndex = timeline.findIndex((i) => i.id === selectedId)
  const selected = timeline[selectedIndex]
  // Chemin → nombre d'utilisations (indicateur « déjà dans la timeline » de la bibliothèque).
  const usedPaths = useMemo(() => {
    const map = new Map()
    for (const item of timeline) map.set(item.path, (map.get(item.path) || 0) + 1)
    return map
  }, [timeline])

  // Médias effacés du disque : signalés par le serveur à l'ouverture et à chaque enregistrement.
  const missingPaths = useMemo(() => new Set((server?.missing || []).map((m) => m.path)), [server?.missing])
  const missingItems = useMemo(() => timeline.filter((i) => missingPaths.has(i.path)), [timeline, missingPaths])

  /* ---------------------------------------------------------------- Sauvegarde automatique */
  const latest = useRef(null)
  latest.current = doc
  const firstDoc = useRef(true)
  const save = useCallback(async () => {
    if (!latest.current) return
    setSaveState('saving')
    try {
      const { missing } = await updateMontage(id, { timeline: latest.current.timeline, settings: latest.current.project })
      queryClient.setQueryData(['montage', id], (old) => (old ? { ...old, missing } : old))
      setSaveState('saved')
    } catch (err) {
      setSaveState('error')
      notify(err.response?.data?.error || 'Enregistrement impossible.', 'error')
      throw err
    }
  }, [id, notify, queryClient])
  useEffect(() => {
    if (!doc) return undefined
    if (firstDoc.current) {
      firstDoc.current = false
      return undefined
    }
    setSaveState('dirty')
    const timer = setTimeout(() => save().catch(() => {}), 900)
    return () => clearTimeout(timer)
  }, [doc, save])

  const saveName = async () => {
    const value = name.trim() || 'Montage'
    if (value === server?.name) return
    try {
      await updateMontage(id, { name: value })
      queryClient.invalidateQueries({ queryKey: ['montages'] })
      queryClient.setQueryData(['montage', id], (old) => (old ? { ...old, name: value } : old))
    } catch {
      notify('Nom non enregistré.', 'error')
    }
  }

  /* ---------------------------------------------------------------- Modifications */
  const setTimeline = useCallback((updater, key) => history.set((d) => ({ ...d, timeline: updater(d.timeline) }), key), [history])
  const setProject = useCallback((updater, key) => history.set((d) => ({ ...d, project: updater(d.project) }), key), [history])
  const changeItem = useCallback((itemId, patch, key) => setTimeline((list) => list.map((i) => (i.id === itemId ? { ...i, ...patch } : i)), key && `${itemId}-${key}`), [setTimeline])

  const insertMedia = useCallback(
    (mediaList, index) => {
      const items = mediaList.map(makeItem)
      setTimeline((list) => {
        const at = index ?? (selectedIndex >= 0 ? selectedIndex + 1 : list.length)
        return [...list.slice(0, at), ...items, ...list.slice(at)]
      })
      setSelectedId(items[items.length - 1].id)
      setSelectedTransition(null)
      setTab('clip')
    },
    [setTimeline, selectedIndex]
  )

  const addOne = useCallback((media) => insertMedia([media]), [insertMedia])
  const addMany = useCallback((list) => list.length && insertMedia(list), [insertMedia])

  const removeItem = useCallback(
    (itemId) => {
      const index = timeline.findIndex((i) => i.id === itemId)
      setTimeline((list) => list.filter((i) => i.id !== itemId))
      setSelectedId(timeline[index + 1]?.id || timeline[index - 1]?.id || null)
      setSelectedTransition(null)
    },
    [timeline, setTimeline]
  )

  const removeMissing = () => {
    const rest = timeline.filter((i) => !missingPaths.has(i.path))
    setTimeline(() => rest)
    if (!rest.some((i) => i.id === selectedId)) setSelectedId(rest[0]?.id || null)
    setSelectedTransition(null)
  }

  const duplicateItem = useCallback(
    (itemId) => {
      const copy = { ...timeline.find((i) => i.id === itemId), id: newId() }
      setTimeline((list) => {
        const at = list.findIndex((i) => i.id === itemId)
        return [...list.slice(0, at + 1), copy, ...list.slice(at + 1)]
      })
      setSelectedId(copy.id)
    },
    [timeline, setTimeline]
  )

  const moveItem = useCallback(
    (from, to) => {
      if (from === to || to < 0 || to >= timeline.length) return
      setTimeline((list) => {
        const next = [...list]
        const [moved] = next.splice(from, 1)
        next.splice(to, 0, moved)
        return next
      })
      setSelectedTransition(null)
    },
    [timeline.length, setTimeline]
  )

  // Scinder à la tête de lecture.
  const splitInfo = useMemo(() => {
    if (!selected) return null
    const local = playhead - layout.starts[selectedIndex]
    const duration = layout.durations[selectedIndex]
    if (local < 0.2 || local > duration - 0.2 || selected.reverse || selected.boomerang) return null
    if (selected.kind === 'image') return { local }
    const freeze = Number(selected.freeze_end) || 0
    if (local > duration - freeze - 0.2) return null
    return { local, at: sourceTime(selected, local) }
  }, [selected, selectedIndex, playhead, layout])

  const split = useCallback(() => {
    if (!selected || !splitInfo) return
    const second = { ...selected, id: newId() }
    let first
    if (selected.kind === 'image') {
      first = { ...selected, duration: Number(splitInfo.local.toFixed(2)), transition: { type: 'cut', duration: 0.5 } }
      second.duration = Number((itemDuration(selected) - splitInfo.local).toFixed(2))
    } else {
      first = { ...selected, out: Number(splitInfo.at.toFixed(3)), freeze_end: 0, transition: { type: 'cut', duration: 0.5 } }
      second.in = Number(splitInfo.at.toFixed(3))
    }
    setTimeline((list) => list.flatMap((i) => (i.id === selected.id ? [first, second] : [i])))
    setSelectedId(second.id)
    notify('Clip scindé en deux.', 'info')
  }, [selected, splitInfo, setTimeline, notify])

  const applyAll = useCallback((patch) => {
    setTimeline((list) => list.map((i) => ({ ...i, ...patch })))
    notify(`Appliqué aux ${timeline.length} clips.`, 'success')
  }, [setTimeline, notify, timeline.length])

  const setTransitionAll = useCallback((transition) => {
    setTimeline((list) => list.map((i, idx) => (idx < list.length - 1 ? { ...i, transition: { ...transition } } : i)))
    notify('Transition appliquée partout.', 'success')
  }, [setTimeline, notify])

  const randomTransitions = useCallback(() => {
    const pool = TRANSITIONS.filter((t) => t.id !== 'cut')
    setTimeline((list) => list.map((i, idx) => (idx < list.length - 1 ? { ...i, transition: { type: pool[Math.floor(Math.random() * pool.length)].id, duration: 0.5 } } : i)))
  }, [setTimeline])

  const updateExtras = useCallback((extras) => setProject((p) => ({ ...p, extras }), 'extras'), [setProject])
  const updateSettings = useCallback(
    (patch) =>
      setProject((p) => {
        const next = { ...p, ...patch }
        if (patch.render_mode) next.extras = { ...next.extras, output: { ...next.extras.output, fit: patch.render_mode } }
        return next
      }, Object.keys(patch).join(',')),
    [setProject]
  )
  const changeOverlay = useCallback(
    (overlayId, patch) => setProject((p) => ({ ...p, extras: { ...p.extras, overlays: p.extras.overlays.map((o) => (o.id === overlayId ? { ...o, ...patch } : o)) } }), `ov-${overlayId}`),
    [setProject]
  )

  const seek = useCallback((t) => {
    previewRef.current?.seek(t)
    setPlayhead(t)
  }, [])

  /* ---------------------------------------------------------------- Rendu */
  const status = server?.status
  const rendering = status === 'queued' || status === 'rendering'
  const previousStatus = useRef(status)
  useEffect(() => {
    if (previousStatus.current && previousStatus.current !== status) {
      if (status === 'done') notify('Montage rendu : retrouve-le dans Clips › Montages.', 'success')
      if (status === 'error') notify(server?.message || 'Rendu en erreur.', 'error')
    }
    previousStatus.current = status
  }, [status, server?.message, notify])

  const startRender = async () => {
    if (!timeline.length || rendering || starting) return
    setStarting(true)
    try {
      await save()
      await renderMontage(id)
      await queryClient.invalidateQueries({ queryKey: ['montage', id] })
      notify('Rendu du montage lancé.', 'info')
    } catch (err) {
      notify(err.response?.data?.error || 'Impossible de lancer le rendu.', 'error')
    } finally {
      setStarting(false)
    }
  }
  const stopRender = async () => {
    await stopMontage(id)
    queryClient.invalidateQueries({ queryKey: ['montage', id] })
  }

  /* ---------------------------------------------------------------- Raccourcis */
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      const typing = ['input', 'textarea', 'select'].includes(tag)
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault()
        if (e.shiftKey) history.redo()
        else history.undo()
        return
      }
      if (mod && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault()
        history.redo()
        return
      }
      if (mod && e.key === 'Enter') {
        e.preventDefault()
        startRender()
        return
      }
      if (typing) return
      if (mod && e.key.toLowerCase() === 'd' && selected) {
        e.preventDefault()
        duplicateItem(selected.id)
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected) {
        e.preventDefault()
        removeItem(selected.id)
      } else if (e.key.toLowerCase() === 's' && !mod) {
        split()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const step = e.shiftKey ? 5 : 1 / 30
        seek(Math.max(0, Math.min(layout.total, playhead + (e.key === 'ArrowLeft' ? -step : step))))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Quitter avec des modifications non enregistrées.
  useEffect(() => {
    if (saveState === 'saved') return undefined
    const onBeforeUnload = (e) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [saveState])

  if (query.isError) {
    return (
      <div className="p-6">
        <ErrorState error={query.error} onRetry={query.refetch} />
      </div>
    )
  }
  if (!doc || !project) {
    return (
      <div className="flex h-[70vh] items-center justify-center">
        <Spinner size={20} />
      </div>
    )
  }

  const globalSpeed = Math.min(2, Math.max(0.5, Number(project.speed_factor) || 1))
  const finalDuration = layout.total / globalSpeed
  const playIndex = timeline.length ? indexAt(layout, playhead) : -1
  const playheadSource = selected && selected.kind !== 'image' && playIndex === selectedIndex ? sourceTime(selected, playhead - layout.starts[selectedIndex]) : null
  const titleLines = project.title_enabled && project.title_text ? wrapTitleLines(project.title_text, project.title_font_size, outputSize(project.extras)[0], project.extras?.title) : []
  const updateTitleStyle = (patch) => updateExtras({ ...project.extras, title: { ...(project.extras?.title || {}), ...patch } })

  const isLg = viewport.width >= 1024
  const [libWidth, inspWidth] = fitWidths(viewport.width, { w: libOpen ? libW : 0 }, { w: inspOpen ? inspW : 0 })
  const timelineHeight = Math.max(TL.min, Math.min(tlH, viewport.height - HEADER_H - PREVIEW_MIN))
  const progress = Math.round(server?.progress || 0)
  const selectInTimeline = (itemId) => {
    setSelectedId(itemId)
    setSelectedTransition(null)
    setTab('clip')
  }
  const selectOverlay = (oid) => {
    setSelectedOverlayId(oid)
    setTab('texts')
    if (!inspOpen) setInspOpen(true)
  }

  return (
    <div className="flex min-h-screen w-full min-w-0 flex-col bg-white lg:h-screen lg:min-h-0 lg:overflow-hidden">
      {/* En-tête */}
      <header className="flex shrink-0 items-center gap-1.5 border-b border-zinc-200 px-2 sm:px-3" style={{ height: HEADER_H }}>
        {/* Navigation + nom */}
        <Link to="/montage" className="icon-button shrink-0" aria-label="Retour aux montages" title="Retour aux montages">
          <ArrowLeft size={16} />
        </Link>
        <div className="min-w-0 flex-1 pl-1">
          <input
            className="w-full max-w-md truncate rounded bg-transparent px-1 text-sm font-semibold text-zinc-900 outline-none hover:bg-zinc-100 focus:bg-zinc-100"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={saveName}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            aria-label="Nom du montage"
            title="Renommer le montage"
          />
          <div className="flex min-w-0 items-center gap-1.5 px-1 text-[11px] text-zinc-400">
            <span className="truncate">
              {timeline.length} élément{timeline.length > 1 ? 's' : ''} · {formatDuration(finalDuration)}
            </span>
            <span className="text-zinc-300">·</span>
            <span className={cn('flex shrink-0 items-center gap-1', saveState === 'error' ? 'text-rose-600' : saveState === 'saved' ? 'text-emerald-600' : 'text-zinc-500')}>
              {saveState === 'saving' ? <Loader2 size={11} className="animate-spin" /> : saveState === 'error' ? <CircleAlert size={11} /> : saveState === 'dirty' ? <span className="h-1.5 w-1.5 rounded-full bg-amber-400" /> : <Check size={11} />}
              {saveState === 'saving' ? 'Enregistrement…' : saveState === 'dirty' ? 'Modifié' : saveState === 'error' ? 'Non enregistré' : 'Enregistré'}
            </span>
          </div>
        </div>

        {/* Historique */}
        <div className="flex shrink-0 items-center rounded-lg border border-zinc-200 p-0.5">
          <button className="icon-button !h-7 !w-7" onClick={history.undo} disabled={!history.canUndo} title="Annuler (Ctrl+Z)" aria-label="Annuler">
            <Undo2 size={15} />
          </button>
          <button className="icon-button !h-7 !w-7" onClick={history.redo} disabled={!history.canRedo} title="Rétablir (Ctrl+Y)" aria-label="Rétablir">
            <Redo2 size={15} />
          </button>
        </div>

        {/* Disposition */}
        <div className="hidden shrink-0 items-center rounded-lg border border-zinc-200 p-0.5 lg:flex">
          <button
            className={cn('icon-button !h-7 !w-7', libOpen && 'bg-zinc-100 text-zinc-900')}
            onClick={() => setLibOpen((v) => !v)}
            aria-pressed={libOpen}
            title={libOpen ? 'Masquer la bibliothèque' : 'Afficher la bibliothèque'}
            aria-label="Bibliothèque"
          >
            {libOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
          </button>
          <button
            className={cn('icon-button !h-7 !w-7', inspOpen && 'bg-zinc-100 text-zinc-900')}
            onClick={() => setInspOpen((v) => !v)}
            aria-pressed={inspOpen}
            title={inspOpen ? 'Masquer les réglages' : 'Afficher les réglages'}
            aria-label="Réglages"
          >
            {inspOpen ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
          </button>
        </div>
        <ShortcutsPopover />

        <div className="mx-1 hidden h-6 w-px bg-zinc-200 sm:block" />

        {/* Rendu */}
        {server?.output_url && !rendering && (
          <div className="flex shrink-0 items-center gap-1">
            <button className="action-button-secondary btn-sm" onClick={() => setViewer(true)} title="Regarder le dernier rendu">
              <Eye size={14} /> <span className="hidden xl:inline">Voir le rendu</span>
            </button>
            <a className="action-button-secondary btn-sm" href={montageDownloadUrl(id)} download title="Télécharger le dernier rendu">
              <Download size={14} /> <span className="hidden xl:inline">Télécharger</span>
            </a>
            <Link className="action-button-secondary btn-sm" to="/montage?view=rendus" title="Voir tous les montages rendus">
              <Clapperboard size={14} /> <span className="hidden xl:inline">Tous les rendus</span>
            </Link>
          </div>
        )}
        {rendering ? (
          <div className="flex shrink-0 items-center gap-2">
            <div className="hidden w-44 sm:block">
              <div className="flex items-center justify-between text-[10px] text-zinc-500">
                <span className="truncate" title={server.message}>{server.message || (status === 'queued' ? 'En file d’attente…' : 'Rendu…')}</span>
                <span className="ml-1 shrink-0 tabular-nums font-medium text-zinc-700">{progress}%</span>
              </div>
              <div className="mt-0.5 h-1.5 overflow-hidden rounded-full bg-zinc-100">
                <div className="h-full rounded-full bg-zinc-900 transition-all" style={{ width: `${progress || 2}%` }} />
              </div>
            </div>
            <button className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-100" onClick={stopRender}>
              <Square size={11} fill="currentColor" /> Arrêter
            </button>
          </div>
        ) : (
          <button className="action-button-primary btn-sm shrink-0" onClick={startRender} disabled={!timeline.length || starting} title="Rendre le montage (Ctrl+Entrée)">
            {starting ? <Loader2 size={14} className="animate-spin" /> : <Play size={13} fill="currentColor" />}
            <span className="hidden sm:inline">Rendre le montage</span>
            <span className="sm:hidden">Rendre</span>
          </button>
        )}
      </header>
      {status === 'error' && server?.message && (
        <div className="flex shrink-0 items-start gap-2 border-b border-rose-100 bg-rose-50 px-4 py-2 text-xs text-rose-700">
          <AlertTriangle size={13} className="mt-0.5 shrink-0" /> <span className="min-w-0 flex-1 break-words">{server.message}</span>
        </div>
      )}

      {missingItems.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-900" role="alert">
          <AlertTriangle size={13} className="shrink-0" />
          <span className="min-w-0 flex-1 break-words" title={missingItems.map((i) => i.name).join('\n')}>
            {missingItems.length} élément{missingItems.length > 1 ? 's' : ''} de la timeline introuvable{missingItems.length > 1 ? 's' : ''} sur le disque (en rouge). Remplace-les ou retire-les pour pouvoir rendre le montage.
          </span>
          <button className="action-button-secondary btn-sm" onClick={removeMissing}>
            Retirer du montage
          </button>
        </div>
      )}

      <div className="flex min-h-0 min-w-0 flex-1 flex-col lg:flex-row">
        {/* Bibliothèque */}
        {libOpen || !isLg ? (
          <>
            <div className="flex h-[45vh] min-h-0 min-w-0 shrink-0 flex-col border-b border-zinc-200 lg:h-auto lg:w-[var(--lib-w)] lg:border-b-0" style={{ '--lib-w': `${libWidth}px` }}>
              <LibraryPanel onAdd={addOne} onAddMany={addMany} notify={notify} usedPaths={usedPaths} onCollapse={isLg ? () => setLibOpen(false) : undefined} />
            </div>
            <ResizeHandle direction="x" value={libWidth} onChange={setLibW} onReset={resetLibW} label="Largeur de la bibliothèque" />
          </>
        ) : (
          <div className="flex w-10 shrink-0 flex-col items-center gap-2 border-r border-zinc-200 bg-zinc-50 py-2">
            <button className="icon-button !h-8 !w-8" onClick={() => setLibOpen(true)} title="Afficher la bibliothèque" aria-label="Afficher la bibliothèque">
              <Library size={15} />
            </button>
            <button type="button" className="text-[11px] font-medium text-zinc-400 hover:text-zinc-700 [writing-mode:vertical-rl]" onClick={() => setLibOpen(true)}>
              Bibliothèque
            </button>
          </div>
        )}

        {/* Aperçu + timeline */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <section className="flex min-h-[360px] min-w-0 flex-1 flex-col items-center justify-center overflow-hidden bg-zinc-50 px-4 py-3 lg:min-h-0">
            {timeline.length ? (
              <MontagePreview
                ref={previewRef}
                selectedIndex={selectedIndex >= 0 ? selectedIndex : undefined}
                items={timeline}
                layout={layout}
                project={project}
                onTime={setPlayhead}
                selectedOverlayId={selectedOverlayId}
                onSelectOverlay={selectOverlay}
                onOverlayChange={changeOverlay}
                showSafeZones={showSafeZones}
              />
            ) : (
              <EmptyDropZone onDropMedia={addOne} libraryOpen={libOpen || !isLg} onOpenLibrary={() => setLibOpen(true)} />
            )}
          </section>
          <ResizeHandle direction="y" sign={-1} value={timelineHeight} onChange={setTlH} onReset={resetTlH} label="Hauteur de la timeline" />
          <div className="h-[220px] min-w-0 shrink-0 lg:h-[var(--tl-h)]" style={{ '--tl-h': `${timelineHeight}px` }}>
            <Timeline
              items={timeline}
              missingPaths={missingPaths}
              layout={layout}
              time={playhead}
              project={project}
              pps={pps}
              onZoom={setPps}
              selectedId={selectedId}
              selectedTransition={selectedTransition}
              onSelect={selectInTimeline}
              onSelectTransition={(i) => {
                setSelectedTransition(i)
                setTab('transition')
              }}
              onSeek={seek}
              onMove={moveItem}
              onInsertMedia={(media, index) => insertMedia([media], index)}
              onTrim={(itemId, patch) => changeItem(itemId, patch, 'trim')}
              selectedOverlayId={selectedOverlayId}
              onSelectOverlay={selectOverlay}
            />
          </div>
        </div>

        {/* Réglages */}
        {inspOpen || !isLg ? (
          <>
            <ResizeHandle direction="x" sign={-1} value={inspWidth} onChange={setInspW} onReset={resetInspW} label="Largeur des réglages" />
            <aside className="flex min-h-0 min-w-0 shrink-0 flex-col border-t border-zinc-200 lg:w-[var(--insp-w)] lg:border-t-0" style={{ '--insp-w': `${inspWidth}px` }}>
              <div className="flex shrink-0 items-start gap-1 border-b border-zinc-100 px-2 pt-2">
                <div className="flex min-w-0 flex-1 flex-wrap gap-0.5">
                  {RIGHT_TABS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTab(t.id)}
                      className={cn('flex shrink-0 items-center gap-1 rounded-t-md px-2 py-1.5 text-[11px] font-medium', tab === t.id ? 'bg-zinc-900 text-white' : 'text-zinc-500 hover:bg-zinc-100')}
                    >
                      <t.icon size={12} /> {t.label}
                    </button>
                  ))}
                </div>
                {isLg && (
                  <button type="button" className="icon-button !h-7 !w-7 shrink-0" onClick={() => setInspOpen(false)} aria-label="Replier les réglages" title="Replier les réglages">
                    <PanelRightClose size={14} />
                  </button>
                )}
              </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {tab === 'clip' &&
              (selected ? (
                <ClipInspector
                  key={selected.id}
                  item={selected}
                  index={selectedIndex}
                  count={timeline.length}
                  playheadSource={playheadSource}
                  canSplit={Boolean(splitInfo)}
                  onChange={(patch, key) => changeItem(selected.id, patch, key)}
                  onApplyAll={applyAll}
                  onDuplicate={() => duplicateItem(selected.id)}
                  onSplit={split}
                  onRemove={() => removeItem(selected.id)}
                  onMove={(delta) => moveItem(selectedIndex, selectedIndex + delta)}
                />
              ) : (
                <p className="px-5 py-8 text-center text-xs text-zinc-400">Sélectionne un clip dans la timeline.</p>
              ))}

            {tab === 'transition' &&
              (selectedTransition != null && timeline[selectedTransition + 1] ? (
                <TransitionInspector
                  index={selectedTransition}
                  items={timeline}
                  onChange={(transition, key) => changeItem(timeline[selectedTransition].id, { transition }, key)}
                  onApplyAll={setTransitionAll}
                  onRandomAll={randomTransitions}
                />
              ) : (
                <div className="space-y-3 px-5 py-6 text-center text-xs text-zinc-400">
                  <p>Clique sur un ◆ entre deux clips de la timeline.</p>
                  {timeline.length > 1 && (
                    <div className="flex justify-center gap-1">
                      <button className="action-button-secondary btn-sm" onClick={() => setTransitionAll({ type: 'fade', duration: 0.5 })}>Fondu partout</button>
                      <button className="action-button-ghost btn-sm" onClick={randomTransitions}>Aléatoire partout</button>
                    </div>
                  )}
                </div>
              ))}

            {tab === 'texts' && (
              <>
                <Section title="Titre du montage" enabled={project.title_enabled} onToggle={(v) => updateSettings({ title_enabled: v })} defaultOpen={project.title_enabled}>
                  <input className="input" dir="auto" maxLength={120} value={project.title_text} placeholder="Titre affiché pendant tout le montage" onChange={(e) => updateSettings({ title_text: e.target.value })} />
                  {titleLines.length === 3 && titleLines[2].endsWith('…') && (
                    <p className="flex items-start gap-1.5 text-[11px] text-amber-700">
                      <AlertTriangle size={12} className="mt-0.5 shrink-0" /> Titre coupé à 3 lignes : réduis la taille ou raccourcis-le.
                    </p>
                  )}
                  <Slider label="Taille" value={project.title_font_size} min={32} max={120} onChange={(v) => updateSettings({ title_font_size: v })} format={(v) => `${v}px`} />
                  <Slider label="Distance du haut" value={project.title_position_y} min={40} max={900} step={10} onChange={(v) => updateSettings({ title_position_y: v })} format={(v) => `${v}px`} />
                  <ColorRow label="Texte" value={project.title_color} swatches={TITLE_COLORS} onChange={(v) => updateSettings({ title_color: v })} />
                  <ColorRow label="Fond" value={project.title_bg_color} swatches={TITLE_BG} alpha onChange={(v) => updateSettings({ title_bg_color: v.length === 7 ? `${v}b3` : v })} />
                  <label className="flex items-center justify-between text-xs text-zinc-600">
                    Fond transparent
                    <Switch checked={String(project.title_bg_color).slice(7) === '00'} onChange={(v) => updateSettings({ title_bg_color: `${String(project.title_bg_color).slice(0, 7)}${v ? '00' : 'b3'}` })} label="Fond transparent" />
                  </label>
                  <TextStyleControls
                    value={project.extras?.title}
                    defaults={{ bold: false, stroke: 0 }}
                    hasBox={String(project.title_bg_color).slice(7) !== '00'}
                    onChange={updateTitleStyle}
                  />
                  <TimingControls
                    start={project.extras?.title?.start}
                    end={project.extras?.title?.end}
                    onChange={updateTitleStyle}
                    previewElapsed={playhead / globalSpeed}
                    duration={finalDuration}
                  />
                </Section>
                <OverlaysSection
                  extras={project.extras}
                  onExtras={updateExtras}
                  selectedId={selectedOverlayId}
                  onSelect={setSelectedOverlayId}
                  previewElapsed={playhead / globalSpeed}
                  clipDuration={finalDuration}
                  notify={notify}
                />
                <p className="px-5 py-3 text-[11px] text-zinc-400">Les temps d’apparition comptent depuis le début du montage. Pour un texte qui suit un clip, utilise « Texte sur ce clip » dans l’onglet Clip.</p>
              </>
            )}

            {tab === 'audio' && (
              <>
                <OriginalSoundSection extras={project.extras} onExtras={updateExtras} notify={notify} />
                <MusicSection extras={project.extras} onExtras={updateExtras} clipDuration={finalDuration} notify={notify} />
                <EffectsSection extras={project.extras} onExtras={updateExtras} />
              </>
            )}

            {tab === 'format' && (
              <>
                <FormatSection extras={project.extras} onExtras={updateExtras} settings={project} onSettings={updateSettings} showSafeZones={showSafeZones} onSafeZones={setShowSafeZones} />
                <Section title="Fond des bandes" defaultOpen={project.extras.output.fit === 'bars'}>
                  <ColorRow label="Couleur" value={project.bar_color || '#000000'} swatches={['#000000', '#ffffff', '#18181b', '#e11d48']} onChange={(v) => updateSettings({ bar_color: v })} />
                  <p className="text-[11px] text-zinc-400">Utilisée pour les clips en mode « Bandes ».</p>
                </Section>
                <Section title="Cadrage de tous les clips" defaultOpen={false}>
                  <Segmented
                    label="Cadrage par clip"
                    value=""
                    onChange={(v) => applyAll({ fit: v })}
                    options={[
                      { value: 'inherit', label: 'Projet' },
                      { value: 'blur', label: 'Flou' },
                      { value: 'bars', label: 'Bandes' },
                      { value: 'crop', label: 'Remplir' },
                    ]}
                  />
                </Section>
              </>
            )}
          </div>
          </aside>
          </>
        ) : (
          <div className="flex w-10 shrink-0 flex-col items-center gap-2 border-l border-zinc-200 bg-zinc-50 py-2">
            <button className="icon-button !h-8 !w-8" onClick={() => setInspOpen(true)} title="Afficher les réglages" aria-label="Afficher les réglages">
              <SlidersHorizontal size={15} />
            </button>
            <button type="button" className="text-[11px] font-medium text-zinc-400 hover:text-zinc-700 [writing-mode:vertical-rl]" onClick={() => setInspOpen(true)}>
              Réglages
            </button>
          </div>
        )}
      </div>

      {viewer && server?.output_url && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/70 p-4" onClick={() => setViewer(false)}>
          <div className="relative flex max-h-full flex-col items-center" onClick={(e) => e.stopPropagation()}>
            <button className="absolute -right-3 -top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-white shadow" onClick={() => setViewer(false)} aria-label="Fermer">
              <X size={15} />
            </button>
            <video src={mediaUrl(server.output_url)} controls autoPlay className="max-h-[85vh] max-w-[90vw] rounded-xl bg-black" />
            <div className="mt-2 flex items-center gap-2 text-xs text-white/80">
              <Check size={13} /> {server.message} {server.duration ? `· ${formatDuration(server.duration)}` : ''}
              <a className="ml-2 underline" href={montageDownloadUrl(id)} download>Télécharger</a>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

