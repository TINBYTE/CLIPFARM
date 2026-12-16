import React, { useEffect, useState } from 'react'
import { ChevronDown, RotateCcw } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { Switch } from '../../editor/controls'

const OPEN_KEY = 'clipfarm.montageInspector.open'
const readOpen = () => {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) || '{}') || {}
  } catch {
    return {}
  }
}
const writeOpen = (id, open) => {
  try {
    localStorage.setItem(OPEN_KEY, JSON.stringify({ ...readOpen(), [id]: open }))
  } catch {
    /* stockage indisponible */
  }
}

/**
 * Section repliable compacte de l'inspecteur : icône, titre, pastille de valeur,
 * bouton « Réinitialiser » (si la section diffère des valeurs par défaut) et
 * interrupteur optionnel. L'état ouvert/fermé est mémorisé par section.
 */
export function InspectorSection({ id, title, icon: Icon, badge, defaultOpen = true, dirty, onReset, enabled, onToggle, children }) {
  const [open, setOpen] = useState(() => {
    const saved = id ? readOpen()[id] : undefined
    return saved ?? defaultOpen
  })
  const active = enabled ?? true
  useEffect(() => {
    if (enabled) setOpen(true)
  }, [enabled])
  const toggleOpen = () =>
    setOpen((v) => {
      if (id) writeOpen(id, !v)
      return !v
    })
  return (
    <section className="border-b border-zinc-100 last:border-b-0">
      <div className="flex items-center gap-1.5 py-2 pl-4 pr-3">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left" onClick={toggleOpen} aria-expanded={open}>
          {Icon && (
            <span className={cn('flex h-6 w-6 shrink-0 items-center justify-center rounded-md', dirty ? 'bg-zinc-900 text-white' : 'bg-zinc-100 text-zinc-500')}>
              <Icon size={13} />
            </span>
          )}
          <h3 className="truncate text-[12.5px] font-semibold text-zinc-900">{title}</h3>
          {badge != null && badge !== '' && <span className="truncate rounded-full bg-zinc-100 px-1.5 text-[10px] font-medium text-zinc-600">{badge}</span>}
          <ChevronDown size={14} className={cn('ml-auto shrink-0 text-zinc-400 transition', open && 'rotate-180')} />
        </button>
        {onReset && dirty && (
          <button
            type="button"
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900"
            onClick={onReset}
            title={`Réinitialiser « ${title} »`}
            aria-label={`Réinitialiser ${title}`}
          >
            <RotateCcw size={12} />
          </button>
        )}
        {onToggle && (
          <Switch
            checked={Boolean(enabled)}
            onChange={(v) => {
              onToggle(v)
              if (v) setOpen(true)
            }}
            label={title}
          />
        )}
      </div>
      {open && active && <div className="space-y-3 px-4 pb-3.5">{children}</div>}
    </section>
  )
}

/** Petit libellé de sous-groupe. */
export function FieldLabel({ children, className }) {
  return <div className={cn('mb-1 text-[11px] font-medium text-zinc-500', className)}>{children}</div>
}

/**
 * Curseur + champ numérique. Les valeurs sont dans l'unité affichée (ex. % ou s) ;
 * le champ accepte la virgule et est borné à [min, max] (ou inputMin / inputMax).
 */
export function SliderField({ label, value, min, max, step = 1, onChange, unit = '', format, input = true, inputMin, inputMax, hint }) {
  const [draft, setDraft] = useState(null)
  const decimals = String(step).includes('.') ? String(step).split('.')[1].length : 0
  const shown = draft ?? (Number.isFinite(Number(value)) ? Number(Number(value).toFixed(decimals)) : '')
  const commit = () => {
    if (draft == null) return
    const n = Number(String(draft).replace(',', '.'))
    setDraft(null)
    if (draft === '' || !Number.isFinite(n)) return
    const lo = inputMin ?? min
    const hi = inputMax ?? max
    onChange(Math.min(hi, Math.max(lo, n)))
  }
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
        <span className="truncate text-zinc-600">
          {label}
          {hint && <span className="ml-1 text-[10px] text-zinc-400">{hint}</span>}
        </span>
        {input ? (
          <label className="flex shrink-0 items-center gap-0.5 rounded-md bg-zinc-100 pr-1.5 focus-within:ring-2 focus-within:ring-zinc-900/10">
            <input
              className="h-6 w-12 bg-transparent px-1.5 text-right font-mono text-[11px] tabular-nums text-zinc-900 outline-none"
              inputMode="decimal"
              value={shown}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') {
                  setDraft(null)
                  e.currentTarget.blur()
                }
              }}
              aria-label={label}
            />
            {unit && <span className="text-[10px] text-zinc-400">{unit}</span>}
          </label>
        ) : (
          <span className="shrink-0 tabular-nums text-zinc-400">{format ? format(value) : value}</span>
        )}
      </div>
      <input type="range" min={min} max={max} step={step} value={Math.min(max, Math.max(min, Number(value) || 0))} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} />
    </div>
  )
}

/** Pastille de préréglage. */
export function Chip({ active, children, className, ...props }) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ring-1 transition',
        active ? 'bg-zinc-900 text-white ring-zinc-900' : 'text-zinc-700 ring-zinc-200 hover:ring-zinc-400',
        className
      )}
      {...props}
    >
      {children}
    </button>
  )
}
