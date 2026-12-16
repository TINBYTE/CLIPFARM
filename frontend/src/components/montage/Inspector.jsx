import React from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  Crop,
  Diamond,
  Film,
  FlipHorizontal2,
  FlipVertical2,
  Gauge,
  Image as ImageIcon,
  Move,
  Palette,
  RotateCcw,
  RotateCw,
  Scissors,
  Shuffle,
  SlidersHorizontal,
  Sparkles,
  SplitSquareHorizontal,
  Timer,
  Trash2,
  Type,
  Volume2,
  Wand2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { cn } from '../../lib/utils'
import { ColorRow, Segmented, SecondsInput, Toggle, formatSeconds } from '../editor/controls'
import { COLOR_FILTERS, DEFAULT_ADJUST, REVERSE_MAX_SECONDS, filterCss, itemDuration, itemWindow, layoutTimeline, transitionLabel } from '../../lib/montage'
import { Chip, FieldLabel, InspectorSection, SliderField } from './inspector/ui'
import { KEN_BURNS, LOOKS, SPEEDS, activeLook, isDirty, lookPatch, sectionDefaults } from './inspector/presets'
import { useFrame } from './inspector/useFrame'
import TransitionPicker from './inspector/TransitionPicker'

const TEXT_COLORS = ['#ffffff', '#facc15', '#22d3ee', '#000000']
const TEXT_BG = ['#000000', '#e11d48', '#4f46e5', '#16a34a']
const DEFAULT_TEXT_STYLE = { position: 'bottom', size: 72, color: '#ffffff', bg_color: '#00000000' }

const THUMB_BG = 'bg-gradient-to-br from-amber-300 via-rose-400 to-sky-500'

/** Vignette (image fixe du clip) avec un aperçu CSS d'un look. */
function LookThumb({ frame, css, label, active, onClick, title }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title || label}
      aria-pressed={active}
      className={cn('overflow-hidden rounded-md text-center ring-1 transition', active ? 'ring-2 ring-zinc-900' : 'ring-zinc-200 hover:ring-zinc-400')}
    >
      <div className={cn('aspect-square w-full', THUMB_BG)} style={{ filter: css || undefined }}>
        {frame && <img src={frame} alt="" className="h-full w-full object-cover" draggable={false} />}
      </div>
      <div className={cn('truncate px-0.5 py-0.5 text-[10px]', active ? 'bg-zinc-900 font-medium text-white' : 'text-zinc-600')}>{label}</div>
    </button>
  )
}

