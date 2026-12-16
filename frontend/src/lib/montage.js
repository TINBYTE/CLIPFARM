/*
 * Modèle de la page Montage. Les durées et transitions suivent exactement
 * backend/apps/videos/montage.py (item_duration, build_assembly) pour que
 * l'aperçu, la timeline et le rendu tombent au même instant.
 */
import { normalizeExtras } from '../components/editor/EditorTools'

export const REVERSE_MAX_SECONDS = 6
export const DEFAULT_IMAGE_DURATION = 4

export const newId = () => Math.random().toString(36).slice(2, 10)
const num = (value, fallback, low = -Infinity, high = Infinity) => {
  const n = Number(value)
  return Math.min(high, Math.max(low, Number.isFinite(n) ? n : fallback))
}

/* ------------------------------------------------------------------ Filtres et transitions */

// css : approximation de l'aperçu (le rendu utilise les filtres ffmpeg équivalents).
export const COLOR_FILTERS = [
  { id: 'none', label: 'Aucun', css: '' },
  { id: 'bw', label: 'Noir & blanc', css: 'grayscale(1)' },
  { id: 'noir', label: 'Noir', css: 'grayscale(1) contrast(1.35) brightness(0.97)' },
  { id: 'sepia', label: 'Sépia', css: 'sepia(1)' },
  { id: 'vintage', label: 'Vintage', css: 'sepia(0.35) contrast(1.1) saturate(0.8) brightness(1.05)' },
  { id: 'retro', label: 'Rétro', css: 'sepia(0.45) contrast(1.15) saturate(0.7)' },
  { id: 'warm', label: 'Chaud', css: 'sepia(0.2) saturate(1.2) hue-rotate(-8deg)' },
  { id: 'cool', label: 'Froid', css: 'saturate(1.05) hue-rotate(12deg) brightness(1.02)' },
  { id: 'vivid', label: 'Éclatant', css: 'saturate(1.55) contrast(1.08)' },
  { id: 'dramatic', label: 'Dramatique', css: 'contrast(1.4) saturate(0.85)' },
  { id: 'matte', label: 'Mat', css: 'contrast(0.85) brightness(1.04) saturate(0.8)' },
  { id: 'cinema', label: 'Cinéma', css: 'contrast(1.15) saturate(0.9) hue-rotate(-10deg)' },
  { id: 'invert', label: 'Négatif', css: 'invert(1)' },
]

