import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { Play } from 'lucide-react'
import { mediaUrl } from '../../api/media'
import { OverlayItem, ProgressBar, TitleOverlay, hexToRgba } from '../clips/ClipPreview'
import { outputSize } from '../editor/EditorTools'
import { retryAudio } from '../../lib/audioRetry'
import { REVERSE_MAX_SECONDS, filterCss, indexAt, itemDuration, itemWindow, movingDuration, sourceTime } from '../../lib/montage'
import { APPROX_TRANSITIONS, transitionStyles } from './preview/transitions'
import { FPS, loadPrefs, savePrefs } from './preview/timecode'
import Transport, { RATES } from './preview/Transport'

/*
 * Aperçu du montage à l'échelle du rendu. Une horloge unique (requestAnimationFrame)
 * fait avancer le temps du montage ; chaque média est calé dessus. Les transitions,
 * filtres et réglages sont imités en CSS : le fichier rendu (ffmpeg) peut légèrement différer.
 */

const SAFE_TOP = 220
const SAFE_BOTTOM = 450
const SAFE_RIGHT = 140

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/**
 * Vidéo calée sur le temps local du segment.
 * - En lecture : petite dérive corrigée en modulant playbackRate, grosse dérive par une
 *   recherche anticipée (latence mesurée) ; jamais de nouvelle recherche tant que la
 *   précédente n'a pas abouti (évite les « tempêtes » de seek sur réseau lent).
 * - À l'arrêt / à l'envers : recherches successives, la dernière demandée l'emporte.
 */
function SyncedVideo({ item, local, playing, rate, muted, gain = 1, className, style, background = false, onSize }) {
  const ref = useRef(null)
  const seek = useRef({ last: 0, startedAt: 0, latency: 0.15, pending: null })
  const moving = movingDuration(item)
  const desired = sourceTime(item, Math.min(local, moving))
  const frozen = local >= moving - 0.02
  const backwards = item.reverse || (item.boomerang && local * Number(item.speed || 1) > Math.min(itemWindow(item)[1], REVERSE_MAX_SECONDS))

  useEffect(() => {
    const video = ref.current
    if (!video || video.readyState < 1) return
    const s = seek.current
    const r = clamp(rate, 0.0625, 16)
    const seekTo = (t) => {
      s.pending = null
      s.startedAt = performance.now()
      s.last = s.startedAt
      video.currentTime = t
    }
    if (playing && !frozen && !backwards) {
      if (!video.seeking) {
        const drift = desired - video.currentTime
        if (Math.abs(drift) > 0.5) {
          // On vise un peu en avant : le temps que la recherche aboutisse, l'horloge aura avancé.
          seekTo(Math.min(desired + s.latency * r, sourceTime(item, moving)))
        } else {
          const nudge = Math.abs(drift) > 0.04 ? clamp(drift * 0.8, -0.15, 0.15) : 0
          const target = clamp(r * (1 + nudge), 0.0625, 16)
          if (Math.abs(video.playbackRate - target) > 1e-3) video.playbackRate = target
        }
      }
      if (video.paused) video.play().catch(() => {})
    } else {
      if (!video.paused) video.pause()
      const diff = Math.abs(video.currentTime - desired)
      if (video.seeking) s.pending = desired
      else if (diff > 0.02 && (!playing || performance.now() - s.last > 60)) seekTo(desired)
    }
  })

  // Volume : gain (fondus, fondu enchaîné) × volume du clip, plafonné à 1 (limite du navigateur).
  useEffect(() => {
    const video = ref.current
    if (!video) return
    const silent = background || muted || item.muted || item.boomerang || gain <= 0.001
    if (video.muted !== silent) video.muted = silent
    const volume = clamp(Number(item.volume ?? 1) * gain, 0, 1)
    if (Math.abs(video.volume - volume) > 0.005) video.volume = volume
  })

  return (
    <video
      ref={ref}
      src={mediaUrl(item.url)}
      playsInline
      preload="auto"
      muted={background || muted}
      className={className}
      style={style}
      aria-hidden={background}
      onLoadedMetadata={(e) => {
        e.currentTarget.currentTime = desired
        if (!background && e.currentTarget.videoWidth) onSize?.(item.path, [e.currentTarget.videoWidth, e.currentTarget.videoHeight])
      }}
      onSeeked={(e) => {
        const s = seek.current
        const video = e.currentTarget
        const took = (performance.now() - s.startedAt) / 1000
        if (took > 0 && took < 2) s.latency = clamp(s.latency * 0.6 + took * 0.4, 0.05, 0.6)
        if (s.pending != null && Math.abs(video.currentTime - s.pending) > 0.02) {
          const target = s.pending
          s.pending = null
          s.startedAt = performance.now()
          video.currentTime = target
        }
      }}
    />
  )
}

