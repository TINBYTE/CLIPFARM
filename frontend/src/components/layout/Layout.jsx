import React, { createContext, useCallback, useContext, useEffect, useState } from 'react'
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Menu, X, Loader2 } from 'lucide-react'
import { fetchVideos } from '../../api/videos'
import AddVideoModal from '../videos/AddVideoModal'
import { isRunning } from '../common/ui'
import { statusLabel } from '../common/StatusBadge'
import { NAV_SECTIONS, activeNavItem } from '../../lib/navigation'
import { cn } from '../../lib/utils'

const ShellContext = createContext({ openAddVideo: () => {} })
export const useShell = () => useContext(ShellContext)

/** Traitements en cours, visibles depuis toutes les pages (A3-09, version légère). */
function ActivityList({ onNavigate }) {
  const { data } = useQuery({
    queryKey: ['videos', 'activity'],
    queryFn: () => fetchVideos(1),
    refetchInterval: (query) => ((query.state.data?.results || []).some((v) => isRunning(v.status)) ? 3000 : false),
  })
  const running = (data?.results || []).filter((v) => isRunning(v.status))
  if (!running.length) return null

  return (
    <div className="mx-3 mb-3 rounded-lg border border-zinc-200 bg-white p-2.5">
      <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400">
        <Loader2 size={11} className="animate-spin" /> En cours
      </div>
      <ul className="space-y-0.5">
        {running.slice(0, 4).map((video) => (
          <li key={video.id}>
            <Link
              to={`/videos/${video.id}`}
              onClick={onNavigate}
              className="block rounded-md px-1.5 py-1 hover:bg-zinc-50"
            >
              <div className="truncate text-xs font-medium text-zinc-800">{video.title || 'Nouvelle vidéo'}</div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-zinc-100">
                  <div className="h-full bg-zinc-900 transition-[width]" style={{ width: `${video.progress_percentage || 0}%` }} />
                </div>
                <span className="text-[10px] tabular-nums text-zinc-400">{statusLabel(video.status)}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SidebarContent({ onNavigate, onAddVideo }) {
  const active = activeNavItem(useLocation().pathname)
  return (
    <div className="flex h-full flex-col">
      <Link to="/" onClick={onNavigate} className="flex items-center gap-2 px-5 pb-5 pt-5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-[11px] font-bold text-white">CF</div>
        <span className="text-[15px] font-semibold tracking-tight text-zinc-900">ClipFarm</span>
      </Link>

      <div className="px-3">
        <button className="action-button-primary w-full justify-start" onClick={onAddVideo}>
          <Plus size={15} />
          Nouvelle vidéo
          <span className="ml-auto rounded bg-white/15 px-1 font-mono text-[10px] text-white/70">N</span>
        </button>
      </div>

      <nav className="mt-5 flex flex-col gap-4 overflow-y-auto px-3 pb-3" aria-label="Navigation principale">
        {NAV_SECTIONS.map((section) => (
          <div key={section.title || 'accueil'} className="flex flex-col gap-0.5">
            {section.title && <div className="px-2.5 pb-1 text-[11px] font-medium uppercase tracking-wider text-zinc-400">{section.title}</div>}
            {section.items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={onNavigate}
                aria-current={item === active ? 'page' : undefined}
                className={cn(
                  'flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm font-medium transition',
                  item === active ? 'bg-zinc-200/60 text-zinc-900' : 'text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900'
                )}
              >
                <item.icon size={16} />
                {item.label}
              </Link>
            ))}
          </div>
        ))}
      </nav>

      <div className="mt-auto">
        <ActivityList onNavigate={onNavigate} />
      </div>
    </div>
  )
}

export default function Layout() {
  const [addOpen, setAddOpen] = useState(false)
  const [addFolder, setAddFolder] = useState(null)
  const [mobileOpen, setMobileOpen] = useState(false)
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { pathname } = useLocation()

  // L'éditeur occupe toute la largeur.
  // L'éditeur de montage masque en plus la barre latérale (retour via la flèche de l'en-tête).
  const immersive = /^\/montage\/[^/]+$/.test(pathname)
  const fullBleed = /\/editor(\/[^/]+)?$/.test(pathname) || immersive

  // folder : dossier pré-sélectionné (page Vidéos ouverte sur un dossier).
  const openAddVideo = useCallback((folder = null) => {
    setAddFolder(typeof folder === 'number' || typeof folder === 'string' ? folder : null)
    setAddOpen(true)
  }, [])

  // Raccourci « N » pour ajouter une vidéo (hors champs de saisie).
  useEffect(() => {
    const onKey = (e) => {
      const tag = (e.target?.tagName || '').toLowerCase()
      if (e.key.toLowerCase() === 'n' && !e.metaKey && !e.ctrlKey && !e.altKey && !['input', 'textarea', 'select'].includes(tag) && !e.target?.isContentEditable) {
        e.preventDefault()
        openAddVideo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [openAddVideo])

  useEffect(() => setMobileOpen(false), [pathname])

  // Titre de l'onglet du navigateur : la section ouverte.
  useEffect(() => {
    const label = activeNavItem(pathname)?.label
    document.title = label ? `${label} · ClipFarm` : 'ClipFarm'
  }, [pathname])

  const handleCreated = (video) => {
    setAddOpen(false)
    queryClient.invalidateQueries({ queryKey: ['videos'] })
    queryClient.invalidateQueries({ queryKey: ['folders'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    // A3-08 : on suit le téléchargement sur la page de la vidéo, pas dans une modale.
    if (video?.id) navigate(`/videos/${video.id}`)
  }

  return (
    <ShellContext.Provider value={{ openAddVideo }}>
      <div className="flex min-h-screen">
        <aside className={cn('sticky top-0 hidden h-screen w-60 shrink-0 border-r border-zinc-200 bg-zinc-50', !immersive && 'lg:block')}>
          <SidebarContent onAddVideo={openAddVideo} />
        </aside>

        {/* Barre mobile */}
        <div className={cn('fixed inset-x-0 top-0 z-40 flex h-12 items-center justify-between border-b border-zinc-200 bg-zinc-50/90 px-4 backdrop-blur lg:hidden', immersive && 'hidden')}>
          <Link to="/" className="flex items-center gap-2">
            <div className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-900 text-[10px] font-bold text-white">CF</div>
            <span className="text-sm font-semibold">ClipFarm</span>
          </Link>
          <button className="icon-button" onClick={() => setMobileOpen((v) => !v)} aria-label="Menu">
            {mobileOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
        {mobileOpen && (
          <div className="fixed inset-0 z-30 bg-zinc-950/20 lg:hidden" onClick={() => setMobileOpen(false)}>
            <aside className="h-full w-64 border-r border-zinc-200 bg-zinc-50 pt-12" onClick={(e) => e.stopPropagation()}>
              <SidebarContent onNavigate={() => setMobileOpen(false)} onAddVideo={openAddVideo} />
            </aside>
          </div>
        )}

        <main className={cn('min-w-0 flex-1', immersive ? 'overflow-x-hidden' : 'pt-12 lg:pt-0')}>
          <div className={fullBleed ? '' : 'mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:px-10 lg:py-10'}>
            <Outlet />
          </div>
        </main>
      </div>

      {addOpen && <AddVideoModal onClose={() => setAddOpen(false)} onCreated={handleCreated} defaultFolder={addFolder} />}
    </ShellContext.Provider>
  )
}
