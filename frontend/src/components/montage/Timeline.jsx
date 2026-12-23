import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Diamond, Film, Image as ImageIcon, Magnet, Maximize2, Music2, Type, ZoomIn, ZoomOut } from 'lucide-react'
import { cn } from '../../lib/utils'
import { itemWindow, transitionLabel } from '../../lib/montage'
import ClipBlock from './timeline/ClipBlock'
import Overview from './timeline/Overview'

const MEDIA_MIME = 'application/x-montage-media'
const ITEM_MIME = 'application/x-montage-item'
export { MEDIA_MIME }

const HEADER = 92 // colonne des en-têtes de pistes (collante à gauche)
const PAD = 12 // marge avant l'instant 0
const MIN_PPS = 2
const MAX_PPS = 400
const SNAP_PX = 8
const ROW_H = 18

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const clampPps = (v) => clamp(Math.round(v * 100) / 100, MIN_PPS, MAX_PPS)
const ppsToSlider = (pps) => Math.log(pps / MIN_PPS) / Math.log(MAX_PPS / MIN_PPS)
const sliderToPps = (v) => MIN_PPS * Math.pow(MAX_PPS / MIN_PPS, v)

/** m:ss (avec dixièmes si demandé). */
function fmt(seconds, tenths = false) {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const rest = s - m * 60
  const sec = tenths ? rest.toFixed(1).padStart(4, '0') : String(Math.floor(rest + 1e-6)).padStart(2, '0')
  return `${m}:${sec}`
}

/** Pas des graduations principales (en secondes réelles) et nombre de subdivisions. */
function tickSteps(realPps) {
  const major = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => s * realPps >= 72) || 1200
  const minor = [5, 4, 2].find((d) => (major * realPps) / d >= 12) || 1
  return { major, minor }
}

/** Range les textes/emojis sur des lignes sans chevauchement. */
function packOverlays(overlays, total, globalSpeed) {
  const rows = []
  const placed = overlays
    .map((o, i) => {
      const start = (Number(o.start) || 0) * globalSpeed
      const rawEnd = o.end == null || o.end === '' ? total : Number(o.end) * globalSpeed
      return { o, i, start, end: Math.max(start + 0.1, Math.min(rawEnd, Math.max(total, start + 0.1))) }
    })
    .sort((a, b) => a.start - b.start)
  placed.forEach((p) => {
    let row = rows.findIndex((end) => end <= p.start + 1e-6)
    if (row < 0) {
      row = rows.length
      rows.push(0)
    }
    rows[row] = p.end
    p.row = row
  })
  return { placed, rows: Math.max(1, rows.length) }
}

