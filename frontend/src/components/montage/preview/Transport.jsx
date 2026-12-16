import React from 'react'
import {
  ChevronFirst,
  ChevronLast,
  Info,
  Maximize,
  Minimize,
  Pause,
  Play,
  Repeat,
  Repeat1,
  SkipBack,
  SkipForward,
  StepBack,
  StepForward,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { cn } from '../../../lib/utils'
import { timecode } from './timecode'

export const RATES = [0.5, 1, 2]
export const ZOOMS = [
  { value: 'fit', label: 'Ajuster' },
  { value: 0.5, label: '50 %' },
  { value: 1, label: '100 %' },
]

function TButton({ dark, active, className, children, ...props }) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition disabled:cursor-not-allowed disabled:opacity-40',
        dark ? 'text-zinc-300 hover:bg-white/10 hover:text-white' : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900',
        active && (dark ? '!bg-white/15 !text-white' : '!bg-zinc-900 !text-white'),
        className
      )}
      {...props}
    >
      {children}
    </button>
  )
}

const selectCls = (dark) =>
  cn(
    'h-7 shrink-0 cursor-pointer rounded-md border-0 bg-transparent px-1 text-[11px] font-medium tabular-nums outline-none transition focus:ring-2 focus:ring-zinc-900/10',
    dark ? 'text-zinc-200 hover:bg-white/10 [&>option]:text-zinc-900' : 'text-zinc-600 hover:bg-zinc-200/70'
  )

