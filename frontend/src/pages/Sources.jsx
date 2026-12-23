import React, { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CircleDashed, Folder as FolderIcon, AtSign, KeyRound, Link2, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Square, Trash2, Upload } from 'lucide-react'
import { fetchFolders } from '../api/folders'
import {
  sourceBulkAction,
  createSource,
  deleteSource,
  fetchInstagramCookies,
  fetchSources,
  syncSource,
  updateSource,
  uploadInstagramCookies,
} from '../api/sources'
import { downloadStories, fetchStoryJobs } from '../api/stories'
import { EmptyState, Modal, PageHeader, formatDate, useToast } from '../components/common/ui'
import { cn } from '../lib/utils'
import { BulkButton, SelectToggle, SelectionBar, useSelection } from '../components/common/Selection'

const errorText = (error, fallback) => error?.response?.data?.error || fallback

const LIMIT_CHOICES = [10, 20, 30, 50, 100]
const DEFAULT_LIMIT = 30

/** Ajout ou modification d'un compte : lien du profil, vidéos à télécharger, dossier de destination. */
function SourceModal({ source, folders, onClose, onSubmit, busy }) {
  const [url, setUrl] = useState(source?.url || '')
  const [folder, setFolder] = useState(source?.folder ? String(source.folder) : '')
  // 'all' = toutes les vidéos, 'custom' = nombre saisi, sinon l'un des choix.
  const initialMax = source ? source.max_videos : DEFAULT_LIMIT
  const [choice, setChoice] = useState(!initialMax ? 'all' : LIMIT_CHOICES.includes(initialMax) ? String(initialMax) : 'custom')
  const [custom, setCustom] = useState(String(initialMax || DEFAULT_LIMIT))
  const maxVideos = choice === 'all' ? null : Number(choice === 'custom' ? custom : choice)
  const validMax = maxVideos === null || (Number.isInteger(maxVideos) && maxVideos >= 1 && maxVideos <= 1000)
  const valid = Boolean(url.trim()) && validMax
  const submit = (e) => {
    e?.preventDefault()
    if (valid && !busy) onSubmit({ url: url.trim(), folder: folder ? Number(folder) : null, max_videos: maxVideos })
  }
  return (
    <Modal
      title={source ? `Modifier @${source.username}` : 'Ajouter un compte Instagram'}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="action-button-ghost btn-sm" onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button className="action-button-primary btn-sm" onClick={submit} disabled={busy || !valid}>
            {busy && <Loader2 size={13} className="animate-spin" />}
            {source ? 'Enregistrer' : 'Ajouter et télécharger'}
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-4">
        <label className="field-group">
          <span>Lien du profil</span>
          <div className="relative">
            <Link2 size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input autoFocus className="input !pl-9" placeholder="https://www.instagram.com/mon.compte" value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} />
          </div>
          {source && <span className="text-[11px] text-zinc-500">Changer de compte repart de zéro pour le nouveau lien ; les vidéos déjà téléchargées restent.</span>}
        </label>
        <label className="field-group">
          <span>Vidéos à télécharger</span>
          <div className="flex gap-2">
            <select className="input" value={choice} onChange={(e) => setChoice(e.target.value)} disabled={busy}>
              {LIMIT_CHOICES.map((n) => (
                <option key={n} value={n}>
                  Les {n} dernières vidéos
                </option>
              ))}
              <option value="custom">Autre nombre…</option>
              <option value="all">Toutes les vidéos du compte</option>
            </select>
            {choice === 'custom' && (
              <input type="number" min={1} max={1000} step={1} className="input !w-28" value={custom} onChange={(e) => setCustom(e.target.value)} disabled={busy} aria-label="Nombre de vidéos" />
            )}
          </div>
          <span className={cn('text-[11px]', validMax ? 'text-zinc-500' : 'text-rose-600')}>
            {!validMax
              ? 'Saisis un nombre entre 1 et 1000.'
              : source && maxVideos !== source.max_videos
                ? 'Appliqué à la prochaine synchronisation ; les vidéos déjà téléchargées restent.'
                : maxVideos
                  ? 'Ensuite, chaque synchronisation ajoute seulement les nouvelles publications.'
                  : 'Tout le compte est téléchargé, puis seulement les nouvelles publications.'}
          </span>
        </label>
        <label className="field-group">
          <span>Dossier des vidéos</span>
          <select className="input" value={folder} onChange={(e) => setFolder(e.target.value)} disabled={busy}>
            <option value="">{source ? 'Aucun dossier' : 'Automatique : instagram/<compte>'}</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.path}
              </option>
            ))}
          </select>
        </label>
      </form>
    </Modal>
  )
}

