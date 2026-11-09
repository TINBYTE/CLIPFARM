import React, { useEffect, useMemo, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { AlertCircle, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronUp, Copy, RefreshCcw } from 'lucide-react'
import { cn } from '../lib/utils'
import client from '../api/client'
import LivePreview from '../components/LivePreview'

const defaultSettings = {
  captions_enabled: true,
  captions_style: 'bold_bottom',
  captions_font_size: 48,
  captions_color: '#ffffff',
  captions_bg_color: '#000000',
  captions_position_v: 80,
  title_enabled: true,
  title_text: '',
  title_font_size: 32,
  title_position_y: 50,
  title_color: '#ffffff',
  title_bg_color: '#000000cc',
  logo_enabled: false,
  logo_position: 'top_right',
  logo_opacity: 1,
  music_enabled: false,
  music_volume: 0.7,
  speed_enabled: false,
  speed_factor: 1.0,
  mirror_enabled: false,
  mirror_direction: 'horizontal',
}

export default function BatchClipEditor() {
  const { videoId } = useParams()
  const [clips, setClips] = useState([])
  const [video, setVideo] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [isSaving, setIsSaving] = useState(false)
  const [saveStatus, setSaveStatus] = useState('idle')
  const [applyTasks, setApplyTasks] = useState([])
  const [applyProgress, setApplyProgress] = useState(0)
  const [selectedClips, setSelectedClips] = useState(new Set())
  const [activePreviewClipId, setActivePreviewClipId] = useState(null)
  const [applyMode, setApplyMode] = useState('all')
  const [settings, setSettings] = useState(defaultSettings)
  const [collapsedSections, setCollapsedSections] = useState(new Set())

  useEffect(() => {
    const load = async () => {
      try {
        const [videoRes, clipsRes] = await Promise.all([
          client.get(`/videos/${videoId}/`),
          client.get(`/videos/${videoId}/clips/`),
        ])

        const videoData = videoRes.data
        const clipsData = clipsRes.data
        const clipsList = clipsData.results || clipsData || []

        setVideo(videoData)
        setClips(clipsList)
        const initialSelected = new Set(clipsList.map((clip) => clip.id))
        setSelectedClips(initialSelected)
        setActivePreviewClipId(clipsList[0]?.id ?? null)
        setSettings((current) => ({ ...current, title_text: videoData?.title || current.title_text }))
      } catch (err) {
        setError(err.response?.data?.detail || err.message || 'Impossible de charger les clips')
      } finally {
        setLoading(false)
      }
    }

    if (videoId) {
      load()
    }
  }, [videoId])

  useEffect(() => {
    if (video?.title && !settings.title_text) {
      setSettings((current) => ({ ...current, title_text: video.title }))
    }
  }, [video, settings.title_text])

  const previewClip = useMemo(() => {
    if (activePreviewClipId) {
      const activeClip = clips.find((clip) => clip.id === activePreviewClipId)
      if (activeClip) {
        return activeClip
      }
    }

    if (applyMode === 'selected') {
      const selectedId = Array.from(selectedClips)[0]
      return clips.find((clip) => clip.id === selectedId) || clips[0] || null
    }

    return clips[0] || null
  }, [clips, selectedClips, applyMode, activePreviewClipId])

  const updateSettings = (updates) => {
    setSettings((current) => ({ ...current, ...updates }))
  }

  const toggleSection = (sectionId) => {
    setCollapsedSections((current) => {
      const next = new Set(current)
      if (next.has(sectionId)) {
        next.delete(sectionId)
      } else {
        next.add(sectionId)
      }
      return next
    })
  }

  const toggleClipSelection = (clipId) => {
    setSelectedClips((current) => {
      const next = new Set(current)
      if (next.has(clipId)) {
        next.delete(clipId)
        if (activePreviewClipId === clipId) {
          const nextPreview = next.values().next().value ?? null
          setActivePreviewClipId(nextPreview)
        }
      } else {
        next.add(clipId)
        setActivePreviewClipId(clipId)
      }
      return next
    })
  }

  const applySettings = async () => {
    setIsSaving(true)
    setSaveStatus('saving')

    try {
      const payload = applyMode === 'all' ? { all: true, settings, create_new: true } : { clip_ids: Array.from(selectedClips), settings, create_new: true }
      const res = await client.patch(`/videos/${videoId}/clips/batch-edit/`, payload)
      setSaveStatus('success')
      // tasks contains mapping original->target and task ids
      const tasks = res.data.tasks || []
      setApplyTasks(tasks)
      setApplyProgress(0)

      // start polling clips until tasks are finished
      if (tasks.length > 0) {
        const targetIds = tasks.map((t) => t.target_clip)
        const intervalId = setInterval(async () => {
          try {
            const clipsRes = await client.get(`/videos/${videoId}/clips/`)
            const list = clipsRes.data.results || clipsRes.data || []
            setClips(list)
            const renderedCount = list.filter((c) => targetIds.includes(c.id) && (c.status === 'rendered' || c.status === 'done')).length
            const progress = Math.round((renderedCount / targetIds.length) * 100)
            setApplyProgress(progress)
            if (renderedCount >= targetIds.length) {
              clearInterval(intervalId)
              setTimeout(() => setSaveStatus('idle'), 1500)
              setApplyTasks([])
              setApplyProgress(100)
            }
          } catch (err) {
            console.error('Polling error', err)
          }
        }, 1500)
      } else {
        window.setTimeout(() => setSaveStatus('idle'), 2500)
      }
    } catch (err) {
      setError(err.response?.data?.detail || err.message || "Erreur lors de l'application des paramètres")
      setSaveStatus('idle')
    } finally {
      setIsSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-[60vh] flex-col items-center justify-center gap-4">
        <RefreshCcw className="h-12 w-12 animate-spin text-indigo-600" />
        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">Chargement des clips...</p>
      </div>
    )
  }

  if (error) {
    return (
      <div className="flex h-[60vh] items-center justify-center">
        <div className="flex max-w-md flex-col items-center gap-4 border-2 border-rose-200 bg-rose-50 p-8 text-center">
          <AlertCircle className="h-12 w-12 text-rose-500" />
          <h2 className="text-xl font-black uppercase text-rose-950">Erreur Critique</h2>
          <p className="text-sm font-medium text-rose-900">{error}</p>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-6 pb-20">
      <div className="hero-panel">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
          <div className="flex items-start gap-4">
            <Link to={`/videos/${videoId}`} className="mb-3 inline-flex items-center gap-1 text-sm font-semibold text-slate-500 transition hover:text-slate-800">
              <ChevronLeft size={16} />
              Retour
            </Link>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">Édition</p>
              <h1 className="mt-1 text-2xl font-bold leading-tight text-slate-900">Édition en masse</h1>
              <p className="mt-1 text-xs text-slate-500">{clips.length} clips • {video?.title}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {saveStatus === 'success' && (
              <div className="flex items-center gap-2 text-emerald-600">
                <CheckCircle2 className="h-5 w-5" />
                <span className="text-[10px] font-black uppercase tracking-widest">Appliqué avec succès</span>
              </div>
            )}
            <div className="flex items-center gap-3">
              {applyTasks.length > 0 && (
                <div className="w-40">
                  <div className="h-2 w-full overflow-hidden rounded bg-slate-100">
                    <div className="h-2 bg-indigo-600" style={{ width: `${applyProgress}%` }} />
                  </div>
                  <div className="mt-1 text-[10px] text-slate-500">Progress: {applyProgress}%</div>
                </div>
              )}
              <button onClick={applySettings} disabled={isSaving} className="action-button-primary">
                <Copy className="h-4 w-4" />
                Appliquer aux {applyMode === 'all' ? clips.length : selectedClips.size} clip{applyMode === 'all' || selectedClips.size !== 1 ? 's' : ''}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
        <div className="space-y-4 lg:col-span-5">
          <div className="panel-surface p-5">
          <section className="border-2 border-slate-200 bg-slate-50 p-6">
            <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Mode d'Application</h3>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <button onClick={() => setApplyMode('all')} className={cn('flex flex-col items-center gap-2 border-2 px-4 py-4 text-[10px] font-black uppercase tracking-widest transition-all', applyMode === 'all' ? 'border-indigo-600 bg-indigo-50 text-indigo-600' : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300')}>
                <Copy className="h-4 w-4" />
                Tous les clips
              </button>
              <button onClick={() => setApplyMode('selected')} className={cn('flex flex-col items-center gap-2 border-2 px-4 py-4 text-[10px] font-black uppercase tracking-widest transition-all', applyMode === 'selected' ? 'border-indigo-600 bg-indigo-50 text-indigo-600' : 'border-slate-200 bg-white text-slate-400 hover:border-slate-300')}>
                <Check className="h-4 w-4" />
                Sélection
              </button>
            </div>
          </section>

          <section className="border-2 border-slate-200 bg-white">
            <button onClick={() => toggleSection('captions')} className="flex w-full items-center justify-between p-6">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Captions</h3>
              {collapsedSections.has('captions') ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronUp className="h-4 w-4 text-indigo-600" />}
            </button>
            {!collapsedSections.has('captions') && (
              <div className="px-6 pb-6 space-y-6">
                <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={settings.captions_enabled} onChange={(e) => updateSettings({ captions_enabled: e.target.checked })} className="h-4 w-4" /><span className="text-[9px] font-black uppercase tracking-widest text-slate-600">Activer</span></label>
                <div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Style</label><select value={settings.captions_style} onChange={(e) => updateSettings({ captions_style: e.target.value })} className="w-full border-2 border-indigo-100 bg-indigo-50 p-3 text-[11px] font-black uppercase outline-none focus:border-indigo-600"><option value="bold_bottom">Bold Bottom</option><option value="word_highlight">Word Highlight</option><option value="typewriter">Typewriter</option><option value="karaoke">Karaoke</option><option value="minimal_top">Minimal Top</option></select></div>
                <div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Taille Police</label><input type="range" min="24" max="96" value={settings.captions_font_size} onChange={(e) => updateSettings({ captions_font_size: Number(e.target.value) })} className="w-full" /></div>
                <div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Position verticale</label><input type="range" min="20" max="260" step="5" value={settings.captions_position_v} onChange={(e) => updateSettings({ captions_position_v: Number(e.target.value) })} className="w-full" /><div className="text-right text-[8px] text-slate-400">{settings.captions_position_v}px</div></div>
                <div className="grid grid-cols-2 gap-4"><label className="space-y-2"><span className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Texte</span><input type="color" value={settings.captions_color} onChange={(e) => updateSettings({ captions_color: e.target.value })} className="h-10 w-full cursor-pointer border-2 border-slate-200" /></label><label className="space-y-2"><span className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Fond</span><input type="color" value={settings.captions_bg_color} onChange={(e) => updateSettings({ captions_bg_color: e.target.value })} className="h-10 w-full cursor-pointer border-2 border-slate-200" /></label></div>
              </div>
            )}
          </section>

          <section className="border-2 border-slate-200 bg-white">
            <button onClick={() => toggleSection('title')} className="flex w-full items-center justify-between p-6">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Titre</h3>
              {collapsedSections.has('title') ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronUp className="h-4 w-4 text-indigo-600" />}
            </button>
            {!collapsedSections.has('title') && (
              <div className="px-6 pb-6 space-y-6">
                <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={settings.title_enabled} onChange={(e) => updateSettings({ title_enabled: e.target.checked })} className="h-4 w-4" /><span className="text-[9px] font-black uppercase tracking-widest text-slate-600">Activer</span></label>
                <div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Texte</label><input value={settings.title_text} onChange={(e) => updateSettings({ title_text: e.target.value })} maxLength={80} placeholder="TITRE..." className="w-full border-2 border-indigo-100 bg-indigo-50 p-4 text-[11px] font-black uppercase outline-none focus:border-indigo-600" /></div>
                <div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Taille Police</label><input type="range" min="24" max="96" value={settings.title_font_size} onChange={(e) => updateSettings({ title_font_size: Number(e.target.value) })} className="w-full" /></div>
                <div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Position Verticale</label><input type="range" min="0" max="300" value={settings.title_position_y} onChange={(e) => updateSettings({ title_position_y: Number(e.target.value) })} className="w-full" /></div>
              </div>
            )}
          </section>

          <section className="border-2 border-slate-200 bg-white">
            <button onClick={() => toggleSection('logo')} className="flex w-full items-center justify-between p-6">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Logo</h3>
              {collapsedSections.has('logo') ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronUp className="h-4 w-4 text-indigo-600" />}
            </button>
            {!collapsedSections.has('logo') && (
              <div className="px-6 pb-6 space-y-6">
                <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={settings.logo_enabled} onChange={(e) => updateSettings({ logo_enabled: e.target.checked })} className="h-4 w-4" /><span className="text-[9px] font-black uppercase tracking-widest text-slate-600">Activer</span></label>
                {settings.logo_enabled && (<><div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Position</label><select value={settings.logo_position} onChange={(e) => updateSettings({ logo_position: e.target.value })} className="w-full border-2 border-indigo-100 bg-indigo-50 p-2 text-[10px] font-black uppercase outline-none focus:border-indigo-600"><option value="top_left">Top Left</option><option value="top_right">Top Right</option><option value="bottom_left">Bottom Left</option><option value="bottom_right">Bottom Right</option></select></div><div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Opacité</label><input type="range" min="0" max="1" step="0.1" value={settings.logo_opacity} onChange={(e) => updateSettings({ logo_opacity: Number(e.target.value) })} className="w-full" /></div></>)}
              </div>
            )}
          </section>

          <section className="border-2 border-slate-200 bg-white">
            <button onClick={() => toggleSection('music')} className="flex w-full items-center justify-between p-6">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Musique</h3>
              {collapsedSections.has('music') ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronUp className="h-4 w-4 text-indigo-600" />}
            </button>
            {!collapsedSections.has('music') && (
              <div className="px-6 pb-6 space-y-6">
                <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={settings.music_enabled} onChange={(e) => updateSettings({ music_enabled: e.target.checked })} className="h-4 w-4" /><span className="text-[9px] font-black uppercase tracking-widest text-slate-600">Activer</span></label>
                {settings.music_enabled && (<div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Volume</label><input type="range" min="0" max="1" step="0.05" value={settings.music_volume} onChange={(e) => updateSettings({ music_volume: Number(e.target.value) })} className="w-full" /></div>)}
              </div>
            )}
          </section>

          <section className="border-2 border-slate-200 bg-white">
            <button onClick={() => toggleSection('speed')} className="flex w-full items-center justify-between p-6">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Vitesse</h3>
              {collapsedSections.has('speed') ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronUp className="h-4 w-4 text-indigo-600" />}
            </button>
            {!collapsedSections.has('speed') && (
              <div className="px-6 pb-6 space-y-6">
                <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={settings.speed_enabled} onChange={(e) => updateSettings({ speed_enabled: e.target.checked })} className="h-4 w-4" /><span className="text-[9px] font-black uppercase tracking-widest text-slate-600">Activer</span></label>
                <div className="space-y-2"><label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Facteur</label><input type="range" min="0.5" max="2.0" step="0.1" value={settings.speed_factor} onChange={(e) => updateSettings({ speed_factor: Number(e.target.value) })} className="w-full" /></div>
              </div>
            )}
          </section>

          <section className="border-2 border-slate-200 bg-white">
            <button onClick={() => toggleSection('mirror')} className="flex w-full items-center justify-between p-6">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Miroir</h3>
              {collapsedSections.has('mirror') ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronUp className="h-4 w-4 text-indigo-600" />}
            </button>
            {!collapsedSections.has('mirror') && (
              <div className="px-6 pb-6 space-y-6">
                <label className="flex cursor-pointer items-center gap-3"><input type="checkbox" checked={settings.mirror_enabled} onChange={(e) => updateSettings({ mirror_enabled: e.target.checked })} className="h-4 w-4" /><span className="text-[9px] font-black uppercase tracking-widest text-slate-600">Activer</span></label>
                {settings.mirror_enabled && (<div className="grid grid-cols-2 gap-3"><button onClick={() => updateSettings({ mirror_direction: 'horizontal' })} className={cn('border-2 px-3 py-3 text-[9px] font-black uppercase transition-all', settings.mirror_direction === 'horizontal' ? 'border-indigo-600 bg-indigo-50 text-indigo-600' : 'border-slate-200 bg-white text-slate-400')}>Horizontal</button><button onClick={() => updateSettings({ mirror_direction: 'vertical' })} className={cn('border-2 px-3 py-3 text-[9px] font-black uppercase transition-all', settings.mirror_direction === 'vertical' ? 'border-indigo-600 bg-indigo-50 text-indigo-600' : 'border-slate-200 bg-white text-slate-400')}>Vertical</button></div>)}
              </div>
            )}
          </section>
          </div>
        </div>

        <div className="space-y-6 lg:col-span-7">
          <div className="flex justify-center">
            <LivePreview clip={previewClip} settings={settings} />
          </div>

          <section className="border-2 border-slate-200 bg-white p-4">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Aperçu des clips</h3>
              <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                {selectedClips.size} sélectionné{selectedClips.size !== 1 ? 's' : ''}
              </span>
            </div>
            <div className="flex gap-3 overflow-x-auto pb-2">
              {(applyMode === 'selected' ? clips.filter((clip) => selectedClips.has(clip.id)) : clips).map((clip) => (
                <button
                  key={clip.id}
                  onClick={() => setActivePreviewClipId(clip.id)}
                  className={cn(
                    'min-w-[140px] rounded border-2 px-3 py-2 text-left transition-all',
                    activePreviewClipId === clip.id
                      ? 'border-indigo-600 bg-indigo-50'
                      : 'border-slate-200 bg-slate-50 hover:border-slate-300'
                  )}
                >
                  <div className="text-[9px] font-black uppercase tracking-widest text-slate-900 line-clamp-2">
                    {clip.ai_title || `Clip ${String(clip.id).slice(0, 8)}`}
                  </div>
                  <div className="mt-1 text-[8px] font-mono text-slate-400">ID: {clip.id}</div>
                </button>
              ))}
            </div>
          </section>

          {applyMode === 'selected' && (
            <section className="border-2 border-slate-200 bg-slate-50 p-6">
              <div className="mb-6 flex items-center justify-between">
                <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Sélection: {selectedClips.size} / {clips.length}</h3>
                <div className="flex gap-2">
                  <button onClick={() => setSelectedClips(new Set(clips.map((clip) => clip.id)))} className="rounded border border-indigo-200 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-indigo-600">Tous</button>
                  <button onClick={() => setSelectedClips(new Set())} className="rounded border border-slate-200 px-3 py-1 text-[9px] font-black uppercase tracking-widest text-slate-400">Aucun</button>
                </div>
              </div>
              <div className="grid max-h-96 grid-cols-2 gap-4 overflow-y-auto sm:grid-cols-3">
                {clips.map((clip) => (
                  <button key={clip.id} onClick={() => toggleClipSelection(clip.id)} className={cn('relative border-2 p-4 text-left transition-all', selectedClips.has(clip.id) ? 'border-indigo-600 bg-indigo-50' : 'border-slate-200 bg-white hover:border-slate-300')}>
                    {selectedClips.has(clip.id) && <Check className="absolute right-2 top-2 h-4 w-4 text-indigo-600" />}
                    <p className="line-clamp-2 text-[9px] font-black uppercase tracking-widest text-slate-900">{clip.ai_title || `Clip ${String(clip.id).slice(0, 8)}`}</p>
                    <p className="font-mono text-[8px] text-slate-400">ID: {clip.id}</p>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="space-y-3 border-2 border-indigo-200 bg-indigo-50 p-8">
            <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Résumé</h3>
            <div className="space-y-3 text-[10px] font-mono text-slate-600">
              <div className="flex justify-between"><span>Mode:</span><span className="font-black text-indigo-600">{applyMode === 'all' ? `Tous (${clips.length})` : `Sélectionnés (${selectedClips.size})`}</span></div>
              <div className="flex justify-between"><span>Vidéo:</span><span className="font-black text-slate-900">{video?.title}</span></div>
              <div className="flex justify-between"><span>Sous-titres:</span><span className={cn('font-black', settings.captions_enabled ? 'text-emerald-600' : 'text-slate-400')}>{settings.captions_enabled ? '✓' : '✗'}</span></div>
              <div className="flex justify-between"><span>Titre:</span><span className={cn('font-black', settings.title_enabled ? 'text-emerald-600' : 'text-slate-400')}>{settings.title_enabled ? '✓' : '✗'}</span></div>
              <div className="flex justify-between"><span>Vitesse:</span><span className={cn('font-black', settings.speed_enabled ? 'text-emerald-600' : 'text-slate-400')}>{settings.speed_enabled ? `${settings.speed_factor}x` : '✗'}</span></div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
