import React, { useRef, useState } from 'react'
import { cn } from '../../../lib/utils'

/**
 * Poignée de redimensionnement.
 * - direction « x » : glisser horizontalement (largeur d'un panneau latéral) ;
 * - direction « y » : glisser verticalement (hauteur de la timeline).
 * `sign` inverse le sens (panneau à droite / en bas : tirer vers la gauche / le haut agrandit).
 * Double-clic : taille par défaut.
 */
export default function ResizeHandle({ direction = 'x', value, onChange, onReset, sign = 1, label }) {
  const drag = useRef(null)
  const [active, setActive] = useState(false)
  const horizontal = direction === 'x'

  const onPointerDown = (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    drag.current = { start: horizontal ? e.clientX : e.clientY, value }
    e.currentTarget.setPointerCapture?.(e.pointerId)
    setActive(true)
    document.body.style.cursor = horizontal ? 'col-resize' : 'row-resize'
    document.body.style.userSelect = 'none'
  }
  const onPointerMove = (e) => {
    if (!drag.current) return
    const delta = (horizontal ? e.clientX : e.clientY) - drag.current.start
    onChange(drag.current.value + delta * sign)
  }
  const end = () => {
    if (!drag.current) return
    drag.current = null
    setActive(false)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }
  const onKeyDown = (e) => {
    const step = e.shiftKey ? 40 : 10
    const keys = horizontal ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    if (!keys.includes(e.key)) return
    e.preventDefault()
    e.stopPropagation()
    onChange(value + (e.key === keys[1] ? step : -step) * sign)
  }

  return (
    <div
      role="separator"
      aria-orientation={horizontal ? 'vertical' : 'horizontal'}
      aria-label={label}
      aria-valuenow={value}
      tabIndex={0}
      title={`${label} · double-clic : taille par défaut`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
      className={cn(
        'group relative z-30 hidden shrink-0 touch-none outline-none lg:block',
        horizontal ? 'w-1 cursor-col-resize' : 'h-1 cursor-row-resize'
      )}
    >
      {/* Zone de saisie élargie, trait fin visible */}
      <div className={cn('absolute', horizontal ? '-left-1.5 -right-1.5 inset-y-0' : '-top-1.5 -bottom-1.5 inset-x-0')} />
      <div
        className={cn(
          'absolute transition-colors',
          horizontal ? 'inset-y-0 left-1/2 w-px -translate-x-1/2' : 'inset-x-0 top-1/2 h-px -translate-y-1/2',
          active ? 'bg-sky-500' : 'bg-zinc-200 group-hover:bg-sky-400 group-focus-visible:bg-sky-500'
        )}
        style={active ? { [horizontal ? 'width' : 'height']: 3 } : undefined}
      />
    </div>
  )
}
