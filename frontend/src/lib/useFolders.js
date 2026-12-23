import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { fetchFolders } from '../api/folders'

const NONE = []

/** Arborescence des dossiers, commune aux pages Vidéos et Clips. folderId : dossier ouvert (null = racine). */
export function useFolders(folderId = null) {
  const query = useQuery({ queryKey: ['folders'], queryFn: fetchFolders })
  const folders = query.data || NONE

  const tree = useMemo(() => {
    const byId = new Map(folders.map((f) => [f.id, f]))
    const current = folderId ? byId.get(folderId) || null : null
    const breadcrumb = []
    for (let node = current; node && breadcrumb.length < 50; node = byId.get(node.parent)) breadcrumb.unshift(node)
    const childrenOf = (id) => folders.filter((f) => (f.parent ?? null) === (id ?? null))
    /** Somme de count(dossier) sur un dossier et tous ses sous-dossiers. */
    const totalOf = (id, count) => (count(byId.get(id)) || 0) + childrenOf(id).reduce((sum, f) => sum + totalOf(f.id, count), 0)
    return { current, breadcrumb, childrenOf, totalOf }
  }, [folders, folderId])

  return { query, folders, ...tree }
}