export default function Timeline({
  items,
  missingPaths,
  layout,
  time,
  project,
  pps,
  onZoom,
  selectedId,
  selectedTransition,
  onSelect,
  onSelectTransition,
  onSeek,
  onMove,
  onInsertMedia,
  onTrim,
  onTrimEnd,
  selectedOverlayId,
  onSelectOverlay,
}) {
  const scrollRef = useRef(null)
  const interactRef = useRef(null) // { type: 'trim' | 'scrub' | 'pan', ... }
  const ppsRef = useRef(pps)
  const timeRef = useRef(time)
  const pendingZoomRef = useRef(null) // { t, screenX } : instant à garder sous le curseur
  const programmaticRef = useRef(null)
  const lastLeftRef = useRef(0)
  const userScrollAtRef = useRef(0)
  const followRef = useRef({ lastTime: time, lastAt: 0, streak: 0, suspended: false })
  const frameRef = useRef(0)

  const [view, setView] = useState({ left: 0, width: 800 })
  const [hoverT, setHoverT] = useState(null)
  const [dropIndex, setDropIndex] = useState(null)
  const [panning, setPanning] = useState(false)
  const [snapT, setSnapT] = useState(null)
  const [magnet, setMagnet] = useState(true)

  timeRef.current = time
  const globalSpeed = Math.min(2, Math.max(0.5, Number(project.speed_factor) || 1))
  const total = layout.total
  const visW = Math.max(100, view.width - HEADER) // largeur visible de la zone des pistes
  const trackW = Math.max(visW, Math.ceil(PAD + total * pps + 160))
  const overlays = project.extras?.overlays || []
  const music = project.extras?.music
  const packed = useMemo(() => packOverlays(overlays, total, globalSpeed), [overlays, total, globalSpeed])
  const textsH = packed.rows * ROW_H + 6

  /* ------------------------------------------------------------ Défilement */
  const updateView = useCallback(() => {
    cancelAnimationFrame(frameRef.current)
    frameRef.current = requestAnimationFrame(() => {
      const el = scrollRef.current
      if (el) setView((v) => (v.left === el.scrollLeft && v.width === el.clientWidth ? v : { left: el.scrollLeft, width: el.clientWidth }))
    })
  }, [])

  const markUser = useCallback(() => {
    userScrollAtRef.current = performance.now()
    followRef.current.suspended = true
  }, [])

  // Défilement décidé par la timeline (suivi, zoom) : ne compte pas comme geste de l'utilisateur.
  const setLeftProgrammatic = useCallback((x) => {
    const el = scrollRef.current
    if (!el) return
    el.scrollLeft = Math.max(0, x)
    programmaticRef.current = el.scrollLeft
    updateView()
  }, [updateView])

  // Défilement voulu par l'utilisateur (molette, vue d'ensemble, main).
  const setLeftUser = useCallback((x) => {
    const el = scrollRef.current
    if (!el) return
    markUser()
    el.scrollLeft = Math.max(0, x)
    programmaticRef.current = el.scrollLeft
    updateView()
  }, [markUser, updateView])

  const onScroll = () => {
    const el = scrollRef.current
    const left = el.scrollLeft
    if (left !== lastLeftRef.current && (programmaticRef.current == null || Math.abs(left - programmaticRef.current) > 1)) markUser()
    programmaticRef.current = null
    lastLeftRef.current = left
    updateView()
  }

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    setView({ left: el.scrollLeft, width: el.clientWidth })
    const observer = new ResizeObserver(updateView)
    observer.observe(el)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frameRef.current)
    }
  }, [updateView])

  /* ------------------------------------------------------------ Zoom */
  const zoomTo = useCallback(
    (nextRaw, clientX) => {
      const el = scrollRef.current
      const cur = ppsRef.current
      const next = clampPps(nextRaw)
      if (!el || Math.abs(next - cur) < 0.01) return
      const rect = el.getBoundingClientRect()
      const visible = el.clientWidth - HEADER
      let screenX
      if (clientX != null) screenX = clamp(clientX - rect.left - HEADER, 0, visible)
      else {
        const px = PAD + timeRef.current * cur - el.scrollLeft
        screenX = px >= 0 && px <= visible ? px : visible / 2
      }
      const p = pendingZoomRef.current
      const t = p ? p.t + (screenX - p.screenX) / cur : (el.scrollLeft + screenX - PAD) / cur
      pendingZoomRef.current = { t, screenX }
      ppsRef.current = next
      markUser()
      onZoom(next)
    },
    [onZoom, markUser]
  )
  const zoomRef = useRef(zoomTo)
  zoomRef.current = zoomTo

  useLayoutEffect(() => {
    ppsRef.current = pps
    const p = pendingZoomRef.current
    pendingZoomRef.current = null
    if (p) setLeftProgrammatic(PAD + p.t * pps - p.screenX)
    else updateView()
  }, [pps, setLeftProgrammatic, updateView])

  const fitAll = () => {
    const el = scrollRef.current
    if (!el) return
    const visible = el.clientWidth - HEADER
    const next = total > 0 ? clampPps((visible - PAD - 28) / total) : 40
    if (Math.abs(next - ppsRef.current) < 0.01) return setLeftUser(0)
    pendingZoomRef.current = { t: 0, screenX: PAD }
    ppsRef.current = next
    markUser()
    onZoom(next)
  }

  // Molette : défilement horizontal ; Ctrl/⌘ + molette (ou pincement) : zoom autour du curseur.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1
      const dx = e.deltaX * unit
      const dy = e.deltaY * unit
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const d = clamp(dy, -120, 120)
        const k = Math.abs(d) < 40 ? 0.01 : 0.0025
        zoomRef.current(ppsRef.current * Math.exp(-d * k), e.clientX)
        return
      }
      if (Math.abs(dx) > Math.abs(dy)) {
        markUser() // pavé tactile horizontal / Maj+molette déjà convertie : natif
        return
      }
      if (!dy) return
      const rect = el.getBoundingClientRect()
      const overHeaders = e.clientX - rect.left < HEADER
      if (overHeaders && !e.shiftKey && el.scrollHeight > el.clientHeight + 1) return // défilement vertical des pistes
      e.preventDefault()
      markUser()
      el.scrollLeft += dy
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [markUser])

  /* ------------------------------------------------------------ Suivi de la tête de lecture */
  useEffect(() => {
    const f = followRef.current
    const now = performance.now()
    const dt = time - f.lastTime
    const continuous = dt > 0 && dt < 0.6 && now - f.lastAt < 350
    f.streak = continuous ? f.streak + 1 : 0
    f.lastTime = time
    f.lastAt = now
    const el = scrollRef.current
    if (!el || interactRef.current) return
    const playing = f.streak >= 2
    if (!continuous) f.suspended = false
    const x = PAD + time * ppsRef.current
    const visible = el.clientWidth - HEADER
    const inView = x >= el.scrollLeft + 8 && x <= el.scrollLeft + visible - 24
    if (inView) {
      f.suspended = false
      return
    }
    if (playing) {
      // Lecture : on tourne la page, sauf si l'utilisateur regarde ailleurs.
      if (!f.suspended) setLeftProgrammatic(x - Math.min(80, visible * 0.1))
      return
    }
    // Saut ponctuel (ex. depuis l'aperçu) : on montre la tête, sauf geste récent.
    if (Math.abs(dt) > 0.01 && now - userScrollAtRef.current > 800) setLeftProgrammatic(x - visible / 3)
  }, [time, setLeftProgrammatic])

  /* ------------------------------------------------------------ Conversions */
  const xToTime = useCallback((clientX) => {
    const el = scrollRef.current
    const rect = el.getBoundingClientRect()
    return Math.max(0, (clientX - rect.left - HEADER + el.scrollLeft - PAD) / ppsRef.current)
  }, [])

  const insertionIndex = (clientX) => {
    const t = xToTime(clientX)
    for (let i = 0; i < items.length; i++) if (t < layout.starts[i] + layout.durations[i] / 2) return i
    return items.length
  }

  // Bords d'éléments + tête de lecture, pour l'aimantation.
  const snapTargets = useCallback(
    (exclude = -1, upTo = items.length) => {
      const list = [0, timeRef.current]
      for (let j = 0; j < Math.min(upTo, items.length); j++) if (j !== exclude) list.push(layout.starts[j])
      if (upTo >= items.length) list.push(total)
      return list
    },
    [items.length, layout.starts, total]
  )
  const snap = (t, targets) => {
    if (!magnet) return [t, null]
    let best = null
    for (const target of targets) {
      const d = Math.abs(target - t) * ppsRef.current
      if (d <= SNAP_PX && (best == null || d < Math.abs(best - t) * ppsRef.current)) best = target
    }
    return best == null ? [t, null] : [best, best]
  }

  /* ------------------------------------------------------------ Glisser-déposer */
  const onDragOver = (e) => {
    const types = Array.from(e.dataTransfer.types || [])
    if (!types.includes(MEDIA_MIME) && !types.includes(ITEM_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = types.includes(MEDIA_MIME) ? 'copy' : 'move'
    const index = insertionIndex(e.clientX)
    if (index !== dropIndex) setDropIndex(index)
  }
  const onDragLeave = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setDropIndex(null)
  }
  const onDrop = (e) => {
    e.preventDefault()
    const index = insertionIndex(e.clientX)
    setDropIndex(null)
    const media = e.dataTransfer.getData(MEDIA_MIME)
    if (media) {
      try {
        onInsertMedia(JSON.parse(media), index)
      } catch {
        /* glisser externe invalide */
      }
      return
    }
    const raw = e.dataTransfer.getData(ITEM_MIME)
    const from = raw === '' ? NaN : Number(raw)
    if (Number.isInteger(from)) onMove(from, index > from ? index - 1 : index)
  }

  /* ------------------------------------------------------------ Gestes à la souris */
  // Accès aux dernières valeurs depuis des callbacks stables (éléments mémoïsés).
  const live = useRef({})
  live.current = { items, layout, onSelect, snapTargets }

  const onSelectClip = useCallback((id) => live.current.onSelect(id), [])
  const onDragStartClip = useCallback((e, index) => {
    e.dataTransfer.setData(ITEM_MIME, String(index))
    e.dataTransfer.effectAllowed = 'move'
  }, [])
  // Poignées de découpe : bord gauche = début dans la source, bord droit = fin (ou durée d'une photo).
  const onTrimStart = useCallback((e, index, edge) => {
    e.stopPropagation()
    e.preventDefault()
    const { items: list, layout: lay, onSelect: select, snapTargets: targets } = live.current
    const item = list[index]
    const [start, length] = itemWindow(item)
    const visible = index < list.length - 1 ? lay.starts[index + 1] - lay.starts[index] : lay.durations[index]
    interactRef.current = {
      type: 'trim',
      id: item.id,
      edge,
      x: e.clientX,
      start,
      end: start + length,
      speed: Number(item.speed) || 1,
      item,
      edgeT: edge === 'start' ? lay.starts[index] : lay.starts[index] + visible,
      targets: targets(edge === 'start' ? index : -1, index + 1),
    }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setHoverT(null)
    select(item.id)
  }, [])

  const moveTrim = (e, d) => {
    const p = ppsRef.current
    let dxT = (e.clientX - d.x) / p
    const [snapped, hit] = snap(d.edgeT + dxT, d.targets)
    dxT = snapped - d.edgeT
    setSnapT(hit)
    const delta = dxT * (d.item.kind === 'image' ? 1 : d.speed)
    const sourceMax = Number(d.item.source_duration) || Infinity
    if (d.item.kind === 'image') {
      if (d.edge === 'end') onTrim(d.id, { duration: Number(Math.min(60, Math.max(0.5, d.end + delta)).toFixed(2)) })
      return
    }
    if (d.edge === 'start') onTrim(d.id, { in: Number(Math.min(d.end - 0.2, Math.max(0, d.start + delta)).toFixed(2)) })
    else onTrim(d.id, { out: Number(Math.max(d.start + 0.2, Math.min(sourceMax, d.end + delta)).toFixed(2)) })
  }

  const scrubTo = (clientX) => {
    const [t, hit] = snap(clamp(xToTime(clientX), 0, total), [0, total, ...layout.starts])
    setSnapT(hit)
    onSeek(t)
  }
  const startScrub = (e) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    interactRef.current = { type: 'scrub' }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    scrubTo(e.clientX)
  }

  const onPointerDown = (e) => {
    const el = scrollRef.current
    const middle = e.button === 1
    if (!middle) {
      if (e.button !== 0) return
      // Glisser sur le vide d'une piste = déplacer la vue (un simple clic place la tête de lecture).
      if (!e.target.closest?.('[data-lane]') || e.target.closest('[data-clip],[data-handle],[data-playhead],button')) return
    }
    e.preventDefault()
    interactRef.current = { type: 'pan', x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false, seek: !middle }
    el.setPointerCapture?.(e.pointerId)
    setHoverT(null)
  }

  const onPointerMove = (e) => {
    const d = interactRef.current
    if (!d) {
      const el = scrollRef.current
      const rect = el.getBoundingClientRect()
      const inTracks = e.clientX - rect.left > HEADER
      setHoverT(inTracks ? xToTime(e.clientX) : null)
      return
    }
    if (d.type === 'trim') moveTrim(e, d)
    else if (d.type === 'scrub') scrubTo(e.clientX)
    else if (d.type === 'pan') {
      const dx = e.clientX - d.x
      const dy = e.clientY - d.y
      if (!d.moved && Math.hypot(dx, dy) < 4) return
      if (!d.moved) {
        d.moved = true
        setPanning(true)
      }
      const el = scrollRef.current
      setLeftUser(d.left - dx)
      el.scrollTop = d.top - dy
    }
  }

  const endInteraction = (e) => {
    const d = interactRef.current
    interactRef.current = null
    setSnapT(null)
    setPanning(false)
    if (!d) return
    if (d.type === 'trim') onTrimEnd?.()
    if (d.type === 'pan' && !d.moved && d.seek && e?.type === 'pointerup') onSeek(clamp(xToTime(e.clientX), 0, total))
  }

  /* ------------------------------------------------------------ Graduations visibles */
  const realPps = pps * globalSpeed
  const { major, minor } = tickSteps(realPps)
  const t0 = Math.max(0, (view.left - PAD) / pps / globalSpeed)
  const t1 = (view.left + visW - PAD) / pps / globalSpeed
  const ticks = []
  for (let k = Math.floor(t0 / major); k * major <= t1 + major; k++) {
    if (k < 0) continue
    ticks.push({ k, real: k * major, x: PAD + k * major * globalSpeed * pps })
  }
  const minorPx = (major * realPps) / minor

  const xOf = (t) => PAD + t * pps
  const playX = xOf(time)
  const marginPx = visW
  const scrubbing = interactRef.current?.type === 'scrub'

  return (
    <div className="flex h-full min-h-0 flex-col border-t border-zinc-200 bg-white">
      {/* Barre d'outils */}
      <div className="flex items-center gap-2 border-b border-zinc-100 px-3 py-1 text-[11px] text-zinc-500">
        <span className="shrink-0 cursor-help font-medium text-zinc-700" title="Molette : défiler · Ctrl + molette : zoom · glisser le vide ou clic molette : déplacer la vue · clic sur la règle : placer la tête de lecture">Timeline</span>
        <span className="shrink-0 whitespace-nowrap">
          {items.length} élément{items.length > 1 ? 's' : ''} · {fmt(total / globalSpeed, true)}
        </span>
        <span className="hidden min-w-0 truncate text-zinc-400 2xl:inline">Molette : défiler · Ctrl + molette : zoom · glisser le vide ou clic molette : déplacer la vue</span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            className={cn('icon-button !h-6 !w-6', magnet && '!bg-sky-50 !text-sky-600')}
            onClick={() => setMagnet((m) => !m)}
            aria-pressed={magnet}
            aria-label="Magnétisme"
            title={magnet ? 'Magnétisme activé (coupes et tête de lecture aimantées)' : 'Magnétisme désactivé'}
          >
            <Magnet size={12} />
          </button>
          <button type="button" className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900" onClick={fitAll} title="Ajuster le zoom pour voir tout le montage">
            <Maximize2 size={11} /> Ajuster
          </button>
          <button type="button" className="icon-button !h-6 !w-6" onClick={() => zoomTo(pps / 1.4)} disabled={pps <= MIN_PPS} aria-label="Dézoomer" title="Dézoomer">
            <ZoomOut size={12} />
          </button>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(ppsToSlider(clamp(pps, MIN_PPS, MAX_PPS)) * 1000)}
            onChange={(e) => zoomTo(sliderToPps(Number(e.target.value) / 1000))}
            className="h-1 w-24 cursor-pointer accent-sky-500"
            aria-label="Zoom de la timeline"
            title="Zoom"
          />
          <button type="button" className="icon-button !h-6 !w-6" onClick={() => zoomTo(pps * 1.4)} disabled={pps >= MAX_PPS} aria-label="Zoomer" title="Zoomer">
            <ZoomIn size={12} />
          </button>
          <span className="w-11 whitespace-nowrap text-right tabular-nums text-zinc-600" title={`${Math.round(pps)} pixels par seconde`}>
            {Math.round((pps / 40) * 100)} %
          </span>
        </div>
      </div>

      {/* Pistes */}
      <div
        ref={scrollRef}
        className={cn(
          'relative min-h-0 flex-1 select-none overflow-auto overscroll-contain [scrollbar-color:#a1a1aa_#f4f4f5] [scrollbar-width:thin]',
          panning && 'cursor-grabbing'
        )}
        onScroll={onScroll}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
        onPointerDown={onPointerDown}
        onMouseDown={(e) => e.button === 1 && e.preventDefault()}
        onPointerMove={onPointerMove}
        onPointerUp={endInteraction}
        onPointerCancel={endInteraction}
        onPointerLeave={() => setHoverT(null)}
      >
        <div className="relative min-h-full" style={{ width: HEADER + trackW }}>
          {/* Règle (collante en haut) */}
          <div className="sticky top-0 z-[35] flex h-6 border-b border-zinc-200 bg-white">
            <div className="sticky left-0 z-10 flex shrink-0 items-center border-r border-zinc-200 bg-zinc-50 px-2 text-[11px] font-semibold tabular-nums text-rose-600" style={{ width: HEADER }} title="Position de la tête de lecture">
              {fmt(time / globalSpeed, true)}
            </div>
            <div data-ruler className="relative h-full shrink-0 cursor-pointer" style={{ width: trackW }} onPointerDown={startScrub}>
              {minorPx >= 10 &&
                ticks.map(({ k, x }) =>
                  Array.from({ length: minor - 1 }, (_, m) => <div key={`${k}-${m}`} className="absolute bottom-0 h-1.5 border-l border-zinc-200" style={{ left: x + (m + 1) * minorPx }} />)
                )}
              {ticks.map(({ k, real, x }) => (
                <div
                  key={k}
                  className={cn('absolute bottom-0 top-0 border-l pl-1 pt-0.5 text-[10px] leading-none tabular-nums', k % 2 ? 'border-zinc-200 text-zinc-400' : 'border-zinc-300 text-zinc-600')}
                  style={{ left: x }}
                >
                  {fmt(real, major < 1)}
                </div>
              ))}
              {hoverT != null && !panning && (
                <div className="pointer-events-none absolute top-0.5 z-10 -translate-x-1/2 rounded bg-zinc-900 px-1 py-px text-[10px] tabular-nums text-white shadow" style={{ left: xOf(hoverT) }}>
                  {fmt(hoverT / globalSpeed, true)}
                </div>
              )}
              {/* Poignée de la tête de lecture */}
              <div
                data-playhead
                className="absolute bottom-0 top-0 z-20 w-4 -translate-x-1/2 cursor-ew-resize"
                style={{ left: playX }}
                onPointerDown={startScrub}
                title="Glisser pour parcourir le montage"
              >
                <div className="absolute left-1/2 top-0 h-[18px] w-3 -translate-x-1/2 rounded-t-[3px] bg-rose-500 shadow [clip-path:polygon(0_0,100%_0,100%_65%,50%_100%,0_65%)]" />
              </div>
            </div>
          </div>

          {/* Piste vidéo */}
          <div className="flex">
            <LaneHeader icon={Film} label="Vidéo" height={60} />
            <div
              data-lane
              className={cn('relative shrink-0 cursor-grab bg-zinc-50', panning && 'cursor-grabbing', dropIndex != null && 'bg-sky-50')}
              style={{ width: trackW, height: 60 }}
            >
              {!items.length && (
                <div
                  className={cn('pointer-events-none absolute inset-y-1.5 flex items-center justify-center rounded-lg border-2 border-dashed text-xs', dropIndex != null ? 'border-sky-400 text-sky-600' : 'border-zinc-200 text-zinc-400')}
                  style={{ left: PAD, width: visW - PAD * 2 }}
                >
                  Glisse ici des vidéos, stories ou photos (ou clique + dans la bibliothèque)
                </div>
              )}
              {items.map((item, i) => {
                const left = xOf(layout.starts[i])
                const visible = i < items.length - 1 ? layout.starts[i + 1] - layout.starts[i] : layout.durations[i]
                const width = visible * pps
                const inView = left + width >= view.left - marginPx && left <= view.left + visW + marginPx
                return (
                  <ClipBlock
                    key={item.id}
                    item={item}
                    missing={missingPaths?.has(item.path)}
                    index={i}
                    left={left}
                    width={width}
                    duration={layout.durations[i]}
                    selected={item.id === selectedId}
                    inView={inView}
                    onSelectClip={onSelectClip}
                    onTrimStart={onTrimStart}
                    onDragStartClip={onDragStartClip}
                  />
                )
              })}
              {/* Chevauchement des transitions */}
              {layout.overlaps.map((o, i) =>
                o > 0 ? <div key={`o-${i}`} className="pointer-events-none absolute bottom-1 z-[4] h-1 rounded-sm bg-violet-400/90" style={{ left: xOf(layout.starts[i + 1]), width: o * pps }} /> : null
              )}
              {items.slice(0, -1).map((item, i) => {
                const active = item.transition?.type && item.transition.type !== 'cut'
                return (
                  <button
                    key={`t-${item.id}`}
                    type="button"
                    className={cn(
                      'absolute top-1/2 z-[5] flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-md border shadow-sm transition',
                      selectedTransition === i ? 'border-sky-500 bg-sky-500 text-white ring-2 ring-sky-300' : active ? 'border-violet-500 bg-violet-500 text-white' : 'border-zinc-300 bg-white text-zinc-500 hover:border-zinc-900'
                    )}
                    style={{ left: xOf(layout.starts[i + 1]) }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      onSelectTransition(i)
                    }}
                    title={`Transition : ${transitionLabel(item.transition?.type)}${active ? ` (${Number(item.transition.duration).toFixed(1)} s)` : ''}`}
                    aria-label="Transition"
                  >
                    <Diamond size={11} fill={active ? 'currentColor' : 'none'} />
                  </button>
                )
              })}
              {dropIndex != null && (
                <div className="pointer-events-none absolute inset-y-0 z-[6] w-0.5 -translate-x-1/2 bg-sky-500 shadow-[0_0_0_2px_rgba(14,165,233,0.25)]" style={{ left: xOf(dropIndex < items.length ? layout.starts[dropIndex] : total) }}>
                  <span className="absolute -top-0 left-1 whitespace-nowrap rounded bg-sky-500 px-1 text-[9px] font-medium text-white">Insérer ici</span>
                </div>
              )}
            </div>
          </div>

          {/* Textes, emojis, images */}
          <div className="flex border-t border-zinc-100">
            <LaneHeader icon={Type} label="Textes" height={textsH} />
            <div data-lane className={cn('relative shrink-0 cursor-grab bg-white', panning && 'cursor-grabbing')} style={{ width: trackW, height: textsH }}>
              {!overlays.length && <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 text-[10px] text-zinc-300" style={{ left: PAD + 4 }}>Aucun texte</span>}
              {packed.placed.map(({ o, start, end, row }) => (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => onSelectOverlay(o.id)}
                  className={cn(
                    'absolute flex items-center gap-1 overflow-hidden rounded px-1 text-[10px] leading-none',
                    o.id === selectedOverlayId ? 'z-[2] bg-sky-500 text-white ring-1 ring-sky-300' : 'z-[1] bg-violet-100 text-violet-800 ring-1 ring-inset ring-violet-200 hover:bg-violet-200'
                  )}
                  style={{ left: xOf(start), width: Math.max(18, (end - start) * pps - 1), top: 3 + row * ROW_H, height: ROW_H - 3 }}
                  title={o.type === 'text' ? o.text : o.emoji || o.name}
                >
                  {o.type === 'text' ? <Type size={9} className="shrink-0" /> : o.type === 'emoji' ? <span>{o.emoji}</span> : <ImageIcon size={9} className="shrink-0" />}
                  <span className="truncate" dir="auto">
                    {o.type === 'text' ? o.text : o.name || ''}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Musique */}
          <div className="flex border-t border-zinc-100">
            <LaneHeader icon={Music2} label="Musique" height={26} />
            <div data-lane className={cn('relative shrink-0 cursor-grab bg-zinc-50', panning && 'cursor-grabbing')} style={{ width: trackW, height: 26 }}>
              {music?.enabled && music?.path ? (
                <div
                  className="pointer-events-none absolute inset-y-1 flex items-center gap-1 overflow-hidden rounded bg-emerald-100 px-1.5 text-[10px] text-emerald-800 ring-1 ring-inset ring-emerald-200"
                  style={{
                    left: PAD,
                    width: Math.max(40, total * pps),
                    backgroundImage: 'repeating-linear-gradient(90deg, rgba(16,185,129,0.22) 0 2px, transparent 2px 5px)',
                  }}
                >
                  <Music2 size={10} className="shrink-0" /> <span className="truncate">{music.name}</span>
                </div>
              ) : (
                <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 text-[10px] text-zinc-300" style={{ left: PAD + 4 }}>
                  Aucune musique
                </span>
              )}
            </div>
          </div>

          {/* Repère fantôme au survol */}
          {hoverT != null && !panning && <div className="pointer-events-none absolute bottom-0 top-0 z-[7] border-l border-dashed border-zinc-400/80" style={{ left: HEADER + xOf(hoverT) }} />}
          {/* Aimantation */}
          {snapT != null && <div className="pointer-events-none absolute bottom-0 top-0 z-[7] w-px bg-amber-400" style={{ left: HEADER + xOf(snapT) }} />}
          {/* Tête de lecture (ligne + zone de saisie) */}
          <div className="pointer-events-none absolute bottom-0 top-0 z-[8] w-px bg-rose-500" style={{ left: HEADER + playX }} />
          <div
            data-playhead
            className={cn('absolute bottom-0 top-0 z-[9] w-[7px] -translate-x-1/2 cursor-ew-resize', scrubbing && 'bg-rose-500/10')}
            style={{ left: HEADER + playX + 0.5 }}
            onPointerDown={startScrub}
            title="Glisser pour parcourir le montage"
          />
        </div>
      </div>

      {/* Vue d'ensemble / barre de défilement */}
      <div className="flex items-center gap-2 border-t border-zinc-100 px-2 py-1">
        <span className="shrink-0 whitespace-nowrap text-[10px] text-zinc-400" style={{ width: HEADER - 16 }} title="Vue d'ensemble du montage">
          Aperçu
        </span>
        <Overview
          items={items}
          layout={layout}
          pps={pps}
          pad={PAD}
          trackWidth={trackW}
          viewLeft={view.left}
          viewWidth={visW}
          time={time}
          selectedId={selectedId}
          onScrollTo={setLeftUser}
        />
      </div>
    </div>
  )
}

function LaneHeader({ icon: Icon, label, height }) {
  return (
    <div className="sticky left-0 z-[30] flex shrink-0 items-center gap-1.5 border-r border-zinc-200 bg-zinc-50 px-2.5 text-[11px] font-medium text-zinc-600" style={{ width: HEADER, height }}>
      <Icon size={13} className="shrink-0 text-zinc-400" />
      {label}
    </div>
  )
}
