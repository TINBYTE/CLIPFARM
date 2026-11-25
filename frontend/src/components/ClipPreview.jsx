import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Pause, Play, Volume2, VolumeX } from 'lucide-react'
import { formatDuration } from './ui'

/*
 * Aperçu de l'habillage, à l'échelle du rendu final (1080x1920).
 * Les valeurs reproduisent backend/apps/videos/tasks.py (_build_clip_ass_captions)
 * et Scripts/MODULE3/vertical_editor.py (drawtext du titre, fond flou ou bandes).
 */
const OUT_W = 1080
const OUT_H = 1920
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

/** Même règle que wrap_title (vertical_editor.py) : lignes de ~1080 px, 3 lignes max. */
export function wrapTitle(text, fontSize) {
  const maxChars = Math.max(8, Math.floor((OUT_W - 2 * 60) / (fontSize * 0.56)))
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

export default function ClipPreview({ clip, sourceUrl, renderedUrl, settings, mode = 'preview', titleText, captionsOffset = 0, onTimeChange, maxHeight = 640 }) {
  const frameRef = useRef(null)
  const fgRef = useRef(null)
  const bgRef = useRef(null)
  const [frameHeight, setFrameHeight] = useState(maxHeight)
  const [playing, setPlaying] = useState(false)
  const [muted, setMuted] = useState(true)
  const [time, setTime] = useState(0) // secondes dans la source (aperçu) ou le fichier (rendu)

  const win = clipWindow(clip)
  const showRendered = mode === 'rendered' || !win.fromSource
  const src = showRendered ? renderedUrl : sourceUrl
  const speed = settings.speed_enabled ? Number(settings.speed_factor) || 1 : 1
  const scale = frameHeight / OUT_H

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
  const captionText = activeChunk?.text || (playing ? '' : chunks.find((c) => c.end > rangeStart)?.text || clip?.ai_title || 'Sous-titre d’exemple')

  const captionTop = settings.captions_style === 'minimal_top'
  const captionSize = captionTop ? Math.max(28, Number(settings.captions_font_size) - 8) : Number(settings.captions_font_size)
  const titleSize = Math.max(16, Math.min(160, Number(settings.title_font_size) || 52))
  const titleY = Math.max(16, Number(settings.title_position_y) || 0)
  const mirror = settings.mirror_enabled ? (settings.mirror_direction === 'vertical' ? 'scaleY(-1)' : 'scaleX(-1)') : 'none'
  const blur = (settings.render_mode || 'blur') === 'blur'

  const elapsed = Math.max(0, (time - rangeStart) / (showRendered ? 1 : speed))
  const total = showRendered ? fgRef.current?.duration || 0 : win.duration / speed

  return (
    <div className="flex h-full flex-col items-center">
      <div
        ref={frameRef}
        className="relative aspect-[9/16] h-full max-h-full overflow-hidden rounded-xl bg-zinc-950 shadow-pop ring-1 ring-zinc-900/10"
        style={{ maxHeight }}
        onClick={togglePlay}
      >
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
              muted={muted}
              playsInline
              preload="metadata"
              className="absolute inset-0 h-full w-full object-contain"
              style={{ transform: mirror }}
              onTimeUpdate={onTimeUpdate}
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
            />

            {settings.title_enabled && titleText && (
              <div className="pointer-events-none absolute inset-x-0 flex justify-center" style={{ top: (titleY - TITLE_BOX_BORDER) * scale }}>
                <span
                  className="whitespace-pre text-center"
                  style={{
                    display: 'inline-block',
                    fontFamily: 'Arial, "DejaVu Sans", sans-serif',
                    fontSize: titleSize * scale,
                    lineHeight: 1.2,
                    color: hexToRgba(settings.title_color, '#ffffff'),
                    background: hexToRgba(settings.title_bg_color, '#000000cc'),
                    padding: TITLE_BOX_BORDER * scale,
                  }}
                >
                  {wrapTitle(titleText, titleSize).join('\n')}
                </span>
              </div>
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
          </>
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
