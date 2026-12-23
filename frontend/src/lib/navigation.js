import { AtSign, AudioLines, CircleDashed, Clapperboard, Film, LayoutGrid, Scissors } from 'lucide-react'

/**
 * Plan de l'application, dans l'ordre du travail : on récupère des sources, on produit, on publie.
 * match : pages ouvertes depuis cette entrée (elle reste active dans le menu).
 */
export const NAV_SECTIONS = [
  {
    items: [{ to: '/', label: 'Tableau de bord', icon: LayoutGrid, match: /^\/$/ }],
  },
  {
    title: 'Sources',
    items: [
      { to: '/sources', label: 'Comptes', icon: AtSign, match: /^\/sources/ },
      { to: '/videos', label: 'Vidéos brutes', icon: Film, match: /^\/videos(\/[^/]+)?\/?$/ },
      { to: '/stories', label: 'Stories', icon: CircleDashed, match: /^\/stories/ },
    ],
  },
  {
    title: 'Production',
    items: [
      // L'éditeur travaille sur des clips, qu'il soit ouvert depuis une vidéo ou un lot.
      { to: '/clips', label: 'Clips', icon: Clapperboard, match: /^\/(clips|editor|videos\/[^/]+\/editor)/ },
      { to: '/montage', label: 'Montages', icon: Scissors, match: /^\/montage/ },
    ],
  },
  {
    title: 'Outils',
    items: [{ to: '/transcribe', label: 'Transcrire', icon: AudioLines, match: /^\/transcribe/ }],
  },
]

export const activeNavItem = (pathname) => NAV_SECTIONS.flatMap((s) => s.items).find((item) => item.match.test(pathname))
