import React, { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, Sparkles, Trash2, Copy, Check, Paintbrush, Film } from 'lucide-react'
import StatusBadge from '../common/StatusBadge'
import { mediaUrl } from '../../api/media'
import { downloadClipUrl } from '../../api/clips'
import { ClipFileName, DeployToggle } from './ClipDeploy'
import { formatDuration } from '../common/ui'
import { SelectBox } from '../common/Selection'
import { cn } from '../../lib/utils'

const YT_LABELS = { queued: 'YouTube : en attente', uploading: 'YouTube : envoi…', done: 'Sur YouTube', error: 'YouTube : erreur' }

/** Pastille de l'envoi YouTube (lien vers la vidéo une fois envoyée). */
function YouTubeBadge({ upload }) {
  const label = upload.status === 'uploading' ? `YouTube : ${upload.progress}%` : YT_LABELS[upload.status] || 'YouTube'
  const when = upload.planned_at ? new Date(upload.planned_at).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : ''
  const title = upload.status === 'error' ? upload.message : upload.publish_at ? `Publication programmée le ${when}` : when ? `Privé — à publier vers le ${when}` : label
  const className = cn(
    'absolute right-2 top-2 z-[6] rounded-full px-2 py-0.5 text-[10px] font-medium text-white shadow',
    upload.status === 'done' ? 'bg-red-600 hover:bg-red-700' : upload.status === 'error' ? 'bg-rose-700' : 'bg-zinc-700'
  )
  return upload.url ? (
    <a href={upload.url} target="_blank" rel="noreferrer" className={className} title={title} onClick={(e) => e.stopPropagation()}>
      {label}
    </a>
  ) : (
    <div className={cn(className, 'pointer-events-auto')} title={title}>
      {label}
    </div>
  )
}

const clipState = (clip) => (clip.status === 'rendering' ? 'rendering' : clip.status === 'error' ? 'error' : clip.is_rendered ? 'rendered' : 'cut')

/**
 * Carte de clip : vidéo 9:16, titre, hashtags copiables (A3-23),
 * téléchargement direct sans nouvel onglet (A3-22), accès à l'éditeur.
 */
export default function ClipCard({ clip, index, videoId, onRegenerate, onDelete, selectable = false, selected = false, onToggleSelect }) {
  const [copied, setCopied] = useState(false)
  const src = mediaUrl(clip.video_url)
  const hashtags = Array.isArray(clip.ai_hashtags) ? clip.ai_hashtags : []
  const editorVideoId = videoId || clip.video_id

  const copyHashtags = async () => {
    try {
      await navigator.clipboard.writeText(hashtags.map((h) => (String(h).startsWith('#') ? h : `#${h}`)).join(' '))
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      /* presse-papiers indisponible */
    }
  }

  return (
    <article className={cn('card group flex flex-col overflow-hidden', selectable && selected && 'border-zinc-900 ring-2 ring-zinc-900')}>
      <div className="relative aspect-[9/16] w-full bg-zinc-100">
        {selectable && (
          <>
            {/* En mode sélection : un clic sur la vidéo coche la carte (pas de lecture). */}
            <button type="button" className="absolute inset-0 z-[5] cursor-pointer" onClick={() => onToggleSelect?.(clip.id)} aria-label="Sélectionner ce clip" />
            <SelectBox checked={selected} onChange={() => onToggleSelect?.(clip.id)} label={`Sélectionner ${clip.ai_title || 'le clip'}`} className="left-auto right-2 top-9" />
          </>
        )}
        {src ? (
          <video src={`${src}#t=0.5`} controls preload="metadata" className="h-full w-full bg-black object-contain" />
        ) : (
          <div className="flex h-full items-center justify-center text-zinc-400">
            <Film size={22} />
          </div>
        )}
        <div className="pointer-events-none absolute left-2 top-2">
          <StatusBadge status={clipState(clip)} size="sm" className="bg-white/90 backdrop-blur" />
        </div>
        {clip.youtube && clip.youtube.status !== 'cancelled' ? (
          <YouTubeBadge upload={clip.youtube} />
        ) : (
          clip.is_deployed && (
            <div className="pointer-events-none absolute right-2 top-2 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-medium text-white shadow">
              Déployé
            </div>
          )
        )}
      </div>

      <div className="flex flex-1 flex-col gap-2 p-3.5">
        <h4 className="line-clamp-2 min-h-[2.25rem] text-[13px] font-medium leading-snug text-zinc-900">
          {clip.ai_title || `Clip ${index != null ? index + 1 : clip.id}`}
        </h4>
        <div className="flex items-center gap-2 text-[11px] text-zinc-400">
          <span className="tabular-nums">{formatDuration(clip.metadata?.duration)}</span>
          {hashtags.length > 0 && (
            <button className="inline-flex min-w-0 items-center gap-1 truncate hover:text-zinc-700" onClick={copyHashtags} title="Copier les hashtags">
              {copied ? <Check size={11} /> : <Copy size={11} />}
              <span className="truncate">{hashtags.slice(0, 3).map((h) => (String(h).startsWith('#') ? h : `#${h}`)).join(' ')}</span>
            </button>
          )}
        </div>

        <ClipFileName clip={clip} className="w-full" />

        <div className="mt-auto flex items-center gap-1 pt-1">
          {editorVideoId && (
            <Link to={`/videos/${editorVideoId}/editor?clip=${clip.id}`} className="action-button-secondary btn-sm flex-1">
              <Paintbrush size={13} />
              Éditer
            </Link>
          )}
          <DeployToggle clip={clip} compact className="h-8 w-8 !px-0" />
          <a
            className={`icon-button ${clip.is_rendered ? '' : 'pointer-events-none opacity-40'}`}
            href={clip.is_rendered ? downloadClipUrl(clip.id) : undefined}
            download
            aria-disabled={!clip.is_rendered}
            aria-label="Télécharger"
            title={clip.is_rendered ? 'Télécharger' : 'Pas encore rendu'}
          >
            <Download size={15} />
          </a>
          {onRegenerate && (
            <button className="icon-button" onClick={() => onRegenerate(clip)} aria-label="Regénérer titre et hashtags" title="Regénérer titre et hashtags">
              <Sparkles size={15} />
            </button>
          )}
          {onDelete && (
            <button className="icon-button hover:!bg-rose-50 hover:!text-rose-600" onClick={() => onDelete(clip)} aria-label="Supprimer" title="Supprimer">
              <Trash2 size={15} />
            </button>
          )}
        </div>
      </div>
    </article>
  )
}
