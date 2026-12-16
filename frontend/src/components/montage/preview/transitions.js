/*
 * Imitation CSS des transitions xfade (aperçu du montage et vignettes de l'inspecteur).
 * Le rendu ffmpeg peut légèrement différer.
 */

/** Styles d'une transition à l'avancement p (0 → 1) : nouvel élément (cur) et précédent (prev). */
export function transitionStyles(type, p) {
  const out = { cur: {}, prev: {}, prevOnTop: false, color: null, colorOpacity: 0 }
  const pct = (v) => `${(v * 100).toFixed(2)}%`
  switch (type) {
    case 'slideleft':
    case 'smoothleft':
      out.cur.transform = `translateX(${pct(1 - p)})`
      out.prev.transform = `translateX(${pct(-p)})`
      break
    case 'slideright':
    case 'smoothright':
      out.cur.transform = `translateX(${pct(p - 1)})`
      out.prev.transform = `translateX(${pct(p)})`
      break
    case 'slideup':
    case 'smoothup':
      out.cur.transform = `translateY(${pct(1 - p)})`
      out.prev.transform = `translateY(${pct(-p)})`
      break
    case 'slidedown':
    case 'smoothdown':
      out.cur.transform = `translateY(${pct(p - 1)})`
      out.prev.transform = `translateY(${pct(p)})`
      break
    case 'coverleft':
      out.cur.transform = `translateX(${pct(1 - p)})`
      break
    case 'coverright':
      out.cur.transform = `translateX(${pct(p - 1)})`
      break
    case 'revealleft':
      out.prevOnTop = true
      out.prev.transform = `translateX(${pct(-p)})`
      break
    case 'revealright':
      out.prevOnTop = true
      out.prev.transform = `translateX(${pct(p)})`
      break
    case 'wipeleft':
      out.cur.clipPath = `inset(0 0 0 ${pct(1 - p)})`
      break
    case 'wiperight':
      out.cur.clipPath = `inset(0 ${pct(1 - p)} 0 0)`
      break
    case 'wipeup':
      out.cur.clipPath = `inset(${pct(1 - p)} 0 0 0)`
      break
    case 'wipedown':
      out.cur.clipPath = `inset(0 0 ${pct(1 - p)} 0)`
      break
    case 'diagtl':
      out.cur.clipPath = `polygon(0 0, ${pct(p * 2)} 0, 0 ${pct(p * 2)})`
      break
    case 'diagbr':
      out.cur.clipPath = `polygon(100% 100%, ${pct(1 - p * 2)} 100%, 100% ${pct(1 - p * 2)})`
      break
    case 'vertopen':
      out.cur.clipPath = `inset(0 ${pct((1 - p) / 2)})`
      break
    case 'horzopen':
      out.cur.clipPath = `inset(${pct((1 - p) / 2)} 0)`
      break
    case 'rectcrop':
      out.cur.clipPath = `inset(${pct((1 - p) / 2)})`
      break
    case 'circleopen':
    case 'circlecrop':
    case 'radial':
      out.cur.clipPath = `circle(${pct(p * 0.75)} at 50% 50%)`
      break
    case 'circleclose':
      out.prevOnTop = true
      out.prev.clipPath = `circle(${pct((1 - p) * 0.75)} at 50% 50%)`
      break
    case 'zoomin':
      out.cur.opacity = p
      out.prev.transform = `scale(${1 + p * 0.6})`
      break
    case 'squeezeh':
      out.prev.transform = `scaleX(${Math.max(0.001, 1 - p)})`
      out.prevOnTop = true
      break
    case 'squeezev':
      out.prev.transform = `scaleY(${Math.max(0.001, 1 - p)})`
      out.prevOnTop = true
      break
    case 'fadeblack':
    case 'fadewhite':
      out.color = type === 'fadeblack' ? '#000' : '#fff'
      out.colorOpacity = 1 - Math.abs(2 * p - 1)
      out.cur.opacity = p >= 0.5 ? 1 : 0
      break
    case 'pixelize':
    case 'hblur':
      out.cur.opacity = p
      out.cur.filter = `blur(${(1 - p) * 8}px)`
      out.prev.filter = `blur(${p * 8}px)`
      break
    case 'cut':
      out.cur.opacity = p >= 0.5 ? 1 : 0
      break
    default:
      out.cur.opacity = p
  }
  return out
}

/** Transitions que l'aperçu ne reproduit qu'approximativement (fondu à la place). */
export const APPROX_TRANSITIONS = new Set(['hlslice', 'distance', 'pixelize'])

const kebab = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
const declarations = (style) =>
  Object.entries(style)
    .map(([k, v]) => `${kebab(k)}:${v}`)
    .join(';')

/**
 * Feuille de style des vignettes animées : pour chaque type, des @keyframes pour le
 * nouveau plan (cur), l'ancien (prev) et le voile coloré, calculées avec transitionStyles.
 * Cycle : attente sur A (0-15 %), transition (15-65 %), attente sur B, retour.
 */
export function transitionKeyframesCss(types, prefix = 'mtx') {
  const steps = 10
  const rules = []
  types.forEach((type) => {
    const frames = { cur: [], prev: [], veil: [] }
    for (let i = 0; i <= steps; i += 1) {
      const p = i / steps
      const at = (15 + p * 50).toFixed(1)
      const s = transitionStyles(type, p)
      frames.cur.push(`${at}%{${declarations(s.cur)}}`)
      frames.prev.push(`${at}%{${declarations(s.prev)}}`)
      if (s.color) frames.veil.push(`${at}%{opacity:${s.colorOpacity}}`)
    }
    const s0 = transitionStyles(type, 0)
    const s1 = transitionStyles(type, 1)
    const wrap = (name, list, first, last) =>
      list.length && first
        ? `@keyframes ${prefix}-${type}-${name}{0%{${first}}${list.join('')}95%{${last}}100%{${first}}}`
        : ''
    if (Object.keys(s0.cur).length) rules.push(wrap('cur', frames.cur, declarations(s0.cur), declarations(s1.cur)))
    if (Object.keys(s0.prev).length) rules.push(wrap('prev', frames.prev, declarations(s0.prev), declarations(s1.prev)))
    if (s0.color) rules.push(wrap('veil', frames.veil, 'opacity:0', 'opacity:0'))
  })
  return rules.filter(Boolean).join('\n')
}
