import React, { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, CheckCircle2, Copy, FileVideo, Loader2, Rocket } from 'lucide-react'
import { updateClip } from '../../api/clips'
import { useToast } from '../common/ui'
import { cn } from '../../lib/utils'

const formatDate = (iso) => {
  if (!iso) return ''
  try {
    return new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })
  } catch {
    return ''
  }
}

/**
 * Bouton « Déployé / À déployer » : marque le clip comme publié (ou annule).
 * Les clips sont déployés directement depuis le dossier du backend, sans téléchargement.
 */
export function DeployToggle({ clip, className, compact = false }) {
  const queryClient = useQueryClient()
  const { notify } = useToast() || {}
  const deployed = Boolean(clip?.is_deployed)

  const mutation = useMutation({
    mutationFn: (next) => updateClip(clip.id, { is_deployed: next }),
    onSuccess: (_data, next) => {
      queryClient.invalidateQueries({ queryKey: ['clips'] })
      queryClient.invalidateQueries({ queryKey: ['video'] })
      notify?.(next ? 'Clip marqué comme déployé.' : 'Clip remis « à déployer ».', 'success')
    },
    onError: () => notify?.('Impossible de mettre à jour le statut de déploiement.', 'error'),
  })

  if (!clip) return null
  const Icon = mutation.isPending ? Loader2 : deployed ? CheckCircle2 : Rocket
  const label = deployed ? 'Déployé' : 'À déployer'
  const title = deployed
    ? `Déployé le ${formatDate(clip.deployed_at)} — cliquer pour annuler`
    : 'Pas encore déployé — cliquer pour marquer comme déployé'

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        mutation.mutate(!deployed)
      }}
      disabled={mutation.isPending}
      aria-pressed={deployed}
      title={title}
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-60',
        deployed
          ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
          : 'border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:bg-zinc-50',
        className
      )}
    >
      <Icon size={13} className={mutation.isPending ? 'animate-spin' : undefined} />
      {!compact && <span>{label}</span>}
    </button>
  )
}

/** Nom du fichier du clip dans le backend ; le bouton copie le chemin complet. */
export function ClipFileName({ clip, className }) {
  const [copied, setCopied] = useState(false)
  if (!clip?.file_name) return null

  const copy = async (e) => {
    e.stopPropagation()
    try {
      await navigator.clipboard.writeText(clip.file_path || clip.file_name)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* presse-papiers indisponible */
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      title={`${clip.file_path || clip.file_name}\nCliquer pour copier le chemin complet`}
      className={cn('inline-flex min-w-0 items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-800', className)}
    >
      <FileVideo size={11} className="shrink-0" />
      <span className="truncate font-mono">{clip.file_name}</span>
      {copied ? <Check size={11} className="shrink-0 text-emerald-600" /> : <Copy size={11} className="shrink-0 opacity-60" />}
    </button>
  )
}
