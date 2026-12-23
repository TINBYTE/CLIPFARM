import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { formatDuration } from '../common/ui'
import { mediaUrl } from '../../api/media'
import { outputSize } from '../editor/EditorTools'
import { retryAudio } from '../../lib/audioRetry'
import { animState, charWidth, textCss, textStyle } from '../../lib/textStyle'

/*
 * Aperçu de l'habillage, à l'échelle du rendu final (1080x1920).
 * Les valeurs reproduisent backend/apps/videos/tasks.py (_build_clip_ass_captions)
 * et Scripts/MODULE3/vertical_editor.py (drawtext du titre, fond flou ou bandes).
 */
const OUT_W = 1080
const CAPTION_CHUNK_CHARS = 28
const CAPTION_SIDE_MARGIN = 40
const CAPTION_BOX_PADDING = 8
const TITLE_BOX_BORDER = 18
const BLUR_SIGMA = 28
// libass dimensionne la police sur la hauteur de ligne : les glyphes sont ~15 % plus petits qu'en CSS.
const ASS_FONT_RATIO = 0.85

/** Même découpage que _caption_chunks côté backend. */
export function captionChunks(text, start, end, maxLen = CAPTION_CHUNK_CHARS) {
  const words = (text || '').split(/\s+/).filter(Boolean)
  const chunks = []
  let current = ''
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word
    if (current && candidate.length > maxLen) {
      chunks.push(current)
      current = word
    } else {
      current = candidate
    }
  }
  if (current) chunks.push(current)
  const total = chunks.reduce((sum, c) => sum + c.length, 0) || 1
  let position = start
  return chunks.map((chunk) => {
    const length = ((end - start) * chunk.length) / total
    const item = { text: chunk, start: position, end: position + length }
    position += length
    return item
  })
}

/** Même règle que wrap_title (vertical_editor.py) : lignes à la largeur de sortie, 3 lignes max. */
export function wrapTitle(text, fontSize, width = OUT_W, charW = 0.56) {
  const maxChars = Math.max(8, Math.floor((width - 2 * 60) / (fontSize * charW)))
  const lines = []
  let current = ''
  for (const word of (text || '').split(/\s+/).filter(Boolean)) {
    const candidate = current ? `${current} ${word}` : word
    if (current && candidate.length > maxChars) {
      lines.push(current)
      current = word
    } else {
      current = candidate
    }
  }
  if (current) lines.push(current)
  if (lines.length > 3) {
    lines.length = 3
    lines[2] = `${lines[2].replace(/[ .,;:]+$/, '')}…`
  }
  return lines
}

/** Lignes du titre telles que le rendu les dessine (majuscules et largeur de la police comprises). */
export function titleLines(text, fontSize, width, rawStyle) {
  const style = textStyle(rawStyle, TITLE_DEFAULTS)
  const value = style.uppercase ? String(text || '').toUpperCase() : text
  return wrapTitle(value, fontSize, width, charWidth(style))
}

const TITLE_DEFAULTS = { bold: false, stroke: 0 }
const TITLE_EDGE_MARGIN = 40

/**
 * Titre de l'aperçu (clips et montages), même placement que le rendu :
 * boîte dont le haut est à ``y - 18`` px, centrée ou calée à 40 px d'un bord.
 * ``animate`` : animations jouées (lecture en cours) ; à l'arrêt, le titre reste visible.
 */
