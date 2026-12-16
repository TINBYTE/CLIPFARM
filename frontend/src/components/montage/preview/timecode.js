export const FPS = 30

const pad = (n) => String(n).padStart(2, '0')

/** Timecode mm:ss:ff (30 i/s). */
export function timecode(seconds) {
  const frames = Math.max(0, Math.floor((Number(seconds) || 0) * FPS + 1e-6))
  const whole = Math.floor(frames / FPS)
  return `${pad(Math.floor(whole / 60))}:${pad(whole % 60)}:${pad(frames % FPS)}`
}

const STORE_KEY = 'clipfarm.montagePreview'

export function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}
  } catch {
    return {}
  }
}

export function savePrefs(prefs) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(prefs))
  } catch {
    /* stockage indisponible */
  }
}
