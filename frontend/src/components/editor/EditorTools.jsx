import React, { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Copy,
  Crop,
  Image as ImageIcon,
  Loader2,
  Mic,
  Music2,
  Pause,
  Play,
  Plus,
  Scissors,
  Smile,
  Sparkles,
  Trash2,
  Type,
  Upload,
} from 'lucide-react'
import { fetchAssets, startClipVocals, updateClipWindow, uploadAsset } from '../../api/clips'
import { mediaUrl } from '../../api/videos'
import { cn } from '../../lib/utils'
import { ColorRow, Section, Segmented, SecondsInput, Slider, Toggle, formatSeconds } from './controls'
import TextStyleControls, { TimingControls } from './TextStyleControls'

/** Texte libre avec un fond visible (sinon : contour noir par défaut). */
export const textHasBox = (o) => {
  const bg = String(o?.bg_color || '#00000000')
  return !(bg.length === 9 && bg.toLowerCase().endsWith('00'))
}

/* ------------------------------------------------------------------ Modèle des réglages avancés */

// Formats (recherche nov. 2026) : 9:16 1080×1920 pour TikTok, Reels, Shorts, Snapchat
// Spotlight et Facebook Reels ; 4:5 et 1:1 pour les fils ; 16:9 pour YouTube classique.
export const OUTPUT_PRESETS = [
  { id: '9x16', label: '9:16', size: [1080, 1920], platforms: 'TikTok · Reels · Shorts · Snap · FB Reels' },
  { id: '4x5', label: '4:5', size: [1080, 1350], platforms: 'Fil Instagram / Facebook' },
  { id: '1x1', label: '1:1', size: [1080, 1080], platforms: 'Carré (fil, LinkedIn)' },
  { id: '16x9', label: '16:9', size: [1920, 1080], platforms: 'YouTube classique' },
]

export const FIT_OPTIONS = [
  { value: 'blur', label: 'Fond flou', title: 'Toute l’image, fond flouté' },
  { value: 'bars', label: 'Bandes', title: 'Toute l’image, bandes noires' },
  { value: 'crop', label: 'Remplir', title: 'Remplit le cadre en recadrant les bords' },
  { value: 'original', label: 'Tel quel', title: 'Garde la taille et le format de la vidéo source' },
]

export const DEFAULT_EXTRAS = {
  output: { preset: '9x16', fit: 'blur', quality: 'standard' },
  music: { enabled: false, path: '', name: '', url: '', volume: 0.25, start: 0, fade_in: 0.5, fade_out: 1.5, ducking: true },
  overlays: [],
  // Style du titre (police, contour, ombre, animations, start/end) — cf. lib/textStyle.js
  title: {},
  effects: {
    progress_bar: { enabled: false, color: '#facc15', height: 12, position: 'bottom' },
    zoom: { enabled: false, amount: 0.08 },
    fade: false,
    loudnorm: true,
    voice_volume: 1,
    remove_music: false,
  },
}

/** Fusion profonde des réglages enregistrés avec les valeurs par défaut. */
export function normalizeExtras(saved) {
  const s = saved || {}
  return {
    output: { ...DEFAULT_EXTRAS.output, ...(s.output || {}) },
    music: { ...DEFAULT_EXTRAS.music, ...(s.music || {}) },
    overlays: Array.isArray(s.overlays) ? s.overlays : [],
    title: { ...(s.title || {}) },
    effects: {
      ...DEFAULT_EXTRAS.effects,
      ...(s.effects || {}),
      progress_bar: { ...DEFAULT_EXTRAS.effects.progress_bar, ...((s.effects || {}).progress_bar || {}) },
      zoom: { ...DEFAULT_EXTRAS.effects.zoom, ...((s.effects || {}).zoom || {}) },
    },
  }
}

export function outputSize(extras, sourceSize) {
  if (extras?.output?.fit === 'original' && sourceSize?.[0]) return sourceSize
  return (OUTPUT_PRESETS.find((p) => p.id === extras?.output?.preset) || OUTPUT_PRESETS[0]).size
}

