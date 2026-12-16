import React, { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Smartphone,
  Film,
  Folder as FolderIcon,
  FolderPlus,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react'
import {
  createFolder,
  deleteFolder,
  deleteVideo,
  fetchFolders,
  fetchVideos,
  folderClipsZipUrl,
  moveVideoToFolder,
  updateFolder,
  videoBulkAction,
} from '../api/videos'
import { createWholeClips } from '../api/clips'
import { useOpenLot } from '../lib/useOpenLot'
import { BulkButton, SelectBox, SelectToggle, SelectionBar, useSelection } from '../components/Selection'
import StatusBadge from '../components/StatusBadge'
import VideoThumb from '../components/VideoThumb'
import { useShell } from '../components/Layout'
import { EmptyState, ErrorState, Modal, PageHeader, formatDate, isRunning, useToast } from '../components/ui'
import { cn } from '../lib/utils'

const PAGE_SIZE = 20

/** Vidéo probablement déjà au format clip (Reels, TikTok, Shorts, Snap, Facebook Reels, ou portrait). */
const looksVertical = (video) => {
  const meta = video.metadata || {}
  if (meta.width && meta.height) return meta.height > meta.width
  return ['instagram', 'tiktok', 'snapchat'].includes(video.platform) || /tiktok|snapchat|shorts|reel/i.test(video.source_url || '')
}
const errorText = (error, fallback) => {
  const data = error?.response?.data
  return data?.error || data?.name?.[0] || data?.parent?.[0] || data?.non_field_errors?.[0] || fallback
}

/** Saisie d'un nom de dossier (création : « kharraz/reels » crée aussi les sous-dossiers). */
function FolderNameModal({ title, initial = '', hint, submitLabel, onSubmit, onClose, busy }) {
  const [value, setValue] = useState(initial)
  const submit = (e) => {
    e?.preventDefault()
    if (value.trim()) onSubmit(value.trim())
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="action-button-ghost btn-sm" onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button className="action-button-primary btn-sm" onClick={submit} disabled={busy || !value.trim()}>
            {submitLabel}
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-2">
        <input autoFocus className="input" value={value} onChange={(e) => setValue(e.target.value)} placeholder="kharraz/reels" disabled={busy} />
        {hint && <p className="text-xs text-zinc-500">{hint}</p>}
      </form>
    </Modal>
  )
}

export default function Videos() {
  const [params, setParams] = useSearchParams()
  const page = Math.max(1, Number(params.get('page')) || 1)
  const folderId = params.get('folder') ? Number(params.get('folder')) : null
  const q = params.get('q') || ''
  const [search, setSearch] = useState(q)
  const [dialog, setDialog] = useState(null) // { kind: 'create' | 'rename', folder? }
  const [dropTarget, setDropTarget] = useState(null)
  const queryClient = useQueryClient()
  const { openAddVideo } = useShell()
  const { notify } = useToast()
  const openLot = useOpenLot()
  // Sélection multiple : éditer comme clips, déplacer, supprimer.
  const selection = useSelection()
  const selecting = selection.selecting
  const [moveTarget, setMoveTarget] = useState('')

  const setQuery = (patch) => {
    const next = { folder: folderId ? String(folderId) : '', q, page: '', ...patch }
    setParams(Object.fromEntries(Object.entries(next).filter(([, v]) => v)))
  }

  // Recherche dans tous les dossiers, avec un léger délai de frappe.
  useEffect(() => {
    if (search === q) return undefined
    const timer = window.setTimeout(() => setQuery({ q: search.trim() }), 300)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search])

  const foldersQuery = useQuery({ queryKey: ['folders'], queryFn: fetchFolders })
  const folders = foldersQuery.data || []
  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders])
  const current = folderId ? byId.get(folderId) : null
  const children = folders.filter((f) => (f.parent ?? null) === (folderId ?? null))
  const breadcrumb = useMemo(() => {
    const chain = []
    let node = current
    while (node && chain.length < 50) {
      chain.unshift(node)
      node = node.parent ? byId.get(node.parent) : null
    }
    return chain
  }, [current, byId])
  const subfolderCount = (id) => folders.filter((f) => f.parent === id).length

  const listFolder = q ? undefined : folderId || 'root'
  const query = useQuery({
    queryKey: ['videos', 'list', page, listFolder || 'search', q],
    queryFn: () => fetchVideos(page, { folder: listFolder, q }),
    refetchInterval: (state) => ((state.state.data?.results || []).some((v) => isRunning(v.status)) ? 4000 : false),
    placeholderData: (previous) => previous,
  })
  const list = query.data?.results || []
  const total = query.data?.count ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['videos'] })
    queryClient.invalidateQueries({ queryKey: ['folders'] })
  }

  const wholeMutation = useMutation({
    mutationFn: async (selected) => {
      const data = await createWholeClips(selected)
      const ids = (data.clips || []).map((c) => c.id)
      if (ids.length) await openLot(ids, q ? '' : current?.path || '')
      return { ids, skipped: data.skipped }
    },
    onSuccess: ({ ids, ...data }) => {
      const skipped = data.skipped || []
      if (skipped.length) {
        notify(`${skipped.length} vidéo(s) ignorée(s) : ${skipped[0].error}${skipped.length > 1 ? '…' : ''}`, ids.length ? 'info' : 'error')
      }
      if (!ids.length) return
      refresh()
      selection.stop()
    },
    onError: (error) => notify(errorText(error, 'Impossible de préparer les clips.'), 'error'),
  })

  const bulkMutation = useMutation({
    mutationFn: ({ action, folder }) => videoBulkAction(action, selection.ids, action === 'move' ? { folder } : {}),
    onSuccess: (data, { action }) => {
      if (action === 'delete') {
        notify(`${data.done} vidéo(s) supprimée(s).${data.skipped ? ` ${data.skipped} en cours de traitement, gardée(s).` : ''}`, 'success')
        selection.clear()
        queryClient.invalidateQueries({ queryKey: ['dashboard'] })
      } else {
        notify(data.folder_path ? `${data.done} vidéo(s) rangée(s) dans « ${data.folder_path} ».` : `${data.done} vidéo(s) sorties du dossier.`, 'success')
        setMoveTarget('')
      }
      refresh()
    },
    onError: (error) => notify(errorText(error, 'Action impossible.'), 'error'),
  })

  const deleteMutation = useMutation({
    mutationFn: deleteVideo,
    onSuccess: () => {
      notify('Vidéo supprimée.', 'success')
      refresh()
      queryClient.invalidateQueries({ queryKey: ['dashboard'] })
    },
    onError: () => notify('Suppression impossible.', 'error'),
  })

  const moveMutation = useMutation({
    mutationFn: ({ video, folder }) => moveVideoToFolder(video.id, folder),
    onSuccess: (data) => {
      notify(data.folder_path ? `Vidéo rangée dans « ${data.folder_path} ».` : 'Vidéo sortie du dossier.', 'success')
      refresh()
    },
    onError: () => notify('Déplacement impossible.', 'error'),
  })

  const folderMutation = useMutation({
    mutationFn: ({ kind, folder, value }) =>
      kind === 'create' ? createFolder({ path: value, parent: folderId }) : updateFolder(folder.id, { name: value }),
    onSuccess: (data, { kind }) => {
      setDialog(null)
      notify(kind === 'create' ? `Dossier « ${data.path} » prêt.` : 'Dossier renommé.', 'success')
      refresh()
    },
    onError: (error) => notify(errorText(error, 'Opération impossible sur ce dossier.'), 'error'),
  })

  const deleteFolderMutation = useMutation({
    mutationFn: (folder) => deleteFolder(folder.id),
    onSuccess: (_d, folder) => {
      notify(`Dossier « ${folder.name} » supprimé ; son contenu est remonté d’un niveau.`, 'success')
      if (folder.id === folderId) setQuery({ folder: folder.parent ? String(folder.parent) : '' })
      refresh()
    },
    onError: () => notify('Suppression du dossier impossible.', 'error'),
  })

  const handleDeleteVideo = (video) => {
    if (window.confirm(`Supprimer « ${video.title || 'cette vidéo'} », ses clips et ses fichiers ?`)) deleteMutation.mutate(video.id)
  }
  const handleDeleteFolder = (folder) => {
    if (window.confirm(`Supprimer le dossier « ${folder.path} » ? Ses vidéos et sous-dossiers ne sont pas supprimés : ils remontent d’un niveau.`)) {
      deleteFolderMutation.mutate(folder)
    }
  }
  const dropOn = (folder) => (e) => {
    e.preventDefault()
    setDropTarget(null)
    const id = e.dataTransfer.getData('text/clipfarm-video')
    const video = list.find((v) => v.id === id)
    if (video && (video.folder ?? null) !== (folder?.id ?? null)) moveMutation.mutate({ video, folder: folder?.id ?? null })
  }
  const dropProps = (folder) => ({
    onDragOver: (e) => {
      if (e.dataTransfer.types.includes('text/clipfarm-video')) {
        e.preventDefault()
        setDropTarget(folder?.id ?? 'root')
      }
    },
    onDragLeave: () => setDropTarget(null),
    onDrop: dropOn(folder),
  })

  const title = q ? `Recherche « ${q} »` : current ? current.name : 'Vidéos'
  const subtitle = `${total} vidéo${total > 1 ? 's' : ''}${!q && children.length ? ` · ${children.length} dossier${children.length > 1 ? 's' : ''}` : ''}`

  return (
    <div>
      <PageHeader
        title={title}
        subtitle={subtitle}
        eyebrow={
          !q && (
            <nav className="mb-1 flex flex-wrap items-center gap-1 text-xs text-zinc-500" aria-label="Dossiers">
              <button
                className={cn('rounded px-1 hover:text-zinc-900', dropTarget === 'root' && 'bg-sky-100 text-sky-800')}
                onClick={() => setQuery({ folder: '' })}
                {...dropProps(null)}
              >
                Toutes les vidéos
              </button>
              {breadcrumb.map((f) => (
                <React.Fragment key={f.id}>
                  <ChevronRight size={12} className="text-zinc-300" />
                  <button
                    className={cn('rounded px-1 hover:text-zinc-900', f.id === folderId && 'font-medium text-zinc-900', dropTarget === f.id && 'bg-sky-100 text-sky-800')}
                    onClick={() => setQuery({ folder: String(f.id) })}
                    {...dropProps(f)}
                  >
                    {f.name}
                  </button>
                </React.Fragment>
              ))}
            </nav>
          )
        }
      >
        <div className="relative">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input className="input w-56 !pl-8" placeholder="Rechercher partout…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Rechercher une vidéo" />
        </div>
        {current && !q && (
          <>
            <a className="action-button-secondary" href={folderClipsZipUrl(current.id)} download title="Télécharger tous les clips rendus de ce dossier et de ses sous-dossiers (.zip)">
              <Download size={14} /> Clips (.zip)
            </a>
            <button className="icon-button" onClick={() => setDialog({ kind: 'rename', folder: current })} title="Renommer le dossier" aria-label="Renommer le dossier">
              <Pencil size={14} />
            </button>
            <button className="icon-button hover:!bg-rose-50 hover:!text-rose-600" onClick={() => handleDeleteFolder(current)} title="Supprimer le dossier" aria-label="Supprimer le dossier">
              <Trash2 size={14} />
            </button>
          </>
        )}
        <SelectToggle selection={selection} title="Choisir des vidéos : éditer comme clips, déplacer ou supprimer en une fois" />
        <button className="action-button-secondary" onClick={() => setDialog({ kind: 'create' })}>
          <FolderPlus size={15} /> Nouveau dossier
        </button>
        <button className="action-button-primary" onClick={() => openAddVideo(q ? null : folderId)}>
          <Plus size={15} /> Nouvelle vidéo
        </button>
      </PageHeader>

      {(query.isError || foldersQuery.isError) && <ErrorState error={query.error || foldersQuery.error} onRetry={() => refresh()} />}

      {!q && children.length > 0 && (
        <div className="mb-6 grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
          {children.map((folder) => {
            const subs = subfolderCount(folder.id)
            return (
              <div
                key={folder.id}
                className={cn('card group flex cursor-pointer items-center gap-3 p-3 transition hover:border-zinc-300', dropTarget === folder.id && 'border-sky-400 bg-sky-50')}
                onClick={() => setQuery({ folder: String(folder.id) })}
                {...dropProps(folder)}
              >
                <FolderIcon size={20} className="shrink-0 text-amber-500" fill="currentColor" fillOpacity={0.2} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-zinc-900">{folder.name}</div>
                  <div className="text-[11px] text-zinc-500">
                    {folder.video_count} vidéo{folder.video_count > 1 ? 's' : ''}
                    {subs > 0 && ` · ${subs} dossier${subs > 1 ? 's' : ''}`}
                  </div>
                </div>
                <div className="flex shrink-0 opacity-0 transition group-hover:opacity-100">
                  <button
                    className="icon-button h-7 w-7"
                    onClick={(e) => {
                      e.stopPropagation()
                      setDialog({ kind: 'rename', folder })
                    }}
                    title="Renommer"
                    aria-label={`Renommer ${folder.name}`}
                  >
                    <Pencil size={12} />
                  </button>
                  <button
                    className="icon-button h-7 w-7 hover:!bg-rose-50 hover:!text-rose-600"
                    onClick={(e) => {
                      e.stopPropagation()
                      handleDeleteFolder(folder)
                    }}
                    title="Supprimer"
                    aria-label={`Supprimer ${folder.name}`}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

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
          icon={q ? Search : current ? FolderIcon : Film}
          title={q ? 'Aucun résultat' : current ? 'Dossier vide' : children.length ? 'Aucune vidéo hors dossier' : 'Aucune vidéo'}
          action={
            !q && (
              <button className="action-button-primary btn-sm" onClick={() => openAddVideo(folderId)}>
                <Plus size={14} /> {current ? 'Télécharger une vidéo ici' : 'Ajouter une vidéo'}
              </button>
            )
          }
        >
          {q
            ? 'Aucune vidéo ne correspond à cette recherche.'
            : current
              ? 'Ajoute une vidéo YouTube directement dans ce dossier, ou glisse une vidéo sur ce dossier.'
              : 'Ajoute une vidéo YouTube pour générer tes premiers clips.'}
        </EmptyState>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((video) => (
            <article
              key={video.id}
              className={cn(
                'card group relative flex flex-col overflow-hidden transition hover:border-zinc-300',
                selecting && selection.has(video.id) && 'border-zinc-900 ring-2 ring-zinc-900'
              )}
              draggable={!selecting}
              onDragStart={(e) => {
                e.dataTransfer.setData('text/clipfarm-video', video.id)
                e.dataTransfer.effectAllowed = 'move'
              }}
            >
              {selecting && (
                <SelectBox checked={selection.has(video.id)} onChange={() => selection.toggle(video.id)} label={`Sélectionner ${video.title || 'la vidéo'}`} />
              )}
              {video.whole_clip_id && (
                <Link
                  to={`/videos/${video.id}/editor?clip=${video.whole_clip_id}`}
                  className="absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-full bg-zinc-900/85 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-zinc-900"
                  title="Cette vidéo est éditée comme un clip : ouvrir l’éditeur"
                  draggable={false}
                >
                  <Smartphone size={10} /> Clip
                </Link>
              )}
              {selecting ? (
                <button type="button" className="block text-left" onClick={() => selection.toggle(video.id)}>
                  <VideoThumb video={video} className="rounded-none" />
                </button>
              ) : (
                <Link to={`/videos/${video.id}`} className="block" draggable={false}>
                  <VideoThumb video={video} className="rounded-none" />
                </Link>
              )}
              <div className="flex flex-1 flex-col p-3.5">
                <Link to={`/videos/${video.id}`} className="line-clamp-2 text-sm font-medium leading-snug text-zinc-900 hover:underline" draggable={false}>
                  {video.title || video.source_url}
                </Link>
                <div className="mt-2 flex items-center gap-3 text-xs text-zinc-500">
                  <span>{formatDate(video.created_at)}</span>
                  <span>{video.clips_count || 0} clips</span>
                  {q && video.folder_path && (
                    <button className="inline-flex min-w-0 items-center gap-1 truncate hover:text-zinc-900" onClick={() => setQuery({ q: '', folder: String(video.folder) })} title="Ouvrir le dossier">
                      <FolderIcon size={11} className="shrink-0" /> <span className="truncate">{video.folder_path}</span>
                    </button>
                  )}
                </div>
                <div className="mt-3 flex items-center gap-2">
                  <StatusBadge status={video.status} size="sm" />
                  <label className="ml-auto flex min-w-0 items-center gap-1 text-[11px] text-zinc-500" title="Ranger dans un dossier">
                    <FolderIcon size={12} className="shrink-0" />
                    <select
                      className="max-w-[9rem] truncate rounded border-0 bg-transparent py-0.5 pl-0 pr-5 text-[11px] text-zinc-600 hover:bg-zinc-50 focus:ring-1"
                      value={video.folder ?? ''}
                      onChange={(e) => moveMutation.mutate({ video, folder: e.target.value ? Number(e.target.value) : null })}
                      aria-label="Ranger dans un dossier"
                    >
                      <option value="">Aucun dossier</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.path}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className="icon-button opacity-0 transition hover:!bg-rose-50 hover:!text-rose-600 group-hover:opacity-100 focus:opacity-100"
                    onClick={() => handleDeleteVideo(video)}
                    aria-label="Supprimer la vidéo"
                    title="Supprimer"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      <SelectionBar
        selection={selection}
        pageIds={list.map((v) => v.id)}
        helpers={
          <button
            className="action-button-ghost btn-sm"
            onClick={() => selection.add(list.filter(looksVertical).map((v) => v.id))}
            title="Ajoute les vidéos de cette page qui semblent déjà verticales (Instagram, TikTok, Shorts, Snap, ou format portrait)"
          >
            <Smartphone size={13} /> Verticales de la page
          </button>
        }
      >
        {current && !q && (
          <BulkButton
            disabled={wholeMutation.isPending || !total}
            onClick={() => {
              if (window.confirm(`Éditer les ${total} vidéos de « ${current.path} » comme clips (sans analyse ni découpe) ?`)) wholeMutation.mutate({ folder: current.id })
            }}
            title="Toutes les vidéos de ce dossier, pas seulement cette page"
          >
            Tout le dossier ({total}) comme clips
          </BulkButton>
        )}
        <BulkButton
          icon={Smartphone}
          primary
          disabled={!selection.size}
          busy={wholeMutation.isPending}
          onClick={() => wholeMutation.mutate({ videoIds: selection.ids })}
          title="Chaque vidéo devient un clip entier à habiller en lot : pas de transcription, d’analyse ni de découpe"
        >
          Éditer comme clips{selection.size ? ` (${selection.size})` : ''}
        </BulkButton>
        <div className="flex items-center gap-1">
          <select className="input h-8 w-44 py-0 text-xs" value={moveTarget} onChange={(e) => setMoveTarget(e.target.value)} aria-label="Dossier de destination">
            <option value="">Déplacer vers…</option>
            <option value="none">Aucun dossier</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.path}
              </option>
            ))}
          </select>
          <BulkButton
            icon={FolderIcon}
            disabled={!selection.size || !moveTarget}
            busy={bulkMutation.isPending && bulkMutation.variables?.action === 'move'}
            onClick={() => bulkMutation.mutate({ action: 'move', folder: moveTarget === 'none' ? null : Number(moveTarget) })}
          >
            Déplacer
          </BulkButton>
        </div>
        <BulkButton
          icon={Trash2}
          danger
          disabled={!selection.size}
          busy={bulkMutation.isPending && bulkMutation.variables?.action === 'delete'}
          onClick={() =>
            window.confirm(`Supprimer ${selection.size} vidéo(s), leurs clips et leurs fichiers ?`) && bulkMutation.mutate({ action: 'delete' })
          }
        >
          Supprimer
        </BulkButton>
      </SelectionBar>

      {pages > 1 && (
        <div className="mt-6 flex items-center justify-center gap-2 text-sm">
          <button className="action-button-secondary btn-sm" disabled={page <= 1} onClick={() => setQuery({ page: String(page - 1) })}>
            <ChevronLeft size={14} /> Précédent
          </button>
          <span className="px-2 tabular-nums text-zinc-500">
            {page} / {pages}
          </span>
          <button className="action-button-secondary btn-sm" disabled={page >= pages} onClick={() => setQuery({ page: String(page + 1) })}>
            Suivant <ChevronRight size={14} />
          </button>
        </div>
      )}

      {dialog?.kind === 'create' && (
        <FolderNameModal
          title={current ? `Nouveau dossier dans « ${current.path} »` : 'Nouveau dossier'}
          hint="Utilise « / » pour créer des sous-dossiers d’un coup : kharraz/reels."
          submitLabel="Créer"
          busy={folderMutation.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(value) => folderMutation.mutate({ kind: 'create', value })}
        />
      )}
      {dialog?.kind === 'rename' && (
        <FolderNameModal
          title={`Renommer « ${dialog.folder.name} »`}
          initial={dialog.folder.name}
          submitLabel="Renommer"
          busy={folderMutation.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(value) => folderMutation.mutate({ kind: 'rename', folder: dialog.folder, value })}
        />
      )}
    </div>
  )
}
