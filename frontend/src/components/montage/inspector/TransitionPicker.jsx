import React from 'react'
import { cn } from '../../../lib/utils'
import { TRANSITIONS } from '../../../lib/montage'
import { APPROX_TRANSITIONS, transitionKeyframesCss, transitionStyles } from '../preview/transitions'

const CYCLE = 1.6 // s
// Image fixe (hors survol) en cours de transition : p = 0,35 → 15 % + 0,35 × 50 % du cycle.
const REST_P = 0.35
const REST_DELAY = `-${(CYCLE * (0.15 + REST_P * 0.5)).toFixed(3)}s`

const KEYFRAMES = transitionKeyframesCss(
  TRANSITIONS.map((t) => t.id),
  'mtx'
)
const SHEET = `${KEYFRAMES}
.mtx-tile .mtx-pane{animation-duration:${CYCLE}s;animation-timing-function:linear;animation-iteration-count:infinite;animation-delay:${REST_DELAY};animation-play-state:paused}
.mtx-tile:hover .mtx-pane,.mtx-tile:focus-visible .mtx-pane{animation-delay:0s;animation-play-state:running}
@media (prefers-reduced-motion: reduce){.mtx-tile:hover .mtx-pane{animation-play-state:paused}}`

const PANE_A = 'linear-gradient(135deg,#fbbf24,#f43f5e)'
const PANE_B = 'linear-gradient(135deg,#38bdf8,#6366f1)'

function Tile({ t, active, onClick, frames }) {
  const rest = transitionStyles(t.id, REST_P)
  const anim = (name, has) => (has ? { animationName: `mtx-${t.id}-${name}` } : {})
  // Images des clips teintées (A chaud, B froid) pour bien distinguer les deux plans.
  const paneStyle = (img, fallback, tint) => ({
    background: img ? `linear-gradient(${tint}, ${tint}), center / cover no-repeat url("${img}")` : fallback,
  })
  return (
    <button
      type="button"
      onClick={onClick}
      title={APPROX_TRANSITIONS.has(t.id) ? `${t.label} (aperçu approximatif, visible au rendu)` : t.label}
      aria-pressed={active}
      className={cn('mtx-tile group overflow-hidden rounded-md text-center ring-1 transition', active ? 'ring-2 ring-zinc-900' : 'ring-zinc-200 hover:ring-zinc-400')}
    >
      <div className="relative h-9 w-full overflow-hidden bg-zinc-900">
        <div
          className="mtx-pane absolute inset-0"
          style={{ ...paneStyle(frames[0], PANE_A, 'rgba(251,146,60,.45)'), ...rest.prev, zIndex: rest.prevOnTop ? 2 : 1, ...anim('prev', Object.keys(rest.prev).length) }}
        />
        <div
          className="mtx-pane absolute inset-0"
          style={{ ...paneStyle(frames[1], PANE_B, 'rgba(56,189,248,.45)'), ...rest.cur, zIndex: rest.prevOnTop ? 1 : 2, ...anim('cur', Object.keys(rest.cur).length) }}
        />
        {rest.color && (
          <div className="mtx-pane absolute inset-0" style={{ background: rest.color, opacity: rest.colorOpacity, zIndex: 3, ...anim('veil', true) }} />
        )}
        <span className="absolute bottom-0.5 left-1 z-10 text-[8px] font-bold text-white/80 drop-shadow">A</span>
        <span className="absolute bottom-0.5 right-1 z-10 text-[8px] font-bold text-white/80 drop-shadow">B</span>
      </div>
      <div className={cn('truncate px-0.5 py-0.5 text-[10px]', active ? 'bg-zinc-900 font-medium text-white' : 'text-zinc-600')}>{t.label}</div>
    </button>
  )
}

/**
 * Grille de transitions : chaque vignette joue la transition (clip A → clip B) au survol,
 * avec la même imitation CSS que l'aperçu. frames : [image A, image B] optionnelles.
 */
export default function TransitionPicker({ value, onPick, frames = [] }) {
  const groups = [...new Set(TRANSITIONS.map((t) => t.group))]
  return (
    <div className="space-y-2.5">
      <style>{SHEET}</style>
      {groups.map((group) => (
        <div key={group}>
          <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-zinc-400">{group}</div>
          <div className="grid grid-cols-4 gap-1.5">
            {TRANSITIONS.filter((t) => t.group === group).map((t) => (
              <Tile key={t.id} t={t} active={value === t.id} onClick={() => onPick(t.id)} frames={frames} />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
