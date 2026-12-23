import React, { useEffect, useMemo, useRef, useState } from 'react'
import { FileText, Minus, Plus, RotateCcw } from 'lucide-react'
import { cn } from '../../lib/utils'
import { captionChunks } from '../clips/ClipPreview'

/*
 * Transcription défilante pour recaler les sous-titres sur la voix.
 * La ligne rouge = l'instant lu dans la vidéo. On fait glisser le texte (souris,
 * molette) ou on clique la phrase entendue : le décalage s'applique à toute la vidéo.
 */
const PX_PER_SECOND = 32
const NOW_RATIO = 0.4 // position verticale de la ligne « maintenant »
export const OFFSET_LIMIT = 60

const clampOffset = (v) => Math.round(Math.max(-OFFSET_LIMIT, Math.min(OFFSET_LIMIT, v)) * 10) / 10

export function formatOffset(value) {
  const v = Number(value) || 0
  return `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)} s`
}

function formatClock(seconds) {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  return `${m}:${(s % 60).toFixed(1).padStart(4, '0')}`
}

export default function TranscriptSync({ segments, time, offset, clipStart, clipEnd, onChange, onCommit, onOpenScript, className }) {
  const boxRef = useRef(null)
  const drag = useRef(null)
  const [height, setHeight] = useState(500)
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    const el = boxRef.current
    if (!el) return undefined
    const observer = new ResizeObserver(([entry]) => setHeight(entry.contentRect.height))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Molette : 0,1 s par cran (1 s avec Maj). Défilement vers le bas = texte plus tôt.
  useEffect(() => {
    const el = boxRef.current
    if (!el) return undefined
    let timer
    let current = offset
    const onWheel = (e) => {
      e.preventDefault()
      const step = e.shiftKey ? 1 : 0.1
      current = clampOffset(current - Math.sign(e.deltaY || e.deltaX) * step)
      onChange(current)
      clearTimeout(timer)
      timer = setTimeout(() => onCommit(current), 500)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      el.removeEventListener('wheel', onWheel)
      clearTimeout(timer)
    }
  }, [offset, onChange, onCommit])

  // Lignes de sous-titres telles qu'elles seront incrustées (~28 caractères).
  const lines = useMemo(
    () => segments.flatMap((s) => captionChunks(s.text, Number(s.start), Number(s.end))),
    [segments]
  )

  const nowY = height * NOW_RATIO
  const yOf = (t) => nowY + (t - time) * PX_PER_SECOND

  const onPointerDown = (e) => {
    if (e.button !== 0) return
    drag.current = { y: e.clientY, offset, moved: false, segment: e.target.closest('[data-start]')?.dataset.start }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const onPointerMove = (e) => {
    if (!drag.current) return
    const dy = e.clientY - drag.current.y
    if (!drag.current.moved && Math.abs(dy) < 4) return
    drag.current.moved = true
    setDragging(true)
    onChange(clampOffset(drag.current.offset + dy / PX_PER_SECOND))
  }

  const onPointerUp = (e) => {
    const state = drag.current
    drag.current = null
    setDragging(false)
    if (!state) return
    e.currentTarget.releasePointerCapture?.(e.pointerId)
    if (state.moved) {
      onCommit(clampOffset(state.offset + (e.clientY - state.y) / PX_PER_SECOND))
    } else if (state.segment != null) {
      // Clic sur une phrase : « c'est elle que j'entends maintenant ».
      const value = clampOffset(time - Number(state.segment))
      onChange(value)
      onCommit(value)
    }
  }

  const nudge = (delta) => {
    const value = clampOffset(offset + delta)
    onChange(value)
    onCommit(value)
  }

  const clipTop = yOf(clipStart)
  const clipBottom = yOf(clipEnd)

  return (
    <div className={cn('flex min-h-0 flex-col overflow-hidden rounded-xl bg-white ring-1 ring-zinc-200', className)}>
      <div className="border-b border-zinc-100 px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-zinc-900">Transcription</span>
          <div className="flex items-center gap-2">
            <span className={cn('text-xs tabular-nums', offset ? 'font-medium text-zinc-900' : 'text-zinc-400')}>{formatOffset(offset)}</span>
            {onOpenScript && (
              <button type="button" onClick={onOpenScript} className="icon-button !h-6 !w-6" aria-label="Voir le script du clip" title="Voir le titre, les hashtags et le script">
                <FileText size={12} />
              </button>
            )}
          </div>
        </div>
        <div className="mt-2 flex items-center gap-1">
          <button type="button" className="action-button-ghost btn-sm !px-1.5 !py-0.5 text-[11px]" onClick={() => nudge(-1)} title="Plus tôt de 1 s">−1</button>
          <button type="button" className="icon-button !h-6 !w-6" onClick={() => nudge(-0.1)} aria-label="Plus tôt de 0,1 s" title="Plus tôt de 0,1 s"><Minus size={12} /></button>
          <button type="button" className="icon-button !h-6 !w-6" onClick={() => nudge(0.1)} aria-label="Plus tard de 0,1 s" title="Plus tard de 0,1 s"><Plus size={12} /></button>
          <button type="button" className="action-button-ghost btn-sm !px-1.5 !py-0.5 text-[11px]" onClick={() => nudge(1)} title="Plus tard de 1 s">+1</button>
          <button type="button" className="icon-button ml-auto !h-6 !w-6" onClick={() => nudge(-offset)} disabled={!offset} aria-label="Remettre à zéro" title="Remettre à zéro"><RotateCcw size={12} /></button>
        </div>
      </div>

      <div
        ref={boxRef}
        className={cn('relative min-h-0 flex-1 touch-none select-none overflow-hidden bg-zinc-50', dragging ? 'cursor-grabbing' : 'cursor-grab')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {/* Hors du clip : grisé */}
        <div className="pointer-events-none absolute inset-x-0 top-0 bg-zinc-200/60" style={{ height: Math.max(0, clipTop) }} />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-zinc-200/60" style={{ top: Math.max(0, clipBottom) }} />
        <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-zinc-400" style={{ top: clipTop }}>
          <span className="absolute right-1 -top-4 text-[10px] text-zinc-500">début du clip</span>
        </div>
        <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-zinc-400" style={{ top: clipBottom }}>
          <span className="absolute right-1 top-0.5 text-[10px] text-zinc-500">fin du clip</span>
        </div>

        {lines.map((s, i) => {
          const start = s.start + offset
          const end = s.end + offset
          const top = yOf(start)
          const h = Math.max(18, (end - start) * PX_PER_SECOND - 2)
          if (top > height + 40 || top + h < -40) return null
          const active = time >= start && time < end
          const outside = end <= clipStart || start >= clipEnd
          return (
            <div
              key={`${s.start}-${i}`}
              data-start={s.start}
              className={cn(
                'absolute left-2 right-2 overflow-hidden rounded-md px-2 py-1 text-[12px] leading-snug transition-[top] duration-200 ease-linear',
                active ? 'bg-zinc-900 text-white shadow' : 'bg-white text-zinc-700 ring-1 ring-zinc-200 hover:ring-zinc-400',
                outside && !active && 'opacity-50'
              )}
              style={{ top, height: h }}
              title="Clic : cette phrase est dite maintenant"
            >
              <div dir="auto" className="line-clamp-2">{s.text}</div>
            </div>
          )
        })}

        {/* Ligne « maintenant » */}
        <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-rose-500" style={{ top: nowY }}>
          <span className="absolute left-1 -top-2.5 rounded bg-rose-500 px-1 text-[10px] font-medium tabular-nums text-white">{formatClock(time)}</span>
        </div>
      </div>

      <p className="border-t border-zinc-100 px-3 py-2 text-[11px] leading-snug text-zinc-500">
        Fais glisser le texte jusqu’à ce que la phrase entendue soit sur la ligne rouge, ou clique-la. Molette : 0,1 s (Maj : 1 s). S’applique à toute la vidéo.
      </p>
    </div>
  )
}
