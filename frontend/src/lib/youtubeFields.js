/** Champs YouTube communs à plusieurs clips. Limites : mêmes règles que youtube_publish.py (clean_tags). */
export const TITLE_MAX = 100
export const DESCRIPTION_MAX = 4900
export const TAGS_MAX = 500
const TAG_MAX = 100

const size = (text) => [...text].length

/** Un titre par ligne ; lignes vides ignorées, titres trop longs coupés. */
export const parseTitles = (text) =>
  String(text || '')
    .split('\n')
    .map((t) => [...t.replace(/\s+/g, ' ').trim()].slice(0, TITLE_MAX).join('').trim())
    .filter(Boolean)

/** Suite pseudo-aléatoire reproductible : même tirage à chaque affichage tant que la graine ne change pas. */
function seededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Tire un titre au hasard pour chacun des count clips, sans répétition tant que la liste suffit.
 * Liste trop courte : elle est retirée au sort et réutilisée (repeat), ou les derniers clips n'en reçoivent pas.
 */
export function drawTitles(titles, count, seed, repeat) {
  const random = seededRandom(seed)
  const drawn = []
  while (titles.length && drawn.length < count) {
    const round = [...titles]
    for (let i = round.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1))
      ;[round[i], round[j]] = [round[j], round[i]]
    }
    drawn.push(...round)
    if (!repeat) break
  }
  return drawn.slice(0, count)
}

/** « voyage, maroc food » -> ['voyage', 'maroc food'] : sans « # » ni doublon. */
export function parseTags(text) {
  const seen = new Set()
  return String(text || '')
    .split(/[,،;\n]/)
    .map((t) => t.replace(/[<>"]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^#+\s*/, ''))
    .filter((t) => {
      const key = t.toLowerCase()
      if (!t || size(t) > TAG_MAX || (size(t) < 2 && t.charCodeAt(0) < 128) || seen.has(key)) return false
      seen.add(key)
      return true
    })
}

/** Longueur comptée par YouTube : séparateurs compris, +2 pour un mot-clé qui contient un espace. */
export const tagsLength = (tags) => tags.reduce((sum, t, i) => sum + size(t) + (t.includes(' ') ? 2 : 0) + (i ? 1 : 0), 0)

/** Garde les premiers mots-clés qui tiennent dans la limite. */
export function fitTags(tags) {
  const kept = []
  for (const tag of tags) {
    if (tagsLength([...kept, tag]) > TAGS_MAX) break
    kept.push(tag)
  }
  return kept
}

/** Description finale d'un clip : texte commun ajouté avant les hashtags, ou à la place de tout. */
export function mergeDescription(clip, common, replace) {
  const text = common.trim()
  if (!text) return clip.description
  return (replace ? text : [clip.body, text, clip.hashtags].filter(Boolean).join('\n\n')).slice(0, DESCRIPTION_MAX)
}

/** Mots-clés finaux d'un clip : les communs d'abord, pour qu'ils passent toujours la limite. */
export function mergeTags(clip, common, replace) {
  const tags = parseTags(common)
  if (!tags.length) return clip.tags
  return fitTags(replace ? tags : parseTags([...tags, ...clip.tags].join(',')))
}
