import React from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '../../lib/utils'

/** Fil d'Ariane des dossiers. dropProps / dropTarget : dépôt d'une vidéo sur un niveau (page Vidéos). */
export default function FolderBreadcrumb({ rootLabel, breadcrumb, onOpen, dropProps = () => ({}), dropTarget = null }) {
  const dropping = 'bg-sky-100 text-sky-800'
  return (
    <nav className="mb-1 flex flex-wrap items-center gap-1 text-xs text-zinc-500" aria-label="Dossiers">
      <button className={cn('rounded px-1 hover:text-zinc-900', dropTarget === 'root' && dropping)} onClick={() => onOpen(null)} {...dropProps(null)}>
        {rootLabel}
      </button>
      {breadcrumb.map((folder, index) => (
        <React.Fragment key={folder.id}>
          <ChevronRight size={12} className="text-zinc-300" />
          <button
            className={cn(
              'rounded px-1 hover:text-zinc-900',
              index === breadcrumb.length - 1 && 'font-medium text-zinc-900',
              dropTarget === folder.id && dropping
            )}
            onClick={() => onOpen(folder.id)}
            {...dropProps(folder)}
          >
            {folder.name}
          </button>
        </React.Fragment>
      ))}
    </nav>
  )
}
