import { useCallback, useEffect, useState } from 'react'

const read = (key, fallback) => {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw == null) return fallback
    const value = JSON.parse(raw)
    return typeof value === typeof fallback ? value : fallback
  } catch {
    return fallback
  }
}

/** Valeur d'interface (taille de panneau, panneau replié…) conservée dans localStorage. */
export function useStoredState(key, fallback) {
  const [value, setValue] = useState(() => read(key, fallback))
  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value))
    } catch {
      /* stockage indisponible : on garde la valeur en mémoire */
    }
  }, [key, value])
  return [value, setValue]
}

/** Taille numérique bornée [min, max] et persistée. */
export function usePanelSize(key, fallback, min, max) {
  const [value, setValue] = useStoredState(key, fallback)
  const clamp = useCallback((v) => Math.round(Math.min(max, Math.max(min, v))), [min, max])
  const set = useCallback((v) => setValue((old) => clamp(typeof v === 'function' ? v(old) : v)), [clamp, setValue])
  const reset = useCallback(() => setValue(fallback), [fallback, setValue])
  return [clamp(Number(value) || fallback), set, reset]
}

/** Taille de la fenêtre (mise à jour au redimensionnement). */
export function useViewport() {
  const get = () => ({ width: window.innerWidth, height: window.innerHeight })
  const [size, setSize] = useState(get)
  useEffect(() => {
    const onResize = () => setSize(get())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return size
}
