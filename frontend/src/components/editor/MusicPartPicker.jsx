import React, { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, Pause, Play } from 'lucide-react'
import { mediaUrl } from '../../api/media'
import { SecondsInput, formatSeconds } from './controls'

const BARS = 140

/** { duration, peaks: 0..1 × BARS } d'un fichier audio, calculé dans le navigateur. */
async function loadWaveform(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  // 8 kHz : largement assez pour un dessin, et peu de mémoire même pour une longue musique.
  const buffer = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await response.arrayBuffer())
  const samples = buffer.getChannelData(0)
  const size = samples.length / BARS
  const peaks = Array.from({ length: BARS }, (_, i) => {
    let sum = 0
    const from = Math.floor(i * size)
    const to = Math.max(from + 1, Math.floor((i + 1) * size))
    for (let j = from; j < to; j += 1) sum += (samples[j] || 0) ** 2
    return Math.sqrt(sum / (to - from))
  })
  const max = Math.max(...peaks) || 1
  return { duration: buffer.duration, peaks: peaks.map((p) => p / max) }
}

/** Choix de la partie de la musique : fenêtre de la durée du clip, à glisser sur la forme d'onde. */
export default function MusicPartPicker({ url, start, clipDuration, onChange }) {
  const src = mediaUrl(url)
  const box = useRef(null)
  const audio = useRef(null)
  const drag = useRef(null)
  const [draft, setDraft] = useState(null) // début pendant le glissement
  const [position, setPosition] = useState(null) // écoute en cours (s)
  const wave = useQuery({ queryKey: ['waveform', src], queryFn: () => loadWaveform(src), staleTime: Infinity, retry: 1 })

  const duration = wave.data?.duration || 0
  const from = draft ?? Math.max(0, Number(start) || 0)
  const length = Math.max(1, Number(clipDuration) || 15)
  const to = duration ? Math.min(duration, from + length) : from + length
  const clamp = (v) => Math.round(Math.max(0, Math.min(Math.max(0, duration - 1), v)) * 10) / 10

  const stop = () => {
    audio.current?.pause()
    setPosition(null)
  }
  // Autre musique : l'écoute s'arrête.
  useEffect(() => stop, [src])

  const playFrom = (value) => {
    const el = audio.current
    if (!el) return
    el.currentTime = value
    el.play().then(() => setPosition(value)).catch(() => setPosition(null))
  }
  const commit = (value) => {
    const next = clamp(value)
    onChange(next)
    if (position != null) playFrom(next)
  }

  const secondsAt = (event) => {
    const rect = box.current.getBoundingClientRect()
    return ((event.clientX - rect.left) / rect.width) * duration
  }
  const onDown = (event) => {
    if (!duration) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const at = secondsAt(event)
    // Dans la fenêtre : on la déplace ; ailleurs : elle commence à l'endroit cliqué.
    const grab = at >= from && at <= to ? at - from : 0
    drag.current = { grab, value: clamp(at - grab) }
    setDraft(drag.current.value)
  }
  const onMove = (event) => {
    if (!drag.current) return
    drag.current.value = clamp(secondsAt(event) - drag.current.grab)
    setDraft(drag.current.value)
  }
  const onUp = () => {
    if (!drag.current) return
    const { value } = drag.current
    drag.current = null
    setDraft(null)
    commit(value)
  }
  const onKeyDown = (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    event.stopPropagation()
    commit(from + step * (event.shiftKey ? 5 : 0.5))
  }

  const percent = (v) => `${duration ? (100 * v) / duration : 0}%`
  return (
    <div className="space-y-2 rounded-lg border border-zinc-200 p-2.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-zinc-700">Partie de la musique</span>
        {duration > 0 && <span className="tabular-nums text-zinc-500">{formatSeconds(from)} → {formatSeconds(to)}</span>}
      </div>
      <audio
        ref={audio}
        src={src}
        preload="metadata"
        onTimeUpdate={(e) => {
          if (position == null) return
          if (e.currentTarget.currentTime >= to) stop()
          else setPosition(e.currentTarget.currentTime)
        }}
        onEnded={stop}
      />
      {wave.isError ? (
        <p className="text-[11px] text-amber-700">Forme d’onde illisible : indique le début en secondes ci-dessous.</p>
      ) : (
        <div
          ref={box}
          role="slider"
          tabIndex={0}
          aria-label="Début de la partie utilisée"
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(from)}
          aria-valuetext={`de ${formatSeconds(from)} à ${formatSeconds(to)}`}
          className="relative h-14 cursor-grab touch-none select-none overflow-hidden rounded bg-zinc-50 active:cursor-grabbing"
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onKeyDown={onKeyDown}
        >
          {wave.data ? (
            <>
              <div className="absolute inset-0 flex items-center">
                {wave.data.peaks.map((peak, i) => {
                  const at = ((i + 0.5) / BARS) * duration
                  return <span key={i} className={at >= from && at <= to ? 'bg-sky-600' : 'bg-zinc-300'} style={{ flex: '1 1 0', marginRight: 1, height: `${Math.max(4, peak * 90)}%` }} />
                })}
              </div>
              <div className="absolute inset-y-0 rounded border-2 border-sky-600 bg-sky-500/10" style={{ left: percent(from), width: percent(to - from), minWidth: 6 }} />
              {position != null && <div className="absolute inset-y-0 w-0.5 bg-rose-500" style={{ left: percent(position) }} />}
            </>
          ) : (
            <div className="flex h-full items-center justify-center text-zinc-400"><Loader2 size={14} className="animate-spin" /></div>
          )}
        </div>
      )}
      <div className="flex items-center gap-1.5">
        <button type="button" className="action-button-secondary btn-sm flex-1" onClick={() => (position != null ? stop() : playFrom(from))}>
          {position != null ? <Pause size={13} /> : <Play size={13} />} {position != null ? 'Arrêter' : 'Écouter la partie'}
        </button>
        <label className="flex items-center gap-1.5 text-[11px] text-zinc-500">
          Début
          <SecondsInput className="!w-16" value={from} onChange={(v) => (duration ? commit(v ?? 0) : onChange(Math.max(0, v ?? 0)))} />
        </label>
      </div>
      <p className="text-[11px] text-zinc-500">
        Fais glisser le cadre bleu : il a la durée de la vidéo ({formatSeconds(length)} s).
        {duration > 0 && from + length > duration + 0.1 && ' La musique finit avant la vidéo : elle reprendra depuis son début.'}
      </p>
    </div>
  )
}
