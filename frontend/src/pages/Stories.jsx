import React, { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, CircleDashed, Clapperboard, Image as ImageIcon, Loader2, Play, Scissors, Trash2, X } from 'lucide-react'
import { fetchMontageLibrary, createMontage } from '../api/montages'
import { mediaUrl } from '../api/media'
import { deleteStories, storiesToClips } from '../api/stories'
import { useOpenLot } from '../lib/useOpenLot'
import { makeItem } from '../lib/montage'
import { EmptyState, ErrorState, PageHeader, Spinner, formatDuration, useToast } from '../components/common/ui'
import { cn } from '../lib/utils'

/** « 20261222_153059 » dans le nom du fichier -> « 15:30 ». */
const storyTime = (name) => {
  const m = /_(\d{8})_(\d{2})(\d{2})\d{2}_/.exec(name)
  return m ? `${m[2]}:${m[3]}` : ''
}

/** Une story : vignette cliquable (vidéo ou photo) ; le bouton lecture ouvre l'aperçu. */
function StoryTile({ story, selected, onToggle, onPreview }) {
  return (
    <div
      className={cn(
        'group relative aspect-[9/16] overflow-hidden rounded-lg bg-zinc-900 ring-offset-2 transition',
        selected ? 'ring-2 ring-zinc-900' : 'hover:ring-2 hover:ring-zinc-300'
      )}
    >
      <button type="button" onClick={onToggle} aria-pressed={selected} title={story.name} className="absolute inset-0 h-full w-full text-left">
        {story.kind === 'image' ? (
          <img src={mediaUrl(story.url)} alt="" loading="lazy" className="h-full w-full object-cover" />
        ) : (
          <video src={`${mediaUrl(story.url)}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
        )}
        <span
          className={cn(
            'absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-md border-2 shadow',
            selected ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-white bg-white/80 text-transparent'
          )}
        >
          <Check size={14} strokeWidth={3} />
        </span>
        {story.in_clips && (
          <span className="absolute right-2 top-2 rounded-full bg-zinc-900/85 px-2 py-0.5 text-[10px] font-medium text-white">Clip</span>
        )}
        <span className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/70 to-transparent px-2 pb-1.5 pt-6 text-[11px] font-medium text-white">
          <span>{storyTime(story.name)}</span>
          <span className="inline-flex items-center gap-1">
            {story.kind === 'image' ? <><ImageIcon size={11} /> photo</> : formatDuration(story.duration)}
          </span>
        </span>
      </button>
      <button
        type="button"
        onClick={onPreview}
        aria-label="Aperçu"
        title="Aperçu"
        className="absolute left-1/2 top-1/2 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-sm transition hover:scale-110 hover:bg-black/75 sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100"
      >
        <Play size={18} fill="currentColor" className="ml-0.5" />
      </button>
    </div>
  )
}

/** Aperçu plein écran : lecture avec le son, story précédente/suivante, choix. */
function StoryViewer({ list, index, setIndex, selected, onToggle, onDelete, deleting, onClose }) {
  const story = list[index]
  const go = (step) => setIndex((i) => Math.min(list.length - 1, Math.max(0, i + step)))
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'ArrowRight') go(1)
      else if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === ' ' && e.target.tagName !== 'VIDEO' && e.target.tagName !== 'BUTTON') {
        e.preventDefault()
        onToggle(story.path)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  if (!story) return null
  const isSelected = selected.has(story.path)
  const arrow = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20 disabled:opacity-20'
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-zinc-950/95" onMouseDown={onClose} role="dialog" aria-modal="true" aria-label="Aperçu de la story">
      <div className="flex items-center justify-between px-5 py-3 text-sm text-white" onMouseDown={(e) => e.stopPropagation()}>
        <span className="font-medium">
          {storyTime(story.name)} · {story.kind === 'image' ? 'photo' : formatDuration(story.duration)}
          <span className="ml-3 text-white/50">{index + 1} / {list.length}</span>
        </span>
        <button className="flex h-9 w-9 items-center justify-center rounded-full text-white hover:bg-white/10" onClick={onClose} aria-label="Fermer">
          <X size={20} />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center gap-4 px-4">
        <button className={arrow} onMouseDown={(e) => e.stopPropagation()} onClick={() => go(-1)} disabled={index === 0} aria-label="Story précédente">
          <ChevronLeft size={22} />
        </button>
        <div className="flex h-full min-h-0 items-center" onMouseDown={(e) => e.stopPropagation()}>
          {story.kind === 'image' ? (
            <img key={story.path} src={mediaUrl(story.url)} alt="" className="max-h-full rounded-lg object-contain" />
          ) : (
            <video
              key={story.path}
              src={mediaUrl(story.url)}
              controls
              autoPlay
              playsInline
              onEnded={() => index < list.length - 1 && go(1)}
              className="max-h-full rounded-lg bg-black"
            />
          )}
        </div>
        <button className={arrow} onMouseDown={(e) => e.stopPropagation()} onClick={() => go(1)} disabled={index === list.length - 1} aria-label="Story suivante">
          <ChevronRight size={22} />
        </button>
      </div>
      <div className="flex items-center justify-center gap-3 px-5 py-4" onMouseDown={(e) => e.stopPropagation()}>
        <button
          className={cn(
            'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition',
            isSelected ? 'bg-white text-zinc-900 hover:bg-zinc-200' : 'border border-white/30 text-white hover:bg-white/10'
          )}
          onClick={() => onToggle(story.path)}
        >
          <Check size={15} strokeWidth={3} className={isSelected ? '' : 'opacity-40'} />
          {isSelected ? 'Choisie' : 'Choisir cette story'}
        </button>
        <button
          className="inline-flex items-center gap-2 rounded-lg border border-red-400/40 px-4 py-2 text-sm font-medium text-red-300 transition hover:bg-red-500/15 disabled:opacity-40"
          onClick={() => onDelete([story])}
          disabled={deleting}
        >
          {deleting ? <Loader2 size={15} className="animate-spin" /> : <Trash2 size={15} />} Supprimer
        </button>
        <span className="text-xs text-white/40">← → pour changer · Espace pour choisir · Échap pour fermer</span>
      </div>
    </div>
  )
}

export default function Stories() {
  const navigate = useNavigate()
  const openLot = useOpenLot()
  const queryClient = useQueryClient()
  const { notify } = useToast()
  const [selected, setSelected] = useState(() => new Set())
  const [preview, setPreview] = useState(null) // { list, index }
  const query = useQuery({ queryKey: ['stories-library'], queryFn: () => fetchMontageLibrary('stories') })

  // Par jour et compte (« 2026-12-23 · @compte »), stories dans l'ordre de publication.
  const groups = useMemo(() => {
    const map = new Map()
    for (const story of query.data || []) {
      if (!map.has(story.group)) map.set(story.group, [])
      map.get(story.group).push(story)
    }
    return [...map.entries()].map(([name, list]) => [name, list.sort((a, b) => a.name.localeCompare(b.name))])
  }, [query.data])
  const ordered = useMemo(() => groups.flatMap(([, list]) => list).filter((s) => selected.has(s.path)), [groups, selected])

  const toggle = (path) =>
    setSelected((prev) => {
      const next = new Set(prev)
      next.has(path) ? next.delete(path) : next.add(path)
      return next
    })
  const toggleGroup = (list) =>
    setSelected((prev) => {
      const next = new Set(prev)
      const all = list.every((s) => next.has(s.path))
      list.forEach((s) => (all ? next.delete(s.path) : next.add(s.path)))
      return next
    })

  const asClips = useMutation({
    mutationFn: async () => {
      const result = await storiesToClips(ordered.map((s) => s.path))
      if (result.skipped.length) notify(`${result.skipped.length} story(s) ignorée(s) : ${result.skipped[0].error}`, 'error')
      queryClient.invalidateQueries({ queryKey: ['videos'] })
      await openLot(result.clips, `Stories (${result.clips.length})`)
    },
    onError: (error) => notify(error.response?.data?.error || 'Impossible de préparer les clips.', 'error'),
  })
  const asMontage = useMutation({
    mutationFn: () =>
      createMontage({
        name: `Stories du ${new Date().toLocaleDateString('fr-FR')}`,
        timeline: ordered.map((s) => ({ ...makeItem(s), transition: { type: 'fade', duration: 0.4 } })),
      }),
    onSuccess: (montage) => {
      queryClient.invalidateQueries({ queryKey: ['montages'] })
      navigate(`/montage/${montage.id}`)
    },
    onError: (error) => notify(error.response?.data?.error || 'Création du montage impossible.', 'error'),
  })
  const remove = useMutation({
    mutationFn: (stories) => deleteStories(stories.map((s) => s.path)),
    onSuccess: ({ deleted, skipped }) => {
      const gone = new Set(deleted)
      setSelected((prev) => new Set([...prev].filter((p) => !gone.has(p))))
      setPreview((p) => {
        if (!p) return p
        const list = p.list.filter((s) => !gone.has(s.path))
        return list.length ? { list, index: Math.min(p.index, list.length - 1) } : null
      })
      queryClient.invalidateQueries({ queryKey: ['stories-library'] })
      queryClient.invalidateQueries({ queryKey: ['montage-library'] })
      if (deleted.length) notify(`${deleted.length} stor${deleted.length > 1 ? 'ies supprimées' : 'y supprimée'}.`)
      if (skipped.length) notify(`${skipped.length} gardée${skipped.length > 1 ? 's' : ''} : ${skipped[0].error}`, 'error')
    },
    onError: (error) => notify(error.response?.data?.error || 'Suppression impossible.', 'error'),
  })
  const askDelete = (stories) => {
    if (!stories.length || remove.isPending) return
    const one = stories.length === 1
    const clips = stories.filter((s) => s.in_clips).length
    const question = [
      one ? 'Supprimer cette story du disque ?' : `Supprimer ces ${stories.length} stories du disque ?`,
      'C’est définitif : le fichier est effacé et ne reviendra pas au prochain téléchargement.',
      clips ? `${clips} déjà transformée${clips > 1 ? 's' : ''} en clip : ${clips > 1 ? 'ces clips restent' : 'ce clip reste'} utilisable${clips > 1 ? 's' : ''}.` : '',
    ]
    if (window.confirm(question.filter(Boolean).join('\n\n'))) remove.mutate(stories)
  }
  const busy = asClips.isPending || asMontage.isPending || remove.isPending
  const n = ordered.length

  return (
    <div>
      <PageHeader title="Stories" subtitle="Choisis des stories, puis édite-les comme des clips ou monte-les en une seule vidéo" />

      {query.isError ? (
        <ErrorState error={query.error} onRetry={query.refetch} />
      ) : query.isLoading ? (
        <div className="flex justify-center py-16"><Spinner size={20} /></div>
      ) : !groups.length ? (
        <EmptyState icon={CircleDashed} title="Aucune story téléchargée" action={<Link className="action-button-secondary btn-sm" to="/sources">Aller à Comptes</Link>}>
          Télécharge des stories depuis la page Comptes (bouton « Stories » d’un compte, ou « Télécharger stories »).
        </EmptyState>
      ) : (
        <div className="space-y-8 pb-24">
          {groups.map(([name, list]) => {
            const all = list.every((s) => selected.has(s.path))
            return (
              <section key={name}>
                <div className="mb-3 flex items-center gap-3">
                  <h2 className="text-sm font-semibold text-zinc-900">{name}</h2>
                  <span className="text-xs text-zinc-400">{list.length} stor{list.length > 1 ? 'ies' : 'y'}</span>
                  <button type="button" className="action-button-ghost btn-sm" onClick={() => toggleGroup(list)}>
                    {all ? 'Tout décocher' : 'Tout choisir'}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8">
                  {list.map((story) => (
                    <StoryTile
                      key={story.path}
                      story={story}
                      selected={selected.has(story.path)}
                      onToggle={() => toggle(story.path)}
                      onPreview={() => setPreview({ list, index: list.indexOf(story) })}
                    />
                  ))}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {preview && (
        <StoryViewer
          list={preview.list}
          index={preview.index}
          setIndex={(update) => setPreview((p) => ({ ...p, index: typeof update === 'function' ? update(p.index) : update }))}
          selected={selected}
          onToggle={toggle}
          onDelete={askDelete}
          deleting={remove.isPending}
          onClose={() => setPreview(null)}
        />
      )}

      {n > 0 && (
        <div className="sticky bottom-4 z-20 mt-6 flex flex-wrap items-center gap-2 rounded-xl border border-zinc-200 bg-white/95 p-3 shadow-lg backdrop-blur">
          <span className="px-1 text-sm font-medium text-zinc-900">{n} choisie{n > 1 ? 's' : ''}</span>
          <button className="action-button-ghost btn-sm" onClick={() => setSelected(new Set())} disabled={busy}>Vider</button>
          <button className="action-button-danger btn-sm" onClick={() => askDelete(ordered)} disabled={busy}>
            {remove.isPending ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />} Supprimer ({n})
          </button>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <button
              className="action-button-secondary btn-sm"
              onClick={() => asMontage.mutate()}
              disabled={busy}
              title="Un seul montage avec ces stories, dans l’ordre de publication, en fondu"
            >
              {asMontage.isPending ? <Loader2 size={14} className="animate-spin" /> : <Scissors size={14} />} Monter en une vidéo ({n})
            </button>
            <button
              className="action-button-primary btn-sm"
              onClick={() => asClips.mutate()}
              disabled={busy}
              title="Chaque story devient un clip, à habiller dans l’éditeur en lot (sous-titres, titre, musique…)"
            >
              {asClips.isPending ? <Loader2 size={14} className="animate-spin" /> : <Clapperboard size={14} />} Éditer comme clips ({n})
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
