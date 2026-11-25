import React from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clapperboard, ChevronLeft, ChevronRight } from 'lucide-react'
import client from '../api/client'
import { fetchVideos } from '../api/videos'
import { deleteClip, regenerateClipMetadata } from '../api/clips'
import ClipCard from '../components/ClipCard'
import { EmptyState, ErrorState, PageHeader, useToast } from '../components/ui'

const PAGE_SIZE = 20
const STATES = [
  { value: '', label: 'Tous' },
  { value: 'ready', label: 'Prêts' },
  { value: 'pending', label: 'À rendre' },
  { value: 'to_deploy', label: 'À déployer' },
  { value: 'deployed', label: 'Déployés' },
]

/**
 * Bibliothèque globale des clips. Filtres conservés dans l'URL (A3-13) :
 * /clips?state=ready&video=<id>&page=2
 */
export default function Clips() {
  const [params, setParams] = useSearchParams()
  const state = params.get('state') ?? 'ready'
  const videoId = params.get('video') || ''
  const page = Math.max(1, Number(params.get('page')) || 1)
  const queryClient = useQueryClient()
  const { notify } = useToast()

  const setFilter = (key, value) =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      if (value === null || value === undefined) next.delete(key)
      else next.set(key, value)
      if (key !== 'page') next.delete('page')
      return next
    })

  const videosQuery = useQuery({ queryKey: ['videos', 'list', 1], queryFn: () => fetchVideos(1) })
  const clipsQuery = useQuery({
    queryKey: ['clips', 'library', state, videoId, page],
    queryFn: () =>
      client.get('/videos/clips/', { params: { state: state || undefined, video: videoId || undefined, page } }).then((r) => r.data),
    refetchInterval: (q) => ((q.state.data?.results || []).some((c) => c.status === 'rendering') ? 3000 : false),
    placeholderData: (previous) => previous,
  })

  const clips = clipsQuery.data?.results || []
  const total = clipsQuery.data?.count ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['clips'] })
    queryClient.invalidateQueries({ queryKey: ['video'] })
    queryClient.invalidateQueries({ queryKey: ['dashboard'] })
  }

  const deleteMutation = useMutation({
    mutationFn: deleteClip,
    onSuccess: () => {
      notify('Clip supprimé.', 'success')
      invalidate()
    },
  })

  const onRegenerate = async (clip) => {
    try {
      await regenerateClipMetadata(clip.id)
      notify('Titre et hashtags en cours de régénération.', 'info')
      window.setTimeout(invalidate, 3000)
    } catch {
      notify('Régénération impossible.', 'error')
    }
  }

  return (
    <div>
      <PageHeader title="Clips" subtitle={`${total} clip${total > 1 ? 's' : ''}`}>
        <div className="segmented" role="group" aria-label="État des clips">
          {STATES.map((s) => (
            <button key={s.value} aria-pressed={state === s.value} onClick={() => setFilter('state', s.value)}>
              {s.label}
            </button>
          ))}
        </div>
        <select className="input w-60" value={videoId} onChange={(e) => setFilter('video', e.target.value || null)} aria-label="Vidéo">
          <option value="">Toutes les vidéos</option>
          {(videosQuery.data?.results || []).map((v) => (
            <option key={v.id} value={v.id}>
              {v.title || v.source_url}
            </option>
          ))}
        </select>
      </PageHeader>

      {clipsQuery.isError && <ErrorState error={clipsQuery.error} onRetry={clipsQuery.refetch} />}

      {clipsQuery.isLoading ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton aspect-[9/16]" />
          ))}
        </div>
      ) : clips.length === 0 ? (
        <EmptyState icon={Clapperboard} title={state === 'ready' ? 'Aucun clip prêt' : 'Aucun clip'}>
          {state === 'ready'
            ? 'Les clips apparaissent ici une fois rendus en vertical. Lance « Tout lancer » depuis une vidéo.'
            : 'Ajoute une vidéo et lance le traitement pour générer des clips.'}
        </EmptyState>
      ) : (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          {clips.map((clip) => (
            <div key={clip.id}>
              <ClipCard
                clip={clip}
                videoId={clip.video}
                onRegenerate={onRegenerate}
                onDelete={(c) => window.confirm('Supprimer ce clip ?') && deleteMutation.mutate(c.id)}
              />
              {!videoId && clip.video_title && (
                <button className="mt-1.5 block w-full truncate px-1 text-left text-[11px] text-zinc-400 hover:text-zinc-700" onClick={() => setFilter('video', String(clip.video))}>
                  {clip.video_title}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {pages > 1 && (
        <div className="mt-6 flex items-center justify-center gap-2 text-sm">
          <button className="action-button-secondary btn-sm" disabled={page <= 1} onClick={() => setFilter('page', String(page - 1))}>
            <ChevronLeft size={14} /> Précédent
          </button>
          <span className="px-2 tabular-nums text-zinc-500">
            {page} / {pages}
          </span>
          <button className="action-button-secondary btn-sm" disabled={page >= pages} onClick={() => setFilter('page', String(page + 1))}>
            Suivant <ChevronRight size={14} />
          </button>
        </div>
      )}
    </div>
  )
}
