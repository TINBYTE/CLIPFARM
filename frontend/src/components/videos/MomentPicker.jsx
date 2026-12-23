import React, { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Pencil, Play, Plus, Scissors, Timer, Trash2 } from 'lucide-react'
import { createMoment, deleteMoment, saveMomentSelection, updateMoment } from '../../api/videos'
import { formatDuration, useToast } from '../common/ui'
import { cn } from '../../lib/utils'

/** 75.5 -> "1:15.5" ; 3725 -> "1:02:05". */
export const formatTime = (seconds) => {
  if (seconds == null || Number.isNaN(Number(seconds))) return ''
  const value = Math.max(0, Math.round(Number(seconds) * 10) / 10)
  const h = Math.floor(value / 3600)
  const m = Math.floor((value % 3600) / 60)
  const s = value % 60
  const sec = Number.isInteger(s) ? String(s).padStart(2, '0') : s.toFixed(1).padStart(4, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** "1:15.5", "1:02:05", "75" ou "75,5" -> secondes ; null si illisible. */
export const parseTime = (text) => {
  const raw = String(text ?? '').trim().replace(',', '.')
  if (!raw) return null
  const parts = raw.split(':')
  if (parts.length > 3 || parts.some((p) => p === '' || Number.isNaN(Number(p)))) return null
  return parts.reduce((acc, p) => acc * 60 + Number(p), 0)
}

const errorMessage = (error, fallback) => error?.response?.data?.error || fallback

/** Formulaire début / fin, avec « position actuelle » de la vidéo source. */
function MomentForm({ initial, getCurrentTime, onSubmit, onCancel, pending, submitLabel }) {
  const [start, setStart] = useState(initial ? formatTime(initial.start_time) : '')
  const [end, setEnd] = useState(initial ? formatTime(initial.end_time) : '')
  const startS = parseTime(start)
  const endS = parseTime(end)
  const valid = startS != null && endS != null && endS - startS >= 1
  const canGrab = typeof getCurrentTime === 'function'

  const grab = (setter) => {
    const t = getCurrentTime?.()
    if (t != null && !Number.isNaN(t)) setter(formatTime(t))
  }

  const field = (label, value, setter) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-[11px] text-zinc-500">
      {label}
      <div className="flex gap-1">
        <input
          className="input h-8 min-w-0 flex-1 font-mono text-xs"
          value={value}
          onChange={(e) => setter(e.target.value)}
          placeholder="m:ss"
          inputMode="decimal"
        />
        {canGrab && (
          <button type="button" className="icon-button h-8 w-8 shrink-0" onClick={() => grab(setter)} title="Prendre la position actuelle de la vidéo source">
            <Timer size={13} />
          </button>
        )}
      </div>
    </label>
  )

  return (
    <form
      className="space-y-2 rounded-lg bg-zinc-50 p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) onSubmit({ start_time: startS, end_time: endS })
      }}
    >
      <div className="flex gap-2">
        {field('Début', start, setStart)}
        {field('Fin', end, setEnd)}
      </div>
      <div className="flex items-center gap-2">
        <span className={cn('flex-1 text-[11px]', valid || (!start && !end) ? 'text-zinc-500' : 'text-rose-600')}>
          {valid
            ? `Durée : ${formatTime(endS - startS)} — découpé exactement à ces bornes`
            : start || end
              ? 'Format m:ss (ex. 12:30), fin au moins 1 s après le début'
              : canGrab
                ? 'Lis la vidéo source et utilise ⏱ pour caler début et fin'
                : 'Saisis le début et la fin (m:ss)'}
        </span>
        <button type="button" className="action-button-ghost btn-sm" onClick={onCancel}>
          Annuler
        </button>
        <button type="submit" className="action-button-primary btn-sm" disabled={!valid || pending}>
          {submitLabel}
        </button>
      </div>
    </form>
  )
}

/**
 * Moments à découper (étape « Analyse des moments »).
 * - Automatiques (analyse) ou manuels (saisis ici, conservés quand on relance l'analyse).
 * - La sélection est enregistrée côté backend : « Découper » ne traite que les moments
 *   cochés et ignore ceux qui ont déjà un clip. Sans case cochée : N premiers moments.
 */