/** Téléchargement des stories d'un lien instagram.com/stories/<compte>/ (ou d'un profil). */
function StoriesModal({ onClose, onSubmit, busy }) {
  const [url, setUrl] = useState('')
  const valid = Boolean(url.trim())
  const submit = (e) => {
    e?.preventDefault()
    if (valid && !busy) onSubmit({ url: url.trim() })
  }
  return (
    <Modal
      title="Télécharger des stories"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button className="action-button-ghost btn-sm" onClick={onClose} disabled={busy}>
            Annuler
          </button>
          <button className="action-button-primary btn-sm" onClick={submit} disabled={busy || !valid}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <CircleDashed size={13} />}
            Télécharger
          </button>
        </>
      }
    >
      <form onSubmit={submit} className="space-y-2">
        <label className="field-group">
          <span>Lien des stories ou du profil</span>
          <div className="relative">
            <Link2 size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input autoFocus className="input !pl-9" placeholder="https://www.instagram.com/stories/mon.compte/" value={url} onChange={(e) => setUrl(e.target.value)} disabled={busy} />
          </div>
        </label>
        <p className="text-[11px] text-zinc-500">Les stories en ligne sont enregistrées dans media/stories/&lt;date du jour&gt;/&lt;compte&gt;/.</p>
      </form>
    </Modal>
  )
}

/** Derniers téléchargements de stories (état en mémoire côté serveur). */
function StoryJobs({ jobs }) {
  if (!jobs.length) return null
  return (
    <section className="card mb-6 divide-y divide-zinc-100">
      <div className="px-4 py-2 text-xs font-medium text-zinc-500">Stories</div>
      {jobs.slice(0, 8).map((job) => {
        const running = job.status === 'queued' || job.status === 'downloading'
        return (
          <div key={job.id} className="flex items-center gap-2 px-4 py-2 text-xs">
            {running ? <Loader2 size={12} className="animate-spin text-sky-700" /> : job.status === 'error' ? <AlertTriangle size={12} className="text-rose-600" /> : <CheckCircle2 size={12} className="text-emerald-600" />}
            <span className="font-medium text-zinc-900">@{job.username}</span>
            <span className={cn('min-w-0 flex-1 truncate', job.status === 'error' ? 'text-rose-600' : 'text-zinc-500')} title={job.message}>
              {job.message}
            </span>
          </div>
        )
      })}
    </section>
  )
}

