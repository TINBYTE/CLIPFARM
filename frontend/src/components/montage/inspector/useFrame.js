import { useEffect, useState } from 'react'
import { mediaUrl } from '../../../api/videos'
import { itemWindow } from '../../../lib/montage'

/** Image fixe d'un élément (vignettes de l'inspecteur). width : largeur de la vignette. */
export function useFrame(item, width = 90) {
  const [src, setSrc] = useState(null)
  const kind = item?.kind
  const url = item?.url
  const at = !item || kind === 'image' ? 0 : itemWindow(item)[0] + 0.2
  useEffect(() => {
    if (!url) return undefined
    if (kind === 'image') {
      setSrc(mediaUrl(url))
      return undefined
    }
    let cancelled = false
    const video = document.createElement('video')
    video.muted = true
    video.preload = 'auto'
    video.src = mediaUrl(url)
    const grab = () => {
      try {
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = Math.round((width * (video.videoHeight || 160)) / (video.videoWidth || 90))
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height)
        if (!cancelled) setSrc(canvas.toDataURL('image/jpeg', 0.7))
      } catch {
        /* vidéo d'une autre origine : pas de vignette */
      }
    }
    video.addEventListener('loadedmetadata', () => (video.currentTime = Math.min(at, (video.duration || 1) - 0.05)), { once: true })
    video.addEventListener('seeked', grab, { once: true })
    return () => {
      cancelled = true
      video.removeAttribute('src')
      video.load()
    }
  }, [url, kind, at, width])
  return src
}
