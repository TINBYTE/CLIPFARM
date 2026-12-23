import React, { useState } from 'react'
import { Film } from 'lucide-react'
import { cn } from '../../lib/utils'
import { formatDuration } from '../common/ui'

/** Miniature YouTube (métadonnées yt-dlp) avec durée, repli sur une icône. */
export default function VideoThumb({ video, className }) {
  const [failed, setFailed] = useState(false)
  return (
    <div className={cn('relative aspect-video shrink-0 overflow-hidden rounded-lg bg-zinc-100', className)}>
      {video?.thumbnail && !failed ? (
        <img src={video.thumbnail} alt="" loading="lazy" referrerPolicy="no-referrer" className="h-full w-full object-cover" onError={() => setFailed(true)} />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-zinc-300">
          <Film size={20} />
        </div>
      )}
      {video?.duration ? (
        <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 py-px text-[10px] font-medium tabular-nums text-white">
          {formatDuration(video.duration)}
        </span>
      ) : null}
    </div>
  )
}
