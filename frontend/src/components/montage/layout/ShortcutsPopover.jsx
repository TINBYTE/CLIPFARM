import React, { useEffect, useRef, useState } from 'react'
import { Keyboard } from 'lucide-react'

const GROUPS = [
  {
    title: 'Lecture',
    rows: [
      [['Espace'], 'Lecture / pause'],
      [['←', '→'], 'Image précédente / suivante'],
      [['Maj', '←/→'], 'Reculer / avancer de 5 s'],
      [[',', '.'], 'Image précédente / suivante'],
      [['J', 'K', 'L'], 'Reculer 1 s / pause / lecture (L ×2 = 2×)'],
      [['Début', 'Fin'], 'Aller au début / à la fin'],
    ],
  },
  {
    title: 'Édition',
    rows: [
      [['S'], 'Scinder le clip à la tête de lecture'],
      [['Suppr'], 'Retirer le clip sélectionné'],
      [['Ctrl', 'D'], 'Dupliquer le clip'],
      [['Ctrl', 'Z'], 'Annuler'],
      [['Ctrl', 'Y'], 'Rétablir (ou Ctrl Maj Z)'],
    ],
  },
  {
    title: 'Projet',
    rows: [
      [['Ctrl', 'Entrée'], 'Rendre le montage'],
      [['?'], 'Afficher ces raccourcis'],
    ],
  },
  {
    title: 'Souris',
    rows: [
      [['Glisser'], 'Bibliothèque → timeline pour insérer'],
      [['Bords'], 'Tirer les bords d’un clip pour le couper'],
      [['◆'], 'Clic entre deux clips : transition'],
      [['Double-clic'], 'Sur une vignette : ajouter à la timeline'],
      [['Molette'], 'Défiler la timeline à gauche / à droite'],
      [['Ctrl', 'Molette'], 'Zoomer la timeline'],
      [['Glisser'], 'Sur une zone vide de la timeline : déplacer la vue'],
    ],
  },
]

/** Bouton « Raccourcis » + fenêtre flottante listant les raccourcis clavier. */
export default function ShortcutsPopover() {
  const [open, setOpen] = useState(false)
  const root = useRef(null)

  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (['input', 'textarea', 'select'].includes(tag) || e.target?.isContentEditable) return
      if (e.key === '?') {
        e.preventDefault()
        setOpen((v) => !v)
      } else if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const onDown = (e) => {
      if (root.current && !root.current.contains(e.target)) setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        className="icon-button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Raccourcis clavier"
        title="Raccourcis clavier (?)"
      >
        <Keyboard size={15} />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-2 w-80 rounded-xl border border-zinc-200 bg-white p-3 shadow-pop">
          <div className="mb-2 text-xs font-semibold text-zinc-900">Raccourcis</div>
          <div className="space-y-3">
            {GROUPS.map((g) => (
              <div key={g.title}>
                <div className="eyebrow mb-1">{g.title}</div>
                <ul className="space-y-1">
                  {g.rows.map(([keys, label]) => (
                    <li key={label} className="flex items-center justify-between gap-3 text-[12px] text-zinc-600">
                      <span className="min-w-0">{label}</span>
                      <span className="flex shrink-0 items-center gap-0.5">
                        {keys.map((k) => (
                          <kbd key={k} className="kbd">{k}</kbd>
                        ))}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
