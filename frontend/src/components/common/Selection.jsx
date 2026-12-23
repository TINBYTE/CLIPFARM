import React, { useCallback, useMemo, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { CheckSquare, Download, Loader2, Paintbrush, Rocket, RotateCcw, Sparkles, Trash2, X } from 'lucide-react'
import { clipBulkAction, clipsZipUrl } from '../../api/clips'
import { cn, keptByMontage } from '../../lib/utils'
import { useOpenLot } from '../../lib/useOpenLot'
import YouTubeDeployModal, { YouTubeIcon } from '../clips/YouTubeDeployModal'

/** Sélection multiple d'une page (ids gardés en changeant de page). */
export function useSelection() {
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState(() => new Set())
  const toggle = useCallback(
    (id) =>
      setSelected((prev) => {
        const next = new Set(prev)
        next.has(id) ? next.delete(id) : next.add(id)
        return next
      }),
    []
  )
  const add = useCallback((ids) => setSelected((prev) => new Set([...prev, ...ids])), [])
  const clear = useCallback(() => setSelected(new Set()), [])
  const stop = useCallback(() => {
    setSelecting(false)
    setSelected(new Set())
  }, [])
  return useMemo(
    () => ({ selecting, start: () => setSelecting(true), stop, selected, ids: [...selected], size: selected.size, has: (id) => selected.has(id), toggle, add, clear }),
    [selecting, selected, stop, toggle, add, clear]
  )
}

/** Bouton d'en-tête « Sélectionner / Terminer ». */
export function SelectToggle({ selection, title }) {
  return (
    <button
      className={cn(selection.selecting ? 'action-button-primary' : 'action-button-secondary')}
      onClick={() => (selection.selecting ? selection.stop() : selection.start())}
      title={title || 'Sélectionner plusieurs éléments pour agir dessus en une fois'}
    >
      <CheckSquare size={15} /> {selection.selecting ? 'Terminer' : 'Sélectionner'}
    </button>
  )
}

/** Case à cocher posée sur une carte. */
export function SelectBox({ checked, onChange, label, className }) {
  return (
    <label className={cn('absolute left-2 top-2 z-10 flex h-7 w-7 cursor-pointer items-center justify-center rounded-md bg-white/90 shadow', className)} title="Sélectionner" onClick={(e) => e.stopPropagation()}>
      <input type="checkbox" checked={checked} onChange={onChange} aria-label={label} />
    </label>
  )
}

/** Bouton d'action de la barre de sélection. */
export function BulkButton({ icon: Icon, children, onClick, disabled, busy, danger, primary, title }) {
  return (
    <button
      className={cn('btn-sm', primary ? 'action-button-primary' : danger ? 'action-button-secondary !text-rose-600 hover:!bg-rose-50' : 'action-button-secondary')}
      onClick={onClick}
      disabled={disabled || busy}
      title={title}
    >
      {busy ? <Loader2 size={14} className="animate-spin" /> : Icon && <Icon size={14} />} {children}
    </button>
  )
}

/** Barre collante en bas : compteur, aides de sélection, actions de la page. */
export function SelectionBar({ selection, pageIds = [], helpers, children }) {
  if (!selection.selecting) return null
  const n = selection.size
  return (
    <div className="sticky bottom-4 z-20 mt-6 flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 bg-white/95 p-3 shadow-lg backdrop-blur">
      <span className="px-1 text-sm font-medium text-zinc-900">
        {n} sélectionné{n > 1 ? 's' : ''}
      </span>
      {pageIds.length > 0 && (
        <button className="action-button-ghost btn-sm" onClick={() => selection.add(pageIds)}>
          Toute la page
        </button>
      )}
      {helpers}
      {n > 0 && (
        <button className="action-button-ghost btn-sm" onClick={selection.clear}>
          Vider
        </button>
      )}
      <div className="ml-auto flex flex-wrap items-center gap-2">
        {children}
        <button className="icon-button" onClick={selection.stop} aria-label="Annuler la sélection" title="Annuler">
          <X size={14} />
        </button>
      </div>
    </div>
  )
}

/** Actions groupées sur des clips (page Clips, page d'une vidéo). */
export function ClipBulkActions({ selection, notify, onDone }) {
  const openLot = useOpenLot()
  const ids = selection.ids
  const edit = useMutation({
    mutationFn: () => openLot(ids),
    onError: (error) => notify(error.response?.data?.error || 'Impossible d’ouvrir l’éditeur en lot.', 'error'),
  })
  const run = useMutation({
    mutationFn: ({ action }) => clipBulkAction(action, ids),
    onSuccess: (data, { action }) => {
      const done = data.done ?? 0
      const messages = {
        delete: `${done} clip(s) supprimé(s).${data.skipped ? ` ${data.skipped} en cours de rendu, gardé(s).` : ''}`,
        deploy: `${done} clip(s) marqué(s) déployé(s).`,
        undeploy: `${done} clip(s) remis à déployer.`,
        regenerate: `Titres et hashtags en cours de régénération pour ${done} clip(s).`,
      }
      if (action !== 'delete' || done || data.skipped) notify(messages[action], 'success')
      if (data.in_use) notify(keptByMontage(data), 'error')
      if (action === 'delete') selection.clear()
      onDone?.(action)
    },
    onError: (error) => notify(error.response?.data?.error || 'Action impossible.', 'error'),
  })
  const [youtubeOpen, setYoutubeOpen] = useState(false)
  const busy = (action) => run.isPending && run.variables?.action === action
  const none = !ids.length || run.isPending
  return (
    <>
      <BulkButton
        icon={YouTubeIcon}
        primary
        disabled={none}
        title="Envoyer les clips sélectionnés sur YouTube (Shorts), champs remplis et horaires espacés"
        onClick={() => setYoutubeOpen(true)}
      >
        Déployer sur YouTube{ids.length ? ` (${ids.length})` : ''}
      </BulkButton>
      {youtubeOpen && (
        <YouTubeDeployModal
          ids={ids}
          onClose={() => {
            setYoutubeOpen(false)
            onDone?.('youtube')
          }}
        />
      )}
      <BulkButton
        icon={Paintbrush}
        disabled={none}
        busy={edit.isPending}
        title="Modifier ces clips à la fois dans l'éditeur en lot"
        onClick={() => edit.mutate()}
      >
        Éditer{ids.length ? ` (${ids.length})` : ''}
      </BulkButton>
      <BulkButton icon={Download} disabled={none} title="Télécharger les clips rendus sélectionnés (.zip)" onClick={() => window.location.assign(clipsZipUrl(ids))}>
        .zip
      </BulkButton>
      <BulkButton icon={Rocket} disabled={none} busy={busy('deploy')} onClick={() => run.mutate({ action: 'deploy' })}>
        Déployés
      </BulkButton>
      <BulkButton icon={RotateCcw} disabled={none} busy={busy('undeploy')} onClick={() => run.mutate({ action: 'undeploy' })}>
        À déployer
      </BulkButton>
      <BulkButton icon={Sparkles} disabled={none} busy={busy('regenerate')} title="Régénérer titres et hashtags (IA)" onClick={() => run.mutate({ action: 'regenerate' })}>
        Titres IA
      </BulkButton>
      <BulkButton
        icon={Trash2}
        danger
        disabled={none}
        busy={busy('delete')}
        onClick={() => window.confirm(`Supprimer ${ids.length} clip(s) et leurs fichiers rendus ?`) && run.mutate({ action: 'delete' })}
      >
        Supprimer
      </BulkButton>
    </>
  )
}
