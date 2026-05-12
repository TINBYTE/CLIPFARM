import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, Link } from 'react-router-dom';
import { 
  ChevronLeft, 
  Save, 
  Copy,
  AlertCircle,
  CheckCircle2,
  RefreshCcw,
  Copy as CopyIcon,
  Trash2,
  Check,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '../lib/utils';
import EditorPanel from '../components/editor/EditorPanel';
import ColorPicker from '../components/editor/ColorPicker';
import RangeSlider from '../components/editor/RangeSlider';
import api from '../api/http';

export default function BatchClipEditor() {
  const { videoId } = useParams<{ videoId: string }>();
  const [clips, setClips] = useState<any[]>([]);
  const [video, setVideo] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'success'>('idle');
  const [selectedClips, setSelectedClips] = useState<Set<string>>(new Set());
  const [settings, setSettings] = useState<any>(null);
  const [applyMode, setApplyMode] = useState<'all' | 'selected'>('all');

  // Fetch video and clips
  useEffect(() => {
    const fetchData = async () => {
      try {
        const videoRes = await api.get(`/videos/${videoId}`);
        setVideo(videoRes.data);

        const clipsRes = await api.get(`/videos/${videoId}/clips`);
        setClips(clipsRes.data.results || clipsRes.data);
        
        // Initialize all clips as selected
        setSelectedClips(new Set(clipsRes.data.results?.map((c: any) => c.id) || clipsRes.data.map((c: any) => c.id)));
        
        setLoading(false);
      } catch (err: any) {
        console.error("Failed to fetch data", err);
        setError(err.message || "Impossible de charger les clips");
        setLoading(false);
      }
    };
    fetchData();
  }, [videoId]);

  // Initialize default settings
  useEffect(() => {
    if (!settings && clips.length > 0) {
      setSettings({
        captions_enabled: true,
        captions_style: 'bold_bottom',
        captions_font_size: 48,
        captions_color: '#ffffff',
        captions_bg_color: '#000000',
        title_enabled: true,
        title_text: video?.title || '',
        title_font_size: 32,
        title_position_y: 50,
        title_color: '#ffffff',
        title_bg_color: '#000000cc',
        logo_enabled: false,
        logo_position: 'top_right',
        logo_size: 80,
        logo_opacity: 1,
        music_enabled: false,
        music_volume: 0.7,
        music_fade_in: 0.5,
        music_fade_out: 0.5,
        speed_enabled: false,
        speed_factor: 1.0,
        mirror_enabled: false,
        mirror_direction: 'horizontal',
      });
    }
  }, [clips, video]);

  const updateSettings = (updates: any) => {
    setSettings({ ...settings, ...updates });
  };

  const toggleClipSelection = (clipId: string) => {
    const newSelected = new Set(selectedClips);
    if (newSelected.has(clipId)) {
      newSelected.delete(clipId);
    } else {
      newSelected.add(clipId);
    }
    setSelectedClips(newSelected);
  };

  const selectAllClips = () => {
    setSelectedClips(new Set(clips.map(c => c.id)));
  };

  const deselectAllClips = () => {
    setSelectedClips(new Set());
  };

  const applySettings = async () => {
    setSaveStatus('saving');
    setIsSaving(true);

    try {
      const targetClips = applyMode === 'all' 
        ? clips.map(c => c.id)
        : Array.from(selectedClips);

      // Apply settings to each selected clip
      await Promise.all(
        targetClips.map(clipId =>
          api.patch(`/clips/${clipId}/edit`, { settings })
        )
      );

      setSaveStatus('success');
      setTimeout(() => setSaveStatus('idle'), 3000);
      setIsSaving(false);
    } catch (err: any) {
      console.error("Failed to apply settings", err);
      setError(err.message || "Erreur lors de l'application des paramètres");
      setSaveStatus('idle');
      setIsSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="h-[60vh] flex flex-col items-center justify-center gap-4">
        <RefreshCcw className="w-12 h-12 text-indigo-600 animate-spin" />
        <p className="text-slate-400 font-black uppercase text-[10px] tracking-widest">Chargement des clips...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="h-[60vh] flex flex-col items-center justify-center gap-6">
        <div className="bg-rose-50 border-2 border-rose-200 p-8 flex flex-col items-center gap-4 max-w-md text-center">
          <AlertCircle className="w-12 h-12 text-rose-500" />
          <h2 className="text-xl font-black uppercase text-rose-950">Erreur Critique</h2>
          <p className="text-sm font-medium text-rose-900">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-20">
      {/* Header */}
      <header className="flex items-center justify-between">
        <div className="flex items-center gap-6">
          <Link to={`/videos/${videoId}`} className="bg-white border-2 border-slate-200 p-3 hover:border-indigo-600 transition-all shadow-sm">
            <ChevronLeft className="w-6 h-6 text-indigo-950" />
          </Link>
          <div className="space-y-1">
            <div className="flex items-center gap-3">
              <h1 className="text-3xl font-black uppercase tracking-tighter text-indigo-950">Édition en Masse</h1>
              <span className="bg-indigo-600 text-white px-2 py-0.5 font-mono text-[10px] font-black uppercase">Batch v1.0</span>
            </div>
            <p className="text-slate-400 font-mono text-[10px] uppercase font-bold tracking-widest">{clips.length} clips • {video?.title}</p>
          </div>
        </div>
        
        <div className="flex items-center gap-4">
          {isSaving && (
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 animate-pulse">Application en cours...</span>
          )}
          {saveStatus === 'success' && (
            <div className="flex items-center gap-2 text-emerald-600">
              <CheckCircle2 className="w-5 h-5" />
              <span className="text-[10px] font-black uppercase tracking-widest">Appliqué avec succès</span>
            </div>
          )}
          <button 
            onClick={applySettings}
            disabled={isSaving}
            className="bg-indigo-600 disabled:bg-slate-300 text-white px-6 py-3 font-black uppercase text-[10px] tracking-widest hover:bg-indigo-700 transition-all flex items-center gap-2 disabled:opacity-50"
          >
            <Copy className="w-4 h-4" />
            Appliquer aux {applyMode === 'all' ? clips.length : selectedClips.size} clip{applyMode === 'all' || selectedClips.size !== 1 ? 's' : ''}
          </button>
        </div>
      </header>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12">
        {/* Left Col: Config Panels */}
        <div className="lg:col-span-5 space-y-2">
          {/* Apply Mode Selector */}
          <div className="bg-slate-50 border-2 border-slate-200 p-6 space-y-4">
            <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">Mode d'Application</h3>
            <div className="grid grid-cols-2 gap-4">
              <button 
                onClick={() => setApplyMode('all')}
                className={cn(
                  "py-4 border-2 font-black uppercase text-[10px] tracking-widest transition-all",
                  applyMode === 'all' 
                    ? "border-indigo-600 bg-indigo-50 text-indigo-600" 
                    : "border-slate-200 bg-white text-slate-400 hover:border-slate-300"
                )}
              >
                <Copy className="w-4 h-4 mx-auto mb-2" />
                Tous les clips
              </button>
              <button 
                onClick={() => setApplyMode('selected')}
                className={cn(
                  "py-4 border-2 font-black uppercase text-[10px] tracking-widest transition-all",
                  applyMode === 'selected' 
                    ? "border-indigo-600 bg-indigo-50 text-indigo-600" 
                    : "border-slate-200 bg-white text-slate-400 hover:border-slate-300"
                )}
              >
                <Check className="w-4 h-4 mx-auto mb-2" />
                Sélection
              </button>
            </div>
          </div>

          {/* Settings Panels */}
          <EditorPanel 
            title="Captions" 
            isEnabled={settings?.captions_enabled} 
            onToggle={(enabled) => updateSettings({ captions_enabled: enabled })}
          >
            <div className="space-y-6">
              <div className="space-y-2">
                <label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Style Rendering</label>
                <select 
                  value={settings?.captions_style}
                  onChange={(e) => updateSettings({ captions_style: e.target.value })}
                  className="w-full bg-indigo-50 border-2 border-indigo-100 p-4 font-black text-[11px] uppercase focus:border-indigo-600 outline-none appearance-none cursor-pointer"
                >
                  <option value="bold_bottom">Bold Bottom</option>
                  <option value="word_highlight">Word Highlight</option>
                  <option value="typewriter">Typewriter</option>
                  <option value="karaoke">Karaoke</option>
                  <option value="minimal_top">Minimal Top</option>
                </select>
              </div>
              <RangeSlider 
                label="Taille Police" 
                value={settings?.captions_font_size} 
                min={24} max={96} 
                onChange={(val) => updateSettings({ captions_font_size: val })} 
              />
              <div className="grid grid-cols-2 gap-4">
                <ColorPicker 
                  label="Couleur Texte" 
                  value={settings?.captions_color} 
                  onChange={(val) => updateSettings({ captions_color: val })} 
                />
                <ColorPicker 
                  label="Couleur Fond" 
                  value={settings?.captions_bg_color} 
                  onChange={(val) => updateSettings({ captions_bg_color: val })} 
                />
              </div>
            </div>
          </EditorPanel>

          <EditorPanel 
            title="Titre Entête" 
            isEnabled={settings?.title_enabled}
            onToggle={(enabled) => updateSettings({ title_enabled: enabled })}
          >
            <div className="space-y-6">
              <div className="space-y-2">
                <div className="flex justify-between">
                  <label className="text-[9px] font-black uppercase tracking-widest text-indigo-400">Texte du Titre</label>
                  <span className="text-[8px] font-mono text-slate-300">{(settings?.title_text || '').length}/80</span>
                </div>
                <input 
                  type="text"
                  maxLength={80}
                  value={settings?.title_text}
                  onChange={(e) => updateSettings({ title_text: e.target.value })}
                  className="w-full bg-indigo-50 border-2 border-indigo-100 p-4 font-black text-[11px] uppercase focus:border-indigo-600 outline-none transition-all placeholder:text-slate-300"
                  placeholder="TITRE DU CLIP..."
                />
              </div>
              <RangeSlider 
                label="Position Verticale" 
                value={settings?.title_position_y} 
                min={0} max={300} unit="px"
                onChange={(val) => updateSettings({ title_position_y: val })} 
              />
              <RangeSlider 
                label="Taille Police" 
                value={settings?.title_font_size} 
                min={24} max={96} 
                onChange={(val) => updateSettings({ title_font_size: val })} 
              />
              <div className="grid grid-cols-2 gap-4">
                <ColorPicker label="Texte" value={settings?.title_color} onChange={(val) => updateSettings({ title_color: val })} />
                <ColorPicker label="Fond" value={settings?.title_bg_color} onChange={(val) => updateSettings({ title_bg_color: val })} />
              </div>
            </div>
          </EditorPanel>

          <EditorPanel 
            title="Vitesse" 
            isEnabled={settings?.speed_enabled}
            onToggle={(enabled) => updateSettings({ speed_enabled: enabled })}
          >
            <div className="space-y-6">
              <RangeSlider 
                label="Facteur Vitesse" 
                value={settings?.speed_factor} 
                min={0.5} max={2.0} step={0.1} unit="x"
                onChange={(val) => updateSettings({ speed_factor: val })} 
              />
              <div className="flex justify-between px-2">
                <span className="text-[8px] font-black uppercase text-slate-300">Lent (0.5x)</span>
                <span className="text-[8px] font-black uppercase text-indigo-600">Normal (1.0x)</span>
                <span className="text-[8px] font-black uppercase text-slate-300">Rapide (2.0x)</span>
              </div>
            </div>
          </EditorPanel>
        </div>

        {/* Right Col: Clip Selection */}
        <div className="lg:col-span-7 space-y-6">
          {applyMode === 'selected' && (
            <div className="bg-slate-50 border-2 border-slate-200 p-6">
              <div className="flex items-center justify-between mb-6">
                <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">
                  Sélection: {selectedClips.size} / {clips.length}
                </h3>
                <div className="flex gap-2">
                  <button 
                    onClick={selectAllClips}
                    className="text-[9px] font-black uppercase tracking-widest text-indigo-600 hover:text-indigo-700 px-3 py-1 border border-indigo-200 rounded"
                  >
                    Tous
                  </button>
                  <button 
                    onClick={deselectAllClips}
                    className="text-[9px] font-black uppercase tracking-widest text-slate-400 hover:text-slate-500 px-3 py-1 border border-slate-200 rounded"
                  >
                    Aucun
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 max-h-96 overflow-y-auto">
                {clips.map(clip => (
                  <button
                    key={clip.id}
                    onClick={() => toggleClipSelection(clip.id)}
                    className={cn(
                      "relative p-4 border-2 transition-all text-left",
                      selectedClips.has(clip.id)
                        ? "bg-indigo-50 border-indigo-600"
                        : "bg-white border-slate-200 hover:border-slate-300"
                    )}
                  >
                    {selectedClips.has(clip.id) && (
                      <Check className="absolute top-2 right-2 w-4 h-4 text-indigo-600" />
                    )}
                    <div className="space-y-1">
                      <p className="text-[9px] font-black uppercase tracking-widest text-slate-900 line-clamp-2">
                        {clip.title || `Clip ${clip.id.slice(0, 8)}`}
                      </p>
                      <p className="text-[8px] font-mono text-slate-400">
                        {clip.start_time?.toFixed(1) || '0'}s - {clip.end_time?.toFixed(1) || '0'}s
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Preview Info */}
          <div className="bg-indigo-50 border-2 border-indigo-200 p-8 rounded-lg space-y-4">
            <h3 className="text-[11px] font-black uppercase tracking-widest text-indigo-600">À propos</h3>
            <div className="space-y-3 text-[10px] font-mono text-slate-600">
              <div className="flex justify-between">
                <span>Mode:</span>
                <span className="font-black text-indigo-600">
                  {applyMode === 'all' ? `Tous (${clips.length})` : `Sélectionnés (${selectedClips.size})`}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Vidéo:</span>
                <span className="font-black text-slate-900">{video?.title}</span>
              </div>
              <div className="flex justify-between">
                <span>Sous-titres:</span>
                <span className={cn(
                  "font-black",
                  settings?.captions_enabled ? "text-emerald-600" : "text-slate-400"
                )}>
                  {settings?.captions_enabled ? 'Activés' : 'Désactivés'}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Titre:</span>
                <span className={cn(
                  "font-black",
                  settings?.title_enabled ? "text-emerald-600" : "text-slate-400"
                )}>
                  {settings?.title_enabled ? 'Activé' : 'Désactivé'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