export default function MomentPicker({ videoId, moments, clipCount, disabled, onPlay, onCut, getCurrentTime }) {
  const queryClient = useQueryClient()
  const { notify } = useToast() || {}
  const queryKey = ['video', 'moments', videoId]
  const [adding, setAdding] = useState(false)
  const [editingId, setEditingId] = useState(null)

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey }),
      queryClient.invalidateQueries({ queryKey: ['video', 'clips', videoId] }),
    ])

  const selection = useMutation({
    mutationFn: (ids) => saveMomentSelection(videoId, ids),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData(queryKey)
      const wanted = new Set(ids)
      queryClient.setQueryData(queryKey, (data) =>
        data ? { ...data, results: (data.results || []).map((m) => ({ ...m, selected: wanted.has(m.id) })) } : data
      )
      return { previous }
    },
    onError: (_err, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous)
      notify?.('Impossible d’enregistrer la sélection des moments.', 'error')
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  })

  const create = useMutation({
    mutationFn: (bounds) => createMoment(videoId, bounds),
    onSuccess: () => {
      setAdding(false)
      notify?.('Moment ajouté et coché.', 'success')
      refresh()
    },
    onError: (error) => notify?.(errorMessage(error, 'Impossible d’ajouter ce moment.'), 'error'),
  })

  const update = useMutation({
    mutationFn: ({ id, bounds }) => updateMoment(id, bounds),
    onSuccess: () => {
      setEditingId(null)
      notify?.('Moment modifié.', 'success')
      refresh()
    },
    onError: (error) => notify?.(errorMessage(error, 'Impossible de modifier ce moment.'), 'error'),
  })

  const remove = useMutation({
    mutationFn: (id) => deleteMoment(id),
    onSuccess: () => {
      notify?.('Moment supprimé.', 'success')
      refresh()
    },
    onError: () => notify?.('Impossible de supprimer ce moment.', 'error'),
  })

  const selectedIds = moments.filter((m) => m.selected).map((m) => m.id)
  const selected = new Set(selectedIds)
  const toCut = moments.filter((m) => m.selected && !m.clip_id).length
  const save = (ids) => selection.mutate(ids)
  const toggle = (id) => save(selected.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id])
  // N meilleurs scores de l'analyse, en gardant les moments manuels déjà cochés.
  const best = () =>
    save([
      ...moments.filter((m) => m.source === 'manual' && m.selected).map((m) => m.id),
      ...[...moments]
        .filter((m) => m.source !== 'manual')
        .sort((a, b) => Number(b.score) - Number(a.score))
        .slice(0, clipCount)
        .map((m) => m.id),
    ])

  return (
    <div className="rounded-lg border border-zinc-200">
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2">
        <span className="text-xs font-medium text-zinc-700">
          {moments.length ? `${selected.size}/${moments.length} moments choisis` : 'Aucun moment'}
        </span>
        <div className="ml-auto flex flex-wrap gap-1">
          {moments.length > 0 && (
            <>
              <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={best} disabled={disabled} title="Cocher les meilleurs scores de l’analyse">
                {clipCount} meilleurs
              </button>
              <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => save(moments.map((m) => m.id))} disabled={disabled}>
                Tous
              </button>
              <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => save([])} disabled={disabled}>
                Aucun
              </button>
            </>
          )}
          <button
            type="button"
            className="action-button-secondary btn-sm !px-2 !py-1"
            onClick={() => {
              setEditingId(null)
              setAdding((v) => !v)
            }}
            disabled={disabled}
          >
            <Plus size={12} /> Moment manuel
          </button>
        </div>
      </div>

      {adding && (
        <div className="border-b border-zinc-100 p-3">
          <MomentForm
            getCurrentTime={getCurrentTime}
            onSubmit={(bounds) => create.mutate(bounds)}
            onCancel={() => setAdding(false)}
            pending={create.isPending}
            submitLabel="Ajouter"
          />
        </div>
      )}

      {moments.length === 0 ? (
        <p className="px-3 py-4 text-xs text-zinc-500">
          Lance l’analyse pour trouver les moments automatiquement, ou ajoute tes propres moments avec « Moment manuel ».
        </p>
      ) : (
        <ul className="max-h-[480px] divide-y divide-zinc-100 overflow-y-auto">
          {moments.map((moment, index) => {
            const checked = selected.has(moment.id)
            const manual = moment.source === 'manual'
            if (editingId === moment.id) {
              return (
                <li key={moment.id} className="p-3">
                  <MomentForm
                    initial={moment}
                    getCurrentTime={getCurrentTime}
                    onSubmit={(bounds) => update.mutate({ id: moment.id, bounds })}
                    onCancel={() => setEditingId(null)}
                    pending={update.isPending}
                    submitLabel="Enregistrer"
                  />
                  {moment.clip_id && (
                    <p className="mt-1.5 text-[11px] text-amber-700">
                      Ce moment a déjà un clip : il restera dans la liste des clips, et « Découper » en créera un nouveau aux nouvelles bornes.
                    </p>
                  )}
                </li>
              )
            }
            return (
              <li key={moment.id} className={cn('group flex gap-2.5 px-3 py-2.5', checked && 'bg-sky-50/60')}>
                <input
                  type="checkbox"
                  className="mt-0.5 shrink-0"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => toggle(moment.id)}
                  aria-label={`Choisir le moment ${index + 1}`}
                />
                <div className="min-w-0 flex-1 cursor-pointer" onClick={() => !disabled && toggle(moment.id)}>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-zinc-400">
                    <span className="font-medium text-zinc-600">#{index + 1}</span>
                    <span className="tabular-nums">
                      {formatTime(moment.start_time)} – {formatTime(moment.end_time)}
                    </span>
                    <span className="tabular-nums">({formatDuration(moment.end_time - moment.start_time)})</span>
                    {manual ? (
                      <span className="rounded bg-violet-50 px-1.5 text-violet-700">manuel</span>
                    ) : (
                      <span>score {Number(moment.score).toFixed(1)}</span>
                    )}
                    {moment.clip_id && <span className="rounded bg-emerald-50 px-1.5 text-emerald-700">clip découpé</span>}
                  </div>
                  <p className="mt-1 line-clamp-3 text-xs leading-relaxed text-zinc-700" dir="auto">
                    {moment.transcript_excerpt || <span className="italic text-zinc-400">Pas de transcription sur ce passage.</span>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col gap-0.5">
                  {onPlay && (
                    <button type="button" className="icon-button" onClick={() => onPlay(moment)} aria-label="Lire ce passage" title="Lire ce passage">
                      <Play size={13} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => {
                      setAdding(false)
                      setEditingId(moment.id)
                    }}
                    disabled={disabled}
                    aria-label="Modifier début et fin"
                    title={manual ? 'Modifier début et fin' : 'Ajuster début et fin (le moment devient manuel)'}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-button hover:!bg-rose-50 hover:!text-rose-600"
                    onClick={() => window.confirm('Supprimer ce moment ? (le clip éventuel est conservé)') && remove.mutate(moment.id)}
                    disabled={disabled || remove.isPending}
                    aria-label="Supprimer le moment"
                    title="Supprimer le moment"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {moments.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-zinc-100 px-3 py-2">
          <p className="flex-1 text-[11px] text-zinc-500">
            {selected.size === 0
              ? `Aucun moment coché : « Découper » prendra automatiquement les ${clipCount} premiers.`
              : toCut === 0
                ? 'Tous les moments cochés ont déjà un clip.'
                : `« Découper » créera ${toCut} clip${toCut > 1 ? 's' : ''} à partir des moments cochés (les moments manuels sont coupés à leurs bornes exactes).`}
          </p>
          {onCut && selected.size > 0 && (
            <button type="button" className="action-button-primary btn-sm" onClick={onCut} disabled={disabled || toCut === 0}>
              <Scissors size={13} /> Découper la sélection
            </button>
          )}
        </div>
      )}
    </div>
  )
}