export function TitleOverlay({ text, size, y, color, bg, rawStyle, scale, outW, outH, elapsed, total, animate }) {
  const style = textStyle(rawStyle, TITLE_DEFAULTS)
  const start = Number(rawStyle?.start) || 0
  const end = rawStyle?.end == null || rawStyle?.end === '' ? total || Infinity : Number(rawStyle.end)
  const visible = elapsed >= start && elapsed <= end
  const anim = animate && visible && Number.isFinite(end) ? animState(style, elapsed, start, end, outW, outH) : null
  const justify = { left: 'flex-start', right: 'flex-end' }[style.align] || 'center'
  return (
    <div
      className="pointer-events-none absolute inset-x-0 flex"
      style={{ top: (y - TITLE_BOX_BORDER) * scale, justifyContent: justify, padding: `0 ${TITLE_EDGE_MARGIN * scale}px` }}
    >
      <span
        className="whitespace-pre"
        dir="auto"
        style={{
          display: 'inline-block',
          fontSize: size * scale,
          lineHeight: 1.2,
          color: hexToRgba(color, '#ffffff'),
          background: hexToRgba(bg, '#000000cc'),
          padding: TITLE_BOX_BORDER * scale,
          ...textCss(style, size, scale),
          opacity: visible ? anim?.opacity ?? 1 : 0.3,
          transform: anim ? `translate(${anim.dx * scale}px, ${anim.dy * scale}px) scale(${anim.scale})` : undefined,
        }}
      >
        {titleLines(text, size, outW, rawStyle).join('\n')}
      </span>
    </div>
  )
}

