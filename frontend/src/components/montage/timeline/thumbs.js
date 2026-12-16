/*
 * Vignettes de la timeline : quelques images extraites des vidéos (canvas → JPEG),
 * mises en cache par URL + instant. Une seule <video> hors DOM par tâche, deux tâches
 * au plus en parallèle : la timeline n'affiche jamais de <video> elle-même.
 */
import { useEffect, useState } from 'react'

const cache = new Map() // `${url}@${t}` -> dataURL | null (échec)
const pending = new Map() // `${url}@${t}` -> Promise
const queue = []
let active = 0
const MAX_JOBS = 2
const THUMB_HEIGHT = 72

const keyOf = (url, t) => `${url}@${t}`

function runQueue() {
  while (active < MAX_JOBS && queue.length) {
    const job = queue.shift()
    active += 1
    job().finally(() => {
      active -= 1
      runQueue()
    })
  }
}

function captureFrames(url, times) {
  return new Promise((resolve) => {
    const results = new Array(times.length).fill(null)
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    let index = 0
    let timer
    const finish = () => {
      clearTimeout(timer)
      video.removeAttribute('src')
      try {
        video.load()
      } catch {
        /* rien */
      }
      resolve(results)
    }
    const arm = () => {
      clearTimeout(timer)
      timer = setTimeout(finish, 8000)
    }
    const seekNext = () => {
      if (index >= times.length) return finish()
      arm()
      const d = Number.isFinite(video.duration) ? video.duration : times[index] + 1
      video.currentTime = Math.max(0, Math.min(times[index], d - 0.05))
    }
    video.addEventListener('loadeddata', seekNext, { once: true })
    video.addEventListener('seeked', () => {
      try {
        const vw = video.videoWidth || 16
        const vh = video.videoHeight || 9
        const canvas = document.createElement('canvas')
        canvas.height = THUMB_HEIGHT
        canvas.width = Math.max(16, Math.min(200, Math.round((THUMB_HEIGHT * vw) / vh)))
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
        results[index] = canvas.toDataURL('image/jpeg', 0.6)
      } catch {
        results[index] = null
      }
      index += 1
      seekNext()
    })
    video.addEventListener('error', finish, { once: true })
    arm()
    video.src = url
  })
}

/** Images aux instants demandés (null si indisponible). */
export function getFrames(url, times) {
  const missing = times.filter((t) => !cache.has(keyOf(url, t)) && !pending.has(keyOf(url, t)))
  if (missing.length) {
    const job = new Promise((resolve) => {
      queue.push(() =>
        captureFrames(url, missing).then((frames) => {
          missing.forEach((t, i) => {
            cache.set(keyOf(url, t), frames[i])
            pending.delete(keyOf(url, t))
          })
          resolve()
        })
      )
      runQueue()
    })
    missing.forEach((t) => pending.set(keyOf(url, t), job))
  }
  return Promise.all(times.map((t) => pending.get(keyOf(url, t)))).then(() => times.map((t) => cache.get(keyOf(url, t)) ?? null))
}

export function cachedFrames(url, times) {
  return times.map((t) => cache.get(keyOf(url, t)) ?? null)
}

/**
 * Pellicule d'une vidéo : charge les images seulement si `enabled` (élément visible),
 * après un court délai (pas de rafale pendant une découpe), en gardant les précédentes.
 */
export function useFilmstrip(url, times, enabled) {
  const key = times.join(',')
  const [frames, setFrames] = useState(() => (url ? cachedFrames(url, times) : []))
  useEffect(() => {
    if (!url || !enabled) return undefined
    const wanted = key ? key.split(',').map(Number) : []
    const cached = cachedFrames(url, wanted)
    if (cached.every(Boolean)) {
      setFrames(cached)
      return undefined
    }
    let alive = true
    const timer = setTimeout(() => {
      getFrames(url, wanted).then((list) => alive && setFrames(list))
    }, 220)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [url, key, enabled])
  return frames
}