const newId = () => Math.random().toString(36).slice(2, 9)
const EMOJIS = ['🔥', '😂', '😱', '👀', '💯', '❤️', '👏', '🤯', '😍', '🙏', '💪', '✅', '❌', '⚠️', '👉', '👇', '⭐', '🎉', '💰', '🚀', '😭', '🤔', '😎', '🥶', '💔', '🤝', '📌', '🎯', '⏳', '🇲🇦']
const TEXT_TEMPLATES = ['Attends la fin…', 'Abonne-toi pour la suite', 'Partie 1', 'كمل حتى للخر', 'تابعني للمزيد', 'شوف هادي']
const CAPTION_COLORS = ['#ffffff', '#facc15', '#22d3ee', '#000000']
const BG_COLORS = ['#000000', '#e11d48', '#4f46e5', '#16a34a']

/* ------------------------------------------------------------------ Format & cadrage */

export function FormatSection({ extras, onExtras, settings, onSettings, showSafeZones, onSafeZones }) {
  const output = extras.output
  const setOutput = (patch) => {
    onExtras({ ...extras, output: { ...output, ...patch } })
    if (patch.fit) onSettings({ render_mode: patch.fit })
  }
  return (
    <Section title="Format & cadrage" icon={Crop}>
      <div className="grid grid-cols-2 gap-1.5">
        {OUTPUT_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setOutput({ preset: p.id, fit: output.fit === 'original' ? 'blur' : output.fit })}
            className={cn(
              'rounded-lg border px-2.5 py-2 text-left transition',
              output.preset === p.id && output.fit !== 'original' ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-200 hover:border-zinc-300'
            )}
          >
            <div className="text-xs font-semibold">
              {p.label} <span className="font-normal opacity-60">{p.size.join('×')}</span>
            </div>
            <div className="truncate text-[10px] opacity-70">{p.platforms}</div>
          </button>
        ))}
      </div>
      <div>
        <div className="mb-1.5 text-xs text-zinc-600">Cadrage de la vidéo</div>
        <Segmented label="Cadrage" value={output.fit} onChange={(v) => setOutput({ fit: v })} options={FIT_OPTIONS} />
        <p className="mt-1.5 text-[11px] text-zinc-400">
          {output.fit === 'original'
            ? 'Vidéo déjà au bon format (TikTok, Reels, Shorts…) : aucune transformation, seulement l’habillage.'
            : output.fit === 'crop'
              ? 'Remplit tout le cadre : les bords qui dépassent sont coupés.'
              : 'Toute l’image est conservée.'}
        </p>
      </div>
      <div>
        <div className="mb-1.5 text-xs text-zinc-600">Qualité d’export</div>
        <Segmented
          label="Qualité"
          value={output.quality}
          onChange={(v) => setOutput({ quality: v })}
          options={[
            { value: 'high', label: 'Haute', title: 'CRF 18 : meilleure image, fichier plus lourd' },
            { value: 'standard', label: 'Standard', title: 'CRF 20' },
            { value: 'light', label: 'Légère', title: 'CRF 23 : fichier plus petit' },
          ]}
        />
      </div>
      <Slider label="Vitesse" value={settings.speed_factor} min={0.75} max={1.5} step={0.05} onChange={(v) => onSettings({ speed_factor: v })} format={(v) => `${Number(v).toFixed(2)}×`} />
      <Toggle label="Effet miroir" checked={settings.mirror_enabled} onChange={(v) => onSettings({ mirror_enabled: v, mirror_direction: 'horizontal' })} />
      <Toggle
        label="Zones de sécurité"
        hint="Montre dans l’aperçu où l’interface TikTok / Reels cache la vidéo"
        checked={showSafeZones}
        onChange={onSafeZones}
      />
    </Section>
  )
}

/* ------------------------------------------------------------------ Découpe (par clip) */

