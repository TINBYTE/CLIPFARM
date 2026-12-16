import React from 'react'
import { ANIMATIONS_IN, ANIMATIONS_OUT, FONTS, textStyle } from '../../lib/textStyle'
import { ColorRow, Segmented, SecondsInput, Slider, Toggle } from './controls'

const STROKE_COLORS = ['#000000', '#ffffff', '#e11d48', '#facc15']

function Select({ label, value, options, onChange, styleOf }) {
  return (
    <label className="flex items-center justify-between gap-3 text-xs text-zinc-600">
      <span className="shrink-0">{label}</span>
      <select className="input h-8 min-w-0 flex-1 text-xs" value={value} onChange={(e) => onChange(e.target.value)}>
        {options.map((o) => (
          <option key={o.value} value={o.value} style={styleOf?.(o)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  )
}

/**
 * Réglages de style d'un texte : police, gras, majuscules, alignement, contour, ombre,
 * coins arrondis (si fond), animations. ``value`` = objet brut enregistré (extras.title ou
 * élément texte), ``onChange(patch)`` le complète. ``defaults`` : { bold, stroke }.
 */
export default function TextStyleControls({ value, onChange, defaults, hasBox }) {
  const style = textStyle(value, defaults)
  const animated = style.anim_in !== 'none' || style.anim_out !== 'none'
  return (
    <div className="space-y-3">
      <Select
        label="Police"
        value={style.font}
        options={FONTS.map((f) => ({ value: f.id, label: f.label, css: f.css }))}
        styleOf={(o) => ({ fontFamily: o.css })}
        onChange={(v) => onChange({ font: v })}
      />
      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
        <Toggle label="Gras" checked={style.bold} onChange={(v) => onChange({ bold: v })} />
        <Toggle label="MAJUSCULES" checked={style.uppercase} onChange={(v) => onChange({ uppercase: v })} />
      </div>
      <Segmented
        label="Alignement"
        value={style.align}
        onChange={(v) => onChange({ align: v })}
        options={[
          { value: 'left', label: 'Gauche' },
          { value: 'center', label: 'Centre' },
          { value: 'right', label: 'Droite' },
        ]}
      />
      <Slider label="Contour" value={style.stroke_width} min={0} max={12} onChange={(v) => onChange({ stroke_width: v })} format={(v) => (v ? `${v}px` : 'aucun')} />
      {style.stroke_width > 0 && (
        <ColorRow label="Couleur du contour" value={style.stroke_color} swatches={STROKE_COLORS} onChange={(v) => onChange({ stroke_color: v })} />
      )}
      <Toggle label="Ombre portée" checked={style.shadow} onChange={(v) => onChange({ shadow: v })} />
      {hasBox && (
        <Slider label="Coins arrondis" value={style.radius} min={0} max={60} onChange={(v) => onChange({ radius: v })} format={(v) => `${v}px`} />
      )}
      <div className="space-y-2 rounded-lg border border-zinc-200 p-2.5">
        <div className="text-[11px] font-medium uppercase tracking-wide text-zinc-400">Animation</div>
        <Select label="Entrée" value={style.anim_in} options={ANIMATIONS_IN} onChange={(v) => onChange({ anim_in: v })} />
        <Select label="Sortie" value={style.anim_out} options={ANIMATIONS_OUT} onChange={(v) => onChange({ anim_out: v })} />
        {animated && (
          <Slider label="Durée" value={style.anim_duration} min={0.1} max={1.5} step={0.05} onChange={(v) => onChange({ anim_duration: v })} format={(v) => `${v.toFixed(2)} s`} />
        )}
      </div>
    </div>
  )
}

/** Début / fin d'affichage (vide = jusqu'à la fin), avec raccourcis sur la position de lecture. */
export function TimingControls({ start, end, onChange, previewElapsed = 0, duration }) {
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-500">
        <label className="space-y-1">
          <span>Apparaît à (s)</span>
          <SecondsInput value={start || 0} onChange={(v) => onChange({ start: v ?? 0 })} />
        </label>
        <label className="space-y-1">
          <span>Disparaît à (vide = fin)</span>
          <SecondsInput value={end} placeholder="fin" onChange={(v) => onChange({ end: v })} />
        </label>
      </div>
      <div className="flex flex-wrap gap-1">
        <button type="button" className="action-button-ghost btn-sm" onClick={() => onChange({ start: Math.max(0, Number(previewElapsed.toFixed(1))) })}>Début = lecture</button>
        <button type="button" className="action-button-ghost btn-sm" onClick={() => onChange({ end: Math.min(duration || 9999, Number(previewElapsed.toFixed(1))) })}>Fin = lecture</button>
        <button type="button" className="action-button-ghost btn-sm" onClick={() => onChange({ start: 0, end: null })}>Tout le clip</button>
      </div>
    </div>
  )
}