export const TRANSITIONS = [
  { id: 'cut', label: 'Coupe', group: 'Base' },
  { id: 'fade', label: 'Fondu', group: 'Base' },
  { id: 'dissolve', label: 'Dissolution', group: 'Base' },
  { id: 'fadeblack', label: 'Fondu noir', group: 'Base' },
  { id: 'fadewhite', label: 'Fondu blanc', group: 'Base' },
  { id: 'slideleft', label: 'Glisser ←', group: 'Glisser' },
  { id: 'slideright', label: 'Glisser →', group: 'Glisser' },
  { id: 'slideup', label: 'Glisser ↑', group: 'Glisser' },
  { id: 'slidedown', label: 'Glisser ↓', group: 'Glisser' },
  { id: 'smoothleft', label: 'Fluide ←', group: 'Glisser' },
  { id: 'smoothright', label: 'Fluide →', group: 'Glisser' },
  { id: 'smoothup', label: 'Fluide ↑', group: 'Glisser' },
  { id: 'smoothdown', label: 'Fluide ↓', group: 'Glisser' },
  { id: 'coverleft', label: 'Couvrir ←', group: 'Glisser' },
  { id: 'coverright', label: 'Couvrir →', group: 'Glisser' },
  { id: 'revealleft', label: 'Révéler ←', group: 'Glisser' },
  { id: 'revealright', label: 'Révéler →', group: 'Glisser' },
  { id: 'wipeleft', label: 'Volet ←', group: 'Volets' },
  { id: 'wiperight', label: 'Volet →', group: 'Volets' },
  { id: 'wipeup', label: 'Volet ↑', group: 'Volets' },
  { id: 'wipedown', label: 'Volet ↓', group: 'Volets' },
  { id: 'diagtl', label: 'Diagonale ↖', group: 'Volets' },
  { id: 'diagbr', label: 'Diagonale ↘', group: 'Volets' },
  { id: 'vertopen', label: 'Ouverture vert.', group: 'Volets' },
  { id: 'horzopen', label: 'Ouverture horiz.', group: 'Volets' },
  { id: 'hlslice', label: 'Lamelles', group: 'Volets' },
  { id: 'circleopen', label: 'Cercle ouvre', group: 'Formes' },
  { id: 'circleclose', label: 'Cercle ferme', group: 'Formes' },
  { id: 'circlecrop', label: 'Iris', group: 'Formes' },
  { id: 'rectcrop', label: 'Rectangle', group: 'Formes' },
  { id: 'radial', label: 'Radial', group: 'Formes' },
  { id: 'zoomin', label: 'Zoom', group: 'Effets' },
  { id: 'pixelize', label: 'Pixels', group: 'Effets' },
  { id: 'hblur', label: 'Flou', group: 'Effets' },
  { id: 'distance', label: 'Distance', group: 'Effets' },
  { id: 'squeezeh', label: 'Écraser H', group: 'Effets' },
  { id: 'squeezev', label: 'Écraser V', group: 'Effets' },
]
export const transitionLabel = (id) => TRANSITIONS.find((t) => t.id === id)?.label || 'Coupe'

export const DEFAULT_ADJUST = { brightness: 0, contrast: 1, saturation: 1, gamma: 1, hue: 0, blur: 0, sharpen: 0, grain: 0, vignette: 0 }

/* ------------------------------------------------------------------ Éléments */

export function makeItem(media) {
  const isImage = media.kind === 'image'
  const sourceDuration = Number(media.duration) || null
  return {
    id: newId(),
    path: media.path,
    url: media.url,
    name: media.name,
    kind: isImage ? 'image' : 'video',
    source_duration: sourceDuration,
    in: 0,
    out: isImage ? null : sourceDuration,
    duration: isImage ? DEFAULT_IMAGE_DURATION : null,
    speed: 1,
    volume: 1,
    muted: false,
    fit: 'inherit',
    filter: 'none',
    adjust: { ...DEFAULT_ADJUST },
    rotate: 0,
    flip_h: false,
    flip_v: false,
    crop_zoom: 1,
    crop_x: 0.5,
    crop_y: 0.5,
    ken_burns: isImage ? 'in' : 'none',
    ken_burns_amount: 0.12,
    reverse: false,
    boomerang: false,
    freeze_end: 0,
    fade_in: 0,
    fade_out: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    text: { content: '', position: 'bottom', size: 72, color: '#ffffff', bg_color: '#00000000' },
    transition: { type: 'cut', duration: 0.5 },
  }
}

/** Fenêtre lue dans la source : [début, longueur]. */
export function itemWindow(item) {
  if (item.kind === 'image') return [0, num(item.duration, DEFAULT_IMAGE_DURATION, 0.5, 60)]
  const total = Number(item.source_duration) || 3600
  const start = num(item.in, 0, 0, Math.max(0, total - 0.1))
  const end = num(item.out ?? total, total, start + 0.1, total)
  return [start, end - start]
}

/** Durée du segment rendu (même calcul que item_duration côté serveur). */
export function itemDuration(item) {
  let [, length] = itemWindow(item)
  if (item.kind === 'image') return length
  if (item.reverse || item.boomerang) length = Math.min(length, REVERSE_MAX_SECONDS)
  length /= num(item.speed, 1, 0.25, 4)
  if (item.boomerang) length *= 2
  return length + num(item.freeze_end, 0, 0, 10)
}

