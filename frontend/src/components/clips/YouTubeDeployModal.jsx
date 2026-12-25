import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, CalendarClock, CircleAlert, CircleCheck, Copy, ExternalLink, Loader2, Lock, Plug, Shuffle, Unplug } from 'lucide-react'
import {
  cancelYouTubeBatch,
  deployToYouTube,
  disconnectYouTube,
  fetchYouTubePreview,
  fetchYouTubeStatus,
  fetchYouTubeUploads,
  youtubeConnectUrl,
} from '../../api/youtube'
import { Modal, ProgressBar, useToast } from '../common/ui'
import { cn } from '../../lib/utils'
import { DESCRIPTION_MAX, TAGS_MAX, TITLE_MAX, drawTitles, fitTags, mergeDescription, mergeTags, parseTags, parseTitles, tagsLength } from '../../lib/youtubeFields'

const OPTIONS_KEY = 'clipfarm.youtube.options'
export const PENDING_KEY = 'clipfarm.youtube.pending'

// Catégories YouTube (identifiants de l'API).
const CATEGORIES = [
  ['1', 'Film et animation'],
  ['2', 'Auto et véhicules'],
  ['10', 'Musique'],
  ['15', 'Animaux'],
  ['17', 'Sport'],
  ['19', 'Voyages et événements'],
  ['20', 'Jeux vidéo'],
  ['22', 'Personnes et blogs'],
  ['23', 'Humour'],
  ['24', 'Divertissement'],
  ['25', 'Actualités et politique'],
  ['26', 'Vie pratique et style'],
  ['27', 'Éducation'],
  ['28', 'Science et technologie'],
]

/** Icône YouTube simple (lucide n'a plus les logos de marque). */
export function YouTubeIcon({ size = 14, className }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="1.5" y="4.5" width="21" height="15" rx="4.5" fill="#ff0033" />
      <path d="M10 8.8v6.4l5.6-3.2z" fill="#fff" />
    </svg>
  )
}

const pad = (n) => String(n).padStart(2, '0')
const toLocalInput = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
const nextRoundHour = () => {
  const d = new Date()
  d.setHours(d.getHours() + 1, 0, 0, 0)
  return d
}
const formatSlot = (date) => date.toLocaleString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

const loadOptions = () => {
  try {
    return JSON.parse(localStorage.getItem(OPTIONS_KEY)) || {}
  } catch {
    return {}
  }
}

/**
 * Déployer des clips sur YouTube : connexion de la chaîne, champs pré-remplis
 * (titre, description, tags), titres tirés d'une liste, description et mots-clés communs à tout le lot, horaires espacés (+2 h par défaut), puis suivi de l'envoi.
 */
export default function YouTubeDeployModal(props) {
  // Portail : la barre de sélection (backdrop-blur) piégerait sinon la position « fixed » de la fenêtre.
  return createPortal(<DeployDialog {...props} />, document.body)
}

