import React, { useRef, useState } from 'react'
import { Upload, FileAudio, Loader2, CheckCircle2, AlertTriangle } from 'lucide-react'
import { importTranscript, transcriptionAudioUrl } from '../../api/videos'

const ACCEPT = '.srt,.vtt,.txt,.json,text/plain,application/json'
const SOURCE_LABELS = { import: 'importée', youtube: 'sous-titres YouTube', 'youtube-vtt': 'sous-titres YouTube', whisper: 'Whisper local' }

/**
 * Choix du mode de transcription :
 * - « youtube » : transcription automatique de YouTube dans la langue parlée (piste « -orig ») ;
 * - « local » : Whisper sur cette machine ;
 * - « import » : transcription faite sur un site externe, fichier joint ou texte collé.
 */
export default function TranscriptionPanel({
  videoId,
  mode,
  onModeChange,
  modelSize,
  onModelSizeChange,
  hasSource,
  segmentsCount,
  transcriptSource,
  disabled,
  onImported,
}) {
  const fileInput = useRef(null)
  const [file, setFile] = useState(null)
  const [pasted, setPasted] = useState('')
  const [language, setLanguage] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')

  const canImport = !busy && !disabled && (file || pasted.trim())

  const handleImport = async () => {
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const data = await importTranscript(videoId, { file, content: file ? null : pasted, language })
      setResult(data)
      setFile(null)
      setPasted('')
      if (fileInput.current) fileInput.current.value = ''
      onImported?.(data)
    } catch (err) {
      setError(err.response?.data?.error || 'Import impossible. Vérifie le format du fichier.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div id="transcription-panel" className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="segmented" role="group" aria-label="Mode de transcription">
          <button type="button" aria-pressed={mode === 'youtube'} onClick={() => onModeChange('youtube')}>
            Sous-titres YouTube
          </button>
          <button type="button" aria-pressed={mode === 'local'} onClick={() => onModeChange('local')}>
            Sur ma machine
          </button>
          <button type="button" aria-pressed={mode === 'import'} onClick={() => onModeChange('import')}>
            Site externe (plus rapide)
          </button>
        </div>
        {segmentsCount > 0 && transcriptSource && <span className="text-[11px] text-zinc-400">Actuelle : {SOURCE_LABELS[transcriptSource] || transcriptSource}</span>}
      </div>

      {mode === 'youtube' && (
        <p className="text-xs text-zinc-500">
          Instantané : reprend la transcription automatique de YouTube dans la langue de la vidéo (piste « originale »,
          jamais une traduction), découpée en lignes courtes. Si la vidéo n’en a pas, Whisper darija prend le relais.
        </p>
      )}

      {mode === 'local' && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-500">
          <label className="flex items-center gap-2">
            Modèle Whisper
            <select className="input !w-auto !py-1 text-xs" value={modelSize} onChange={(e) => onModelSizeChange(e.target.value)}>
              <option value="darija">darija — recommandé (arabe marocain + français)</option>
              <option value="small">small — générique, plus rapide</option>
              <option value="base">base</option>
              <option value="tiny">tiny — test rapide</option>
            </select>
          </label>
          <span>
            {modelSize === 'darija'
              ? 'Whisper fine-tuné sur la darija : compte un peu moins que la durée de la vidéo.'
              : 'Modèle générique : peu fiable en darija.'}
          </span>
        </div>
      )}

      {mode === 'import' && (
        <div className="space-y-3 rounded-lg border border-zinc-200 bg-zinc-50/60 p-3.5">
          <ol className="list-decimal space-y-1 pl-4 text-xs text-zinc-600">
            <li>
              Récupère l’audio{' '}
              {hasSource ? (
                <a className="ml-1 inline-flex items-center gap-1 font-medium text-zinc-900 underline-offset-2 hover:underline" href={transcriptionAudioUrl(videoId)}>
                  <FileAudio size={12} /> MP3 léger
                </a>
              ) : (
                <span className="text-amber-700">(télécharge d’abord la vidéo)</span>
              )}
            </li>
            <li>
              Transcris-le sur le site de ton choix, exporte en <strong>SRT</strong> ou <strong>VTT</strong> de préférence.
            </li>
            <li>Joins le fichier ou colle son contenu.</li>
          </ol>

          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <label className="field-group">
              <span>Fichier SRT, VTT, TXT ou JSON</span>
              <input ref={fileInput} type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] || null)} disabled={busy || disabled} />
            </label>
            <label className="field-group">
              <span>Langue</span>
              <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="">auto</option>
                <option value="fr">fr</option>
                <option value="en">en</option>
                <option value="ar">ar</option>
              </select>
            </label>
          </div>

          <label className="field-group">
            <span>…ou colle le texte</span>
            <textarea
              rows={4}
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              disabled={busy || disabled || Boolean(file)}
              placeholder={'00:00:01,000 --> 00:00:04,000\nPremière phrase…'}
              className="font-mono text-xs"
              dir="auto"
            />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button className="action-button-primary btn-sm" onClick={handleImport} disabled={!canImport}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Upload size={13} />}
              Importer
            </button>
            {segmentsCount > 0 && <span className="text-[11px] text-zinc-400">Remplace la transcription et les moments actuels.</span>}
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {error}
            </div>
          )}
          {result && (
            <div className="space-y-1 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              <div className="flex items-center gap-1.5 font-medium">
                <CheckCircle2 size={14} /> {result.segments} segments importés ({result.format}). Lance maintenant l’analyse ou « Tout lancer ».
              </div>
              {result.warning && <div className="text-amber-700">{result.warning}</div>}
              {result.preview?.length > 0 && (
                <div className="truncate text-emerald-700" dir="auto">
                  « {result.preview.join(' · ')} »
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