export function TrimSection({ clip, sourceDuration, previewTime, onSaved, notify }) {
  const meta = clip?.metadata || {}
  const canTrim = meta.start_offset != null && meta.cut_duration
  const initial = canTrim ? [Number(meta.start_offset), Number(meta.start_offset) + Number(meta.cut_duration)] : [0, 0]
  const [range, setRange] = useState(initial)
  useEffect(() => setRange(initial), [clip?.id, meta.start_offset, meta.cut_duration]) // eslint-disable-line react-hooks/exhaustive-deps
  const save = useMutation({
    mutationFn: ([start, end]) => updateClipWindow(clip.id, start, end),
    onSuccess: () => {
      notify?.('Découpe enregistrée : relance le rendu pour l’appliquer au fichier.', 'success')
      onSaved?.()
    },
    onError: (error) => notify?.(error.response?.data?.error || 'Découpe impossible.', 'error'),
  })
  if (!canTrim) {
    return (
      <Section title="Découpe" icon={Scissors} defaultOpen={false}>
        <p className="text-[11px] text-zinc-500">Ce clip ancien ne connaît pas sa position dans la vidéo source : redécoupe la vidéo pour pouvoir l’ajuster.</p>
      </Section>
    )
  }
  const max = sourceDuration || Math.max(initial[1] + 60, range[1])
  const [start, end] = range
  const set = (s, e) => setRange([Math.max(0, Math.min(s, e - 1)), Math.min(max, Math.max(e, s + 1))])
  const changed = Math.abs(start - initial[0]) > 0.01 || Math.abs(end - initial[1]) > 0.01
  const nudge = (which, delta) => (which === 'start' ? set(start + delta, end) : set(start, end + delta))
  return (
    <Section title="Découpe" icon={Scissors} badge={`${formatSeconds(end - start)} s`}>
      <div className="relative h-7 rounded-md bg-zinc-100">
        <div className="absolute inset-y-0 rounded-md bg-sky-200/80 ring-1 ring-sky-400" style={{ left: `${(start / max) * 100}%`, width: `${((end - start) / max) * 100}%` }} />
        {previewTime != null && <div className="absolute inset-y-0 w-0.5 bg-zinc-900" style={{ left: `${(Math.min(previewTime, max) / max) * 100}%` }} />}
      </div>
      <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-500">
        {[
          ['start', 'Début', start],
          ['end', 'Fin', end],
        ].map(([key, label, value]) => (
          <div key={key} className="space-y-1">
            <span>{label}</span>
            <SecondsInput value={value} onChange={(v) => v != null && (key === 'start' ? set(v, end) : set(start, v))} />
            <div className="flex gap-1">
              <button type="button" className="action-button-ghost btn-sm !px-1.5 !py-0.5" onClick={() => nudge(key, -1)}>−1 s</button>
              <button type="button" className="action-button-ghost btn-sm !px-1.5 !py-0.5" onClick={() => nudge(key, 1)}>+1 s</button>
              <button
                type="button"
                className="action-button-ghost btn-sm !px-1.5 !py-0.5"
                disabled={previewTime == null}
                onClick={() => (key === 'start' ? set(previewTime, end) : set(start, previewTime))}
                title="Prendre la position de lecture"
              >
                ⏱
              </button>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className="action-button-secondary btn-sm" onClick={() => set(start - 5, end)}>+5 s avant</button>
        <button type="button" className="action-button-secondary btn-sm" onClick={() => set(start, end + 5)}>+5 s après</button>
        <button type="button" className="action-button-ghost btn-sm" onClick={() => setRange(initial)} disabled={!changed}>Annuler</button>
      </div>
      <button type="button" className="action-button-primary btn-sm w-full" disabled={!changed || save.isPending} onClick={() => save.mutate(range)}>
        {save.isPending && <Loader2 size={13} className="animate-spin" />} Enregistrer la découpe ({formatSeconds(end - start)} s)
      </button>
    </Section>
  )
}

/* ------------------------------------------------------------------ Bibliothèque de médias */

function AssetPicker({ kind, selectedPath, onPick, notify }) {
  const queryClient = useQueryClient()
  const input = useRef(null)
  const audio = useRef(null)
  const [playing, setPlaying] = useState(null)
  const assets = useQuery({ queryKey: ['assets', kind], queryFn: () => fetchAssets(kind) })
  const upload = useMutation({
    mutationFn: (file) => uploadAsset(kind, file),
    onSuccess: (asset) => {
      queryClient.invalidateQueries({ queryKey: ['assets', kind] })
      onPick(asset)
    },
    onError: (error) => notify?.(error.response?.data?.error || 'Import impossible.', 'error'),
    onSettled: () => input.current && (input.current.value = ''),
  })
  const toggle = (asset) => {
    if (!audio.current) return
    if (playing === asset.path) {
      audio.current.pause()
      setPlaying(null)
    } else {
      audio.current.src = mediaUrl(asset.url)
      audio.current.play().catch(() => {})
      setPlaying(asset.path)
    }
  }
  const list = assets.data || []
  return (
    <div className="space-y-2">
      <input ref={input} type="file" className="hidden" accept={kind === 'music' ? 'audio/*' : 'image/*'} onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
      <button type="button" className="action-button-secondary btn-sm w-full" onClick={() => input.current?.click()} disabled={upload.isPending}>
        {upload.isPending ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
        {kind === 'music' ? 'Importer une musique' : 'Importer une image (PNG, JPG…)'}
      </button>
      {kind === 'music' ? (
        <>
          <audio ref={audio} onEnded={() => setPlaying(null)} />
          {list.length > 0 && (
            <ul className="max-h-40 divide-y divide-zinc-100 overflow-y-auto rounded-lg border border-zinc-200">
              {list.map((a) => (
                <li key={a.path} className={cn('flex items-center gap-2 px-2 py-1.5 text-xs', selectedPath === a.path && 'bg-sky-50')}>
                  <button type="button" className="icon-button !h-6 !w-6" onClick={() => toggle(a)} aria-label="Écouter">
                    {playing === a.path ? <Pause size={11} /> : <Play size={11} />}
                  </button>
                  <button type="button" className="min-w-0 flex-1 truncate text-left" onClick={() => onPick(a)} title={a.name}>
                    {a.name}
                  </button>
                  {selectedPath === a.path && <span className="text-[10px] font-medium text-sky-700">choisie</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        list.length > 0 && (
          <div className="grid max-h-40 grid-cols-4 gap-1.5 overflow-y-auto">
            {list.map((a) => (
              <button key={a.path} type="button" onClick={() => onPick(a)} className="aspect-square overflow-hidden rounded-md bg-[conic-gradient(#e4e4e7_25%,#fff_0_50%,#e4e4e7_0_75%,#fff_0)] bg-[length:12px_12px] ring-1 ring-zinc-200 hover:ring-zinc-900" title={a.name}>
                <img src={mediaUrl(a.url)} alt={a.name} className="h-full w-full object-contain" />
              </button>
            ))}
          </div>
        )
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ Voix seule */

/** Retire la musique d'origine. clipId / vocals absents (montage) : pas d'aperçu, appliqué au rendu. */
export function VoiceOnlySection({ extras, onExtras, clipId, vocals, notify }) {
  const queryClient = useQueryClient()
  const enabled = Boolean(extras.effects.remove_music)
  const prepare = useMutation({
    mutationFn: () => startClipVocals(clipId),
    onSuccess: (data) => queryClient.setQueryData(['clip-vocals', clipId], data),
    onError: (error) => notify?.(error.response?.data?.error || 'Aperçu impossible.', 'error'),
  })
  const status = vocals?.status
  const busy = prepare.isPending || status === 'processing'
  return (
    <Section title="Voix seule (sans musique)" icon={Mic} enabled={enabled} defaultOpen={enabled} onToggle={(v) => onExtras({ ...extras, effects: { ...extras.effects, remove_music: v } })}>
      <p className="text-[11px] text-zinc-500">
        La musique et les bruits de fond d’origine sont retirés au rendu, seule la voix reste. Ajoute ensuite ta musique dans « Musique de fond ». Compte environ 2 minutes de calcul par minute de vidéo, une seule fois par extrait.
      </p>
      {clipId && status === 'ready' && <p className="text-[11px] font-medium text-emerald-700">Voix prête : active le son de l’aperçu pour l’écouter.</p>}
      {clipId && status === 'error' && <p className="text-[11px] text-red-600">{vocals.error}</p>}
      {clipId && status && !['ready', 'unavailable'].includes(status) && (
        <button type="button" className="action-button-secondary btn-sm w-full" onClick={() => prepare.mutate()} disabled={busy}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          {busy ? 'Séparation de la voix…' : 'Préparer l’aperçu sans musique'}
        </button>
      )}
    </Section>
  )
}

/* ------------------------------------------------------------------ Musique */

export function MusicSection({ extras, onExtras, notify }) {
  const music = extras.music
  const set = (patch) => onExtras({ ...extras, music: { ...music, ...patch } })
  return (
    <Section title="Musique de fond" icon={Music2} enabled={music.enabled} onToggle={(v) => set({ enabled: v })} defaultOpen={music.enabled} badge={music.enabled && music.name ? music.name : ''}>
      <AssetPicker kind="music" selectedPath={music.path} notify={notify} onPick={(a) => set({ path: a.path, name: a.name, url: a.url, enabled: true })} />
      {!music.path && <p className="text-[11px] text-amber-700">Choisis ou importe une musique.</p>}
      <Slider label="Volume de la musique" value={music.volume} min={0} max={1} step={0.05} onChange={(v) => set({ volume: v })} format={(v) => `${Math.round(v * 100)} %`} />
      <Slider label="Volume de la voix" value={extras.effects.voice_volume} min={0} max={2} step={0.05} onChange={(v) => onExtras({ ...extras, effects: { ...extras.effects, voice_volume: v } })} format={(v) => `${Math.round(v * 100)} %`} />
      <Toggle label="Baisser la musique quand on parle" hint="Ducking automatique sur la voix" checked={music.ducking} onChange={(v) => set({ ducking: v })} />
      <div className="grid grid-cols-3 gap-2 text-[11px] text-zinc-500">
        <label className="space-y-1">
          <span>Début musique</span>
          <SecondsInput value={music.start} onChange={(v) => set({ start: v ?? 0 })} />
        </label>
        <label className="space-y-1">
          <span>Fondu entrée</span>
          <SecondsInput value={music.fade_in} onChange={(v) => set({ fade_in: v ?? 0 })} />
        </label>
        <label className="space-y-1">
          <span>Fondu sortie</span>
          <SecondsInput value={music.fade_out} onChange={(v) => set({ fade_out: v ?? 0 })} />
        </label>
      </div>
    </Section>
  )
}

/* ------------------------------------------------------------------ Images, emojis, textes */

export function OverlaysSection({ extras, onExtras, selectedId, onSelect, previewElapsed, clipDuration, notify }) {
  const overlays = extras.overlays
  const [adding, setAdding] = useState(null) // 'emoji' | 'image' | null
  const [customEmoji, setCustomEmoji] = useState('')
  const save = (list) => onExtras({ ...extras, overlays: list })
  const add = (item) => {
    const full = { id: newId(), x: 0.5, y: 0.3, opacity: 1, start: 0, end: null, ...item }
    save([...overlays, full])
    onSelect(full.id)
    setAdding(null)
  }
  const update = (id, patch) => save(overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)))
  const remove = (id) => {
    save(overlays.filter((o) => o.id !== id))
    if (selectedId === id) onSelect(null)
  }
  const duplicate = (o) => add({ ...o, id: undefined, x: Math.min(0.9, o.x + 0.05), y: Math.min(0.95, o.y + 0.05) })
  const selected = overlays.find((o) => o.id === selectedId)
  const label = (o) => (o.type === 'text' ? o.text || 'Texte' : o.type === 'emoji' ? `${o.emoji} Emoji` : o.name || 'Image')

  return (
    <Section title="Textes, emojis & images" icon={Sparkles} badge={overlays.length || ''}>
      <div className="grid grid-cols-3 gap-1.5">
        <button type="button" className="action-button-secondary btn-sm" onClick={() => add({ type: 'text', text: 'Attends la fin…', y: 0.72, font_size: 68, color: '#ffffff', bg_color: '#e11d48ff', bold: true, end: 3 })}>
          <Type size={13} /> Texte
        </button>
        <button type="button" className={cn('action-button-secondary btn-sm', adding === 'emoji' && '!border-zinc-900')} onClick={() => setAdding(adding === 'emoji' ? null : 'emoji')}>
          <Smile size={13} /> Emoji
        </button>
        <button type="button" className={cn('action-button-secondary btn-sm', adding === 'image' && '!border-zinc-900')} onClick={() => setAdding(adding === 'image' ? null : 'image')}>
          <ImageIcon size={13} /> Image
        </button>
      </div>

      {adding === 'emoji' && (
        <div className="space-y-2 rounded-lg border border-zinc-200 p-2">
          <div className="grid grid-cols-10 gap-0.5 text-lg">
            {EMOJIS.map((e) => (
              <button key={e} type="button" className="rounded hover:bg-zinc-100" onClick={() => add({ type: 'emoji', emoji: e, w: 0.16, y: 0.2, x: 0.8 })}>
                {e}
              </button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <input className="input h-8 flex-1 text-sm" placeholder="Autre emoji (Win + .)" value={customEmoji} onChange={(e) => setCustomEmoji(e.target.value)} />
            <button type="button" className="action-button-primary btn-sm" disabled={!customEmoji.trim()} onClick={() => { add({ type: 'emoji', emoji: customEmoji.trim(), w: 0.16, y: 0.2, x: 0.8 }); setCustomEmoji('') }}>
              <Plus size={13} />
            </button>
          </div>
        </div>
      )}
      {adding === 'image' && (
        <div className="rounded-lg border border-zinc-200 p-2">
          <AssetPicker kind="images" notify={notify} onPick={(a) => add({ type: 'image', path: a.path, url: a.url, name: a.name, w: 0.3, x: 0.5, y: 0.15 })} />
          <p className="mt-1.5 text-[11px] text-zinc-400">Logo, photo, sticker… Un PNG transparent rend mieux.</p>
        </div>
      )}

      {overlays.length > 0 && (
        <ul className="divide-y divide-zinc-100 rounded-lg border border-zinc-200">
          {overlays.map((o) => {
            const visible = previewElapsed >= (o.start || 0) && (o.end == null || previewElapsed <= o.end)
            return (
              <li key={o.id}>
                <button type="button" onClick={() => onSelect(o.id === selectedId ? null : o.id)} className={cn('flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-xs', o.id === selectedId ? 'bg-sky-50' : 'hover:bg-zinc-50')}>
                  {o.type === 'image' ? <ImageIcon size={12} className="shrink-0 text-zinc-400" /> : o.type === 'emoji' ? <Smile size={12} className="shrink-0 text-zinc-400" /> : <Type size={12} className="shrink-0 text-zinc-400" />}
                  <span className="min-w-0 flex-1 truncate" dir="auto">{label(o)}</span>
                  <span className={cn('shrink-0 text-[10px] tabular-nums', visible ? 'text-emerald-600' : 'text-zinc-400')}>
                    {formatSeconds(o.start || 0)}–{o.end == null ? 'fin' : formatSeconds(o.end)}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {selected && (
        <div className="space-y-3 rounded-lg bg-zinc-50 p-3">
          <div className="flex items-center justify-between text-[11px] text-zinc-500">
            <span>Glisse l’élément dans l’aperçu pour le placer.</span>
            <div className="flex gap-1">
              <button type="button" className="icon-button !h-6 !w-6" onClick={() => duplicate(selected)} title="Dupliquer" aria-label="Dupliquer"><Copy size={12} /></button>
              <button type="button" className="icon-button !h-6 !w-6 hover:!bg-rose-50 hover:!text-rose-600" onClick={() => remove(selected.id)} title="Supprimer" aria-label="Supprimer"><Trash2 size={12} /></button>
            </div>
          </div>
          {selected.type === 'text' && (
            <>
              <textarea className="input min-h-[60px] text-sm" dir="auto" value={selected.text} onChange={(e) => update(selected.id, { text: e.target.value })} />
              <div className="flex flex-wrap gap-1">
                {TEXT_TEMPLATES.map((t) => (
                  <button key={t} type="button" className="rounded-full bg-white px-2 py-0.5 text-[11px] ring-1 ring-zinc-200 hover:ring-zinc-400" dir="auto" onClick={() => update(selected.id, { text: t })}>
                    {t}
                  </button>
                ))}
              </div>
              <Slider label="Taille" value={selected.font_size || 64} min={24} max={180} onChange={(v) => update(selected.id, { font_size: v })} format={(v) => `${v}px`} />
              <ColorRow label="Texte" value={selected.color || '#ffffff'} swatches={CAPTION_COLORS} onChange={(v) => update(selected.id, { color: v })} />
              <ColorRow label="Fond" value={selected.bg_color || '#00000000'} swatches={BG_COLORS} alpha onChange={(v) => update(selected.id, { bg_color: v.length === 7 ? `${v}ff` : v })} />
              <Toggle label="Sans fond" checked={!textHasBox(selected)} onChange={(v) => update(selected.id, { bg_color: `${String(selected.bg_color || '#000000').slice(0, 7)}${v ? '00' : 'ff'}` })} />
              <TextStyleControls
                value={selected}
                defaults={{ bold: true, stroke: textHasBox(selected) ? 0 : 3 }}
                hasBox={textHasBox(selected)}
                onChange={(patch) => update(selected.id, patch)}
              />
            </>
          )}
          {selected.type !== 'text' && (
            <>
              <Slider label="Taille" value={Math.round((selected.w || 0.2) * 100)} min={4} max={100} onChange={(v) => update(selected.id, { w: v / 100 })} format={(v) => `${v} % largeur`} />
              <Slider label="Opacité" value={Math.round((selected.opacity ?? 1) * 100)} min={10} max={100} step={5} onChange={(v) => update(selected.id, { opacity: v / 100 })} format={(v) => `${v} %`} />
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <Slider label="Position X" value={Math.round(selected.x * 100)} min={0} max={100} onChange={(v) => update(selected.id, { x: v / 100 })} format={(v) => `${v} %`} />
            <Slider label="Position Y" value={Math.round(selected.y * 100)} min={0} max={100} onChange={(v) => update(selected.id, { y: v / 100 })} format={(v) => `${v} %`} />
          </div>
          <TimingControls start={selected.start} end={selected.end} onChange={(patch) => update(selected.id, patch)} previewElapsed={previewElapsed} duration={clipDuration} />
        </div>
      )}
    </Section>
  )
}

/* ------------------------------------------------------------------ Effets */

export function EffectsSection({ extras, onExtras }) {
  const effects = extras.effects
  const set = (patch) => onExtras({ ...extras, effects: { ...effects, ...patch } })
  const bar = effects.progress_bar
  const zoom = effects.zoom
  return (
    <Section title="Effets" icon={Sparkles} defaultOpen={false}>
      <Toggle label="Barre de progression" hint="Incite à regarder jusqu’au bout" checked={bar.enabled} onChange={(v) => set({ progress_bar: { ...bar, enabled: v } })} />
      {bar.enabled && (
        <div className="space-y-3 border-l-2 border-zinc-100 pl-3">
          <ColorRow label="Couleur" value={bar.color} swatches={['#facc15', '#ffffff', '#e11d48', '#22d3ee']} onChange={(v) => set({ progress_bar: { ...bar, color: v } })} />
          <Segmented
            label="Position"
            value={bar.position}
            onChange={(v) => set({ progress_bar: { ...bar, position: v } })}
            options={[
              { value: 'top', label: 'En haut' },
              { value: 'bottom', label: 'En bas' },
              { value: 'border', label: 'Contour', title: 'Fait le tour de la vidéo, dans le sens des aiguilles d’une montre' },
            ]}
          />
          <Slider label="Épaisseur" value={bar.height} min={4} max={40} onChange={(v) => set({ progress_bar: { ...bar, height: v } })} format={(v) => `${v}px`} />
        </div>
      )}
      <Toggle label="Zoom lent" hint="Léger zoom continu : plus de dynamisme" checked={zoom.enabled} onChange={(v) => set({ zoom: { ...zoom, enabled: v } })} />
      {zoom.enabled && <Slider label="Intensité" value={Math.round(zoom.amount * 100)} min={2} max={30} onChange={(v) => set({ zoom: { ...zoom, amount: v / 100 } })} format={(v) => `+${v} %`} />}
      <Toggle label="Fondu d’entrée et de sortie" checked={effects.fade} onChange={(v) => set({ fade: v })} />
      <Toggle label="Normaliser le son (-14 LUFS)" hint="Volume au niveau des plateformes, sans saturation" checked={effects.loudnorm} onChange={(v) => set({ loudnorm: v })} />
    </Section>
  )
}
