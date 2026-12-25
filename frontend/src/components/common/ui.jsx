import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { CheckCircle2, AlertTriangle, Info, X, Loader2 } from 'lucide-react'
import { cn } from '../../lib/utils'

/* ------------------------------------------------------------------ Toasts */

const ToastContext = createContext({ notify: () => {} })

const TOAST_ICONS = {
  success: <CheckCircle2 size={16} className="text-emerald-600" />,
  error: <AlertTriangle size={16} className="text-rose-600" />,
  info: <Info size={16} className="text-zinc-500" />,
}

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const counter = useRef(0)

  const dismiss = useCallback((id) => setToasts((list) => list.filter((t) => t.id !== id)), [])

  const notify = useCallback(
    (message, type = 'info', { duration } = {}) => {
      if (!message) return
      counter.current += 1
      const id = counter.current
      setToasts((list) => [...list.slice(-3), { id, message, type }])
      const timeout = duration ?? (type === 'error' ? 8000 : 4000)
      window.setTimeout(() => dismiss(id), timeout)
    },
    [dismiss]
  )

  const value = useMemo(() => ({ notify }), [notify])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed left-1/2 top-3 z-[60] flex w-[min(420px,calc(100vw-2rem))] -translate-x-1/2 flex-col gap-2" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.type === 'error' ? 'alert' : 'status'}
            className="pointer-events-auto flex items-start gap-2.5 rounded-xl border border-zinc-200 bg-white px-3.5 py-3 text-sm text-zinc-800 shadow-pop"
          >
            <span className="mt-0.5 shrink-0">{TOAST_ICONS[toast.type] || TOAST_ICONS.info}</span>
            <span className="flex-1 leading-snug">{toast.message}</span>
            <button className="shrink-0 text-zinc-400 hover:text-zinc-700" onClick={() => dismiss(toast.id)} aria-label="Fermer">
              <X size={14} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)

/* ------------------------------------------------------------------ Petits composants */

export function Spinner({ size = 16, className }) {
  return <Loader2 size={size} className={cn('animate-spin text-zinc-400', className)} />
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="empty-state">
      {Icon && (
        <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-lg bg-zinc-100">
          <Icon size={18} className="text-zinc-500" />
        </div>
      )}
      <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
      {children && <p className="mt-1 max-w-sm text-sm text-zinc-500">{children}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry }) {
  const offline = !error?.response
  return (
    <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" />
      <div className="flex-1">
        <div className="font-medium">{offline ? 'Serveur injoignable' : 'Erreur de chargement'}</div>
        <div className="mt-0.5 text-rose-700">
          {offline ? 'Vérifie que le backend Django tourne (start.bat).' : error?.response?.data?.error || error?.message}
        </div>
      </div>
      {onRetry && (
        <button className="action-button-secondary btn-sm" onClick={onRetry}>
          Réessayer
        </button>
      )}
    </div>
  )
}

export function PageHeader({ title, subtitle, children, eyebrow }) {
  return (
    <div className="page-header">
      <div className="min-w-0 sm:flex-1 sm:basis-72">
        {eyebrow}
        <h1 className="page-title truncate">{title}</h1>
        {subtitle && <p className="page-subtitle">{subtitle}</p>}
      </div>
      {children && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{children}</div>}
    </div>
  )
}

export function Modal({ title, onClose, children, footer, width = 'max-w-md', busy = false }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape' && !busy) onClose?.()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, busy])

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4 backdrop-blur-[2px]"
      onMouseDown={() => !busy && onClose?.()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cn('w-full overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-pop', width)}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-zinc-100 px-5 py-3.5">
          <h3 className="text-sm font-semibold text-zinc-900">{title}</h3>
          <button className="icon-button -mr-2" onClick={onClose} disabled={busy} aria-label="Fermer">
            <X size={16} />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-zinc-100 bg-zinc-50/60 px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export function ProgressBar({ value, className }) {
  return (
    <div className={cn('h-1.5 overflow-hidden rounded-full bg-zinc-100', className)}>
      <div className="h-full rounded-full bg-zinc-900 transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, value || 0))}%` }} />
    </div>
  )
}

/* ------------------------------------------------------------------ Formatage */

export const formatDuration = (seconds) => {
  if (seconds == null || Number.isNaN(Number(seconds))) return '—'
  const total = Math.round(Number(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`
}

export const formatDate = (value) =>
  value
    ? new Date(value).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : ''

export const RUNNING_STATUSES = ['processing', 'downloading', 'pending']
export const isRunning = (status) => RUNNING_STATUSES.includes(status)