/** En-tête collant : vignette, nom, durée, état du clip et actions. */
function ClipHeader({ item, frame, index, count, canSplit, onMove, onSplit, onDuplicate, onRemove }) {
  const isImage = item.kind === 'image'
  const sourceMax = Number(item.source_duration) || null
  const speed = Number(item.speed) || 1
  const look = activeLook(item)
  const chips = [
    !isImage && Math.abs(speed - 1) > 1e-3 && `${speed}×`,
    item.reverse && 'inversé',
    item.boomerang && 'boomerang',
    !isImage && item.muted && 'muet',
    Number(item.freeze_end) > 0 && `arrêt ${item.freeze_end} s`,
    item.ken_burns && item.ken_burns !== 'none' && 'Ken Burns',
    item.filter && item.filter !== 'none' && (LOOKS.find((l) => l.id === look)?.label || COLOR_FILTERS.find((f) => f.id === item.filter)?.label),
    item.text?.content && 'texte',
  ].filter(Boolean)
  return (
    <div className="sticky top-0 z-20 border-b border-zinc-100 bg-white/95 px-4 py-2.5 backdrop-blur">
      <div className="flex items-start gap-2.5">
        <div className={cn('relative h-14 w-10 shrink-0 overflow-hidden rounded-md ring-1 ring-zinc-200', THUMB_BG)} style={{ filter: filterCss(item, 0.3) || undefined }}>
          {frame && <img src={frame} alt="" className="h-full w-full object-cover" draggable={false} />}
          <span className="absolute bottom-0.5 left-0.5 rounded bg-black/50 p-0.5 text-white">{isImage ? <ImageIcon size={9} /> : <Film size={9} />}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Clip {index + 1}/{count}</span>
            <span className="ml-auto shrink-0 font-mono text-[11px] font-semibold tabular-nums text-zinc-900" title="Durée dans le montage">
              {formatSeconds(itemDuration(item))} s
            </span>
          </div>
          <div className="truncate text-[13px] font-medium leading-5 text-zinc-900" dir="auto" title={item.name}>{item.name}</div>
          <div className="text-[10.5px] text-zinc-400">{isImage ? 'Photo' : `Vidéo · source ${sourceMax ? `${formatSeconds(sourceMax)} s` : '?'}`}</div>
        </div>
      </div>
      {chips.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {chips.map((c) => (
            <span key={c} className="rounded bg-zinc-100 px-1.5 text-[10px] font-medium leading-4 text-zinc-600">{c}</span>
          ))}
        </div>
      )}
      <div className="mt-2 flex items-center gap-1">
        <button type="button" className="icon-button !h-7 !w-7" onClick={() => onMove(-1)} disabled={index === 0} title="Déplacer avant" aria-label="Déplacer avant"><ArrowLeft size={13} /></button>
        <button type="button" className="icon-button !h-7 !w-7" onClick={() => onMove(1)} disabled={index === count - 1} title="Déplacer après" aria-label="Déplacer après"><ArrowRight size={13} /></button>
        <button type="button" className="action-button-secondary btn-sm !px-2 !py-1" onClick={onSplit} disabled={!canSplit} title="Couper le clip en deux à la tête de lecture (S)">
          <SplitSquareHorizontal size={13} /> Scinder
        </button>
        <button type="button" className="action-button-secondary btn-sm !px-2 !py-1" onClick={onDuplicate} title="Dupliquer (Ctrl+D)"><Copy size={13} /> Dupliquer</button>
        <button type="button" className="icon-button ml-auto !h-7 !w-7 hover:!bg-rose-50 hover:!text-rose-600" onClick={onRemove} title="Supprimer (Suppr)" aria-label="Supprimer"><Trash2 size={13} /></button>
      </div>
    </div>
  )
}

