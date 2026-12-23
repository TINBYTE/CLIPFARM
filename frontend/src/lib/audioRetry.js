const MAX_RETRIES = 3

/**
 * À poser sur onError d'un <audio> : Chrome rate parfois l'ouverture d'un fichier valable
 * et ne réessaie jamais (son muet jusqu'au rechargement de la page). On rouvre le fichier,
 * puis onReloaded() recale et relance la lecture.
 */
export function retryAudio(event, onReloaded) {
  const el = event.currentTarget
  const src = el.currentSrc || el.src
  const count = el.dataset.retrySrc === src ? Number(el.dataset.retries) : 0
  if (!src || count >= MAX_RETRIES) return
  el.dataset.retrySrc = src
  el.dataset.retries = String(count + 1)
  setTimeout(() => {
    if (!el.isConnected || (el.currentSrc || el.src) !== src) return
    el.load()
    onReloaded?.()
  }, 300 * (count + 1))
}
