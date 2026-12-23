import React, { memo, useMemo } from 'react'
import { AlertTriangle, Film, Image as ImageIcon, Repeat, Rewind, Snowflake, Type, VolumeX } from 'lucide-react'
import { mediaUrl } from '../../../api/media'
import { cn } from '../../../lib/utils'
import { COLOR_FILTERS, filterCss, itemWindow } from '../../../lib/montage'
import { useFilmstrip } from './thumbs'

/** Nombre de vignettes (par paliers pour réutiliser le cache quand on zoome). */
function tileCount(width) {
  if (width < 70) return 1
  if (width < 150) return 2
  if (width < 260) return 3
  if (width < 420) return 4
  return 6
}

function ClipBlock({ item, missing, index, left, width, duration, selected, inView, onSelectClip, onTrimStart, onDragStartClip }) {
  const isImage = item.kind === 'image'
  const [srcStart, srcLength] = itemWindow(item)
  const n = tileCount(width)
  const times = useMemo(() => {
    if (isImage) return []
    return Array.from({ length: n }, (_, k) => Math.round((srcStart + (srcLength * (k + 0.5)) / n) * 4) / 4)
  }, [isImage, n, srcStart, srcLength])
  const url = mediaUrl(item.url)
  const frames = useFilmstrip(isImage ? null : url, times, inView)
  const filter = filterCss(item) || undefined
  const filterLabel = item.filter && item.filter !== 'none' ? COLOR_FILTERS.find((f) => f.id === item.filter)?.label : ''
  const speed = Number(item.speed) || 1

  return (
    <div
      data-clip
      draggable
      onDragStart={(e) => onDragStartClip(e, index)}
      onClick={(e) => {
        e.stopPropagation()
        onSelectClip(item.id)
      }}
      className={cn(
        'group absolute bottom-1 top-1 cursor-grab overflow-hidden rounded-md border bg-zinc-700 text-white shadow-sm active:cursor-grabbing',
        selected ? 'z-[2] border-sky-300 ring-2 ring-sky-500' : 'z-[1] border-zinc-900/50 hover:border-zinc-400'
      )}
      style={{ left, width: Math.max(12, width - 2) }}
      title={missing ? `${item.name} · fichier introuvable sur le disque` : `${item.name} · ${duration.toFixed(1)} s`}
    >
      {/* Pellicule */}
      <div className="pointer-events-none absolute inset-0 flex" style={{ filter }}>
        {isImage ? (
          <div
            className="h-full flex-1 bg-zinc-600"
            style={inView && url ? { backgroundImage: `url("${url}")`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x' } : undefined}
          />
        ) : (
          times.map((t, k) => (
            <div
              key={k}
              className="h-full flex-1 border-r border-black/30 bg-gradient-to-b from-zinc-600 to-zinc-700 last:border-r-0"
              style={frames[k] ? { backgroundImage: `url(${frames[k]})`, backgroundSize: 'auto 100%', backgroundRepeat: 'repeat-x', backgroundPosition: 'left center' } : undefined}
            />
          ))
        )}
      </div>
      {missing && <div className="pointer-events-none absolute inset-0 bg-rose-700/70" />}
      {/* Infos */}
      <div className="pointer-events-none absolute inset-x-0 top-0 bg-gradient-to-b from-black/75 via-black/40 to-transparent px-2 pb-2 pt-0.5">
        <div className="flex items-center gap-1 text-[10px] text-white/80">
          {missing && <AlertTriangle size={10} className="shrink-0" />}
          {isImage ? <ImageIcon size={10} className="shrink-0" /> : <Film size={10} className="shrink-0" />}
          <span className="tabular-nums">{duration.toFixed(1)} s</span>
          {speed !== 1 && !isImage && <span className="rounded bg-amber-400 px-0.5 text-[9px] font-semibold text-black">{speed}×</span>}
          {item.reverse && <Rewind size={10} className="shrink-0" />}
          {item.boomerang && <Repeat size={10} className="shrink-0" />}
          {Number(item.freeze_end) > 0 && <Snowflake size={10} className="shrink-0" />}
          {item.muted && <VolumeX size={10} className="shrink-0" />}
          {item.text?.content && <Type size={10} className="shrink-0" />}
        </div>
        {width > 46 && (
          <div className="truncate text-[11px] font-medium leading-tight drop-shadow" dir="auto">
            {item.name}
          </div>
        )}
        {filterLabel && width > 46 && <div className="truncate text-[9px] text-sky-200">{filterLabel}</div>}
      </div>
      {/* Poignées de découpe */}
      {!isImage && (
        <div
          data-handle
          className={cn(
            'absolute inset-y-0 left-0 w-2.5 cursor-ew-resize transition-colors hover:bg-sky-400/80',
            selected ? 'bg-sky-500/70' : 'bg-white/0 group-hover:bg-white/25'
          )}
          onPointerDown={(e) => onTrimStart(e, index, 'start')}
          title="Tirer pour couper le début"
        >
          <span className="absolute left-1 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded bg-white/80 opacity-0 group-hover:opacity-100" />
        </div>
      )}
      <div
        data-handle
        className={cn(
          'absolute inset-y-0 right-0 w-2.5 cursor-ew-resize transition-colors hover:bg-sky-400/80',
          selected ? 'bg-sky-500/70' : 'bg-white/0 group-hover:bg-white/25'
        )}
        onPointerDown={(e) => onTrimStart(e, index, 'end')}
        title={isImage ? 'Tirer pour changer la durée' : 'Tirer pour couper la fin'}
      >
        <span className="absolute right-1 top-1/2 h-4 w-0.5 -translate-y-1/2 rounded bg-white/80 opacity-0 group-hover:opacity-100" />
      </div>
    </div>
  )
}

export default memo(ClipBlock)