function CookiesCard() {
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const input = useRef(null)
  const cookiesQuery = useQuery({ queryKey: ['instagram-cookies'], queryFn: fetchInstagramCookies })
  const upload = useMutation({
    mutationFn: uploadInstagramCookies,
    onSuccess: (data) => {
      notify(`Session Instagram enregistrée (${data.kept} cookies Instagram gardés, les autres sont ignorés).`, 'success')
      queryClient.invalidateQueries({ queryKey: ['instagram-cookies'] })
    },
    onError: (error) => notify(errorText(error, 'Fichier de cookies invalide.'), 'error'),
    onSettled: () => {
      if (input.current) input.current.value = ''
    },
  })
  const c = cookiesQuery.data
  const ok = c?.configured && !c?.expired
  return (
    <section className="card mb-6 flex flex-wrap items-center gap-3 p-4">
      <div className={cn('flex h-9 w-9 items-center justify-center rounded-lg', ok ? 'bg-emerald-50 text-emerald-600' : 'bg-amber-50 text-amber-600')}>
        {ok ? <CheckCircle2 size={18} /> : <KeyRound size={18} />}
      </div>
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-medium text-zinc-900">
          {cookiesQuery.isLoading ? 'Session Instagram…' : ok ? 'Session Instagram active' : c?.expired ? 'Session Instagram expirée' : 'Session Instagram manquante'}
        </div>
        <div className="text-xs text-zinc-500">
          {ok
            ? `Compte connecté n° ${c.user_id} · expire le ${new Date(c.expires_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} · importée le ${formatDate(c.updated_at)}`
            : 'Exporte cookies.txt depuis Chrome (extension « Get cookies.txt LOCALLY ») en étant connecté à Instagram, puis importe-le ici.'}
          <span className="block">Seuls les cookies instagram.com sont conservés, sur cette machine, hors git.</span>
        </div>
      </div>
      <input ref={input} type="file" accept=".txt,text/plain" className="hidden" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
      <button className="action-button-secondary btn-sm" onClick={() => input.current?.click()} disabled={upload.isPending}>
        {upload.isPending ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
        {ok ? 'Remplacer cookies.txt' : 'Importer cookies.txt'}
      </button>
    </section>
  )
}

export default function Sources() {
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const [dialog, setDialog] = useState(null) // { source? }
  const [storiesDialog, setStoriesDialog] = useState(false)
  const selection = useSelection()
  const sourcesQuery = useQuery({
    queryKey: ['sources'],
    queryFn: fetchSources,
    refetchInterval: (q) => ((q.state.data || []).some((s) => s.status === 'syncing') ? 3000 : false),
  })
  const foldersQuery = useQuery({ queryKey: ['folders'], queryFn: fetchFolders })
  const sources = sourcesQuery.data || []
  const storyJobsQuery = useQuery({
    queryKey: ['story-jobs'],
    queryFn: fetchStoryJobs,
    refetchInterval: (q) => ((q.state.data || []).some((j) => j.status === 'queued' || j.status === 'downloading') ? 2000 : false),
  })
  const storyJobs = storyJobsQuery.data || []
  const syncingIds = sources.filter((s) => s.status === 'syncing').map((s) => s.id)
  const storiesRunning = new Set(storyJobs.filter((j) => j.status === 'queued' || j.status === 'downloading').map((j) => j.username))

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['sources'] })
    queryClient.invalidateQueries({ queryKey: ['folders'] })
    queryClient.invalidateQueries({ queryKey: ['videos'] })
  }

  const save = useMutation({
    mutationFn: ({ source, data }) => (source ? updateSource(source.id, data) : createSource(data)),
    onSuccess: (data, { source }) => {
      setDialog(null)
      notify(
        source ? `@${data.username} mis à jour.` : data.already_exists ? `@${data.username} est déjà suivi.` : `@${data.username} ajouté : téléchargement des vidéos lancé.`,
        'success',
      )
      refresh()
    },
    onError: (error) => notify(errorText(error, 'Impossible d’enregistrer ce compte.'), 'error'),
  })
  const sync = useMutation({
    mutationFn: ({ source, redownload = false }) => syncSource(source.id, { redownload }),
    onSuccess: (data, { redownload }) => {
      notify(redownload ? `@${data.username} : reprise des vidéos supprimées lancée.` : `Synchronisation de @${data.username} lancée.`, 'info')
      refresh()
    },
    onError: (error) => notify(errorText(error, 'Synchronisation impossible.'), 'error'),
  })
  const stop = useMutation({
    mutationFn: (ids) => sourceBulkAction('stop', ids),
    onSuccess: (data) => {
      notify(data.done ? `Arrêt demandé pour ${data.done} compte(s). Les vidéos déjà téléchargées restent.` : 'Aucune synchronisation en cours.', 'info')
      refresh()
    },
    onError: (error) => notify(errorText(error, 'Impossible d’arrêter la synchronisation.'), 'error'),
  })
  const stories = useMutation({
    mutationFn: downloadStories,
    onSuccess: (data) => {
      setStoriesDialog(false)
      const names = data.jobs.map((j) => `@${j.username}`).join(', ')
      notify(data.jobs.length ? `Téléchargement des stories lancé : ${names}.` : 'Stories déjà en cours de téléchargement.', data.jobs.length ? 'info' : 'success')
      queryClient.invalidateQueries({ queryKey: ['story-jobs'] })
    },
    onError: (error) => notify(errorText(error, 'Téléchargement des stories impossible.'), 'error'),
  })
  const bulk = useMutation({
    mutationFn: ({ action }) => sourceBulkAction(action, selection.ids),
    onSuccess: (data, { action }) => {
      const skipped = data.skipped ? ` ${data.skipped} déjà en cours, ignoré(s).` : ''
      notify(action === 'sync' ? `${data.done} compte(s) en file : synchronisés l’un après l’autre.${skipped}` : `${data.done} compte(s) retiré(s) (leurs vidéos restent).${skipped}`, 'success')
      if (action === 'delete') selection.clear()
      refresh()
    },
    onError: (error) => notify(errorText(error, 'Action impossible.'), 'error'),
  })
  const remove = useMutation({
    mutationFn: (source) => deleteSource(source.id),
    onSuccess: () => {
      notify('Compte retiré (ses vidéos restent dans leur dossier).', 'success')
      refresh()
    },
  })

  return (
    <div>
      <PageHeader title="Comptes" subtitle="Télécharge automatiquement les vidéos de tes profils Instagram">
        {sources.length > 1 && <SelectToggle selection={selection} title="Synchroniser ou retirer plusieurs comptes en une fois" />}
        {syncingIds.length > 1 && (
          <button className="action-button-secondary" onClick={() => stop.mutate(syncingIds)} disabled={stop.isPending} title="Arrêter toutes les synchronisations, en cours et en attente">
            <Square size={13} /> Tout arrêter ({syncingIds.length})
          </button>
        )}
        <button className="action-button-secondary" onClick={() => setStoriesDialog(true)} title="Télécharger les stories d’un compte depuis son lien">
          <CircleDashed size={15} /> Télécharger stories
        </button>
        <button className="action-button-primary" onClick={() => setDialog({})}>
          <Plus size={15} /> Ajouter un compte
        </button>
      </PageHeader>

      <CookiesCard />
      <StoryJobs jobs={storyJobs} />

      {sources.length === 0 && !sourcesQuery.isLoading ? (
        <EmptyState icon={AtSign} title="Aucun compte" action={<button className="action-button-primary btn-sm" onClick={() => setDialog({})}><Plus size={14} /> Ajouter un compte</button>}>
          Colle le lien d’un profil Instagram : ses dernières vidéos (ou toutes, au choix) sont téléchargées dans un dossier, puis seulement les nouvelles à chaque synchronisation.
        </EmptyState>
      ) : (
        <div className="space-y-3">
          {sources.map((source) => {
            const syncing = source.status === 'syncing'
            return (
              <article
                key={source.id}
                className={cn('card flex flex-wrap items-center gap-4 p-4', selection.selecting && 'cursor-pointer', selection.has(source.id) && 'border-zinc-900 ring-2 ring-zinc-900')}
                onClick={selection.selecting ? () => selection.toggle(source.id) : undefined}
              >
                {selection.selecting && (
                  <input type="checkbox" checked={selection.has(source.id)} onChange={() => selection.toggle(source.id)} onClick={(e) => e.stopPropagation()} aria-label={`Sélectionner @${source.username}`} />
                )}
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-amber-400 via-rose-500 to-fuchsia-600 text-white">
                  <AtSign size={18} />
                </div>
                <div className="min-w-0 flex-1">
                  <a href={source.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-zinc-900 hover:underline">
                    @{source.username}
                  </a>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-500">
                    {source.folder ? (
                      <Link to={`/videos?folder=${source.folder}`} className="inline-flex items-center gap-1 hover:text-zinc-900">
                        <FolderIcon size={12} /> {source.folder_path}
                      </Link>
                    ) : (
                      <span>Aucun dossier</span>
                    )}
                    <span>{source.videos_count} vidéo{source.videos_count > 1 ? 's' : ''}</span>
                    {source.max_videos && (
                      <span title={source.since ? `Vidéos publiées depuis le ${formatDate(source.since)}` : 'Date de départ fixée à la prochaine synchronisation'}>
                        Les {source.max_videos} dernières + nouvelles
                      </span>
                    )}
                    <span>{source.last_synced_at ? `Synchronisé ${formatDate(source.last_synced_at)}` : 'Jamais synchronisé'}</span>
                  </div>
                  {source.message && (
                    <div className={cn('mt-1 flex items-center gap-1.5 text-xs', source.status === 'error' ? 'text-rose-600' : syncing ? 'text-sky-700' : 'text-zinc-500')}>
                      {syncing ? <Loader2 size={12} className="animate-spin" /> : source.status === 'error' ? <AlertTriangle size={12} /> : null}
                      {source.message}
                    </div>
                  )}
                </div>
                <button
                  className="action-button-secondary btn-sm"
                  onClick={() => stories.mutate({ ids: [source.id] })}
                  disabled={storiesRunning.has(source.username) || stories.isPending}
                  title="Télécharger les stories en ligne dans media/stories/<date du jour>/<compte>/"
                >
                  {storiesRunning.has(source.username) ? <Loader2 size={13} className="animate-spin" /> : <CircleDashed size={13} />} Stories
                </button>
                {syncing ? (
                  <button
                    className="action-button-secondary btn-sm hover:!bg-rose-50 hover:!text-rose-600"
                    onClick={(e) => {
                      e.stopPropagation()
                      stop.mutate([source.id])
                    }}
                    disabled={stop.isPending}
                    title="Arrêter la synchronisation (les vidéos déjà téléchargées restent)"
                  >
                    <Square size={13} /> Arrêter
                  </button>
                ) : (
                  <>
                    <button className="action-button-secondary btn-sm" onClick={() => sync.mutate({ source })} disabled={sync.isPending} title="Télécharger les nouvelles vidéos">
                      <RefreshCw size={13} /> Synchroniser
                    </button>
                    <button
                      className="action-button-secondary btn-sm"
                      onClick={() =>
                        window.confirm(`Retélécharger les vidéos de @${source.username} qui ont été supprimées ? Celles encore présentes ne sont pas reprises.`) &&
                        sync.mutate({ source, redownload: true })
                      }
                      disabled={sync.isPending}
                      title="Télécharger à nouveau les vidéos supprimées, en plus des nouvelles"
                    >
                      <RotateCcw size={13} /> Reprendre les supprimées
                    </button>
                  </>
                )}
                <button className="icon-button" onClick={() => setDialog({ source })} disabled={syncing} title="Changer le lien, le nombre de vidéos ou le dossier" aria-label="Modifier">
                  <Pencil size={14} />
                </button>
                <button
                  className="icon-button hover:!bg-rose-50 hover:!text-rose-600"
                  onClick={() => window.confirm(`Ne plus suivre @${source.username} ? Les vidéos déjà téléchargées restent.`) && remove.mutate(source)}
                  disabled={syncing}
                  title="Retirer le compte"
                  aria-label="Retirer"
                >
                  <Trash2 size={14} />
                </button>
              </article>
            )
          })}
        </div>
      )}

      <SelectionBar selection={selection} pageIds={sources.map((src) => src.id)}>
        <BulkButton
          icon={RefreshCw}
          primary
          disabled={!selection.size}
          busy={bulk.isPending && bulk.variables?.action === 'sync'}
          title="Les comptes sont synchronisés l’un après l’autre pour limiter le risque de blocage"
          onClick={() => bulk.mutate({ action: 'sync' })}
        >
          Synchroniser{selection.size ? ` (${selection.size})` : ''}
        </BulkButton>
        <BulkButton
          icon={CircleDashed}
          disabled={!selection.size}
          busy={stories.isPending}
          title="Stories des comptes choisis, l’un après l’autre, dans media/stories/<date du jour>/"
          onClick={() => stories.mutate({ ids: selection.ids })}
        >
          Stories{selection.size ? ` (${selection.size})` : ''}
        </BulkButton>
        <BulkButton
          icon={Trash2}
          danger
          disabled={!selection.size}
          busy={bulk.isPending && bulk.variables?.action === 'delete'}
          onClick={() => window.confirm(`Ne plus suivre ${selection.size} compte(s) ? Les vidéos déjà téléchargées restent.`) && bulk.mutate({ action: 'delete' })}
        >
          Retirer
        </BulkButton>
      </SelectionBar>

      <p className="mt-6 text-xs text-zinc-400">
        Instagram limite les téléchargements automatiques : les vidéos arrivent lentement (quelques secondes de pause entre chaque) pour limiter le risque de blocage du compte connecté.
      </p>

      {storiesDialog && <StoriesModal busy={stories.isPending} onClose={() => setStoriesDialog(false)} onSubmit={(data) => stories.mutate(data)} />}

      {dialog && (
        <SourceModal
          source={dialog.source}
          folders={foldersQuery.data || []}
          busy={save.isPending}
          onClose={() => setDialog(null)}
          onSubmit={(data) => save.mutate({ source: dialog.source, data })}
        />
      )}
    </div>
  )
}