/** Barre de transport de l'aperçu (façon logiciel de montage). */
export default function Transport({
  dark,
  playing,
  time,
  total,
  elapsed,
  finalTotal,
  starts,
  loopRange,
  canPlay,
  onScrub,
  onToggle,
  onStart,
  onEnd,
  onPrevClip,
  onNextClip,
  onStep,
  loop,
  onLoop,
  rate,
  onRate,
  volume,
  muted,
  onVolume,
  onMute,
  zoom,
  onZoom,
  showInfo,
  onInfo,
  fullscreen,
  onFullscreen,
}) {
  const span = total || 1
  const VolumeIcon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  const loopTitle = loop === 'all' ? 'Boucle : tout le montage' : loop === 'clip' ? 'Boucle : clip sélectionné' : 'Boucle désactivée'
  return (
    <div className={cn('mt-3 w-full max-w-[560px] select-none', dark && 'max-w-[900px]')} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2">
        <span className={cn('w-[4.6rem] shrink-0 font-mono text-[11px] tabular-nums', dark ? 'text-white' : 'text-zinc-900')} title="Position (mm:ss:images)">
          {timecode(elapsed)}
        </span>
        <div className="relative flex min-w-0 flex-1 items-center">
          {/* Repères de début de clip et zone de boucle, derrière le curseur. */}
          <div className="pointer-events-none absolute inset-x-[7px] top-1/2 h-3 -translate-y-1/2">
            {loopRange && (
              <div
                className="absolute inset-y-0 rounded-sm bg-sky-400/30 ring-1 ring-sky-400/60"
                style={{ left: `${(loopRange[0] / span) * 100}%`, width: `${((loopRange[1] - loopRange[0]) / span) * 100}%` }}
              />
            )}
            {starts.slice(1).map((s, i) => (
              <div key={i} className={cn('absolute inset-y-0 w-px', dark ? 'bg-white/30' : 'bg-zinc-400/60')} style={{ left: `${(s / span) * 100}%` }} />
            ))}
          </div>
          <input
            type="range"
            className="relative w-full"
            min={0}
            max={span}
            step={0.01}
            value={Math.min(time, span)}
            onChange={(e) => onScrub(Number(e.target.value))}
            aria-label="Position de lecture"
            disabled={!canPlay}
          />
        </div>
        <span className={cn('w-[4.6rem] shrink-0 text-right font-mono text-[11px] tabular-nums', dark ? 'text-zinc-400' : 'text-zinc-400')} title="Durée finale">
          {timecode(finalTotal)}
        </span>
      </div>

      <div className="mt-1 flex flex-wrap items-center gap-0.5">
        <TButton dark={dark} onClick={onStart} disabled={!canPlay} title="Début (Origine)" aria-label="Aller au début"><ChevronFirst size={15} /></TButton>
        <TButton dark={dark} onClick={onPrevClip} disabled={!canPlay} title="Clip précédent" aria-label="Clip précédent"><SkipBack size={14} /></TButton>
        <TButton dark={dark} onClick={() => onStep(-1)} disabled={!canPlay} title="Image précédente ( , )" aria-label="Image précédente"><StepBack size={14} /></TButton>
        <button
          type="button"
          onClick={onToggle}
          disabled={!canPlay}
          className={cn(
            'mx-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition disabled:opacity-40',
            dark ? 'bg-white text-zinc-900 hover:bg-zinc-200' : 'bg-zinc-900 text-white hover:bg-zinc-700'
          )}
          aria-label={playing ? 'Pause' : 'Lecture'}
          title="Lecture / pause (Espace · K pause · L lecture)"
        >
          {playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" className="ml-0.5" />}
        </button>
        <TButton dark={dark} onClick={() => onStep(1)} disabled={!canPlay} title="Image suivante ( . )" aria-label="Image suivante"><StepForward size={14} /></TButton>
        <TButton dark={dark} onClick={onNextClip} disabled={!canPlay} title="Clip suivant" aria-label="Clip suivant"><SkipForward size={14} /></TButton>
        <TButton dark={dark} onClick={onEnd} disabled={!canPlay} title="Fin (Fin)" aria-label="Aller à la fin"><ChevronLast size={15} /></TButton>

        <div className="ml-auto flex items-center gap-0.5">
          <TButton dark={dark} active={loop !== 'off'} onClick={onLoop} title={`${loopTitle} — cliquer pour changer`} aria-label={loopTitle}>
            {loop === 'clip' ? <Repeat1 size={14} /> : <Repeat size={14} />}
          </TButton>
          <select className={selectCls(dark)} value={rate} onChange={(e) => onRate(Number(e.target.value))} title="Vitesse de l’aperçu (n’affecte pas le rendu)" aria-label="Vitesse de l’aperçu">
            {RATES.map((r) => (
              <option key={r} value={r}>{r}×</option>
            ))}
          </select>
          <div className="group flex items-center">
            <TButton dark={dark} onClick={onMute} title={muted ? 'Activer le son' : 'Couper le son'} aria-label={muted ? 'Activer le son' : 'Couper le son'}>
              <VolumeIcon size={14} />
            </TButton>
            <input
              type="range"
              className="!w-16"
              style={{ width: 64 }}
              min={0}
              max={1}
              step={0.05}
              value={muted ? 0 : volume}
              onChange={(e) => onVolume(Number(e.target.value))}
              aria-label="Volume de l’aperçu"
              title={`Volume de l’aperçu : ${Math.round((muted ? 0 : volume) * 100)} %`}
            />
          </div>
          <select
            className={selectCls(dark)}
            value={String(zoom)}
            onChange={(e) => onZoom(e.target.value === 'fit' ? 'fit' : Number(e.target.value))}
            title="Zoom de l’aperçu"
            aria-label="Zoom de l’aperçu"
          >
            {ZOOMS.map((z) => (
              <option key={z.label} value={String(z.value)}>{z.label}</option>
            ))}
          </select>
          <TButton dark={dark} active={showInfo} onClick={onInfo} title={showInfo ? 'Masquer le nom du clip' : 'Afficher le nom du clip'} aria-label="Infos du clip">
            <Info size={14} />
          </TButton>
          <TButton dark={dark} onClick={onFullscreen} title={fullscreen ? 'Quitter le plein écran' : 'Plein écran'} aria-label={fullscreen ? 'Quitter le plein écran' : 'Plein écran'}>
            {fullscreen ? <Minimize size={14} /> : <Maximize size={14} />}
          </TButton>
        </div>
      </div>
    </div>
  )
}
