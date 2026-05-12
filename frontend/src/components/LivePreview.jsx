import React, { useRef, useState, useEffect, useMemo, useCallback } from 'react'
import { Volume2, VolumeX, Play, Pause } from 'lucide-react'

function getCaptionChunk(segment, currentAbsoluteTime, maxLen = 28) {
  if (!segment?.text) return null
  const text = segment.text.trim()
  if (text.length <= maxLen) return text

  const words = text.split(/\s+/)
  const chunks = []
  let current = ''

  for (const word of words) {
    const test = current ? `${current} ${word}` : word
    if (test.length <= maxLen) {
      current = test
    } else {
      if (current) chunks.push(current)
      current = word.length > maxLen ? word.slice(0, maxLen) : word
    }
  }
  if (current) chunks.push(current)

  if (chunks.length === 0) return text
  if (chunks.length === 1) return chunks[0]

  const duration = segment.end - segment.start
  const progress = Math.max(0, Math.min(1, (currentAbsoluteTime - segment.start) / duration))
  const idx = Math.min(chunks.length - 1, Math.floor(progress * chunks.length))
  return chunks[idx]
}

export default function LivePreview({ clip, settings }) {
  const PREVIEW_WIDTH = 180
  const PREVIEW_HEIGHT = 320
  const videoRef = useRef(null)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [isPlaying, setIsPlaying] = useState(false)
  const [isMuted, setIsMuted] = useState(true)

  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const handleTimeUpdate = () => setCurrentTime(video.currentTime)
    const handleLoadedMetadata = () => setDuration(video.duration || 0)
    const handlePlay = () => setIsPlaying(true)
    const handlePause = () => setIsPlaying(false)

    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('loadedmetadata', handleLoadedMetadata)
    video.addEventListener('play', handlePlay)
    video.addEventListener('pause', handlePause)

    return () => {
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('loadedmetadata', handleLoadedMetadata)
      video.removeEventListener('play', handlePlay)
      video.removeEventListener('pause', handlePause)
    }
  }, [clip?.id])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) video.play()
    else video.pause()
  }, [])

  const toggleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    video.muted = !video.muted
    setIsMuted(video.muted)
  }, [])

  const handleSeek = useCallback((e) => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = Number(e.target.value)
    setCurrentTime(video.currentTime)
  }, [])

  if (!clip) {
    return (
      <div style={{ width: PREVIEW_WIDTH, height: PREVIEW_HEIGHT }} className="bg-slate-900 border-2 border-slate-700 rounded-lg flex items-center justify-center">
        <p className="text-slate-400 text-[10px] uppercase font-bold text-center px-4">Aucun clip sélectionné</p>
      </div>
    )
  }

  const videoUrl = clip.video_url || `/media/${clip.file_path}`
  const mirrorTransform = settings?.mirror_enabled
    ? settings?.mirror_direction === 'vertical'
      ? 'scaleY(-1)'
      : 'scaleX(-1)'
    : 'none'
  const captionBottom = settings?.captions_position_v ?? 80

  // Calculate real start offset of the clip file vs original video
  // The clip is centered on the moment's midpoint, not on moment.start_time
  const momentStart = clip.moment?.start_time || 0
  const momentEnd = clip.moment?.end_time || 0
  const momentLength = Math.max(1.0, momentEnd - momentStart)
  const clipDuration = clip.metadata?.duration || momentLength
  const half = clipDuration / 2
  const midpoint = momentStart + momentLength / 2
  const calculatedStart = Math.max(0.0, midpoint - half)
  const clipStart = clip.metadata?.start_offset ?? calculatedStart
  const absoluteTime = currentTime + clipStart
  const segments = clip.segments || []

  const activeSegment = useMemo(() => {
    if (!segments.length) return null
    return segments.find(
      (seg) => absoluteTime >= seg.start && absoluteTime < seg.end
    ) || null
  }, [segments, absoluteTime])

  const captionText = getCaptionChunk(activeSegment, absoluteTime)
    || clip.moment?.transcript_excerpt
    || clip.ai_title
    || 'Aperçu du clip'

  // Determine caption style class based on settings
  const getCaptionClass = () => {
    const base = 'font-black text-center uppercase leading-tight'
    switch (settings?.captions_style) {
      case 'minimal_top':
        return `${base} tracking-widest`
      case 'word_highlight':
        return `${base} tracking-wide`
      case 'karaoke':
        return `${base} tracking-wide`
      case 'typewriter':
        return `${base} font-mono`
      default:
        return base
    }
  }

  return (
    <div className="space-y-4">
      {/* Preview Container */}
      <div
        style={{
          width: PREVIEW_WIDTH,
          height: PREVIEW_HEIGHT,
          position: 'relative',
        }}
        className="bg-slate-900 border-2 border-slate-700 rounded-lg overflow-hidden mx-auto shadow-2xl"
      >
        {/* Video Player Wrapper — transform isolated so overlays & controls are not affected */}
        <div style={{ width: '100%', height: '100%', transform: mirrorTransform }}>
          <video
            ref={videoRef}
            src={videoUrl}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
            }}
            muted={isMuted}
            playsInline
            preload="metadata"
            className="bg-black"
            onClick={togglePlay}
          />
        </div>

        {/* Mirror Indicator */}
        {settings?.mirror_enabled && settings?.mirror_direction !== 'vertical' && (
          <div className="absolute top-2 right-2 bg-indigo-600 text-white px-1.5 py-0.5 rounded text-[7px] font-black uppercase">
            H-Flip
          </div>
        )}
        {settings?.mirror_enabled && settings?.mirror_direction === 'vertical' && (
          <div className="absolute top-2 right-2 bg-indigo-600 text-white px-1.5 py-0.5 rounded text-[7px] font-black uppercase">
            V-Flip
          </div>
        )}

        {/* Speed Overlay */}
        {settings?.speed_enabled && settings?.speed_factor !== 1.0 && (
          <div className="absolute bottom-8 left-2 bg-emerald-600 text-white px-1.5 py-0.5 rounded text-[7px] font-black uppercase">
            {settings?.speed_factor}x
          </div>
        )}

        {/* Captions Overlay */}
        {settings?.captions_enabled && (
          <div
            className="absolute left-0 right-0 p-2 space-y-1 pointer-events-none"
            style={
              settings?.captions_style === 'minimal_top'
                ? { top: '12px' }
                : { bottom: `${captionBottom}px` }
            }
          >
            <div
              style={{
                fontSize: `${Math.max(8, settings?.captions_font_size / 6)}px`,
                color: settings?.captions_color,
                backgroundColor: settings?.captions_style === 'minimal_top' ? 'transparent' : settings?.captions_bg_color,
                padding: '4px 6px',
                textShadow: settings?.captions_style === 'minimal_top' ? `0 1px 3px ${settings?.captions_bg_color}` : 'none',
              }}
              className={getCaptionClass()}
            >
              {captionText}
            </div>
          </div>
        )}

        {/* Title Overlay */}
        {settings?.title_enabled && settings?.title_text && (
          <div
            style={{
              position: 'absolute',
              top: `${settings?.title_position_y / 3}px`,
              left: 0,
              right: 0,
              fontSize: `${Math.max(8, settings?.title_font_size / 6)}px`,
              color: settings?.title_color,
              backgroundColor: settings?.title_bg_color,
              padding: '4px 6px',
              textAlign: 'center',
            }}
            className="font-black uppercase line-clamp-2 pointer-events-none"
          >
            {settings?.title_text}
          </div>
        )}

        {/* Logo Placeholder */}
        {settings?.logo_enabled && (
          <div
            style={{
              position: 'absolute',
              opacity: settings?.logo_opacity,
              width: '30px',
              height: '30px',
              ...(
                settings?.logo_position === 'top_left' ? { top: '8px', left: '8px' } :
                settings?.logo_position === 'top_right' ? { top: '8px', right: '8px' } :
                settings?.logo_position === 'bottom_left' ? { bottom: '8px', left: '8px' } :
                settings?.logo_position === 'bottom_right' ? { bottom: '8px', right: '8px' } :
                { top: '8px', right: '8px' }
              ),
            }}
            className="bg-indigo-500 rounded border-2 border-indigo-300 flex items-center justify-center text-white text-[6px] font-black pointer-events-none"
          >
            LOGO
          </div>
        )}

        {/* Music Indicator */}
        {settings?.music_enabled && (
          <div className="absolute top-2 left-2 bg-emerald-600 text-white px-1.5 py-0.5 rounded text-[7px] font-black uppercase flex items-center gap-1 pointer-events-none">
            <Volume2 size={8} />
            Music
          </div>
        )}

        {/* Custom Controls Bar */}
        <div className="absolute bottom-0 left-0 right-0 bg-black/70 flex items-center gap-1.5 px-1.5 py-1">
          <button
            onClick={togglePlay}
            className="text-white hover:text-indigo-300 transition-colors"
            title={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? <Pause size={14} /> : <Play size={14} />}
          </button>

          <input
            type="range"
            min={0}
            max={duration || 1}
            step={0.1}
            value={currentTime}
            onChange={handleSeek}
            className="flex-1 h-1 bg-slate-500 rounded-lg appearance-none cursor-pointer"
            style={{ accentColor: '#4f46e5' }}
          />

          <button
            onClick={toggleMute}
            className="text-white hover:text-indigo-300 transition-colors"
            title={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted ? <VolumeX size={14} /> : <Volume2 size={14} />}
          </button>
        </div>
      </div>

      {/* Preview Info */}
      <div className="bg-slate-50 border-2 border-slate-200 p-3 rounded text-center space-y-1">
        <div className="text-[9px] font-black uppercase tracking-widest text-indigo-600">Live Preview</div>
        <div className="text-[8px] text-slate-500 font-medium">{clip.ai_title || 'Sans titre'}</div>
        <div className="text-[7px] text-slate-400">{clip.duration || 'N/A'} sec</div>
      </div>
    </div>
  )
}