function DeployDialog({ ids, onClose }) {
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const saved = useMemo(loadOptions, [])
  const [start, setStart] = useState(() => toLocalInput(nextRoundHour()))
  const [interval, setIntervalHours] = useState(saved.interval ?? 2)
  const [schedule, setSchedule] = useState(Boolean(saved.schedule))
  const [category, setCategory] = useState(saved.category || '22')
  const [kids, setKids] = useState(false)
  const [edits, setEdits] = useState({}) // {id: {title, description, tags (texte)}} : prioritaire sur les champs communs
  const [common, setCommon] = useState({ titles: '', repeatTitles: false, titleSeed: Math.floor(Math.random() * 2 ** 32), description: '', replaceDescription: false, tags: '', replaceTags: false })
  const [openDesc, setOpenDesc] = useState(null)
  const [resend, setResend] = useState({}) // clips déjà sur YouTube à renvoyer quand même
  const [batch, setBatch] = useState(null)

  useEffect(() => {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify({ interval, schedule, category }))
  }, [interval, schedule, category])

  const statusQuery = useQuery({ queryKey: ['youtube', 'status'], queryFn: fetchYouTubeStatus })
  const previewQuery = useQuery({ queryKey: ['youtube', 'preview', ids.join(',')], queryFn: () => fetchYouTubePreview(ids), enabled: ids.length > 0 })
  const uploadsQuery = useQuery({
    queryKey: ['youtube', 'uploads', batch],
    queryFn: () => fetchYouTubeUploads(batch),
    enabled: Boolean(batch),
    refetchInterval: (q) => ((q.state.data || []).some((u) => ['queued', 'uploading'].includes(u.status)) ? 2000 : false),
  })

  const yt = statusQuery.data
  const items = previewQuery.data || []
  const sendable = items.filter((c) => c.rendered && (!c.already_url || resend[c.id]))
  const startDate = new Date(start)
  const sendableIds = sendable.map((c) => c.id).join(',')
  /** {id du clip: titre tiré au hasard dans la liste collée} */
  const drawnTitles = useMemo(() => {
    const clipIds = sendableIds ? sendableIds.split(',') : []
    const drawn = drawTitles(parseTitles(common.titles), clipIds.length, common.titleSeed, common.repeatTitles)
    return Object.fromEntries(drawn.map((title, i) => [clipIds[i], title]))
  }, [common.titles, common.titleSeed, common.repeatTitles, sendableIds])
  /** Titre, description et mots-clés tels qu'ils seront envoyés. */
  const fieldsOf = (clip) => {
    const edit = edits[clip.id] || {}
    return {
      title: edit.title ?? drawnTitles[clip.id] ?? clip.title,
      description: edit.description ?? mergeDescription(clip, common.description, common.replaceDescription),
      tags: edit.tags !== undefined ? fitTags(parseTags(edit.tags)) : mergeTags(clip, common.tags, common.replaceTags),
    }
  }
  const slotOf = (index) => new Date(startDate.getTime() + index * Number(interval || 0) * 3600 * 1000)
  const startTooSoon = schedule && startDate.getTime() < Date.now() + 15 * 60 * 1000

  const deploy = useMutation({
    mutationFn: () =>
      deployToYouTube({
        ids: sendable.map((c) => c.id),
        start: startDate.toISOString(),
        interval_hours: Number(interval),
        schedule,
        category_id: category,
        made_for_kids: kids,
        overrides: Object.fromEntries(sendable.map((c) => [c.id, fieldsOf(c)])),
      }),
    onSuccess: (data) => {
      setBatch(data.batch)
      queryClient.setQueryData(['youtube', 'uploads', data.batch], data.uploads)
      notify(`${data.uploads.length} clip(s) en cours d’envoi sur YouTube.`, 'success')
    },
    onError: (error) => notify(error.response?.data?.error || 'Déploiement impossible.', 'error'),
  })

  const disconnect = useMutation({
    mutationFn: disconnectYouTube,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['youtube', 'status'] }),
  })

  const cancel = useMutation({
    mutationFn: () => cancelYouTubeBatch(batch),
    onSuccess: (data) => {
      notify(`${data.cancelled} envoi(s) annulé(s).`, 'info')
      uploadsQuery.refetch()
    },
  })

  const uploads = uploadsQuery.data || []
  const running = uploads.some((u) => ['queued', 'uploading'].includes(u.status))
  useEffect(() => {
    if (batch && uploads.length && !running) {
      queryClient.invalidateQueries({ queryKey: ['clips'] })
      queryClient.invalidateQueries({ queryKey: ['video'] })
    }
  }, [batch, uploads.length, running, queryClient])

  // Après l'autorisation Google, la page Clips rouvre cette fenêtre avec la même sélection.
  const rememberSelection = () => sessionStorage.setItem(PENDING_KEY, JSON.stringify(ids))
  const connectHref = () => {
    const url = new URL(window.location.href)
    url.searchParams.delete('youtube')
    url.searchParams.delete('youtube_error')
    return youtubeConnectUrl(url.toString())
  }

  const setEdit = (id, patch) => setEdits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }))
  const resetToCommon = (id) => setEdits(({ [id]: _dropped, ...rest }) => rest)

  /* ---------------------------------------------------------------- suivi de l'envoi */
  if (batch) {
    const done = uploads.filter((u) => u.status === 'done').length
    return (
      <Modal
        title="Envoi sur YouTube"
        onClose={onClose}
        width="max-w-2xl"
        footer={
          <>
            {running && (
              <button className="action-button-secondary btn-sm" onClick={() => cancel.mutate()} disabled={cancel.isPending}>
                <Ban size={14} /> Annuler ceux en attente
              </button>
            )}
            <a className="action-button-secondary btn-sm" href="https://studio.youtube.com/" target="_blank" rel="noreferrer">
              <ExternalLink size={14} /> YouTube Studio
            </a>
            <button className="action-button-primary btn-sm" onClick={onClose}>
              {running ? 'Continuer en arrière-plan' : 'Fermer'}
            </button>
          </>
        }
      >
        <p className="mb-3 text-xs text-zinc-500">
          {done} / {uploads.length} envoyé(s).{' '}
          {running ? 'Tu peux fermer cette fenêtre : l’envoi continue en arrière-plan.' : 'Terminé.'}
        </p>
        <ul className="max-h-[60vh] space-y-2 overflow-y-auto pr-1">
          {uploads.map((u) => (
            <li key={u.id} className="rounded-lg border border-zinc-200 p-2.5">
              <div className="flex items-center gap-2">
                <UploadStatusIcon status={u.status} />
                <span className="min-w-0 flex-1 truncate text-sm text-zinc-900">{u.title}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-zinc-500" title={u.publish_at ? 'YouTube publiera la vidéo à cette heure' : 'Heure prévue : à publier toi-même'}>
                  {u.publish_at ? <CalendarClock size={11} className="mr-1 inline" /> : <Lock size={11} className="mr-1 inline" />}
                  {u.planned_at ? formatSlot(new Date(u.planned_at)) : ''}
                </span>
                {u.youtube_url && (
                  <a className="shrink-0 text-xs font-medium text-red-600 hover:underline" href={u.youtube_url} target="_blank" rel="noreferrer">
                    Voir
                  </a>
                )}
              </div>
              {u.status === 'uploading' && <ProgressBar value={u.progress} className="mt-2" />}
              {u.message && u.status !== 'done' && <p className={cn('mt-1 text-[11px]', u.status === 'error' ? 'text-rose-600' : 'text-zinc-500')}>{u.message}</p>}
            </li>
          ))}
        </ul>
      </Modal>
    )
  }

  /* ---------------------------------------------------------------- préparation */
  return (
    <Modal
      title="Déployer sur YouTube"
      onClose={onClose}
      width="max-w-3xl"
      busy={deploy.isPending}
      footer={
        <>
          <button className="action-button-secondary btn-sm" onClick={onClose} disabled={deploy.isPending}>
            Annuler
          </button>
          <button
            className="action-button-primary btn-sm"
            onClick={() => deploy.mutate()}
            disabled={!yt?.connected || !sendable.length || deploy.isPending || startTooSoon || Number.isNaN(startDate.getTime())}
          >
            {deploy.isPending ? <Loader2 size={14} className="animate-spin" /> : <YouTubeIcon />} Déployer {sendable.length} clip{sendable.length > 1 ? 's' : ''}
          </button>
        </>
      }
    >
      <div className="max-h-[70vh] space-y-4 overflow-y-auto pr-1">
        <ConnectionBox status={yt} loading={statusQuery.isLoading} connectHref={connectHref} onConnect={rememberSelection} onDisconnect={() => disconnect.mutate()} />

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-xs font-medium text-zinc-600">
            {schedule ? 'Première publication' : 'Premier horaire prévu'}
            <input type="datetime-local" className="input mt-1 w-full" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label className="block text-xs font-medium text-zinc-600">
            Écart entre deux vidéos (heures)
            <input type="number" min="0" max="48" step="0.5" className="input mt-1 w-full" value={interval} onChange={(e) => setIntervalHours(e.target.value)} />
          </label>
          <label className="block text-xs font-medium text-zinc-600">
            Catégorie
            <select className="input mt-1 w-full" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <div className="text-xs font-medium text-zinc-600">
            Public
            <label className="mt-2 flex items-center gap-2 font-normal text-zinc-700">
              <input type="checkbox" checked={kids} onChange={(e) => setKids(e.target.checked)} />
              Conçu pour les enfants
            </label>
          </div>
        </div>

        <div>
          <div className="segmented" role="group" aria-label="Publication">
            <button aria-pressed={!schedule} onClick={() => setSchedule(false)}>
              <Lock size={12} className="mr-1 inline" /> Privé, je publie moi-même
            </button>
            <button aria-pressed={schedule} onClick={() => setSchedule(true)}>
              <CalendarClock size={12} className="mr-1 inline" /> Programmé par YouTube
            </button>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-zinc-500">
            {schedule
              ? 'Les vidéos restent privées puis YouTube les publie à l’heure indiquée. Ne marche que si ton projet Google a passé l’audit de l’API ; sinon YouTube les garde privées.'
              : 'Les vidéos arrivent en privé dans YouTube Studio. L’heure prévue est seulement indiquée pour que tu les publies toi-même.'}
          </p>
          {startTooSoon && <p className="mt-1 text-[11px] text-rose-600">La première publication doit être dans au moins 15 minutes.</p>}
        </div>

        <CommonFields value={common} onChange={(patch) => setCommon((c) => ({ ...c, ...patch }))} count={sendable.length} />

        <div>
          <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Clips ({items.length})</h4>
          {!previewQuery.isLoading && ids.length > items.length && (
            <p className="mb-2 text-[11px] text-amber-700">
              {ids.length} clips sélectionnés, mais un lot en compte {items.length} au maximum (YouTube limite aussi les envois par jour). Envoie les autres dans un second lot.
            </p>
          )}
          {previewQuery.isLoading ? (
            <div className="skeleton h-24" />
          ) : (
            <ol className="space-y-2">
              {items.map((clip) => {
                const order = sendable.findIndex((c) => c.id === clip.id)
                const included = order >= 0
                const { title, description, tags } = fieldsOf(clip)
                const custom = Boolean(edits[clip.id])
                return (
                  <li key={clip.id} className={cn('rounded-lg border border-zinc-200 p-2.5', !included && 'bg-zinc-50 opacity-70')}>
                    <div className="flex items-center gap-2">
                      <span className="w-5 shrink-0 text-center text-xs tabular-nums text-zinc-400">{included ? order + 1 : '–'}</span>
                      <input
                        className="input h-8 min-w-0 flex-1 text-sm"
                        value={title}
                        maxLength={TITLE_MAX}
                        onChange={(e) => setEdit(clip.id, { title: e.target.value })}
                        disabled={!included}
                        aria-label="Titre YouTube"
                      />
                      <span className={cn('w-12 shrink-0 text-right text-[10px] tabular-nums', title.length >= TITLE_MAX ? 'text-rose-600' : 'text-zinc-400')}>
                        {title.length}/{TITLE_MAX}
                      </span>
                      <span className="w-36 shrink-0 text-right text-[11px] tabular-nums text-zinc-600">{included && !Number.isNaN(startDate.getTime()) ? formatSlot(slotOf(order)) : ''}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 pl-7 text-[11px] text-zinc-500">
                      <span className="min-w-0 max-w-full truncate" title={tags.join(', ')}>
                        {tags.length ? tags.join(', ') : 'Aucun mot-clé'}
                      </span>
                      {included && (
                        <button className="text-zinc-600 underline-offset-2 hover:underline" onClick={() => setOpenDesc(openDesc === clip.id ? null : clip.id)}>
                          {openDesc === clip.id ? 'Masquer' : 'Description et mots-clés'}
                        </button>
                      )}
                      {included && custom && (
                        <button className="text-sky-700 underline-offset-2 hover:underline" onClick={() => resetToCommon(clip.id)} title="Oublier les changements faits sur ce clip">
                          Modifié à part : reprendre les champs communs
                        </button>
                      )}
                      {!clip.rendered && <span className="text-amber-600">Pas encore rendu : ignoré</span>}
                      {clip.already_url && (
                        <label className="inline-flex items-center gap-1 text-amber-700">
                          <input type="checkbox" checked={Boolean(resend[clip.id])} onChange={(e) => setResend((p) => ({ ...p, [clip.id]: e.target.checked }))} />
                          Déjà sur YouTube (
                          <a href={clip.already_url} target="_blank" rel="noreferrer" className="underline">
                            voir
                          </a>
                          ) — renvoyer quand même
                        </label>
                      )}
                    </div>
                    {included && openDesc === clip.id && (
                      <div className="mt-2 space-y-2 pl-7">
                        <textarea
                          className="input min-h-[90px] w-full text-xs"
                          dir="auto"
                          value={description}
                          maxLength={DESCRIPTION_MAX}
                          onChange={(e) => setEdit(clip.id, { description: e.target.value })}
                          aria-label="Description YouTube"
                        />
                        <input
                          className="input w-full text-xs"
                          dir="auto"
                          value={edits[clip.id]?.tags ?? tags.join(', ')}
                          onChange={(e) => setEdit(clip.id, { tags: e.target.value })}
                          placeholder="Mots-clés séparés par des virgules"
                          aria-label="Mots-clés YouTube"
                        />
                      </div>
                    )}
                  </li>
                )
              })}
            </ol>
          )}
        </div>
      </div>
    </Modal>
  )
}

