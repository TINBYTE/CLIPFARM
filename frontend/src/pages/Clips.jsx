import React, { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Clapperboard, ChevronLeft, ChevronRight, Download, Folder as FolderIcon, Loader2, Paintbrush, Scissors } from 'lucide-react'
import client from '../api/client'
import { fetchFolders, fetchVideos, folderClipsZipUrl } from '../api/videos'
import { cn } from '../lib/utils'
import { useOpenLot } from '../lib/useOpenLot'
import { deleteClip, regenerateClipMetadata } from '../api/clips'
import ClipCard from '../components/ClipCard'
import MontageResults from '../components/MontageResults'
import { fetchMontages } from '../api/montages'
import { ClipBulkActions, SelectToggle, SelectionBar, useSelection } from '../components/Selection'
import { EmptyState, ErrorState, PageHeader, useToast } from '../components/ui'
import YouTubeDeployModal, { PENDING_KEY, YouTubeIcon } from '../components/YouTubeDeployModal'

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
 * /clips?state=ready&video=<id>&page=2 ; rangés par dossier (?folder=<id>) ou tout à plat (?view=all).
 */
export default function Clips() {
  const [params, setParams] = useSearchParams()
  const state = params.get('state') ?? 'ready'
  const videoId = params.get('video') || ''
  const showAll = params.get('view') === 'all'
  const showMontages = params.get('view') === 'montages'
  const flat = showAll || Boolean(videoId)
  const folderId = params.get('folder') ? Number(params.get('folder')) : null
  const page = Math.max(1, Number(params.get('page')) || 1)
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const openLot = useOpenLot()
  const selection = useSelection()
  const [youtubeIds, setYoutubeIds] = useState(null)

  // Retour de la page d'autorisation Google : message, puis réouverture de la fenêtre avec la même sélection.
  useEffect(() => {
    const connected = params.get('youtube') === 'connected'
    const error = params.get('youtube_error')
    if (!connected && !error) return
    if (connected) notify('Chaîne YouTube connectée.', 'success')
    if (error) notify(error, 'error')
    let pending = []
    try {
      pending = JSON.parse(sessionStorage.getItem(PENDING_KEY)) || []
    } catch {
      pending = []
    }
    sessionStorage.removeItem(PENDING_KEY)
    if (pending.length) setYoutubeIds(pending)
    setParams(
      (p) => {
        const next = new URLSearchParams(p)
        next.delete('youtube')
        next.delete('youtube_error')
        return next
      },
      { replace: true }
    )
  }, [params, setParams, notify])

  const setFilter = (key, value) =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      if (value === null || value === undefined) next.delete(key)
      else next.set(key, value)
      if (key !== 'page') next.delete('page')
      return next
    })

  const goFolder = (id) =>
    setParams((p) => {
      const next = new URLSearchParams(p)
      ;['folder', 'page', 'video', 'view'].forEach((k) => next.delete(k))
      if (id) next.set('folder', String(id))
      return next
    })

  // Rendus de la page Montage (vue « Montages »).
  const montagesQuery = useQuery({
    queryKey: ['montages'],
    queryFn: fetchMontages,
    refetchInterval: (q) => ((q.state.data || []).some((m) => ['queued', 'rendering'].includes(m.status)) ? 3000 : false),
  })
  const montages = montagesQuery.data || []
  const renderedMontages = montages.filter((m) => m.output_url).length

  const foldersQuery = useQuery({ queryKey: ['folders'], queryFn: fetchFolders })
  const countsQuery = useQuery({
    queryKey: ['clips', 'folder-counts', state],
    queryFn: () => client.get('/videos/clips/folder-counts/', { params: { state: state || undefined } }).then((r) => r.data),
  })
  const folders = useMemo(() => foldersQuery.data || [], [foldersQuery.data])
  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const current = folderId ? byId.get(folderId) : null
  const breadcrumb = useMemo(() => {
    const chain = []
    let node = current
    while (node && chain.length < 50) {
      chain.unshift(node)
      node = node.parent ? byId.get(node.parent) : null
    }
    return chain
  }, [current, byId])
  // Clips d'un dossier et de tous ses sous-dossiers (pour les cartes).
  const totalIn = useMemo(() => {
    const counts = countsQuery.data || {}
    const memo = new Map()
    const sum = (id) => {
      if (memo.has(id)) return memo.get(id)
      memo.set(id, 0)
      const value = (counts[String(id)] || 0) + folders.filter((f) => f.parent === id).reduce((acc, f) => acc + sum(f.id), 0)
      memo.set(id, value)
      return value
    }
    return sum
  }, [countsQuery.data, folders])
  const children = flat ? [] : folders.filter((f) => (f.parent ?? null) === (folderId ?? null) && totalIn(f.id) > 0)

  const videosQuery = useQuery({
    queryKey: ['videos', 'list', 1, showAll ? 'all' : folderId || 'root', ''],
    queryFn: () => fetchVideos(1, { folder: showAll ? undefined : folderId || 'root' }),
  })
  const clipsQuery = useQuery({
    queryKey: ['clips', 'library', state, videoId, page, flat ? 'all' : folderId || 'root'],
    queryFn: () =>
      client
        .get('/videos/clips/', { params: { state: state || undefined, video: videoId || undefined, folder: flat ? undefined : folderId || 'root', page } })
        .then((r) => r.data),
    refetchInterval: (q) =>
      (q.state.data?.results || []).some((c) => c.status === 'rendering' || ['queued', 'uploading'].includes(c.youtube?.status)) ? 3000 : false,
    placeholderData: (previous) => previous,
  })

  const clips = clipsQuery.data?.results || []
  const total = clipsQuery.data?.count ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  // Par dossier : total du dossier et de ses sous-dossiers.
  const shownTotal = flat ? total : current ? totalIn(current.id) : Object.values(countsQuery.data || {}).reduce((a, b) => a + b, 0)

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

  // Tous les clips affichés (toutes les pages) -> éditeur en lot.
  const editAllMutation = useMutation({
    mutationFn: () =>
      client
        .get('/videos/clips/', { params: { ids_only: 1, state: state || undefined, video: videoId || undefined, folder: flat ? undefined : folderId || 'root' } })
        .then(async (r) => {
          const ids = r.data.ids || []
          if (!ids.length) return notify('Aucun clip à éditer.', 'info')
          if (ids.length >= 500) notify('Les 500 premiers clips sont ouverts.', 'info')
          return openLot(ids, flat ? '' : current?.path || '')
        }),
    onError: () => notify('Impossible d’ouvrir l’éditeur en lot.', 'error'),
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

  const viewSwitch = (
    <div className="segmented" role="group" aria-label="Affichage">
      <button aria-pressed={!showAll && !showMontages} onClick={() => goFolder(showMontages ? null : folderId)}>Par dossier</button>
      <button aria-pressed={showAll} onClick={() => setParams({ view: 'all', state })}>Tout</button>
      <button aria-pressed={showMontages} onClick={() => setParams({ view: 'montages' })} title="Vidéos rendues depuis la page Montage">
        <Scissors size={13} className="mr-1 inline" />
        Montages{renderedMontages ? ` (${renderedMontages})` : ''}
      </button>
    </div>
  )

  if (showMontages) {
    return (
      <div>
        <PageHeader title="Montages" subtitle={`${renderedMontages} montage${renderedMontages > 1 ? 's' : ''} rendu${renderedMontages > 1 ? 's' : ''}`}>
          <Link className="action-button-secondary" to="/montage">
            <Scissors size={14} /> Page Montage
          </Link>
        </PageHeader>
        <div className="mb-5 flex flex-wrap items-center gap-2">{viewSwitch}</div>
        <MontageResults montages={montages} loading={montagesQuery.isLoading} />
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title={!showAll && current ? current.name : 'Clips'}
        subtitle={`${shownTotal} clip${shownTotal > 1 ? 's' : ''}${children.length ? ` · ${children.length} dossier${children.length > 1 ? 's' : ''}` : ''}`}
        eyebrow={
          !showAll && (
            <nav className="mb-1 flex flex-wrap items-center gap-1 text-xs text-zinc-500" aria-label="Dossiers">
              <button className="rounded px-1 hover:text-zinc-900" onClick={() => goFolder(null)}>
                Tous les dossiers
              </button>
              {breadcrumb.map((f) => (
                <React.Fragment key={f.id}>
                  <ChevronRight size={12} className="text-zinc-300" />
                  <button className={cn('rounded px-1 hover:text-zinc-900', f.id === folderId && 'font-medium text-zinc-900')} onClick={() => goFolder(f.id)}>
                    {f.name}
                  </button>
                </React.Fragment>
              ))}
            </nav>
          )
        }
      >
        {!selection.selecting && (
          <button
            className="action-button-secondary"
            onClick={() => {
              selection.start()
              if (state !== 'to_deploy') setFilter('state', 'to_deploy')
              notify('Coche les clips à envoyer, puis « Déployer sur YouTube » en bas.', 'info')
            }}
            title="Choisir des clips prêts et les envoyer sur YouTube"
          >
            <YouTubeIcon size={15} /> YouTube
          </button>
        )}
        <SelectToggle selection={selection} />
        {total > 0 && (
          <button
            className="action-button-primary"
            onClick={() => editAllMutation.mutate()}
            disabled={editAllMutation.isPending}
            title="Modifier tous ces clips à la fois (format, sous-titres, titre, musique, effets…) puis les rendre en lot"
          >
            {editAllMutation.isPending ? <Loader2 size={14} className="animate-spin" /> : <Paintbrush size={14} />} Éditer tous ({total})
          </button>
        )}
        {!showAll && current && (
          <a className="action-button-secondary" href={folderClipsZipUrl(current.id)} download title="Télécharger les clips rendus de ce dossier et de ses sous-dossiers (.zip)">
            <Download size={14} /> Clips (.zip)
          </a>
        )}
        <select className="input w-60" value={videoId} onChange={(e) => setFilter('video', e.target.value || null)} aria-label="Vidéo">
          <option value="">Toutes les vidéos</option>
          {(videosQuery.data?.results || []).map((v) => (
            <option key={v.id} value={v.id}>
              {v.title || v.source_url}
            </option>
          ))}
        </select>
      </PageHeader>

      <div className="mb-5 flex flex-wrap items-center gap-2">
        {viewSwitch}
          <div className="segmented" role="group" aria-label="État des clips">
            {STATES.map((s) => (
              <button key={s.value} aria-pressed={state === s.value} onClick={() => setFilter('state', s.value)}>
                {s.label}
              </button>
            ))}
          </div>
      </div>

      {clipsQuery.isError && <ErrorState error={clipsQuery.error} onRetry={clipsQuery.refetch} />}

      {(children.length > 0 || (!flat && !folderId && renderedMontages > 0)) && (
        <div className="mb-6 grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {!flat && !folderId && renderedMontages > 0 && (
            <button type="button" className="card flex items-center gap-3 p-3 text-left transition hover:border-zinc-300" onClick={() => setParams({ view: 'montages' })}>
              <Scissors size={20} className="shrink-0 text-violet-500" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-zinc-900">Montages</div>
                <div className="text-[11px] text-zinc-500">
                  {renderedMontages} rendu{renderedMontages > 1 ? 's' : ''}
                </div>
              </div>
            </button>
          )}
          {children.map((folder) => (
            <button key={folder.id} type="button" className="card flex items-center gap-3 p-3 text-left transition hover:border-zinc-300" onClick={() => goFolder(folder.id)}>
              <FolderIcon size={20} className="shrink-0 text-amber-500" fill="currentColor" fillOpacity={0.2} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-zinc-900">{folder.name}</div>
                <div className="text-[11px] text-zinc-500">
                  {totalIn(folder.id)} clip{totalIn(folder.id) > 1 ? 's' : ''}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}

      {clipsQuery.isLoading ? (
        <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="skeleton aspect-[9/16]" />
          ))}
        </div>
      ) : clips.length === 0 && children.length > 0 ? null : clips.length === 0 ? (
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
                selectable={selection.selecting}
                selected={selection.has(clip.id)}
                onToggleSelect={selection.toggle}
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

      {youtubeIds && (
        <YouTubeDeployModal
          ids={youtubeIds}
          onClose={() => {
            setYoutubeIds(null)
            invalidate()
          }}
        />
      )}

      <SelectionBar selection={selection} pageIds={clips.map((c) => c.id)}>
        <ClipBulkActions selection={selection} notify={notify} onDone={invalidate} />
      </SelectionBar>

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