/** Un élément de la timeline, cadré dans le format de sortie. */
function Layer({ item, local, playing, globalSpeed, previewRate = 1, muted, volume = 1, gain = 1, frameW, frameH, scale, projectFit, barColor, natural, onSize, style, hidden }) {
  const fit = item.fit && item.fit !== 'inherit' ? item.fit : projectFit === 'original' ? 'blur' : projectFit
  const rotate = ((Number(item.rotate) || 0) % 360 + 360) % 360
  const quarter = rotate === 90 || rotate === 270
  const [nw, nh] = natural || [frameW, frameH]
  const vw = quarter ? nh : nw
  const vh = quarter ? nw : nh
  const s = fit === 'crop' ? Math.max(frameW / vw, frameH / vh) : Math.min(frameW / vw, frameH / vh)
  const boxW = vw * s
  const boxH = vh * s
  const rate = Number(item.speed || 1) * globalSpeed * previewRate
  const total = itemDuration(item)
  const moving = movingDuration(item)

  const zoom = Math.max(1, Number(item.crop_zoom) || 1)
  const kb = item.ken_burns
  const kbAmount = Number(item.ken_burns_amount) || 0.12
  const progress = Math.min(1, Math.max(0, local / Math.max(0.1, moving)))
  const kbScale = kb === 'in' ? 1 + kbAmount * progress : kb === 'out' ? 1 + kbAmount * (1 - progress) : 1

  let fade = 1
  if (Number(item.fade_in) > 0) fade = Math.min(fade, local / Number(item.fade_in))
  if (Number(item.fade_out) > 0) fade = Math.min(fade, (total - local) / Number(item.fade_out))
  fade = Math.max(0, Math.min(1, fade))

  // Fondus audio du clip (afade côté rendu), combinés au fondu enchaîné et au volume de l'aperçu.
  let audioGain = gain * volume
  if (Number(item.audio_fade_in) > 0) audioGain *= clamp(local / Number(item.audio_fade_in), 0, 1)
  if (Number(item.audio_fade_out) > 0) audioGain *= clamp((total - local) / Number(item.audio_fade_out), 0, 1)

  const flips = `${item.flip_h ? 'scaleX(-1) ' : ''}${item.flip_v ? 'scaleY(-1)' : ''}`
  const mediaStyle = {
    position: 'absolute',
    left: '50%',
    top: '50%',
    width: quarter ? boxH : boxW,
    height: quarter ? boxW : boxH,
    transform: `translate(-50%, -50%) rotate(${rotate}deg) ${flips}`,
    objectFit: 'fill',
    maxWidth: 'none',
  }
  const media = (background) =>
    item.kind === 'image' ? (
      <img
        src={mediaUrl(item.url)}
        alt=""
        draggable={false}
        style={background ? undefined : mediaStyle}
        className={background ? 'absolute inset-0 h-full w-full object-cover' : undefined}
        onLoad={(e) => !background && onSize?.(item.path, [e.currentTarget.naturalWidth, e.currentTarget.naturalHeight])}
      />
    ) : (
      <SyncedVideo
        item={item}
        local={local}
        playing={playing && !hidden}
        rate={rate}
        muted={muted || hidden}
        gain={audioGain}
        background={background}
        onSize={onSize}
        className={background ? 'absolute inset-0 h-full w-full object-cover' : undefined}
        style={background ? undefined : mediaStyle}
      />
    )

  const text = item.text || {}
  const textContent = String(text.content || '').trim()
  const textSize = Number(text.size || 72) * scale
  const textBg = String(text.bg_color || '#00000000')
  const noBox = textBg.length === 9 && textBg.toLowerCase().endsWith('00')
  const look = filterCss(item, scale)
  const vignette = Number(item.adjust?.vignette) || 0

  return (
    <div className="absolute inset-0 overflow-hidden" style={{ background: fit === 'bars' ? barColor : '#000', visibility: hidden ? 'hidden' : undefined, ...style }}>
      <div className="absolute inset-0" style={{ transform: kbScale !== 1 ? `scale(${kbScale})` : undefined, filter: look || undefined, opacity: fade }}>
        {fit === 'blur' && (
          <div className="absolute inset-0 overflow-hidden" style={{ filter: `blur(${Math.max(2, 28 * scale * 1.4)}px)`, transform: 'scale(1.1)' }}>
            {media(true)}
          </div>
        )}
        <div className="absolute overflow-hidden" style={{ left: (frameW - boxW) / 2, top: (frameH - boxH) / 2, width: boxW, height: boxH }}>
          <div className="absolute inset-0" style={{ transform: zoom > 1.001 ? `scale(${zoom})` : undefined, transformOrigin: `${(Number(item.crop_x ?? 0.5) * 100).toFixed(1)}% ${(Number(item.crop_y ?? 0.5) * 100).toFixed(1)}%` }}>
            {media(false)}
          </div>
        </div>
        {vignette > 0 && <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(ellipse at center, transparent ${70 - vignette * 40}%, rgba(0,0,0,${0.35 + vignette * 0.55}) 100%)` }} />}
      </div>
      {textContent && (
        <div
          className="pointer-events-none absolute inset-x-0 flex justify-center px-2"
          style={text.position === 'top' ? { top: frameH * 0.12 } : text.position === 'center' ? { top: '50%', transform: 'translateY(-50%)' } : { bottom: frameH * 0.18 }}
        >
          <span
            dir="auto"
            className="whitespace-pre-wrap text-center"
            style={{
              fontFamily: 'Arial, "DejaVu Sans", sans-serif',
              fontWeight: 700,
              fontSize: textSize,
              lineHeight: 1.15,
              color: hexToRgba(text.color, '#ffffff'),
              background: noBox ? 'transparent' : hexToRgba(textBg, '#000000b3'),
              padding: noBox ? 0 : Math.max(8, Number(text.size || 72) / 4) * scale,
              textShadow: noBox ? '0 0 3px #000, 0 0 3px #000' : 'none',
            }}
          >
            {textContent}
          </span>
        </div>
      )}
    </div>
  )
}

/** Ce que l'aperçu n'imite qu'approximativement pour ce clip (visible au rendu). */
function approximations(item, transitionType) {
  if (!item) return []
  const a = item.adjust || {}
  const out = []
  if (item.reverse) out.push('lecture inversée (sans son)')
  if (item.boomerang) out.push('boomerang')
  if (Number(a.grain) > 0) out.push('grain')
  if (Number(a.sharpen) > 0) out.push('netteté')
  if (a.gamma != null && Math.abs(Number(a.gamma) - 1) > 1e-3) out.push('gamma')
  if (Number(item.volume) > 1) out.push('volume > 100 %')
  if (transitionType && APPROX_TRANSITIONS.has(transitionType)) out.push('transition')
  return out
}

const LOOP_CYCLE = { off: 'all', all: 'clip', clip: 'off' }

const MontagePreview = forwardRef(function MontagePreview(
  { items, layout, project, onTime, selectedOverlayId, onSelectOverlay, onOverlayChange, showSafeZones, maxHeight = 680, selectedIndex, onPlayingChange },
  ref
) {
  const rootRef = useRef(null)
  const frameRef = useRef(null)
  const musicRef = useRef(null)
  const dragRef = useRef(null)
  const clock = useRef({ time: 0, playing: false, last: 0, notified: 0 })
  const [frameEl, setFrameEl] = useState(null)
  const [prefs] = useState(loadPrefs)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(Boolean(prefs.muted))
  const [volume, setVolume] = useState(Number.isFinite(prefs.volume) ? clamp(prefs.volume, 0, 1) : 1)
  const [rate, setRate] = useState(1)
  const [loop, setLoop] = useState(['off', 'all', 'clip'].includes(prefs.loop) ? prefs.loop : 'off')
  const [loopClip, setLoopClip] = useState(0)
  const [zoom, setZoom] = useState([0.5, 1].includes(prefs.zoom) ? prefs.zoom : 'fit')
  const [showInfo, setShowInfo] = useState(prefs.showInfo ?? true)
  const [fullscreen, setFullscreen] = useState(false)
  const [frameHeight, setFrameHeight] = useState(maxHeight)
  const [sizes, setSizes] = useState({})

  useEffect(() => savePrefs({ muted, volume, loop, zoom, showInfo }), [muted, volume, loop, zoom, showInfo])

  const extras = project.extras
  const firstSize = items.length ? sizes[items[0].path] : null
  const [outW, outH] = outputSize(extras, firstSize)
  const scale = frameHeight / outH
  const frameW = outW * scale
  const frameH = outH * scale
  const globalSpeed = Math.min(2, Math.max(0.5, Number(project.speed_factor) || 1))
  const total = layout.total
  const finalTotal = total / globalSpeed
  const elapsed = time / globalSpeed

  // Plage de boucle (temps de la timeline) : tout le montage, ou le clip sélectionné.
  const loopIndex = selectedIndex != null && selectedIndex >= 0 ? selectedIndex : loopClip
  const loopRange =
    loop === 'all' && total > 0
      ? [0, total]
      : loop === 'clip' && items[loopIndex]
        ? [layout.starts[loopIndex], layout.starts[loopIndex] + layout.durations[loopIndex]]
        : null
  const live = useRef({})
  live.current = { loopRange, rate }

  const setFrameNode = useCallback((node) => {
    frameRef.current = node
    setFrameEl(node)
  }, [])
  useLayoutEffect(() => {
    if (!frameEl) return undefined
    const observer = new ResizeObserver(([entry]) => setFrameHeight(entry.contentRect.height))
    observer.observe(frameEl)
    return () => observer.disconnect()
  }, [frameEl])

  const setClock = useCallback(
    (t, notify = true) => {
      const value = Math.max(0, Math.min(t, total))
      clock.current.time = value
      setTime(value)
      if (notify) onTime?.(value)
    },
    [total, onTime]
  )

  const play = useCallback(() => {
    if (!items.length) return
    const range = live.current.loopRange
    const t = clock.current.time
    if (range && (t < range[0] - 1e-3 || t >= range[1] - 0.05)) setClock(range[0])
    else if (t >= total - 0.05) setClock(0)
    clock.current.playing = true
    clock.current.last = performance.now()
    setPlaying(true)
  }, [items.length, total, setClock])
  const pause = useCallback(() => {
    clock.current.playing = false
    setPlaying(false)
    onTime?.(clock.current.time)
  }, [onTime])
  const toggle = useCallback(() => (clock.current.playing ? pause() : play()), [play, pause])

  useImperativeHandle(ref, () => ({ seek: (t) => setClock(t), play, pause, toggle, time: () => clock.current.time }), [setClock, play, pause, toggle])

  useEffect(() => {
    onPlayingChange?.(playing)
  }, [playing, onPlayingChange])

  // Horloge du montage.
  useEffect(() => {
    if (!playing) return undefined
    let frame
    const tick = (now) => {
      const c = clock.current
      if (!c.playing) return
      const dt = Math.min(0.25, (now - c.last) / 1000)
      c.last = now
      c.time = Math.min(total, c.time + dt * globalSpeed * live.current.rate)
      const range = live.current.loopRange
      if (range && c.time >= range[1] - 1e-3) {
        c.time = range[0]
        c.notified = now
        setTime(c.time)
        onTime?.(c.time)
        frame = requestAnimationFrame(tick)
        return
      }
      setTime(c.time)
      if (now - c.notified > 80) {
        c.notified = now
        onTime?.(c.time)
      }
      if (c.time >= total) {
        pause()
        return
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, total, globalSpeed, onTime, pause])

  // Timeline raccourcie : la tête de lecture reste dans les bornes.
  useEffect(() => {
    if (clock.current.time > total) setClock(total)
  }, [total, setClock])

  // Musique de fond.
  const music = extras.music
  const musicSrc = music?.enabled && music?.url ? mediaUrl(music.url) : null
  useEffect(() => {
    const audio = musicRef.current
    if (!audio) return
    const v = clamp(Number(music?.volume ?? 0.25) * volume, 0, 1)
    if (Math.abs(audio.volume - v) > 0.005) audio.volume = v
    audio.muted = muted
    if (Math.abs(audio.playbackRate - rate) > 1e-3) audio.playbackRate = rate
    if (playing) {
      let target = Number(music?.start || 0) + elapsed
      if (audio.duration > 0 && Number.isFinite(audio.duration)) target %= audio.duration
      if (!audio.seeking && Math.abs(audio.currentTime - target) > 0.4) audio.currentTime = target
      if (audio.paused) audio.play().catch(() => {})
    } else if (!audio.paused) {
      audio.pause()
    }
  })

  const onSize = useCallback((path, size) => setSizes((s) => (s[path]?.[0] === size[0] && s[path]?.[1] === size[1] ? s : { ...s, [path]: size })), [])

  const index = items.length ? indexAt(layout, time) : -1
  const current = items[index]
  const overlap = index > 0 ? layout.overlaps[index - 1] : 0
  const inTransition = index > 0 && overlap > 0 && time < layout.starts[index] + overlap
  const progress = inTransition ? (time - layout.starts[index]) / overlap : 1
  const transitionType = inTransition ? items[index - 1].transition?.type : null
  const trans = inTransition ? transitionStyles(transitionType, progress) : null

  /* ---------------------------------------------------------------- Transport */
  const seekTo = useCallback((t) => setClock(t), [setClock])
  const step = useCallback(
    (frames) => {
      if (!items.length) return
      if (clock.current.playing) pause()
      // Pas d'une image de la vidéo finale (30 i/s), calé sur la grille des images.
      const frame = Math.round((clock.current.time / globalSpeed) * FPS) + frames
      setClock((frame / FPS) * globalSpeed)
    },
    [items.length, globalSpeed, pause, setClock]
  )
  const jump = useCallback(
    (delta) => {
      if (!items.length) return
      const t = clock.current.time
      const i = indexAt(layout, t)
      const target = Math.max(0, Math.min(items.length - 1, i + delta))
      setClock(delta < 0 && t - layout.starts[i] > 0.5 ? layout.starts[i] : layout.starts[target])
    },
    [items.length, layout, setClock]
  )
  const cycleLoop = () => {
    const next = LOOP_CYCLE[loop]
    if (next === 'clip' && (selectedIndex == null || selectedIndex < 0)) setLoopClip(Math.max(0, index))
    setLoop(next)
  }
  const toggleFullscreen = useCallback(() => {
    const el = rootRef.current
    if (!el) return
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
    else el.requestFullscreen?.().catch(() => {})
  }, [])
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === rootRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  // Raccourcis de l'aperçu (hors champs de saisie, sans modificateur) :
  // Espace lecture/pause · J recule d'1 s · K pause · L lecture (2× si déjà en lecture)
  // , / . image précédente / suivante · Origine / Fin.
  const keys = useRef(null)
  keys.current = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const target = e.target
    const tag = (target?.tagName || '').toLowerCase()
    if (['input', 'textarea', 'select'].includes(tag) || target?.isContentEditable) return
    const key = e.key
    if (e.code === 'Space') {
      if (tag === 'button') return
      e.preventDefault()
      toggle()
    } else if (key === 'k' || key === 'K') {
      e.preventDefault()
      if (clock.current.playing) pause()
    } else if (key === 'l' || key === 'L') {
      e.preventDefault()
      if (clock.current.playing) setRate((r) => (r < 1 ? 1 : 2))
      else {
        setRate(1)
        play()
      }
    } else if (key === 'j' || key === 'J') {
      e.preventDefault()
      if (clock.current.playing) pause()
      setClock(clock.current.time - (e.shiftKey ? 5 : 1) * globalSpeed)
    } else if (key === ',' || key === '.') {
      e.preventDefault()
      step(key === ',' ? -1 : 1)
    } else if (key === 'Home' || key === 'End') {
      e.preventDefault()
      setClock(key === 'Home' ? 0 : total)
    }
  }
  useEffect(() => {
    const onKey = (e) => keys.current?.(e)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* ---------------------------------------------------------------- Calques */
  // Rendu sous forme de liste à clés stables (ordre = index, superposition par z-index) :
  // le clip suivant préchargé garde son élément <video> quand il devient le clip courant.
  const layerProps = (i) => ({
    item: items[i],
    local: Math.max(0, time - layout.starts[i]),
    playing,
    globalSpeed,
    previewRate: rate,
    muted: muted || Boolean(extras.effects?.mute_original),
    volume,
    frameW,
    frameH,
    scale,
    projectFit: extras.output.fit,
    barColor: project.bar_color || '#000000',
    natural: sizes[items[i].path],
    onSize,
  })
  const layers = []
  if (current) {
    if (inTransition) layers.push({ i: index - 1, style: trans.prev, z: trans.prevOnTop ? 2 : 1, gain: 1 - progress })
    layers.push({ i: index, style: trans?.cur, z: inTransition && trans.prevOnTop ? 1 : 2, gain: inTransition ? progress : 1 })
    if (items[index + 1]) layers.push({ i: index + 1, hidden: true, z: 0, gain: 0 })
  }

  const effects = extras.effects || {}
  const zoomScale = effects.zoom?.enabled && finalTotal ? 1 + Number(effects.zoom.amount || 0.08) * Math.min(1, elapsed / finalTotal) : 1
  const mirror = project.mirror_enabled ? (project.mirror_direction === 'vertical' ? 'scaleY(-1)' : 'scaleX(-1)') : ''
  let globalFade = 0
  if (effects.fade && finalTotal) {
    if (elapsed < 0.35) globalFade = 1 - elapsed / 0.35
    else if (elapsed > finalTotal - 0.5) globalFade = (elapsed - (finalTotal - 0.5)) / 0.5
  }
  const bar = effects.progress_bar || {}
  const overlays = extras.overlays || []
  const titleSize = Math.max(16, Math.min(160, Number(project.title_font_size) || 64))
  const approx = approximations(current, transitionType)

  const startDrag = (event, overlay) => {
    event.stopPropagation()
    event.preventDefault()
    onSelectOverlay?.(overlay.id)
    const rect = frameRef.current?.getBoundingClientRect()
    if (!rect) return
    dragRef.current = { id: overlay.id, rect }
    event.currentTarget.setPointerCapture?.(event.pointerId)
  }
  const moveDrag = (event) => {
    const drag = dragRef.current
    if (!drag) return
    const x = Math.min(1, Math.max(0, (event.clientX - drag.rect.left) / drag.rect.width))
    const y = Math.min(1, Math.max(0, (event.clientY - drag.rect.top) / drag.rect.height))
    onOverlayChange?.(drag.id, { x: Number(x.toFixed(3)), y: Number(y.toFixed(3)) })
  }
  const endDrag = () => {
    dragRef.current = null
  }

  const fitted = zoom === 'fit'
  const frameStyle = fitted
    ? {
        maxHeight: fullscreen ? 'calc(100vh - 96px)' : outW > outH ? Math.min(maxHeight, 420) : maxHeight,
        aspectRatio: `${outW} / ${outH}`,
      }
    : { width: outW * zoom, height: outH * zoom, maxWidth: 'none', maxHeight: 'none', flexShrink: 0 }

  const frame = (
    <div
      ref={setFrameNode}
      className={
        fitted
          ? 'relative h-full max-h-full max-w-full overflow-hidden rounded-xl bg-zinc-950 shadow-pop ring-1 ring-zinc-900/10'
          : 'relative m-auto overflow-hidden rounded-xl bg-zinc-950 shadow-pop ring-1 ring-zinc-900/10'
      }
      style={frameStyle}
      onClick={toggle}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      {musicSrc && <audio ref={musicRef} src={musicSrc} loop preload="auto" onError={(e) => retryAudio(e)} />}
      {!items.length ? (
        <div className="flex h-full items-center justify-center px-6 text-center text-xs text-zinc-400">
          Ajoute des vidéos, stories ou photos depuis la bibliothèque.
        </div>
      ) : (
        <>
          <div className="absolute inset-0 isolate" style={{ transform: `${mirror} ${zoomScale !== 1 ? `scale(${zoomScale})` : ''}`.trim() || undefined }}>
            {layers.map((l) => (
              <Layer key={items[l.i].id} {...layerProps(l.i)} gain={l.gain} hidden={l.hidden} style={{ ...(l.style || {}), zIndex: l.z }} />
            ))}
            {trans?.color && <div className="pointer-events-none absolute inset-0" style={{ background: trans.color, opacity: trans.colorOpacity, zIndex: 3 }} />}
          </div>
          {globalFade > 0 && <div className="pointer-events-none absolute inset-0 bg-black" style={{ opacity: globalFade }} />}

          {overlays
            .filter((o) => o.type !== 'text')
            .map((o) => (
              <OverlayItem key={o.id} overlay={o} scale={scale} outW={outW} outH={outH} elapsed={elapsed} selected={o.id === selectedOverlayId} onPointerDown={startDrag} />
            ))}

          {project.title_enabled && project.title_text && (
            <TitleOverlay
              text={project.title_text}
              size={titleSize}
              y={Math.max(16, Number(project.title_position_y) || 0)}
              color={project.title_color}
              bg={project.title_bg_color}
              rawStyle={extras.title}
              scale={scale}
              outW={outW}
              outH={outH}
              elapsed={elapsed}
              total={finalTotal}
              animate={playing}
            />
          )}

          {overlays
            .filter((o) => o.type === 'text')
            .map((o) => (
              <OverlayItem key={o.id} overlay={o} scale={scale} outW={outW} outH={outH} elapsed={elapsed} total={finalTotal} animate={playing} selected={o.id === selectedOverlayId} onPointerDown={startDrag} />
            ))}

          {bar.enabled && (
            <ProgressBar
              position={bar.position}
              thickness={Math.max(2, Number(bar.height || 12) * scale)}
              color={hexToRgba(bar.color, '#facc15')}
              progress={finalTotal ? Math.min(1, elapsed / finalTotal) : 0}
              width={frameW}
              height={frameH}
            />
          )}
        </>
      )}

      {showSafeZones && outW < outH && (
        <div className="pointer-events-none absolute inset-0 text-[9px] font-medium uppercase tracking-wide text-white/90">
          <div className="absolute inset-x-0 top-0 flex items-end justify-center bg-rose-500/25 pb-1" style={{ height: SAFE_TOP * scale }}>zone masquée</div>
          <div className="absolute inset-x-0 bottom-0 flex items-start justify-center bg-rose-500/25 pt-1" style={{ height: SAFE_BOTTOM * scale }}>légende · boutons</div>
          <div className="absolute right-0 bg-rose-500/20" style={{ top: SAFE_TOP * scale, bottom: SAFE_BOTTOM * scale, width: SAFE_RIGHT * scale }} />
        </div>
      )}

      {current && (showInfo || approx.length > 0) && (
        <div className="pointer-events-none absolute inset-x-2 top-2 flex items-start gap-1.5 text-[10px] font-medium leading-4">
          {showInfo && (
            <span className="min-w-0 truncate rounded bg-black/45 px-1.5 py-0.5 text-white/90 backdrop-blur-sm" dir="auto">
              <span className="tabular-nums text-white/60">{index + 1}/{items.length}</span> · {current.name}
              {inTransition && <span className="text-white/60"> · transition</span>}
            </span>
          )}
          {approx.length > 0 && (
            <span
              className="pointer-events-auto ml-auto shrink-0 cursor-help rounded bg-amber-400/90 px-1.5 py-0.5 text-amber-950"
              title={`Aperçu approximatif — visible au rendu : ${approx.join(', ')}`}
              onClick={(e) => e.stopPropagation()}
            >
              ≈ visible au rendu
            </span>
          )}
        </div>
      )}

      {rate !== 1 && (
        <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/45 px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-white/90">
          aperçu {rate}×
        </span>
      )}

      {!playing && items.length > 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm">
            <Play size={20} fill="currentColor" className="ml-0.5" />
          </div>
        </div>
      )}
    </div>
  )

  return (
    <div ref={rootRef} className={fullscreen ? 'flex h-full w-full flex-col items-center justify-center bg-black p-4' : 'flex h-full w-full flex-col items-center'}>
      {fitted ? frame : <div className="flex min-h-0 w-full flex-1 overflow-auto">{frame}</div>}

      <Transport
        dark={fullscreen}
        playing={playing}
        time={time}
        total={total}
        elapsed={elapsed}
        finalTotal={finalTotal}
        starts={layout.starts}
        loopRange={loopRange}
        canPlay={items.length > 0}
        onScrub={seekTo}
        onToggle={toggle}
        onStart={() => setClock(loopRange && loop === 'clip' ? loopRange[0] : 0)}
        onEnd={() => setClock(total)}
        onPrevClip={() => jump(-1)}
        onNextClip={() => jump(1)}
        onStep={step}
        loop={loop}
        onLoop={cycleLoop}
        rate={rate}
        onRate={(r) => setRate(RATES.includes(r) ? r : 1)}
        volume={volume}
        muted={muted}
        onVolume={(v) => {
          setVolume(v)
          if (v > 0 && muted) setMuted(false)
        }}
        onMute={() => setMuted((m) => !m)}
        zoom={zoom}
        onZoom={setZoom}
        showInfo={showInfo}
        onInfo={() => setShowInfo((v) => !v)}
        fullscreen={fullscreen}
        onFullscreen={toggleFullscreen}
      />
    </div>
  )
})

export default MontagePreview
