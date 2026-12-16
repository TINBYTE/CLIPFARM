import { DEFAULT_ADJUST } from '../../../lib/montage'

/** « Looks » rapides : filtre + réglages de l'image combinés. */
export const LOOKS = [
  { id: 'natural', label: 'Naturel', filter: 'none', adjust: {} },
  { id: 'pop', label: 'Éclat', filter: 'vivid', adjust: { contrast: 1.08, brightness: 0.02 } },
  { id: 'cine', label: 'Ciné', filter: 'cinema', adjust: { contrast: 1.1, saturation: 0.9, vignette: 0.35 } },
  { id: 'golden', label: 'Doré', filter: 'warm', adjust: { brightness: 0.03, saturation: 1.15, vignette: 0.2 } },
  { id: 'nordic', label: 'Nordique', filter: 'cool', adjust: { contrast: 1.08, saturation: 0.85 } },
  { id: 'soft', label: 'Doux', filter: 'matte', adjust: { brightness: 0.04, contrast: 0.92 } },
  { id: 'retro', label: 'Rétro grain', filter: 'vintage', adjust: { grain: 16, vignette: 0.4 } },
  { id: 'noir', label: 'Noir intense', filter: 'noir', adjust: { contrast: 1.15, vignette: 0.5, grain: 8 } },
]

export const lookPatch = (look) => ({ filter: look.filter, adjust: { ...DEFAULT_ADJUST, ...look.adjust } })

const close = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-3

export function sameAdjust(a, b) {
  const x = { ...DEFAULT_ADJUST, ...(a || {}) }
  const y = { ...DEFAULT_ADJUST, ...(b || {}) }
  return Object.keys(DEFAULT_ADJUST).every((k) => close(x[k], y[k]))
}

export function activeLook(item) {
  return LOOKS.find((l) => (item.filter || 'none') === l.filter && sameAdjust(item.adjust, l.adjust))?.id || null
}

/** Préréglages Ken Burns. */
export const KEN_BURNS = [
  { dir: 'in', amount: 0.06, label: 'Doux' },
  { dir: 'in', amount: 0.15, label: 'Moyen' },
  { dir: 'in', amount: 0.3, label: 'Fort' },
  { dir: 'out', amount: 0.06, label: 'Doux' },
  { dir: 'out', amount: 0.15, label: 'Moyen' },
  { dir: 'out', amount: 0.3, label: 'Fort' },
]

export const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]

/** Valeurs par défaut de chaque section (bouton « Réinitialiser »). */
export const sectionDefaults = (item) => ({
  speed: { speed: 1, reverse: false, boomerang: false, freeze_end: 0 },
  audio: { muted: false, volume: 1, audio_fade_in: 0, audio_fade_out: 0 },
  framing: { fit: 'inherit', rotate: 0, flip_h: false, flip_v: false, crop_zoom: 1, crop_x: 0.5, crop_y: 0.5 },
  motion: { ken_burns: item.kind === 'image' ? 'in' : 'none', ken_burns_amount: 0.12, fade_in: 0, fade_out: 0 },
  color: { filter: 'none', adjust: { ...DEFAULT_ADJUST } },
  adjust: { adjust: { ...DEFAULT_ADJUST } },
})

const EMPTY = { ken_burns: 'none', fit: 'inherit', filter: 'none' }

/** La section diffère-t-elle de ses valeurs par défaut ? */
export function isDirty(item, defaults) {
  return Object.entries(defaults).some(([key, def]) => {
    const v = item[key]
    if (key === 'adjust') return !sameAdjust(v, def)
    if (typeof def === 'number') return !close(Number(v ?? def), def)
    if (typeof def === 'boolean') return Boolean(v) !== def
    return (v || EMPTY[key]) !== def
  })
}