/** Positions de chaque élément sur la timeline du montage (avant vitesse globale). */
export function layoutTimeline(items) {
  const durations = items.map(itemDuration)
  const starts = []
  const overlaps = [] // overlaps[i] = transition entre i et i+1 (s)
  let cursor = 0
  items.forEach((item, i) => {
    starts.push(cursor)
    if (i < items.length - 1) {
      const t = item.transition || {}
      const limit = Math.min(durations[i], durations[i + 1]) / 2 - 0.05
      const d = !t.type || t.type === 'cut' ? 0 : Math.min(num(t.duration, 0.5, 0.1, 3), limit)
      const overlap = d >= 0.1 ? d : 0
      overlaps.push(overlap)
      cursor += durations[i] - overlap
    } else {
      cursor += durations[i]
    }
  })
  return { durations, starts, overlaps, total: cursor }
}

/** Élément affiché à l'instant t (le dernier commencé). */
export function indexAt(layout, t) {
  let index = 0
  layout.starts.forEach((s, i) => {
    if (t >= s - 1e-6) index = i
  })
  return index
}

/** Temps dans la source pour un temps local du segment (aperçu : l'inversion n'est pas jouée). */
export function sourceTime(item, local) {
  const [start, length] = itemWindow(item)
  if (item.kind === 'image') return 0
  const speed = num(item.speed, 1, 0.25, 4)
  const playable = Math.min(length, item.reverse || item.boomerang ? REVERSE_MAX_SECONDS : length)
  let t = local * speed
  if (item.boomerang) {
    const span = playable * 2
    t = Math.min(t, span)
    t = t <= playable ? t : span - t
  } else if (item.reverse) {
    t = Math.max(0, playable - Math.min(t, playable))
  }
  return start + Math.min(Math.max(0, t), playable)
}

/** Durée jouée (hors arrêt sur image) : au-delà, l'image est figée. */
export function movingDuration(item) {
  return itemDuration(item) - (item.kind === 'image' ? 0 : num(item.freeze_end, 0, 0, 10))
}

export function filterCss(item, scale = 1) {
  const preset = COLOR_FILTERS.find((f) => f.id === item.filter)?.css || ''
  const a = { ...DEFAULT_ADJUST, ...(item.adjust || {}) }
  const parts = [preset]
  if (a.brightness) parts.push(`brightness(${1 + Number(a.brightness)})`)
  if (Number(a.contrast) !== 1) parts.push(`contrast(${a.contrast})`)
  if (Number(a.saturation) !== 1) parts.push(`saturate(${a.saturation})`)
  if (Number(a.hue)) parts.push(`hue-rotate(${a.hue}deg)`)
  if (Number(a.blur) > 0) parts.push(`blur(${Number(a.blur) * scale}px)`)
  return parts.filter(Boolean).join(' ')
}

/* ------------------------------------------------------------------ Projet */

export const DEFAULT_PROJECT = {
  extras: normalizeExtras({ output: { preset: '9x16', fit: 'blur', quality: 'standard' }, effects: { loudnorm: true } }),
  title_enabled: false,
  title_text: '',
  title_font_size: 64,
  title_position_y: 220,
  title_color: '#ffffff',
  title_bg_color: '#000000b3',
  speed_factor: 1,
  mirror_enabled: false,
  mirror_direction: 'horizontal',
  bar_color: '#000000',
  render_mode: 'blur',
}

export function normalizeProject(saved) {
  const s = saved || {}
  const project = { ...DEFAULT_PROJECT, ...s, extras: normalizeExtras(s.extras || DEFAULT_PROJECT.extras) }
  project.render_mode = project.extras.output.fit
  return project
}

export function normalizeItem(item) {
  const base = makeItem({ path: item.path, url: item.url, name: item.name, kind: item.kind, duration: item.source_duration })
  return {
    ...base,
    ...item,
    adjust: { ...DEFAULT_ADJUST, ...(item.adjust || {}) },
    text: { ...base.text, ...(item.text || {}) },
    transition: { ...base.transition, ...(item.transition || {}) },
  }
}
