/*
 * Style des textes (titre et textes libres) : polices, contour, ombre, coins arrondis,
 * alignement, majuscules et animations d'entrée / de sortie.
 * Même table et mêmes calculs que Scripts/MODULE3/vertical_editor.py (text_style,
 * FONTS, _text_image_steps) : l'aperçu reproduit le rendu ffmpeg.
 */

// id, libellé, famille CSS, largeur moyenne d'un caractère / taille (normal, gras), gras propre à la police.
export const FONTS = [
  { id: 'arial', label: 'Arial', css: 'Arial, "DejaVu Sans", sans-serif', w: [0.56, 0.59], bold: true },
  { id: 'arial_black', label: 'Arial Black', css: '"Arial Black", Arial, sans-serif', w: [0.67, 0.67], bold: false },
  { id: 'impact', label: 'Impact', css: 'Impact, "Arial Narrow", sans-serif', w: [0.48, 0.48], bold: false },
  { id: 'bahnschrift', label: 'Bahnschrift', css: 'Bahnschrift, "DIN Alternate", sans-serif', w: [0.55, 0.58], bold: true },
  { id: 'segoe', label: 'Segoe UI', css: '"Segoe UI", system-ui, sans-serif', w: [0.55, 0.58], bold: true },
  { id: 'segoe_black', label: 'Segoe UI Black', css: '"Segoe UI Black", "Segoe UI", sans-serif', w: [0.61, 0.61], bold: false },
  { id: 'verdana', label: 'Verdana', css: 'Verdana, sans-serif', w: [0.63, 0.69], bold: true },
  { id: 'trebuchet', label: 'Trebuchet', css: '"Trebuchet MS", sans-serif', w: [0.55, 0.57], bold: true },
  { id: 'georgia', label: 'Georgia', css: 'Georgia, serif', w: [0.56, 0.64], bold: true },
  { id: 'comic', label: 'Comic Sans', css: '"Comic Sans MS", cursive', w: [0.58, 0.62], bold: true },
  { id: 'courier', label: 'Courier New', css: '"Courier New", monospace', w: [0.68, 0.68], bold: true },
  { id: 'tahoma', label: 'Tahoma', css: 'Tahoma, sans-serif', w: [0.55, 0.62], bold: true },
]
const UPPERCASE_WIDTH = 1.15

export const ANIMATIONS_IN = [
  { value: 'none', label: 'Aucune' },
  { value: 'fade', label: 'Fondu' },
  { value: 'pop', label: 'Pop (rebond)' },
  { value: 'zoom', label: 'Zoom avant' },
  { value: 'slide_up', label: 'Glisse vers le haut' },
  { value: 'slide_down', label: 'Glisse vers le bas' },
  { value: 'slide_left', label: 'Glisse depuis la droite' },
  { value: 'slide_right', label: 'Glisse depuis la gauche' },
]
export const ANIMATIONS_OUT = [
  { value: 'none', label: 'Aucune' },
  { value: 'fade', label: 'Fondu' },
  { value: 'zoom', label: 'Zoom arrière' },
  { value: 'slide_up', label: 'Part vers le haut' },
  { value: 'slide_down', label: 'Part vers le bas' },
  { value: 'slide_left', label: 'Part vers la gauche' },
  { value: 'slide_right', label: 'Part vers la droite' },
]

const fontOf = (id) => FONTS.find((f) => f.id === id) || FONTS[0]
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/** Options normalisées (mêmes défauts que text_style côté rendu). */
export function textStyle(raw, { bold, stroke }) {
  const r = raw || {}
  return {
    font: fontOf(r.font).id,
    bold: r.bold ?? bold,
    stroke_width: clamp(Number(r.stroke_width ?? stroke) || 0, 0, 20),
    stroke_color: r.stroke_color || '#000000',
    shadow: Boolean(r.shadow),
    radius: clamp(Number(r.radius) || 0, 0, 80),
    align: ['left', 'center', 'right'].includes(r.align) ? r.align : 'center',
    uppercase: Boolean(r.uppercase),
    anim_in: ANIMATIONS_IN.some((a) => a.value === r.anim_in) ? r.anim_in : 'none',
    anim_out: ANIMATIONS_OUT.some((a) => a.value === r.anim_out) ? r.anim_out : 'none',
    anim_duration: clamp(Number(r.anim_duration) || 0.4, 0.1, 2),
  }
}

/** Largeur moyenne d'un caractère / taille (règle de retour à la ligne du titre). */
export function charWidth(style) {
  const font = fontOf(style?.font)
  return font.w[style?.bold ? 1 : 0] * (style?.uppercase ? UPPERCASE_WIDTH : 1)
}

/** Styles CSS de l'aperçu pour un texte de ``size`` px (échelle ``scale``). */
export function textCss(style, size, scale) {
  const font = fontOf(style.font)
  const css = {
    fontFamily: font.css,
    fontWeight: style.bold && font.bold ? 700 : 400,
    textTransform: style.uppercase ? 'uppercase' : 'none',
    textAlign: style.align,
    borderRadius: style.radius * scale,
  }
  if (style.stroke_width > 0) {
    // Trait centré sur le contour, peint sous le remplissage : largeur visible = stroke_width.
    css.WebkitTextStroke = `${style.stroke_width * 2 * scale}px ${style.stroke_color}`
    css.paintOrder = 'stroke fill'
  }
  if (style.shadow) {
    const offset = Math.max(2, Math.round(size * 0.05)) * scale
    const blur = Math.max(1, Math.round(size * 0.06)) * scale
    css.textShadow = `${offset}px ${offset}px ${blur * 2}px rgba(0, 0, 0, 0.7)`
  }
  return css
}

/**
 * État d'animation à l'instant ``elapsed`` (s) pour un élément visible de ``start`` à ``end``.
 * Retourne { opacity, scale, dx, dy } (dx/dy en px de sortie), comme les filtres ffmpeg.
 */
export function animState(style, elapsed, start, end, outW, outH) {
  const dur = Math.min(style.anim_duration, Math.max(0.05, end - start) / 2)
  const p = clamp((elapsed - start) / dur, 0, 1)
  const q = clamp((elapsed - (end - dur)) / dur, 0, 1)
  let opacity = 1
  let scale = 1
  let dx = 0
  let dy = 0
  const easeIn = (1 - p) ** 3
  const easeOut = q ** 3
  const shiftV = 0.08 * outH
  const shiftH = 0.25 * outW
  if (style.anim_in !== 'none') opacity *= clamp((elapsed - start) / (dur * (style.anim_in === 'pop' ? 0.5 : 1)), 0, 1)
  if (style.anim_out !== 'none') opacity *= 1 - q
  if (style.anim_in === 'zoom') scale *= 0.6 + 0.4 * (1 - (1 - p) ** 3)
  if (style.anim_in === 'pop') scale *= Math.max(0.05, 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2)
  if (style.anim_out === 'zoom') scale *= 1 - 0.4 * q ** 2
  if (style.anim_in === 'slide_up') dy += shiftV * easeIn
  if (style.anim_in === 'slide_down') dy -= shiftV * easeIn
  if (style.anim_in === 'slide_left') dx += shiftH * easeIn
  if (style.anim_in === 'slide_right') dx -= shiftH * easeIn
  if (style.anim_out === 'slide_up') dy -= shiftV * easeOut
  if (style.anim_out === 'slide_down') dy += shiftV * easeOut
  if (style.anim_out === 'slide_left') dx -= shiftH * easeOut
  if (style.anim_out === 'slide_right') dx += shiftH * easeOut
  return { opacity, scale, dx, dy }
}
