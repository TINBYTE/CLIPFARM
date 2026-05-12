import React from 'react'
import {
  Download,
  Mic2,
  Search,
  Scissors,
  MonitorSmartphone,
  Sparkles,
  Play,
  Loader2,
} from 'lucide-react'

const stepLabels = {
  download: 'Télécharger',
  transcribe: 'Transcrire',
  analyze: 'Analyser',
  cut: 'Découper',
  render: 'Rendre',
  metadata: 'Metadata',
  pipeline: 'Tout lancer',
}

const stepHints = {
  download: 'Récupère la source et les fichiers de base.',
  transcribe: 'Crée les segments depuis les sous-titres ou Whisper.',
  analyze: 'Trouve les meilleurs moments à partir des segments.',
  cut: 'Génère les clips horizontaux à partir des moments.',
  render: 'Transforme les clips en vertical 9:16.',
  metadata: 'Produit le titre, la description et les hashtags.',
  pipeline: 'Enchaîne automatiquement toutes les étapes.',
}

const stepIcons = {
  download: Download,
  transcribe: Mic2,
  analyze: Search,
  cut: Scissors,
  render: MonitorSmartphone,
  metadata: Sparkles,
  pipeline: Play,
}

export default function VideoStepPanel({ steps, busyStep, onRun, disabledAll = false }) {
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
      {steps.map((step) => {
        const Icon = stepIcons[step.key] || Play
        const isBusy = busyStep === step.key
        return (
          <div
            key={step.key}
            className={`panel-surface flex flex-col p-4 transition-all duration-200 ${
              step.ready ? 'border-emerald-200/60' : ''
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-100">
                <Icon size={16} className="text-slate-600" />
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                  step.ready
                    ? 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-500/20'
                    : 'bg-slate-100 text-slate-500 ring-1 ring-slate-500/10'
                }`}
              >
                {step.ready ? 'Prêt' : 'À faire'}
              </span>
            </div>

            <div className="mt-3">
              <div className="text-sm font-bold text-slate-900">
                {stepLabels[step.key] || step.key}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-500">
                {stepHints[step.key] || ''}
              </p>
            </div>

            <div className="mt-auto flex items-center justify-between gap-3 pt-4">
              <div className="text-xs font-medium text-slate-400 truncate">{step.summary}</div>
              <button
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-all ${
                  isBusy
                    ? 'bg-amber-100 text-amber-700'
                    : step.ready
                    ? 'bg-slate-900 text-white hover:bg-slate-800'
                    : 'bg-indigo-600 text-white hover:bg-indigo-700'
                }`}
                disabled={disabledAll || isBusy}
                onClick={() => onRun(step.key)}
              >
                {isBusy ? (
                  <>
                    <Loader2 size={12} className="animate-spin" />
                    En cours
                  </>
                ) : (
                  <>
                    <Play size={12} fill="currentColor" />
                    Lancer
                  </>
                )}
              </button>
            </div>
          </div>
        )
      })}
    </div>
  )
}
