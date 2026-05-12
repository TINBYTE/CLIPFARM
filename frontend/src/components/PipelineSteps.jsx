import React from 'react'
import { Check } from 'lucide-react'

const PipelineSteps = ({ steps = [], currentStep = 0 }) => {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {steps.map((step, idx) => {
        const isDone = idx < currentStep
        const isActive = idx === currentStep

        return (
          <div key={step} className="flex items-center gap-2">
            <div
              className={`flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold transition-all duration-300 ${
                isDone
                  ? 'bg-emerald-500 text-white shadow-sm'
                  : isActive
                  ? 'bg-slate-900 text-white shadow-md ring-2 ring-slate-900/20'
                  : 'bg-slate-100 text-slate-400'
              }`}
            >
              {isDone ? <Check size={14} strokeWidth={3} /> : idx + 1}
            </div>
            <div
              className={`text-xs font-semibold transition-colors ${
                isDone || isActive ? 'text-slate-800' : 'text-slate-400'
              }`}
            >
              {step}
            </div>
            {idx < steps.length - 1 && (
              <div
                className={`mx-1 h-px w-6 transition-colors ${
                  isDone ? 'bg-emerald-300' : 'bg-slate-200'
                }`}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}

export default PipelineSteps
