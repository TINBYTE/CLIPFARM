import React, { useRef } from 'react'
import { cn } from '../../../lib/utils'

/**
 * Vue d'ensemble = barre de défilement horizontale : tout le montage en miniature,
 * le rectangle bleu est la zone visible (glisser pour se déplacer, cliquer pour y sauter).
 */
export default function Overview({ items, layout, pps, pad, trackWidth, viewLeft, viewWidth, time, selectedId, onScrollTo }) {
  const barRef = useRef(null)
  const dragRef = useRef(null)
  const pct = (px) => `${Math.max(0, Math.min(100, (px / trackWidth) * 100))}%`
  const visibleFraction = Math.min(1, viewWidth / trackWidth)
  const scrollable = visibleFraction < 0.999

  const onPointerDown = (e) => {
    if (e.button !== 0 || !barRef.current) return
    e.preventDefault()
    const rect = barRef.current.getBoundingClientRect()
    const atPx = ((e.clientX - rect.left) / rect.width) * trackWidth
    let startLeft = viewLeft
    if (atPx < viewLeft || atPx > viewLeft + viewWidth) {
      startLeft = atPx - viewWidth / 2
      onScrollTo(startLeft)
    }
    dragRef.current = { x: e.clientX, left: startLeft, width: rect.width }
    e.currentTarget.setPointerCapture?.(e.pointerId)
  }
  const onPointerMove = (e) => {
    const d = dragRef.current
    if (!d) return
    onScrollTo(d.left + ((e.clientX - d.x) / d.width) * trackWidth)
  }
  const end = () => {
    dragRef.current = null
  }

  return (
    <div
      ref={barRef}
      className="relative h-4 flex-1 cursor-pointer select-none overflow-hidden rounded bg-zinc-100 ring-1 ring-inset ring-zinc-200"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      title="Vue d'ensemble : glisser pour faire défiler la timeline"
    >
      {items.map((item, i) => {
        const left = pad + layout.starts[i] * pps
        const right = i < items.length - 1 ? pad + layout.starts[i + 1] * pps : left + layout.durations[i] * pps
        return (
          <div
            key={item.id}
            className={cn('absolute bottom-1 top-1 rounded-[2px] border-r border-white', item.id === selectedId ? 'bg-sky-500' : item.kind === 'image' ? 'bg-zinc-300' : 'bg-zinc-400')}
            style={{ left: pct(left), width: pct(Math.max(1, right - left)) }}
          />
        )
      })}
      <div className="absolute inset-y-0 w-0.5 bg-rose-500" style={{ left: pct(pad + time * pps) }} />
      <div
        className={cn(
          'absolute inset-y-0 rounded border-2 transition-colors',
          scrollable ? 'cursor-grab border-sky-500 bg-sky-500/15 hover:bg-sky-500/25 active:cursor-grabbing' : 'border-transparent'
        )}
        style={{ left: pct(viewLeft), width: `max(14px, ${visibleFraction * 100}%)` }}
      />
    </div>
  )
}
