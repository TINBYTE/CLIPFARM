import React, { useEffect, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '../../lib/utils'

/** Section repliable du panneau de réglages ; l'interrupteur active/désactive l'outil. */
export function Section({ title, icon: Icon, enabled, onToggle, defaultOpen = true, badge, children }) {
  const [open, setOpen] = useState(defaultOpen)
  const active = enabled ?? true
  // Outil activé après coup (réglages chargés, style rapide…) : on ouvre la section.
  useEffect(() => {
    if (enabled) setOpen(true)
  }, [enabled])
  return (
    <section className="border-b border-zinc-100 last:border-b-0">
      <div className="flex items-center gap-2 px-5 py-3.5">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 text-left" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {Icon && <Icon size={14} className="shrink-0 text-zinc-500" />}
          <h3 className="truncate text-[13px] font-semibold text-zinc-900">{title}</h3>
          {badge != null && badge !== '' && <span className="rounded-full bg-zinc-100 px-1.5 text-[10px] font-medium text-zinc-600">{badge}</span>}
          <ChevronDown size={14} className={cn('ml-auto shrink-0 text-zinc-400 transition', open && 'rotate-180')} />
        </button>
        {onToggle && <Switch checked={enabled} onChange={(v) => { onToggle(v); if (v) setOpen(true) }} label={title} />}
      </div>
      {open && active && <div className="space-y-3.5 px-5 pb-4">{children}</div>}
    </section>
  )
}

export function Switch({ checked, onChange, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn('relative h-5 w-9 shrink-0 rounded-full transition', checked ? 'bg-zinc-900' : 'bg-zinc-200')}
    >
      <span className={cn('absolute left-0 top-0.5 h-4 w-4 rounded-full bg-white shadow transition-transform', checked ? 'translate-x-[18px]' : 'translate-x-0.5')} />
    </button>
  )
}

export function Toggle({ label, checked, onChange, hint }) {
  return (
    <label className="flex items-start justify-between gap-3 text-xs text-zinc-600">
      <span>
        {label}
        {hint && <span className="block text-[11px] text-zinc-400">{hint}</span>}
      </span>
      <Switch checked={checked} onChange={onChange} label={label} />
    </label>
  )
}

export function Slider({ label, value, min, max, step = 1, onChange, format = (v) => v }) {
  return (
    <label className="block">
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="text-zinc-600">{label}</span>
        <span className="tabular-nums text-zinc-400">{format(value)}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}

export function Segmented({ value, options, onChange, label }) {
  return (
    <div className="segmented w-full" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} className="flex-1" title={o.title}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function ColorRow({ label, value, swatches, onChange, alpha = false }) {
  const base = String(value || '#000000').slice(0, 7)
  const suffix = alpha ? String(value || '').slice(7) : ''
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-xs text-zinc-600">{label}</span>
      <div className="flex items-center gap-1.5">
        {swatches.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={c}
            onClick={() => onChange(c + suffix)}
            className={cn('h-5 w-5 rounded-full ring-1 ring-zinc-200 transition', base.toLowerCase() === c ? 'ring-2 ring-zinc-900 ring-offset-1' : 'hover:scale-110')}
            style={{ background: c }}
          />
        ))}
        <label className="relative h-5 w-5 cursor-pointer overflow-hidden rounded-full ring-1 ring-zinc-200" title="Autre couleur" style={{ background: 'conic-gradient(red, yellow, lime, aqua, blue, magenta, red)' }}>
          <input type="color" value={base} onChange={(e) => onChange(e.target.value + suffix)} className="absolute inset-0 cursor-pointer opacity-0" />
        </label>
      </div>
    </div>
  )
}

/** Champ de secondes compact (accepte « 12.5 » ou « 1:05.2 »). */
export function SecondsInput({ value, onChange, placeholder = '—', className }) {
  const [draft, setDraft] = useState(null)
  const shown = draft ?? (value == null || value === '' ? '' : formatSeconds(value))
  return (
    <input
      className={cn('input h-8 font-mono text-xs', className)}
      value={shown}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft != null) onChange(parseSeconds(draft))
        setDraft(null)
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

export const formatSeconds = (value) => {
  const t = Math.max(0, Number(value) || 0)
  const m = Math.floor(t / 60)
  const s = (t - m * 60).toFixed(1).padStart(4, '0')
  return m ? `${m}:${s}` : (t).toFixed(1)
}

export const parseSeconds = (text) => {
  const raw = String(text ?? '').trim().replace(',', '.')
  if (!raw) return null
  const parts = raw.split(':')
  if (parts.some((p) => p === '' || Number.isNaN(Number(p)))) return null
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0)
}
