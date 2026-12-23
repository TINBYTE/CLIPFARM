import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Film, Image as ImageIcon, ListPlus, Loader2, PanelLeftClose, Plus, Search, Upload, X } from 'lucide-react'
import { fetchMontageLibrary } from '../../api/montages'
import { uploadAsset } from '../../api/clips'
import { mediaUrl } from '../../api/media'
import { formatDuration } from '../common/ui'
import { cn } from '../../lib/utils'
import { MEDIA_MIME } from './Timeline'

const TABS = [
  { id: 'stories', label: 'Stories' },
  { id: 'videos', label: 'Vidéos' },
  { id: 'clips', label: 'Clips' },
  { id: 'uploads', label: 'Importés' },
]

const SORTS = [
  { id: 'recent', label: 'Plus récents' },
  { id: 'old', label: 'Plus anciens' },
  { id: 'name', label: 'Nom (A → Z)' },
  { id: 'duration', label: 'Durée (longues d’abord)' },
]

const KINDS = [
  { id: 'all', label: 'Tout' },
  { id: 'video', label: 'Vidéos' },
  { id: 'image', label: 'Photos' },
]

const PAGE = 60

const compare = {
  recent: (a, b) => (b.modified || 0) - (a.modified || 0) || a.path.localeCompare(b.path),
  old: (a, b) => (a.modified || 0) - (b.modified || 0) || a.path.localeCompare(b.path),
  name: (a, b) => String(a.name).localeCompare(String(b.name), 'fr', { numeric: true }),
  duration: (a, b) => (Number(b.duration) || 0) - (Number(a.duration) || 0),
}

// Ordre d'ajout « naturel » pour un montage : chronologique.
const chronological = (list) => [...list].sort((a, b) => (a.modified || 0) - (b.modified || 0) || a.path.localeCompare(b.path))

const MediaCard = memo(function MediaCard({ media, wide, used, checked, selecting, onAdd, onToggle }) {
  const video = useRef(null)
  const timer = useRef(null)
  const [playing, setPlaying] = useState(false)
  const isImage = media.kind === 'image'

  const startPreview = () => {
    if (isImage) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      const v = video.current
      if (!v) return
      v.currentTime = 0
      v.play().then(() => setPlaying(true)).catch(() => {})
    }, 180)
  }
  const stopPreview = () => {
    clearTimeout(timer.current)
    const v = video.current
    if (!v) return
    v.pause()
    setPlaying(false)
    try {
      v.currentTime = Math.min(0.5, Number(media.duration) || 0.5)
    } catch {
      /* métadonnées pas encore chargées */
    }
  }
  useEffect(() => () => clearTimeout(timer.current), [])

  return (
    <div
      draggable
      onDragStart={(e) => {
        stopPreview()
        e.dataTransfer.setData(MEDIA_MIME, JSON.stringify(media))
        e.dataTransfer.effectAllowed = 'copy'
      }}
      onMouseEnter={startPreview}
      onMouseLeave={stopPreview}
      onClick={(e) => onToggle(media, e.shiftKey)}
      onDoubleClick={() => onAdd(media)}
      className="group min-w-0 cursor-grab select-none active:cursor-grabbing"
      title={`${media.name}\nClic : sélectionner · double-clic : ajouter · glisser vers la timeline`}
    >
      <div
        className={cn(
          'relative w-full overflow-hidden rounded-lg bg-zinc-900 ring-1 transition',
          wide ? 'aspect-video' : 'aspect-[3/4]',
          checked ? 'ring-2 ring-sky-500' : 'ring-zinc-200 group-hover:ring-zinc-400'
        )}
      >
        {isImage ? (
          <img src={mediaUrl(media.url)} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
        ) : (
          <video
            ref={video}
            src={`${mediaUrl(media.url)}#t=0.5`}
            preload="metadata"
            muted
            playsInline
            loop
            className="pointer-events-none h-full w-full object-cover"
          />
        )}

        {/* Case de sélection */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onToggle(media, e.shiftKey)
          }}
          className={cn(
            'absolute left-1 top-1 flex h-5 w-5 items-center justify-center rounded border shadow-sm transition',
            checked ? 'border-sky-500 bg-sky-500 text-white' : 'border-white/80 bg-black/30 text-transparent hover:bg-black/50',
            checked || selecting ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          )}
          aria-pressed={checked}
          aria-label={checked ? 'Désélectionner' : 'Sélectionner'}
        >
          <Check size={12} strokeWidth={3} />
        </button>

        {/* Ajout direct */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onAdd(media)
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-white/95 text-zinc-900 opacity-0 shadow transition hover:bg-white group-hover:opacity-100"
          aria-label="Ajouter à la timeline"
          title="Ajouter à la timeline"
        >
          <Plus size={13} />
        </button>

        {/* Déjà utilisé */}
        {used > 0 && (
          <span
            className="absolute bottom-1 left-1 flex items-center gap-0.5 rounded bg-emerald-500/90 px-1 py-px text-[9px] font-semibold text-white shadow-sm"
            title={`Déjà dans la timeline (${used} fois)`}
          >
            <Check size={9} strokeWidth={3} />
            {used > 1 && `×${used}`}
          </span>
        )}

        {/* Durée / type */}
        <span className="absolute bottom-1 right-1 flex items-center gap-0.5 rounded bg-black/70 px-1 py-px text-[9px] font-medium tabular-nums text-white">
          {isImage ? <ImageIcon size={9} /> : <Film size={9} />}
          {isImage ? 'Photo' : formatDuration(media.duration)}
        </span>

        {playing && <span className="pointer-events-none absolute inset-x-0 top-0 h-0.5 animate-pulse bg-sky-400" />}
      </div>
      <div className="mt-1 line-clamp-2 break-all px-0.5 text-[10px] leading-tight text-zinc-600" dir="auto">
        {media.name}
      </div>
    </div>
  )
})

