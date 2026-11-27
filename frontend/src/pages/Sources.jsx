import React, { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Folder as FolderIcon, AtSign, KeyRound, Link2, Loader2, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react'
import {
  sourceBulkAction,
  createSource,
  deleteSource,
  fetchFolders,
  fetchInstagramCookies,
  fetchSources,
  syncSource,
  updateSource,
  uploadInstagramCookies,
} from '../api/videos'
import { EmptyState, Modal, PageHeader, formatDate, useToast } from '../components/ui'
import { cn } from '../lib/utils'
import { BulkButton, SelectToggle, SelectionBar, useSelection } from '../components/Selection'

const errorText = (error, fallback) => error?.response?.data?.error || fallback

/** Ajout ou modification d'un compte : lien du profil + dossier de destination. */
function SourceModal({ source, folders, onClose, onSubmit, busy }) {
  const [url, setUrl] = useState(source?.url || '')
  const [folder, setFolder] = useState(source?.folder ? String(source.folder) : '')
  const submit = (e) => {
    e?.preventDefault()
    if (url.trim()) onSubmit({ url: url.trim(), folder: folder ? Number(folder) : null })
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
          <button className="action-button-primary btn-sm" onClick={submit} disabled={busy || !url.trim()}>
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
  const selection = useSelection()
  const sourcesQuery = useQuery({
    queryKey: ['sources'],
    queryFn: fetchSources,
    refetchInterval: (q) => ((q.state.data || []).some((s) => s.status === 'syncing') ? 3000 : false),
  })
  const foldersQuery = useQuery({ queryKey: ['folders'], queryFn: fetchFolders })
  const sources = sourcesQuery.data || []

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
    mutationFn: (source) => syncSource(source.id),
    onSuccess: (data) => {
      notify(`Synchronisation de @${data.username} lancée.`, 'info')
      refresh()
    },
    onError: (error) => notify(errorText(error, 'Synchronisation impossible.'), 'error'),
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
        <button className="action-button-primary" onClick={() => setDialog({})}>
          <Plus size={15} /> Ajouter un compte
        </button>
      </PageHeader>

      <CookiesCard />

      {sources.length === 0 && !sourcesQuery.isLoading ? (
        <EmptyState icon={AtSign} title="Aucun compte" action={<button className="action-button-primary btn-sm" onClick={() => setDialog({})}><Plus size={14} /> Ajouter un compte</button>}>
          Colle le lien d’un profil Instagram : toutes ses vidéos sont téléchargées dans un dossier, puis seulement les nouvelles à chaque synchronisation.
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
                    <span>{source.last_synced_at ? `Synchronisé ${formatDate(source.last_synced_at)}` : 'Jamais synchronisé'}</span>
                  </div>
                  {source.message && (
                    <div className={cn('mt-1 flex items-center gap-1.5 text-xs', source.status === 'error' ? 'text-rose-600' : syncing ? 'text-sky-700' : 'text-zinc-500')}>
                      {syncing ? <Loader2 size={12} className="animate-spin" /> : source.status === 'error' ? <AlertTriangle size={12} /> : null}
                      {source.message}
                    </div>
                  )}
                </div>
                <button className="action-button-secondary btn-sm" onClick={() => sync.mutate(source)} disabled={syncing || sync.isPending} title="Télécharger les nouvelles vidéos">
                  <RefreshCw size={13} className={syncing ? 'animate-spin' : ''} /> {syncing ? 'En cours…' : 'Synchroniser'}
                </button>
                <button className="icon-button" onClick={() => setDialog({ source })} disabled={syncing} title="Changer le lien ou le dossier" aria-label="Modifier">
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