/** #RRGGBB ou #RRGGBBAA -> rgba() */
export function hexToRgba(hex, fallback = '#000000') {
  const value = String(hex || fallback).replace('#', '')
  const v = /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(value) ? value : fallback.replace('#', '')
  const r = parseInt(v.slice(0, 2), 16)
  const g = parseInt(v.slice(2, 4), 16)
  const b = parseInt(v.slice(4, 6), 16)
  const a = v.length === 8 ? parseInt(v.slice(6, 8), 16) / 255 : 1
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(2)})`
}

export function clipWindow(clip) {
  const meta = clip?.metadata || {}
  if (meta.start_offset != null && meta.cut_duration) {
    return { start: Number(meta.start_offset), duration: Number(meta.cut_duration), fromSource: true }
  }
  return { start: 0, duration: Number(meta.duration) || 0, fromSource: false }
}

// Zones masquées par l'interface TikTok / Reels / Shorts (en px sur 1080×1920).
const SAFE_TOP = 220
const SAFE_BOTTOM = 450
const SAFE_RIGHT = 140

export default function ClipPreview({
  clip,
  sourceUrl,
  renderedUrl,
  vocalsUrl = null,
  settings,
  extras,
  mode = 'preview',
  titleText,
  captionsOffset = 0,
  onTimeChange,
  onElapsedChange,
  maxHeight = 640,
  selectedOverlayId,
  onSelectOverlay,
  onOverlayChange,
  showSafeZones = false,
}) {
  const frameRef = useRef(null)
  const fgRef = useRef(null)
  const bgRef = useRef(null)
  const musicRef = useRef(null)
  const vocalsRef = useRef(null)
  const dragRef = useRef(null)
  const [frameHeight, setFrameHeight] = useState(maxHeight)
  const [playing, setPlaying] = useState(false)
  const [audioReloads, setAudioReloads] = useState(0) // fichier son rouvert après un échec : on recale
  const [muted, setMuted] = useState(true)
  const [time, setTime] = useState(0) // secondes dans la source (aperçu) ou le fichier (rendu)
  const [naturalSize, setNaturalSize] = useState(null)

  const win = clipWindow(clip)
  const showRendered = mode === 'rendered' || !win.fromSource
  const src = showRendered ? renderedUrl : sourceUrl
  const speed = settings.speed_enabled ? Number(settings.speed_factor) || 1 : 1
  const fit = extras?.output?.fit || settings.render_mode || 'blur'
  const [outW, outH] = outputSize(extras, naturalSize)
  const scale = frameHeight / outH
  const landscape = outW > outH

  useLayoutEffect(() => {
    const el = frameRef.current
    if (!el) return undefined
    const observer = new ResizeObserver(([entry]) => setFrameHeight(entry.contentRect.height))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const rangeStart = showRendered ? 0 : win.start
  const rangeEnd = showRendered ? fgRef.current?.duration || win.duration / speed || 0 : win.start + win.duration

  // Remise au début quand le clip ou le mode change.
  useEffect(() => {
    setPlaying(false)
    const video = fgRef.current
    if (!video) return
    const seek = () => {
      video.currentTime = rangeStart
      if (bgRef.current) bgRef.current.currentTime = rangeStart
      setTime(rangeStart)
    }
    if (video.readyState >= 1) seek()
    else video.addEventListener('loadedmetadata', seek, { once: true })
  }, [clip?.id, src, rangeStart])

  // L'éditeur suit la position de lecture (transcription défilante).
  useEffect(() => {
    if (!showRendered) onTimeChange?.(time)
  }, [time, showRendered, onTimeChange])

  useEffect(() => {
    if (fgRef.current) fgRef.current.playbackRate = showRendered ? 1 : speed
    if (bgRef.current) bgRef.current.playbackRate = showRendered ? 1 : speed
  }, [speed, showRendered, src])

  const onTimeUpdate = () => {
    const video = fgRef.current
    if (!video) return
    if (!showRendered && video.currentTime >= rangeEnd) {
      video.currentTime = rangeStart // boucle sur la fenêtre du clip
    }
    const bg = bgRef.current
    if (bg && Math.abs(bg.currentTime - video.currentTime) > 0.25) bg.currentTime = video.currentTime
    setTime(video.currentTime)
  }

  const music = extras?.music
  const musicSrc = !showRendered && music?.enabled && music?.url ? mediaUrl(music.url) : null

  const voiceSrc = showRendered ? null : vocalsUrl

  const togglePlay = useCallback(() => {
    const video = fgRef.current
    if (!video) return
    if (video.paused) {
      video.play().catch(() => {})
      bgRef.current?.play().catch(() => {})
    } else {
      video.pause()
      bgRef.current?.pause()
    }
  }, [])

  // Musique de fond jouée avec l'aperçu (position = début musique + temps écoulé).
  useEffect(() => {
    const audio = musicRef.current
    if (!audio) return
    audio.volume = Math.max(0, Math.min(1, Number(music?.volume ?? 0.25)))
    audio.muted = muted
    if (playing && musicSrc) {
      let target = Number(music?.start || 0) + Math.max(0, (fgRef.current?.currentTime ?? rangeStart) - rangeStart) / speed
      // Musique plus courte que le clip : elle reprend depuis le début, comme au rendu.
      if (audio.duration > 0 && Number.isFinite(audio.duration)) target %= audio.duration
      if (Math.abs(audio.currentTime - target) > 0.4) audio.currentTime = target
      audio.play().catch(() => {})
    } else {
      audio.pause()
    }
  }, [playing, musicSrc, music?.volume, music?.start, muted, rangeStart, speed, audioReloads])

  // Voix sans musique : remplace le son de la vidéo, calée sur l'image (début du fichier = début du clip).
  useEffect(() => {
    const audio = vocalsRef.current
    if (!audio) return
    audio.muted = muted
    audio.volume = Math.max(0, Math.min(1, Number(extras?.effects?.voice_volume ?? 1)))
    audio.playbackRate = speed
    if (playing && voiceSrc) {
      const target = Math.max(0, (fgRef.current?.currentTime ?? rangeStart) - rangeStart)
      if (Math.abs(audio.currentTime - target) > 0.2) audio.currentTime = target
      if (audio.paused) audio.play().catch(() => {})
    } else {
      audio.pause()
    }
  }, [playing, voiceSrc, time, muted, rangeStart, speed, extras?.effects?.voice_volume, audioReloads])

  // Espace = lecture/pause (hors champs de saisie)
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (e.code === 'Space' && !['input', 'textarea', 'select', 'button'].includes(tag)) {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay])

  const segments = clip?.segments || []
  // Décalage > 0 : sous-titres plus tard (même calcul que _build_clip_ass_captions).
  const offset = Number(captionsOffset) || 0
  const chunks = useMemo(
    () => segments.flatMap((s) => captionChunks(s.text, Number(s.start) + offset, Number(s.end) + offset)),
    [segments, offset]
  )
  const activeChunk = chunks.find((c) => time >= c.start && time < c.end)
  const noTranscript = clip?.metadata?.whole_video && !(clip?.segments || []).length
  const captionText = activeChunk?.text || (playing ? '' : chunks.find((c) => c.end > rangeStart)?.text || (noTranscript ? 'Sous-titre d’exemple' : clip?.ai_title) || 'Sous-titre d’exemple')

  const captionTop = settings.captions_style === 'minimal_top'
  const captionSize = captionTop ? Math.max(28, Number(settings.captions_font_size) - 8) : Number(settings.captions_font_size)
  const titleSize = Math.max(16, Math.min(160, Number(settings.title_font_size) || 52))
  const titleY = Math.max(16, Number(settings.title_position_y) || 0)
  const mirror = settings.mirror_enabled ? (settings.mirror_direction === 'vertical' ? 'scaleY(-1)' : 'scaleX(-1)') : 'none'
  const blur = fit === 'blur'
  const fgFit = fit === 'crop' ? 'object-cover' : 'object-contain'

  const elapsed = Math.max(0, (time - rangeStart) / (showRendered ? 1 : speed))
  const total = showRendered ? fgRef.current?.duration || 0 : win.duration / speed
  useEffect(() => {
    if (!showRendered) onElapsedChange?.(elapsed)
  }, [elapsed, showRendered, onElapsedChange])

  const effects = extras?.effects || {}
  const zoomScale = effects.zoom?.enabled && total ? 1 + Number(effects.zoom.amount || 0.08) * Math.min(1, elapsed / total) : 1
  const overlays = extras?.overlays || []
  const bar = effects.progress_bar || {}

  // Glisser-déposer des éléments dans l'aperçu (position = centre, en fraction du cadre).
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

  return (
    <div className="flex h-full flex-col items-center">
      <div
        ref={frameRef}
        className="relative h-full max-h-full max-w-full overflow-hidden rounded-xl bg-zinc-950 shadow-pop ring-1 ring-zinc-900/10"
        style={{ maxHeight: landscape ? Math.min(maxHeight, 420) : maxHeight, aspectRatio: `${outW} / ${outH}` }}
        onClick={togglePlay}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
      >
        {musicSrc && <audio ref={musicRef} src={musicSrc} loop preload="auto" onError={(e) => retryAudio(e, () => setAudioReloads((n) => n + 1))} />}
        {voiceSrc && <audio ref={vocalsRef} src={voiceSrc} preload="auto" onError={(e) => retryAudio(e, () => setAudioReloads((n) => n + 1))} />}
        {!src ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-xs text-zinc-400">Vidéo indisponible</div>
        ) : showRendered ? (
          <video
            ref={fgRef}
            key={src}
            src={src}
            muted={muted}
            playsInline
            preload="metadata"
            className="h-full w-full object-contain"
            onTimeUpdate={onTimeUpdate}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
          />
        ) : (
          <>
            <div className="absolute inset-0" style={{ transform: zoomScale !== 1 ? `scale(${zoomScale})` : undefined }}>
            {blur && (
              <video
                ref={bgRef}
                key={`bg-${src}`}
                src={src}
                muted
                playsInline
                preload="metadata"
                aria-hidden
                className="absolute inset-0 h-full w-full scale-110 object-cover"
                style={{ filter: `blur(${Math.max(2, BLUR_SIGMA * scale * 1.4)}px)`, transform: `${mirror === 'none' ? '' : mirror} scale(1.1)` }}
              />
            )}
            <video
              ref={fgRef}
              key={`fg-${src}`}
              src={src}
              muted={muted || Boolean(voiceSrc) || Boolean(extras?.effects?.mute_original)}
              playsInline
              preload="metadata"
              className={`absolute inset-0 h-full w-full ${fgFit}`}
              style={{ transform: mirror }}
              onTimeUpdate={onTimeUpdate}
              onLoadedMetadata={(e) => e.currentTarget.videoWidth && setNaturalSize([e.currentTarget.videoWidth, e.currentTarget.videoHeight])}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
            />
            </div>

            {overlays
              .filter((o) => o.type !== 'text')
              .map((o) => (
                <OverlayItem key={o.id} overlay={o} scale={scale} outW={outW} outH={outH} elapsed={elapsed} selected={o.id === selectedOverlayId} onPointerDown={startDrag} />
              ))}

            {settings.title_enabled && titleText && (
              <TitleOverlay
                text={titleText}
                size={titleSize}
                y={titleY}
                color={settings.title_color}
                bg={settings.title_bg_color}
                rawStyle={extras?.title}
                scale={scale}
                outW={outW}
                outH={outH}
                elapsed={elapsed}
                total={total}
                animate={playing}
              />
            )}

            {settings.captions_enabled && captionText && (
              <div
                className="pointer-events-none absolute flex justify-center text-center"
                style={{
                  left: CAPTION_SIDE_MARGIN * scale,
                  right: CAPTION_SIDE_MARGIN * scale,
                  ...(captionTop
                    ? { top: Number(settings.captions_position_v) * scale }
                    : { bottom: Number(settings.captions_position_v) * scale }),
                }}
              >
                <span
                  dir="auto"
                  style={{
                    fontFamily: 'Arial, "DejaVu Sans", sans-serif',
                    fontWeight: captionTop ? 400 : 700,
                    fontSize: captionSize * scale * ASS_FONT_RATIO,
                    lineHeight: 1.25,
                    color: hexToRgba(settings.captions_color, '#ffffff'),
                    background: hexToRgba(settings.captions_bg_color, '#000000'),
                    padding: `${CAPTION_BOX_PADDING * scale}px ${CAPTION_BOX_PADDING * scale * 1.2}px`,
                    boxDecorationBreak: 'clone',
                    WebkitBoxDecorationBreak: 'clone',
                  }}
                >
                  {captionText}
                </span>
              </div>
            )}

            {overlays
              .filter((o) => o.type === 'text')
              .map((o) => (
                <OverlayItem key={o.id} overlay={o} scale={scale} outW={outW} outH={outH} elapsed={elapsed} total={total} animate={playing} selected={o.id === selectedOverlayId} onPointerDown={startDrag} />
              ))}

            {bar.enabled && (
              <ProgressBar
                position={bar.position}
                thickness={Math.max(2, Number(bar.height || 12) * scale)}
                color={hexToRgba(bar.color, '#facc15')}
                progress={total ? Math.min(1, elapsed / total) : 0}
                width={outW * scale}
                height={outH * scale}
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

        {!playing && src && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-black/40 text-white backdrop-blur-sm">
              <Play size={20} fill="currentColor" className="ml-0.5" />
            </div>
          </div>
        )}
      </div>

      {/* Commandes */}
      <div className="mt-3 flex w-full max-w-[360px] items-center gap-2" onClick={(e) => e.stopPropagation()}>
        <button className="icon-button" onClick={togglePlay} aria-label={playing ? 'Pause' : 'Lecture'} title="Lecture / pause (Espace)">
          {playing ? <Pause size={15} /> : <Play size={15} />}
        </button>
        <input
          type="range"
          min={rangeStart}
          max={rangeEnd || rangeStart + 1}
          step={0.05}
          value={Math.min(Math.max(time, rangeStart), rangeEnd || rangeStart + 1)}
          onChange={(e) => {
            const t = Number(e.target.value)
            if (fgRef.current) fgRef.current.currentTime = t
            if (bgRef.current) bgRef.current.currentTime = t
            setTime(t)
          }}
          aria-label="Position"
        />
        <span className="w-20 shrink-0 text-right text-[11px] tabular-nums text-zinc-500">
          {formatDuration(elapsed)} / {formatDuration(total)}
        </span>
        <button className="icon-button" onClick={() => setMuted((m) => !m)} aria-label={muted ? 'Activer le son' : 'Couper le son'}>
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
      </div>
    </div>
  )
}


/** Élément ajouté (texte, emoji, image), déplaçable à la souris dans l'aperçu. */
export function OverlayItem({ overlay: o, scale, outW, outH, elapsed, total, animate, selected, onPointerDown }) {
  const start = Number(o.start) || 0
  const end = o.end == null || o.end === '' ? total || Infinity : Number(o.end)
  const visible = elapsed >= start && elapsed <= end
  if (!visible && !selected) return null
  const isText = o.type === 'text'
  const bg = String(o.bg_color || '#00000000')
  const noBox = bg.length === 9 && bg.toLowerCase().endsWith('00')
  const tStyle = isText ? textStyle(o, { bold: o.bold ?? true, stroke: noBox ? 3 : 0 }) : null
  // Animations jouées pendant la lecture seulement : à l'arrêt, l'élément reste visible pour le placer.
  const anim = isText && animate && visible && Number.isFinite(end) ? animState(tStyle, elapsed, start, end, outW, outH) : null
  const style = {
    left: (Number(o.x) || 0.5) * outW * scale,
    top: (Number(o.y) || 0.5) * outH * scale,
    transform: anim
      ? `translate(calc(-50% + ${anim.dx * scale}px), calc(-50% + ${anim.dy * scale}px)) scale(${anim.scale})`
      : 'translate(-50%, -50%)',
    opacity: visible ? Number(o.opacity ?? 1) * (anim?.opacity ?? 1) : 0.35,
    touchAction: 'none',
  }
  const ring = selected ? 'outline outline-2 outline-offset-2 outline-sky-400' : 'hover:outline hover:outline-1 hover:outline-white/70'
  if (isText) {
    const size = Number(o.font_size || 64)
    return (
      <div
        className={`absolute cursor-move select-none whitespace-pre-wrap ${ring}`}
        style={{
          ...style,
          maxWidth: outW * scale * 0.95,
          fontSize: size * scale,
          lineHeight: 1.15,
          color: hexToRgba(o.color, '#ffffff'),
          background: noBox ? 'transparent' : hexToRgba(bg, '#000000b3'),
          padding: noBox ? 0 : Math.max(8, size / 4) * scale,
          ...textCss(tStyle, size, scale),
        }}
        dir="auto"
        onPointerDown={(e) => onPointerDown(e, o)}
        onClick={(e) => e.stopPropagation()}
      >
        {o.text || ''}
      </div>
    )
  }
  const width = (Number(o.w) || 0.2) * outW * scale
  return (
    <div className={`absolute cursor-move select-none ${ring}`} style={style} onPointerDown={(e) => onPointerDown(e, o)} onClick={(e) => e.stopPropagation()}>
      {o.type === 'emoji' ? (
        <span style={{ fontSize: width * 0.86, lineHeight: 1, display: 'block' }}>{o.emoji}</span>
      ) : (
        <img src={mediaUrl(o.url)} alt="" draggable={false} style={{ width, display: 'block' }} />
      )}
    </div>
  )
}

/** Barre de progression : en haut, en bas, ou autour du cadre (même tracé que le rendu ffmpeg). */
export function ProgressBar({ position, thickness, color, progress, width, height }) {
  const base = { position: 'absolute', background: color, pointerEvents: 'none' }
  if (position !== 'border') {
    return <div style={{ ...base, left: 0, [position === 'top' ? 'top' : 'bottom']: 0, height: thickness, width: `${progress * 100}%` }} />
  }
  // Longueur parcourue sur le périmètre, sens horaire depuis le coin haut-gauche.
  let done = progress * 2 * (width + height)
  const take = (length) => {
    const value = Math.max(0, Math.min(length, done))
    done -= length
    return value
  }
  const top = take(width)
  const right = take(height)
  const bottom = take(width)
  const left = take(height)
  return (
    <>
      <div style={{ ...base, top: 0, left: 0, height: thickness, width: top }} />
      <div style={{ ...base, top: 0, right: 0, width: thickness, height: right }} />
      <div style={{ ...base, bottom: 0, right: 0, height: thickness, width: bottom }} />
      <div style={{ ...base, bottom: 0, left: 0, width: thickness, height: left }} />
    </>
  )
}