/** Description et mots-clés appliqués à tous les clips du lot (chaque clip reste modifiable). */
function CommonFields({ value, onChange, count }) {
  const tags = parseTags(value.tags)
  const length = tagsLength(tags)
  const dropped = tags.length - fitTags(tags).length
  const titles = parseTitles(value.titles)
  const mode = (key, label) => (
    <div className="segmented" role="group" aria-label={label}>
      <button aria-pressed={!value[key]} onClick={() => onChange({ [key]: false })}>
        Ajouter
      </button>
      <button aria-pressed={value[key]} onClick={() => onChange({ [key]: true })}>
        Remplacer
      </button>
    </div>
  )
  return (
    <section className="space-y-3 rounded-lg border border-zinc-200 p-3">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
        Pour tous les clips ({count})
      </h4>
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-xs font-medium text-zinc-600" htmlFor="yt-common-titles">
            Liste de titres, un par ligne
          </label>
          <button
            className="action-button-secondary btn-sm"
            onClick={() => onChange({ titleSeed: Math.floor(Math.random() * 2 ** 32) })}
            disabled={titles.length < 2}
            title="Refaire le tirage au hasard"
          >
            <Shuffle size={13} /> Mélanger
          </button>
        </div>
        <textarea
          id="yt-common-titles"
          className="input min-h-[96px] w-full text-xs"
          dir="auto"
          value={value.titles}
          onChange={(e) => onChange({ titles: e.target.value })}
          placeholder={'titre 1\ntitre 2\ntitre 3'}
        />
        <p className="mt-1 text-[11px] text-zinc-500">
          {!titles.length
            ? 'Placés au hasard sur les clips. Sans liste, chaque clip garde son titre.'
            : titles.length >= count
              ? `${titles.length} titre(s) pour ${count} clip(s) : chaque clip en reçoit un différent, au hasard${titles.length > count ? `, ${titles.length - count} ne serviront pas` : ''}.`
              : `${titles.length} titre(s) pour ${count} clip(s) : ${value.repeatTitles ? 'les titres sont réutilisés.' : `les ${count - titles.length} derniers clips gardent leur titre.`}`}
        </p>
        {titles.length > 0 && titles.length < count && (
          <label className="mt-1 flex items-center gap-2 text-[11px] text-zinc-700">
            <input type="checkbox" checked={value.repeatTitles} onChange={(e) => onChange({ repeatTitles: e.target.checked })} />
            Réutiliser les titres pour que tous les clips en aient un
          </label>
        )}
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-xs font-medium text-zinc-600" htmlFor="yt-common-description">
            Description commune
          </label>
          {mode('replaceDescription', 'Description commune')}
        </div>
        <textarea
          id="yt-common-description"
          className="input min-h-[80px] w-full text-xs"
          dir="auto"
          maxLength={DESCRIPTION_MAX}
          value={value.description}
          onChange={(e) => onChange({ description: e.target.value })}
          placeholder="Texte, liens, hashtags… appliqués à toutes les vidéos"
        />
        <p className="mt-1 text-[11px] text-zinc-500">
          {value.replaceDescription ? 'Remplace toute la description de chaque clip, hashtags compris.' : 'S’ajoute à la description de chaque clip, avant ses hashtags.'}
        </p>
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between gap-2">
          <label className="text-xs font-medium text-zinc-600" htmlFor="yt-common-tags">
            Mots-clés (tags), séparés par des virgules
          </label>
          {mode('replaceTags', 'Mots-clés communs')}
        </div>
        <textarea
          id="yt-common-tags"
          className="input min-h-[52px] w-full text-xs"
          dir="auto"
          value={value.tags}
          onChange={(e) => onChange({ tags: e.target.value })}
          placeholder="maroc, humour marocain, recette facile"
        />
        <p className={cn('mt-1 text-[11px]', dropped ? 'text-rose-600' : 'text-zinc-500')}>
          {tags.length} mot{tags.length > 1 ? 's' : ''}-clé{tags.length > 1 ? 's' : ''} · {length}/{TAGS_MAX} caractères.{' '}
          {dropped
            ? `Limite YouTube dépassée : les ${dropped} dernier(s) ne seront pas envoyés.`
            : value.replaceTags
              ? 'Remplacent ceux de chaque clip.'
              : 'S’ajoutent à ceux de chaque clip.'}
        </p>
      </div>
    </section>
  )
}