/**
 * Bibliothèque de médias du montage.
 * usedPaths (optionnel) : Map chemin → nombre d'utilisations dans la timeline.
 * onCollapse (optionnel) : affiche un bouton pour replier le panneau.
 */
export default function LibraryPanel({ onAdd, onAddMany, notify, usedPaths, onCollapse }) {
  const queryClient = useQueryClient()
  const input = useRef(null)
  const lastClicked = useRef(null)
  const [tab, setTab] = useState('stories')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState('recent')
  const [kind, setKind] = useState('all')
  const [unusedOnly, setUnusedOnly] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [collapsed, setCollapsed] = useState(() => new Set())
  const [selection, setSelection] = useState(() => new Map())
  const [uploading, setUploading] = useState(0)
  const query = useQuery({ queryKey: ['montage-library', tab], queryFn: () => fetchMontageLibrary(tab), staleTime: 30000 })

  useEffect(() => {
    setLimit(PAGE)
    lastClicked.current = null
  }, [tab, search, sort, kind, unusedOnly])

  const usage = (path) => (usedPaths && typeof usedPaths.get === 'function' ? usedPaths.get(path) || 0 : 0)

  // Liste filtrée + triée (toutes les entrées).
  const items = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (query.data || [])
      .filter((m) => !q || `${m.name} ${m.group}`.toLowerCase().includes(q))
      .filter((m) => kind === 'all' || (kind === 'image' ? m.kind === 'image' : m.kind !== 'image'))
      .filter((m) => !unusedOnly || !(usedPaths?.get?.(m.path) > 0))
      .sort(compare[sort])
  }, [query.data, search, kind, sort, unusedOnly, usedPaths])

  // Groupes complets (pour « Tout ajouter » et les compteurs) et rendu limité.
  const { groups, shown } = useMemo(() => {
    const full = new Map()
    for (const m of items) {
      if (!full.has(m.group)) full.set(m.group, [])
      full.get(m.group).push(m)
    }
    const visible = []
    let budget = limit
    for (const [group, list] of full) {
      if (budget <= 0) break
      if (collapsed.has(`${tab}:${group}`)) {
        visible.push([group, list, []])
        continue
      }
      const part = list.slice(0, budget)
      budget -= part.length
      visible.push([group, list, part])
    }
    const shownCount = visible.reduce((n, [, , part]) => n + part.length, 0)
    const hiddenByCollapse = visible.reduce((n, [, list, part]) => n + (part.length ? 0 : list.length), 0)
    return { groups: visible, shown: { count: shownCount, rest: Math.max(0, items.length - shownCount - hiddenByCollapse), total: full.size } }
  }, [items, limit, collapsed, tab])

  const visibleOrder = useRef([])
  visibleOrder.current = groups.flatMap(([, , part]) => part)

  // Clic : (dé)sélectionner · Maj+clic : sélectionner une plage.
  const toggleSelect = useCallback((media, range) => {
    const order = visibleOrder.current
    const from = lastClicked.current != null ? order.findIndex((m) => m.path === lastClicked.current) : -1
    const to = order.findIndex((m) => m.path === media.path)
    setSelection((old) => {
      const next = new Map(old)
      if (range && from >= 0 && to >= 0) {
        const [a, b] = from < to ? [from, to] : [to, from]
        for (const m of order.slice(a, b + 1)) next.set(m.path, m)
      } else if (next.has(media.path)) next.delete(media.path)
      else next.set(media.path, media)
      return next
    })
    lastClicked.current = media.path
  }, [])

  const addSelection = () => {
    const list = Array.from(selection.values())
    if (!list.length) return
    onAddMany(sort === 'recent' || sort === 'old' ? chronological(list) : list)
    notify?.(`${list.length} média${list.length > 1 ? 's' : ''} ajouté${list.length > 1 ? 's' : ''} à la timeline.`, 'success')
    setSelection(new Map())
  }

  const toggleGroup = (group) =>
    setCollapsed((old) => {
      const next = new Set(old)
      const key = `${tab}:${group}`
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  const allCollapsed = groups.length > 0 && groups.every(([group]) => collapsed.has(`${tab}:${group}`))
  const toggleAllGroups = () =>
    setCollapsed((old) => {
      const next = new Set(Array.from(old).filter((k) => !k.startsWith(`${tab}:`)))
      if (!allCollapsed) for (const [group] of groups) next.add(`${tab}:${group}`)
      return next
    })

  const upload = async (files) => {
    const list = Array.from(files || [])
    if (!list.length) return
    setUploading(list.length)
    const added = []
    for (const file of list) {
      try {
        const asset = await uploadAsset('media', file)
        added.push(asset)
      } catch (err) {
        notify(err.response?.data?.error || `Import impossible : ${file.name}`, 'error')
      }
      setUploading((n) => n - 1)
    }
    if (input.current) input.current.value = ''
    await queryClient.invalidateQueries({ queryKey: ['montage-library', 'uploads'] })
    if (added.length) {
      setTab('uploads')
      notify(`${added.length} fichier(s) importé(s).`, 'success')
    }
  }

  const wide = tab === 'videos'
  const minCol = wide ? 130 : 92
  // Grille fluide : autant de colonnes que la largeur permet, 4 au maximum.
  const gridStyle = { gridTemplateColumns: `repeat(auto-fill, minmax(max(${minCol}px, calc((100% - 3 * 0.5rem) / 4)), 1fr))` }
  const selecting = selection.size > 0

  return (
    <aside className="flex h-full min-h-0 w-full min-w-0 flex-col bg-white">
      <div className="flex shrink-0 items-center gap-1 border-b border-zinc-100 px-2 pt-2">
        <div className="flex min-w-0 flex-1 gap-0.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={cn('min-w-0 flex-1 truncate rounded-t-md px-1 py-1.5 text-[11px] font-medium', tab === t.id ? 'bg-zinc-900 text-white' : 'text-zinc-500 hover:bg-zinc-100')}
            >
              {t.label}
            </button>
          ))}
        </div>
        {onCollapse && (
          <button type="button" className="icon-button !h-7 !w-7 shrink-0" onClick={onCollapse} aria-label="Replier la bibliothèque" title="Replier la bibliothèque">
            <PanelLeftClose size={14} />
          </button>
        )}
      </div>

      <div className="shrink-0 space-y-2 border-b border-zinc-100 px-3 py-2.5">
        <div className="flex gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input className="input h-8 !pl-8 !pr-7 text-xs" placeholder="Rechercher…" value={search} onChange={(e) => setSearch(e.target.value)} />
            {search && (
              <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700" onClick={() => setSearch('')} aria-label="Effacer la recherche">
                <X size={13} />
              </button>
            )}
          </div>
          <input ref={input} type="file" multiple accept="video/*,image/*" className="hidden" onChange={(e) => upload(e.target.files)} />
          <button
            type="button"
            className="action-button-secondary btn-sm shrink-0 !px-2"
            onClick={() => input.current?.click()}
            disabled={uploading > 0}
            title="Importer des vidéos ou photos de l’ordinateur"
          >
            {uploading > 0 ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
            {uploading > 0 ? `${uploading}…` : 'Importer'}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="segmented !p-0.5" role="group" aria-label="Type de média">
            {KINDS.map((k) => (
              <button key={k.id} type="button" className="!px-2 !py-1 !text-[11px]" aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
                {k.label}
              </button>
            ))}
          </div>
          <select
            className="h-7 min-w-0 flex-1 rounded-md border border-zinc-200 bg-white px-1.5 text-[11px] text-zinc-700 outline-none hover:border-zinc-300"
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            aria-label="Trier"
          >
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px] text-zinc-500">
          <label className="flex cursor-pointer items-center gap-1.5">
            <input type="checkbox" className="!h-3.5 !w-3.5" checked={unusedOnly} onChange={(e) => setUnusedOnly(e.target.checked)} />
            Masquer les médias utilisés
          </label>
          {groups.length > 1 && (
            <button type="button" className="flex items-center gap-0.5 hover:text-zinc-900" onClick={toggleAllGroups} title={allCollapsed ? 'Tout déplier' : 'Tout replier'}>
              {allCollapsed ? <ChevronsUpDown size={12} /> : <ChevronsDownUp size={12} />}
              {allCollapsed ? 'Déplier' : 'Replier'}
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3">
        {query.isLoading && (
          <div className="flex items-center justify-center py-10 text-zinc-400">
            <Loader2 size={16} className="animate-spin" />
          </div>
        )}
        {query.isError && <p className="py-8 text-center text-xs text-rose-600">Bibliothèque indisponible.</p>}
        {!query.isLoading && !query.isError && !groups.length && (
          <p className="py-8 text-center text-xs text-zinc-400">
            {(query.data || []).length
              ? 'Aucun média ne correspond aux filtres.'
              : tab === 'stories'
                ? 'Aucune story : utilise « Stories » sur la page Comptes.'
                : tab === 'uploads'
                  ? 'Importe des vidéos ou photos de ton ordinateur.'
                  : 'Rien ici pour le moment.'}
          </p>
        )}
        {groups.map(([group, list, part]) => {
          const isCollapsed = collapsed.has(`${tab}:${group}`)
          return (
            <div key={group} className="mb-2">
              <div className="sticky top-0 z-10 -mx-3 flex items-center gap-1 bg-white/95 px-3 py-1.5 backdrop-blur">
                <button type="button" className="flex min-w-0 flex-1 items-center gap-1 text-left text-[11px] font-medium text-zinc-600 hover:text-zinc-900" onClick={() => toggleGroup(group)} title={group}>
                  {isCollapsed ? <ChevronRight size={12} className="shrink-0" /> : <ChevronDown size={12} className="shrink-0" />}
                  <span className="truncate">{group}</span>
                  <span className="shrink-0 font-normal text-zinc-400">· {list.length}</span>
                </button>
                {list.length > 1 && (
                  <button
                    type="button"
                    className="shrink-0 rounded px-1 text-[10px] font-medium text-sky-700 hover:bg-sky-50"
                    onClick={() => onAddMany(tab === 'stories' ? [...list].sort((a, b) => a.path.localeCompare(b.path)) : list)}
                    title="Ajouter tout le groupe à la timeline"
                  >
                    Tout ajouter
                  </button>
                )}
              </div>
              {!isCollapsed && (
                <div className="grid gap-2" style={gridStyle}>
                  {part.map((m) => (
                    <MediaCard
                      key={m.path}
                      media={m}
                      wide={wide}
                      used={usage(m.path)}
                      checked={selection.has(m.path)}
                      selecting={selecting}
                      onAdd={onAdd}
                      onToggle={toggleSelect}
                    />
                  ))}
                </div>
              )}
              {!isCollapsed && part.length < list.length && shown.rest > 0 && <div className="mt-1 text-[10px] text-zinc-400">… {list.length - part.length} de plus dans ce groupe</div>}
            </div>
          )
        })}
        {shown.rest > 0 && (
          <button type="button" className="action-button-secondary btn-sm mt-1 w-full" onClick={() => setLimit((n) => n + PAGE)}>
            Afficher plus ({shown.rest} restant{shown.rest > 1 ? 's' : ''})
          </button>
        )}
      </div>

      {selecting && (
        <div className="flex shrink-0 items-center gap-2 border-t border-zinc-200 bg-zinc-50 px-3 py-2">
          <span className="min-w-0 flex-1 truncate text-[11px] text-zinc-600">
            <b className="text-zinc-900">{selection.size}</b> sélectionné{selection.size > 1 ? 's' : ''}
          </span>
          <button type="button" className="action-button-ghost btn-sm !px-2" onClick={() => setSelection(new Map())}>
            Effacer
          </button>
          <button type="button" className="action-button-primary btn-sm !px-2.5" onClick={addSelection}>
            <ListPlus size={13} /> Ajouter la sélection
          </button>
        </div>
      )}
    </aside>
  )
}
