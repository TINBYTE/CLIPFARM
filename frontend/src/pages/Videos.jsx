import React, { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Film, Plus, Search, Trash2, ChevronLeft, ChevronRight } from 'lucide-react'
import { deleteVideo, fetchVideos } from '../api/videos'
import StatusBadge from '../components/StatusBadge'
import VideoThumb from '../components/VideoThumb'
import { useShell } from '../components/Layout'
import { EmptyState, ErrorState, PageHeader, formatDate, isRunning, useToast } from '../components/ui'

const PAGE_SIZE = 20

export default function Videos() {
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const [filter, setFilter] = useState('')
  const queryClient = useQueryClient()
  const { openAddVideo } = useShell()
  const { notify } = useToast()

  const query = useQuery({
    queryKey: ['videos', 'list', page],
    queryFn: () => fetchVideos(page),
    // A3-12 : on ne sonde que si un traitement est en cours.
    refetchInterval: (q) => ((q.state.data?.results || []).some((v) => isRunning(v.status)) ? 4000 : false),
    placeholderData: (previous) => previous,
  })

  const list = useMemo(() => {
    const rows = query.data?.results || []
    const needle = filter.trim().toLowerCase()
    return needle ? rows.filter((v) => `${v.title} ${v.source_url}`.toLowerCase().includes(needle)) : rows
  }, [query.data, filter])

  const total = query.data?.count ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const deleteMutation = useMutation({
    mutationFn: deleteVideo,
    onSuccess: () => {
      notify('Vidéo supprimée.', 'success')
      queryClient.invalidateQueries({ queryKey: ['videos'] })
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
    onError: () => notify('Suppression impossible.', 'error'),
  })

  const handleDelete = (e, video) => {
    e.preventDefault()
    if (window.confirm(`Supprimer « ${video.title || 'cette vidéo'} », ses clips et ses fichiers ?`)) deleteMutation.mutate(video.id)
  }

  return (
    <div>
      <PageHeader title="Vidéos" subtitle={`${total} vidéo${total > 1 ? 's' : ''}`}>
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input className="input w-56 !pl-8" placeholder="Filtrer…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filtrer les vidéos" />
        </div>
        <button className="action-button-primary" onClick={openAddVideo}>
          <Plus size={15} /> Nouvelle vidéo
        </button>
      </PageHeader>

      {query.isError && <ErrorState error={query.error} onRetry={query.refetch} />}

      {query.isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card p-3">
              <div className="skeleton aspect-video w-full" />
              <div className="skeleton mt-3 h-3 w-3/4" />
            </div>
          ))}
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={Film}
          title={filter ? 'Aucun résultat' : 'Aucune vidéo'}
          action={!filter && <button className="action-button-primary btn-sm" onClick={openAddVideo}><Plus size={14} /> Ajouter une vidéo</button>}
        >
          {filter ? 'Aucune vidéo ne correspond à ce filtre.' : 'Ajoute une vidéo YouTube pour générer tes premiers clips.'}
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((video) => (
            <Link key={video.id} to={`/videos/${video.id}`} className="card group flex flex-col overflow-hidden transition hover:border-zinc-300">
              <VideoThumb video={video} className="rounded-none" />
              <div className="flex flex-1 flex-col p-3.5">
                <h3 className="line-clamp-2 text-sm font-medium leading-snug text-zinc-900">{video.title || video.source_url}</h3>
                <div className="mt-2 flex items-center gap-3 text-xs text-zinc-500">
                  <span>{formatDate(video.created_at)}</span>
                  <span>{video.clips_count || 0} clips</span>
                </div>
                <div className="mt-3 flex items-center justify-between">
                  <StatusBadge status={video.status} size="sm" />
                  <button
                    className="icon-button opacity-0 transition hover:!bg-rose-50 hover:!text-rose-600 group-hover:opacity-100 focus:opacity-100"
                    onClick={(e) => handleDelete(e, video)}
                    aria-label="Supprimer la vidéo"
                    title="Supprimer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}

      {pages > 1 && (
        <div className="mt-6 flex items-center justify-center gap-2 text-sm">
          <button className="action-button-secondary btn-sm" disabled={page <= 1} onClick={() => setParams({ page: String(page - 1) })}>
            <ChevronLeft size={14} /> Précédent
          </button>
          <span className="px-2 tabular-nums text-zinc-500">
            {page} / {pages}
          </span>
          <button className="action-button-secondary btn-sm" disabled={page >= pages} onClick={() => setParams({ page: String(page + 1) })}>
            Suivant <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