function UploadStatusIcon({ status }) {
  if (status === 'done') return <CircleCheck size={15} className="shrink-0 text-emerald-600" />
  if (status === 'error') return <CircleAlert size={15} className="shrink-0 text-rose-600" />
  if (status === 'uploading') return <Loader2 size={15} className="shrink-0 animate-spin text-red-600" />
  if (status === 'cancelled') return <Ban size={15} className="shrink-0 text-zinc-400" />
  return <span className="h-[15px] w-[15px] shrink-0 rounded-full border-2 border-zinc-300" title="En attente" />
}

function ConnectionBox({ status, loading, connectHref, onConnect, onDisconnect }) {
  const [copied, setCopied] = useState(false)
  if (loading || !status) return <div className="skeleton h-14" />

  if (!status.configured) {
    const copy = async () => {
      await navigator.clipboard.writeText(status.redirect_uri)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    }
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900">
        <p className="mb-1 font-semibold">Mise en place YouTube (une seule fois)</p>
        <ol className="list-decimal space-y-0.5 pl-4">
          <li>
            Sur{' '}
            <a className="underline" href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noreferrer">
              Google Cloud Console
            </a>
            , crée un projet et active « YouTube Data API v3 ».
          </li>
          <li>Écran de consentement OAuth : type « Externe », ajoute ton compte Google comme utilisateur test.</li>
          <li>
            Identifiants &gt; Créer un ID client OAuth &gt; « Application Web », URI de redirection autorisée :{' '}
            <button className="inline-flex items-center gap-1 rounded bg-white/70 px-1 font-mono" onClick={copy} title="Copier">
              {status.redirect_uri} <Copy size={10} />
            </button>
            {copied && ' copié'}
          </li>
          <li>
            Télécharge le fichier JSON et enregistre-le ici : <span className="break-all font-mono">{status.client_secret_path}</span>
          </li>
          <li>Rouvre cette fenêtre et clique sur « Connecter la chaîne ».</li>
        </ol>
      </div>
    )
  }

  if (!status.connected) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-zinc-200 p-3">
        <p className="text-xs text-zinc-600">Aucune chaîne connectée. Google va te demander d’autoriser CLIPFARM à envoyer des vidéos.</p>
        <a className="action-button-primary btn-sm shrink-0" href={connectHref()} onClick={onConnect}>
          <Plug size={14} /> Connecter la chaîne
        </a>
      </div>
    )
  }

  return (
    <div className="flex items-center gap-3 rounded-lg border border-zinc-200 p-2.5">
      {status.channel?.thumbnail ? <img src={status.channel.thumbnail} alt="" className="h-8 w-8 rounded-full" /> : <YouTubeIcon size={24} />}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium text-zinc-900">{status.channel?.title || 'Chaîne connectée'}</div>
        <div className="text-[11px] text-zinc-500">Les clips seront envoyés sur cette chaîne.</div>
      </div>
      <button className="action-button-ghost btn-sm" onClick={onDisconnect} title="Déconnecter (pour changer de chaîne)">
        <Unplug size={13} /> Déconnecter
      </button>
    </div>
  )
}
