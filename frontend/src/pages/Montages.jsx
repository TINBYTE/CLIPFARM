import React from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, CircleDashed, Copy, Download, Film, Loader2, Plus, Scissors, Trash2 } from 'lucide-react'
import { createMontage, deleteMontage, fetchMontage, fetchMontageLibrary, fetchMontages, montageDownloadUrl } from '../api/montages'
import { mediaUrl } from '../api/media'
import { EmptyState, PageHeader, formatDate, formatDuration, useToast } from '../components/common/ui'
import MontageResults from '../components/montage/MontageResults'
import { makeItem } from '../lib/montage'

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Montages : /montage (projets) ou /montage?view=rendus (vidéos rendues, à regarder ou télécharger). */
export default function Montages() {
  const [params, setParams] = useSearchParams()
  const showRendered = params.get('view') === 'rendus'
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const query = useQuery({
    queryKey: ['montages'],
    queryFn: fetchMontages,
    refetchInterval: (q) => ((q.state.data || []).some((m) => ['queued', 'rendering'].includes(m.status)) ? 2000 : false),
  })
  const montages = query.data || []
  const rendered = montages.filter((m) => m.output_url).length

  const create = useMutation({
    mutationFn: createMontage,
    onSuccess: (m) => {
      queryClient.invalidateQueries({ queryKey: ['montages'] })
      navigate(`/montage/${m.id}`)
    },
    onError: (error) => notify(error.response?.data?.error || 'Création impossible.', 'error'),
  })

  // Montage prêt à monter : toutes les stories téléchargées aujourd'hui, dans l'ordre de publication.
  const fromStories = useMutation({
    mutationFn: async () => {
      const stories = await fetchMontageLibrary('stories')
      const day = today()
      const list = stories.filter((s) => s.group.startsWith(day)).sort((a, b) => a.path.localeCompare(b.path))
      if (!list.length) throw new Error('Aucune story téléchargée aujourd’hui : utilise « Stories » sur la page Comptes.')
      const timeline = list.map((m) => ({ ...makeItem(m), transition: { type: 'fade', duration: 0.4 } }))
      return createMontage({ name: `Stories du ${new Date().toLocaleDateString('fr-FR')}`, timeline })
    },
    onSuccess: (m) => {
      queryClient.invalidateQueries({ queryKey: ['montages'] })
      navigate(`/montage/${m.id}`)
    },
    onError: (error) => notify(error.response?.data?.error || error.message || 'Création impossible.', 'error'),
  })

  const duplicate = useMutation({
    mutationFn: async (m) => {
      const full = await fetchMontage(m.id)
      return createMontage({ name: `${full.name} (copie)`, timeline: full.timeline, settings: full.settings })
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['montages'] })
      notify('Montage dupliqué.', 'success')
    },
    onError: (error) => notify(error.response?.data?.error || 'Copie impossible.', 'error'),
  })

  const remove = useMutation({
    mutationFn: (m) => deleteMontage(m.id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['montages'] })
      notify('Montage supprimé.', 'success')
    },
  })

  return (
    <div>
      <PageHeader title="Montages" subtitle="Assemble stories, vidéos, reels et clips en une vidéo : transitions, filtres, textes, musique">
        <button className="action-button-secondary" onClick={() => fromStories.mutate()} disabled={fromStories.isPending} title="Nouveau montage avec toutes les stories téléchargées aujourd’hui">
          {fromStories.isPending ? <Loader2 size={15} className="animate-spin" /> : <CircleDashed size={15} />} Stories du jour
        </button>
        <button className="action-button-primary" onClick={() => create.mutate({ name: 'Nouveau montage' })} disabled={create.isPending}>
          {create.isPending ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Nouveau montage
        </button>
      </PageHeader>

      <div className="mb-5">
        <div className="segmented" role="group" aria-label="Affichage">
          <button aria-pressed={!showRendered} onClick={() => setParams({})}>Projets{montages.length ? ` (${montages.length})` : ''}</button>
          <button aria-pressed={showRendered} onClick={() => setParams({ view: 'rendus' })}>Rendus{rendered ? ` (${rendered})` : ''}</button>
        </div>
      </div>

      {showRendered ? (
        <MontageResults montages={montages} loading={query.isLoading} />
      ) : !montages.length && !query.isLoading ? (
        <EmptyState
          icon={Scissors}
          title="Aucun montage"
          action={
            <button className="action-button-primary btn-sm" onClick={() => create.mutate({ name: 'Nouveau montage' })}>
              <Plus size={14} /> Nouveau montage
            </button>
          }
        >
          Choisis des stories, vidéos téléchargées, clips ou fichiers de ton ordinateur, place-les sur la timeline, puis ajoute transitions, filtres, textes et musique.
        </EmptyState>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {montages.map((m) => {
            const busy = ['queued', 'rendering'].includes(m.status)
            const cover = m.first_item
            return (
              <article key={m.id} className="card group overflow-hidden">
                <Link to={`/montage/${m.id}`} className="relative block aspect-[9/12] bg-zinc-900">
                  {cover?.kind === 'image' ? (
                    <img src={mediaUrl(cover.url)} alt="" className="h-full w-full object-cover opacity-90" loading="lazy" />
                  ) : cover ? (
                    <video src={`${mediaUrl(cover.url)}#t=${Number(cover.in || 0) + 0.5}`} preload="metadata" muted className="pointer-events-none h-full w-full object-cover opacity-90" />
                  ) : (
                    <div className="flex h-full items-center justify-center text-zinc-600">
                      <Film size={28} />
                    </div>
                  )}
                  <div className="absolute left-2 top-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] text-white">
                    {busy ? <Loader2 size={10} className="animate-spin" /> : m.status === 'done' && !m.output_missing ? <CheckCircle2 size={10} className="text-emerald-400" /> : m.status === 'error' || m.output_missing ? <AlertTriangle size={10} className="text-rose-400" /> : null}
                    {busy ? `${m.progress || 0} %` : m.status === 'error' ? 'Erreur' : m.output_missing ? 'Rendu introuvable' : m.status === 'done' ? 'Rendu' : 'Brouillon'}
                  </div>
                </Link>
                <div className="space-y-1 p-3">
                  <Link to={`/montage/${m.id}`} className="line-clamp-1 text-sm font-medium text-zinc-900 hover:underline" dir="auto">
                    {m.name}
                  </Link>
                  <div className="text-[11px] text-zinc-500">
                    {m.items_count} élément{m.items_count > 1 ? 's' : ''}
                    {m.duration ? ` · ${formatDuration(m.duration)}` : ''} · {formatDate(m.updated_at)}
                  </div>
                  {m.missing?.length > 0 && (
                    <div className="flex items-center gap-1 text-[11px] text-rose-600" title={m.missing.map((x) => x.name).join('\n')}>
                      <AlertTriangle size={11} className="shrink-0" /> {m.missing.length} média{m.missing.length > 1 ? 's' : ''} introuvable{m.missing.length > 1 ? 's' : ''}
                    </div>
                  )}
                  <div className="flex items-center gap-1 pt-1">
                    {m.output_url && (
                      <a className="icon-button !h-7 !w-7" href={montageDownloadUrl(m.id)} download title="Télécharger le rendu" aria-label="Télécharger">
                        <Download size={13} />
                      </a>
                    )}
                    <button className="icon-button !h-7 !w-7" onClick={() => duplicate.mutate(m)} title="Dupliquer" aria-label="Dupliquer">
                      <Copy size={13} />
                    </button>
                    <button
                      className="icon-button !h-7 !w-7 hover:!bg-rose-50 hover:!text-rose-600"
                      onClick={() => window.confirm(`Supprimer « ${m.name} » et son fichier rendu ? Les médias d’origine restent.`) && remove.mutate(m)}
                      title="Supprimer"
                      aria-label="Supprimer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      )}
    </div>
  )
}