export function ClipInspector({ item, index, count, playheadSource, canSplit, onChange, onApplyAll, onDuplicate, onSplit, onRemove, onMove }) {
  const isImage = item.kind === 'image'
  const frame = useFrame(item)
  const [start, length] = itemWindow(item)
  const end = start + length
  const sourceMax = Number(item.source_duration) || null
  const adjust = { ...DEFAULT_ADJUST, ...(item.adjust || {}) }
  const setAdjust = (patch, key) => onChange({ adjust: { ...adjust, ...patch } }, key)
  const text = item.text || {}
  const setText = (patch, key) => onChange({ text: { ...text, ...patch } }, key)
  const longForReverse = length > REVERSE_MAX_SECONDS
  const defaults = sectionDefaults(item)
  const speed = Number(item.speed) || 1
  const look = activeLook(item)
  const kb = item.ken_burns || 'none'
  const kbAmount = Number(item.ken_burns_amount) || 0.12
  const trimDirty = isImage ? Math.abs((Number(item.duration) || 4) - 4) > 1e-3 : start > 0.01 || (sourceMax != null && end < sourceMax - 0.01)
  const adjustDirty = isDirty(item, defaults.adjust)
  const textStyleDirty = (text.position || 'bottom') !== 'bottom' || Number(text.size || 72) !== 72 || (text.color || '#ffffff').toLowerCase() !== '#ffffff' || (text.bg_color || '#00000000').toLowerCase() !== '#00000000'

  return (
    <div>
      <ClipHeader item={item} frame={frame} index={index} count={count} canSplit={canSplit} onMove={onMove} onSplit={onSplit} onDuplicate={onDuplicate} onRemove={onRemove} />

      {/* ---------------------------------------------------------- Découpe / durée */}
      <InspectorSection
        id="trim"
        title={isImage ? 'Durée' : 'Découpe'}
        icon={isImage ? Timer : Scissors}
        badge={`${formatSeconds(isImage ? length : end - start)} s`}
        dirty={trimDirty}
        onReset={() => onChange(isImage ? { duration: 4 } : { in: 0, out: sourceMax })}
      >
        {isImage ? (
          <>
            <SliderField label="Durée d’affichage" value={Number(item.duration) || 4} min={0.5} max={20} step={0.5} unit="s" inputMax={60} onChange={(v) => onChange({ duration: v }, 'duration')} />
            <div className="flex flex-wrap gap-1">
              {[2, 3, 4, 5, 8].map((v) => (
                <Chip key={v} active={Math.abs((Number(item.duration) || 4) - v) < 1e-3} onClick={() => onChange({ duration: v })}>{v} s</Chip>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="relative h-5 rounded-md bg-zinc-100" title="Partie de la source utilisée">
              {sourceMax && <div className="absolute inset-y-0 rounded-md bg-sky-200/80 ring-1 ring-sky-400" style={{ left: `${(start / sourceMax) * 100}%`, width: `${((end - start) / sourceMax) * 100}%` }} />}
              {sourceMax && playheadSource != null && <div className="absolute inset-y-0 w-0.5 bg-zinc-900" style={{ left: `${(playheadSource / sourceMax) * 100}%` }} />}
            </div>
            <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-500">
              <label className="space-y-1">
                <span>Début</span>
                <SecondsInput value={start} onChange={(v) => v != null && onChange({ in: Math.max(0, Math.min(v, end - 0.2)) })} />
              </label>
              <label className="space-y-1">
                <span>Fin</span>
                <SecondsInput value={end} onChange={(v) => v != null && onChange({ out: Math.max(start + 0.2, sourceMax ? Math.min(v, sourceMax) : v) })} />
              </label>
            </div>
            <div className="flex flex-wrap gap-1">
              <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" disabled={playheadSource == null} onClick={() => onChange({ in: Math.min(playheadSource, end - 0.2) })} title="Le clip commence à la tête de lecture">Début = lecture</button>
              <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" disabled={playheadSource == null} onClick={() => onChange({ out: Math.max(playheadSource, start + 0.2) })} title="Le clip finit à la tête de lecture">Fin = lecture</button>
              <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => onChange({ in: 0, out: sourceMax })}>Tout</button>
            </div>
          </>
        )}
      </InspectorSection>

      {/* ---------------------------------------------------------- Vitesse */}
      {!isImage && (
        <InspectorSection
          id="speed"
          title="Vitesse & lecture"
          icon={Gauge}
          badge={[Math.abs(speed - 1) > 1e-3 && `${speed}×`, item.reverse && 'inversé', item.boomerang && 'boomerang'].filter(Boolean).join(' · ')}
          defaultOpen={false}
          dirty={isDirty(item, defaults.speed)}
          onReset={() => onChange(defaults.speed)}
        >
          <SliderField label="Vitesse" value={speed} min={0.25} max={4} step={0.05} unit="×" onChange={(v) => onChange({ speed: v }, 'speed')} />
          <div className="flex flex-wrap gap-1">
            {SPEEDS.map((v) => (
              <Chip key={v} active={Math.abs(speed - v) < 1e-3} onClick={() => onChange({ speed: v })}>{v}×</Chip>
            ))}
          </div>
          <Toggle label="Lecture inversée" hint={longForReverse ? `Limitée aux ${REVERSE_MAX_SECONDS} premières secondes` : 'Joue l’extrait à l’envers'} checked={Boolean(item.reverse)} onChange={(v) => onChange({ reverse: v, boomerang: v ? false : item.boomerang })} />
          <Toggle label="Boomerang" hint={`Aller puis retour (sans son${longForReverse ? `, ${REVERSE_MAX_SECONDS} s max` : ''})`} checked={Boolean(item.boomerang)} onChange={(v) => onChange({ boomerang: v, reverse: v ? false : item.reverse })} />
          <SliderField label="Arrêt sur image à la fin" value={Number(item.freeze_end) || 0} min={0} max={5} step={0.25} unit="s" onChange={(v) => onChange({ freeze_end: v }, 'freeze')} />
        </InspectorSection>
      )}

      {/* ---------------------------------------------------------- Son */}
      {!isImage && (
        <InspectorSection
          id="audio"
          title="Son du clip"
          icon={Volume2}
          badge={item.muted || item.boomerang ? 'muet' : Math.abs(Number(item.volume ?? 1) - 1) > 1e-3 ? `${Math.round(Number(item.volume) * 100)} %` : ''}
          defaultOpen={false}
          dirty={isDirty(item, defaults.audio)}
          onReset={() => onChange(defaults.audio)}
        >
          <Toggle label="Couper le son" hint={item.boomerang ? 'Le boomerang est toujours sans son' : undefined} checked={Boolean(item.muted)} onChange={(v) => onChange({ muted: v })} />
          {!item.muted && (
            <>
              <SliderField
                label="Volume"
                hint={Number(item.volume) > 1 ? '(amplifié au rendu)' : ''}
                value={Math.round(Number(item.volume ?? 1) * 100)}
                min={0}
                max={200}
                step={5}
                unit="%"
                onChange={(v) => onChange({ volume: v / 100 }, 'volume')}
              />
              <div className="flex flex-wrap gap-1">
                {[0, 50, 100, 150, 200].map((v) => (
                  <Chip key={v} active={Math.round(Number(item.volume ?? 1) * 100) === v} onClick={() => onChange({ volume: v / 100 })}>{v} %</Chip>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <SliderField label="Fondu entrée" value={Number(item.audio_fade_in) || 0} min={0} max={3} step={0.1} unit="s" onChange={(v) => onChange({ audio_fade_in: v }, 'afi')} />
                <SliderField label="Fondu sortie" value={Number(item.audio_fade_out) || 0} min={0} max={3} step={0.1} unit="s" onChange={(v) => onChange({ audio_fade_out: v }, 'afo')} />
              </div>
            </>
          )}
        </InspectorSection>
      )}

      {/* ---------------------------------------------------------- Looks */}
      <InspectorSection
        id="looks"
        title="Looks"
        icon={Wand2}
        badge={look && look !== 'natural' ? LOOKS.find((l) => l.id === look)?.label : ''}
        dirty={isDirty(item, defaults.color)}
        onReset={() => onChange(defaults.color)}
      >
        <div className="grid grid-cols-4 gap-1.5">
          {LOOKS.map((l) => (
            <LookThumb
              key={l.id}
              frame={frame}
              css={filterCss({ filter: l.filter, adjust: { ...DEFAULT_ADJUST, ...l.adjust } }, 0.3)}
              label={l.label}
              active={look === l.id}
              title={`${l.label} : filtre ${COLOR_FILTERS.find((f) => f.id === l.filter)?.label || 'aucun'}${Object.keys(l.adjust).length ? ' + réglages' : ''}`}
              onClick={() => onChange(lookPatch(l))}
            />
          ))}
        </div>
        <p className="text-[10.5px] text-zinc-400">Un look combine un filtre et des réglages (grain et netteté visibles au rendu).</p>
      </InspectorSection>

      {/* ---------------------------------------------------------- Filtre */}
      <InspectorSection
        id="filter"
        title="Filtre"
        icon={Palette}
        badge={item.filter && item.filter !== 'none' ? COLOR_FILTERS.find((f) => f.id === item.filter)?.label : ''}
        defaultOpen={false}
        dirty={Boolean(item.filter && item.filter !== 'none')}
        onReset={() => onChange({ filter: 'none' })}
      >
        <div className="grid grid-cols-4 gap-1.5">
          {COLOR_FILTERS.map((f) => (
            <LookThumb key={f.id} frame={frame} css={f.css} label={f.label} active={(item.filter || 'none') === f.id} onClick={() => onChange({ filter: f.id })} />
          ))}
        </div>
        <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => onApplyAll({ filter: item.filter })}>Appliquer ce filtre à tous les clips</button>
      </InspectorSection>

      {/* ---------------------------------------------------------- Réglages */}
      <InspectorSection id="adjust" title="Réglages de l’image" icon={SlidersHorizontal} defaultOpen={false} dirty={adjustDirty} badge={adjustDirty ? 'modifiés' : ''} onReset={() => onChange(defaults.adjust)}>
        <SliderField label="Luminosité" value={Math.round(adjust.brightness * 100)} min={-40} max={40} onChange={(v) => setAdjust({ brightness: v / 100 }, 'adj-b')} />
        <SliderField label="Contraste" value={Math.round(adjust.contrast * 100)} min={50} max={180} unit="%" onChange={(v) => setAdjust({ contrast: v / 100 }, 'adj-c')} />
        <SliderField label="Saturation" value={Math.round(adjust.saturation * 100)} min={0} max={250} unit="%" onChange={(v) => setAdjust({ saturation: v / 100 }, 'adj-s')} />
        <SliderField label="Teinte" value={adjust.hue} min={-180} max={180} unit="°" onChange={(v) => setAdjust({ hue: v }, 'adj-h')} />
        <SliderField label="Gamma" hint="(rendu)" value={Math.round(adjust.gamma * 100)} min={50} max={200} unit="%" onChange={(v) => setAdjust({ gamma: v / 100 }, 'adj-g')} />
        <div className="grid grid-cols-2 gap-3">
          <SliderField label="Flou" value={adjust.blur} min={0} max={20} step={0.5} onChange={(v) => setAdjust({ blur: v }, 'adj-bl')} />
          <SliderField label="Vignette" value={Math.round(adjust.vignette * 100)} min={0} max={100} step={5} unit="%" onChange={(v) => setAdjust({ vignette: v / 100 }, 'adj-v')} />
          <SliderField label="Netteté" hint="(rendu)" value={Math.round(adjust.sharpen * 100)} min={0} max={200} step={10} unit="%" onChange={(v) => setAdjust({ sharpen: v / 100 }, 'adj-sh')} />
          <SliderField label="Grain" hint="(rendu)" value={adjust.grain} min={0} max={50} onChange={(v) => setAdjust({ grain: v }, 'adj-gr')} />
        </div>
        <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => onApplyAll({ adjust: { ...adjust } })}>Appliquer ces réglages à tous</button>
      </InspectorSection>

      {/* ---------------------------------------------------------- Cadrage */}
      <InspectorSection id="framing" title="Cadrage" icon={Crop} defaultOpen={false} dirty={isDirty(item, defaults.framing)} onReset={() => onChange(defaults.framing)}>
        <Segmented
          label="Cadrage"
          value={item.fit || 'inherit'}
          onChange={(v) => onChange({ fit: v })}
          options={[
            { value: 'inherit', label: 'Projet', title: 'Comme le réglage du projet' },
            { value: 'blur', label: 'Flou', title: 'Fond flou derrière l’image' },
            { value: 'bars', label: 'Bandes', title: 'Bandes de couleur' },
            { value: 'crop', label: 'Remplir', title: 'Recadre pour remplir le format' },
          ]}
        />
        <div className="flex flex-wrap items-center gap-1">
          <span className="mr-1 text-xs text-zinc-600">Rotation</span>
          <button type="button" className="icon-button !h-7 !w-7" onClick={() => onChange({ rotate: ((Number(item.rotate) || 0) + 270) % 360 })} title="Tourner à gauche" aria-label="Tourner à gauche"><RotateCcw size={13} /></button>
          <button type="button" className="icon-button !h-7 !w-7" onClick={() => onChange({ rotate: ((Number(item.rotate) || 0) + 90) % 360 })} title="Tourner à droite" aria-label="Tourner à droite"><RotateCw size={13} /></button>
          <span className="w-9 text-[11px] tabular-nums text-zinc-500">{Number(item.rotate) || 0}°</span>
          <button type="button" className={cn('icon-button !h-7 !w-7', item.flip_h && '!bg-zinc-900 !text-white')} onClick={() => onChange({ flip_h: !item.flip_h })} title="Miroir horizontal" aria-label="Miroir horizontal"><FlipHorizontal2 size={13} /></button>
          <button type="button" className={cn('icon-button !h-7 !w-7', item.flip_v && '!bg-zinc-900 !text-white')} onClick={() => onChange({ flip_v: !item.flip_v })} title="Miroir vertical" aria-label="Miroir vertical"><FlipVertical2 size={13} /></button>
        </div>
        <SliderField label="Recadrer (zoom)" value={Math.round((Number(item.crop_zoom) || 1) * 100)} min={100} max={300} step={5} unit="%" onChange={(v) => onChange({ crop_zoom: v / 100 }, 'cropz')} />
        {Number(item.crop_zoom) > 1 && (
          <div className="grid grid-cols-2 gap-3">
            <SliderField label="Cadre X" value={Math.round((item.crop_x ?? 0.5) * 100)} min={0} max={100} unit="%" onChange={(v) => onChange({ crop_x: v / 100 }, 'cropx')} />
            <SliderField label="Cadre Y" value={Math.round((item.crop_y ?? 0.5) * 100)} min={0} max={100} unit="%" onChange={(v) => onChange({ crop_y: v / 100 }, 'cropy')} />
          </div>
        )}
        <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => onApplyAll({ fit: item.fit })}>Appliquer ce cadrage à tous les clips</button>
      </InspectorSection>

      {/* ---------------------------------------------------------- Mouvement */}
      <InspectorSection
        id="motion"
        title="Mouvement & fondus"
        icon={Move}
        badge={kb !== 'none' ? `Ken Burns ${kb === 'in' ? '+' : '−'}${Math.round(kbAmount * 100)} %` : ''}
        defaultOpen={false}
        dirty={isDirty(item, defaults.motion)}
        onReset={() => onChange(defaults.motion)}
      >
        <div>
          <FieldLabel>Ken Burns</FieldLabel>
          <div className="space-y-1">
            <Chip active={kb === 'none'} onClick={() => onChange({ ken_burns: 'none' })}>Aucun</Chip>
            {['in', 'out'].map((dir) => (
              <div key={dir} className="flex flex-wrap items-center gap-1">
                <span className="flex w-[5.5rem] items-center gap-1 text-[11px] text-zinc-500">
                  {dir === 'in' ? <ZoomIn size={12} /> : <ZoomOut size={12} />} {dir === 'in' ? 'Zoom avant' : 'Zoom arrière'}
                </span>
                {KEN_BURNS.filter((p) => p.dir === dir).map((p) => (
                  <Chip key={p.label} active={kb === dir && Math.abs(kbAmount - p.amount) < 1e-3} onClick={() => onChange({ ken_burns: dir, ken_burns_amount: p.amount })}>
                    {p.label}
                  </Chip>
                ))}
              </div>
            ))}
          </div>
        </div>
        {kb !== 'none' && (
          <SliderField label="Intensité" value={Math.round(kbAmount * 100)} min={2} max={50} unit="%" onChange={(v) => onChange({ ken_burns_amount: v / 100 }, 'kb')} />
        )}
        <div className="grid grid-cols-2 gap-3">
          <SliderField label="Fondu noir début" value={Number(item.fade_in) || 0} min={0} max={2} step={0.1} unit="s" onChange={(v) => onChange({ fade_in: v }, 'vfi')} />
          <SliderField label="Fondu noir fin" value={Number(item.fade_out) || 0} min={0} max={2} step={0.1} unit="s" onChange={(v) => onChange({ fade_out: v }, 'vfo')} />
        </div>
        <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => onApplyAll({ fit: item.fit, ken_burns: item.ken_burns, ken_burns_amount: item.ken_burns_amount })}>
          Appliquer cadrage et Ken Burns à tous les clips
        </button>
      </InspectorSection>

      {/* ---------------------------------------------------------- Texte */}
      <InspectorSection
        id="text"
        title="Texte sur ce clip"
        icon={Type}
        enabled={Boolean(text.content)}
        onToggle={(v) => setText({ content: v ? text.content || 'Texte' : '' })}
        defaultOpen={Boolean(text.content)}
        dirty={Boolean(text.content) && textStyleDirty}
        onReset={() => setText(DEFAULT_TEXT_STYLE)}
      >
        <textarea className="input min-h-[56px] text-sm" dir="auto" value={text.content || ''} placeholder="Texte affiché pendant ce clip" onChange={(e) => setText({ content: e.target.value }, 'text')} />
        <Segmented
          label="Position"
          value={text.position || 'bottom'}
          onChange={(v) => setText({ position: v })}
          options={[
            { value: 'top', label: 'Haut' },
            { value: 'center', label: 'Centre' },
            { value: 'bottom', label: 'Bas' },
          ]}
        />
        <SliderField label="Taille" value={Number(text.size) || 72} min={24} max={180} unit="px" onChange={(v) => setText({ size: v }, 'text-size')} />
        <ColorRow label="Texte" value={text.color || '#ffffff'} swatches={TEXT_COLORS} onChange={(v) => setText({ color: v })} />
        <ColorRow label="Fond" value={text.bg_color || '#00000000'} swatches={TEXT_BG} alpha onChange={(v) => setText({ bg_color: v.length === 7 ? `${v}ff` : v })} />
        <Toggle label="Sans fond (contour noir)" checked={String(text.bg_color || '').slice(7) === '00'} onChange={(v) => setText({ bg_color: `${String(text.bg_color || '#000000').slice(0, 7)}${v ? '00' : 'ff'}` })} />
      </InspectorSection>
    </div>
  )
}

const DURATION_PRESETS = [0.3, 0.5, 1]

export function TransitionInspector({ index, items, onChange, onApplyAll, onRandomAll }) {
  const item = items[index]
  const next = items[index + 1]
  const frameA = useFrame(item)
  const frameB = useFrame(next)
  if (!item || !next) return null
  const transition = item.transition || { type: 'cut', duration: 0.5 }
  const isCut = !transition.type || transition.type === 'cut'
  const duration = Number(transition.duration) || 0.5
  // Durée réellement appliquée (bornée par la longueur des deux clips, comme au rendu).
  const effective = isCut ? 0 : layoutTimeline(items).overlaps[index] || 0
  const clamped = !isCut && effective + 1e-3 < Math.min(Math.max(duration, 0.1), 3)

  return (
    <div>
      <div className="sticky top-0 z-20 border-b border-zinc-100 bg-white/95 px-4 py-2.5 backdrop-blur">
        <div className="flex items-center gap-2">
          {[frameA, frameB].map((f, i) => (
            <React.Fragment key={i}>
              {i === 1 && <Diamond size={12} className="shrink-0 text-zinc-400" />}
              <div className={cn('h-12 w-8 shrink-0 overflow-hidden rounded ring-1 ring-zinc-200', THUMB_BG)}>
                {f && <img src={f} alt="" className="h-full w-full object-cover" draggable={false} />}
              </div>
            </React.Fragment>
          ))}
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400">Transition {index + 1} → {index + 2}</div>
            <div className="truncate text-[13px] font-medium text-zinc-900">
              {transitionLabel(transition.type)}
              {!isCut && <span className="ml-1.5 font-mono text-[11px] text-zinc-500">{effective.toFixed(2)} s</span>}
            </div>
            <div className="truncate text-[10.5px] text-zinc-400" dir="auto">{item.name} → {next.name}</div>
          </div>
        </div>
      </div>

      <InspectorSection id="tr-duration" title="Durée" icon={Timer} badge={isCut ? 'coupe franche' : `${duration.toFixed(2)} s`}>
        {isCut ? (
          <p className="text-[11px] text-zinc-400">Choisis un type ci-dessous pour régler la durée.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-1">
              {DURATION_PRESETS.map((d) => (
                <Chip key={d} active={Math.abs(duration - d) < 1e-3} onClick={() => onChange({ ...transition, duration: d })}>{String(d).replace('.', ',')} s</Chip>
              ))}
            </div>
            <SliderField label="Durée" value={duration} min={0.1} max={2} step={0.05} unit="s" inputMax={3} onChange={(v) => onChange({ ...transition, duration: v }, 'tdur')} />
            {clamped && <p className="text-[11px] text-amber-700">Limitée à {effective.toFixed(2)} s par la longueur des clips.</p>}
          </>
        )}
        <p className="text-[10.5px] text-zinc-400">La transition chevauche les deux clips : le montage raccourcit d’autant.</p>
      </InspectorSection>

      <InspectorSection id="tr-type" title="Type" icon={Diamond} badge={transitionLabel(transition.type)}>
        <TransitionPicker value={transition.type || 'cut'} frames={[frameA, frameB]} onPick={(type) => onChange({ ...transition, type })} />
        <p className="text-[10.5px] text-zinc-400">Survole une vignette pour voir la transition.</p>
        <div className="flex flex-wrap gap-1">
          <button type="button" className="action-button-secondary btn-sm !px-2 !py-1" onClick={() => onApplyAll(transition)}>Appliquer à toutes</button>
          <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={onRandomAll} title="Une transition différente entre chaque clip">
            <Shuffle size={13} /> Aléatoire partout
          </button>
          <button type="button" className="action-button-ghost btn-sm !px-2 !py-1" onClick={() => onApplyAll({ type: 'cut', duration: 0.5 })}>
            <Sparkles size={13} /> Tout en coupe
          </button>
        </div>
      </InspectorSection>
    </div>
  )
}
