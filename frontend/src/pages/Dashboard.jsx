import React, { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, Film, Link2, Loader2 } from 'lucide-react'
import client from '../api/client'
import { createVideo, fetchVideos } from '../api/videos'
import StatusBadge from '../components/common/StatusBadge'
import VideoThumb from '../components/videos/VideoThumb'
import AlreadyDownloadedModal, { alreadyDownloadedInfo } from '../components/videos/AlreadyDownloadedModal'
import { EmptyState, ErrorState, PageHeader, formatDate, isRunning, useToast } from '../components/common/ui'

const STATS = [
  { key: 'total_videos', label: 'Vidéos' },
  { key: 'total_clips', label: 'Clips' },
  { key: 'clips_ready', label: 'Clips prêts' },
  { key: 'videos_processing', label: 'En cours' },
]

/** Coller une URL puis Entrée : la vidéo est créée et on ouvre sa page (A3-38, version simple). */
function QuickAdd() {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState(false)
  const [duplicate, setDuplicate] = useState(null) // lien déjà dans l'historique des téléchargements
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { notify } = useToast()

  const submit = async (e, force = false) => {
    e?.preventDefault()
    if (!url.trim() || (busy && !force)) return
    setBusy(true)
    try {
      const video = await createVideo(url.trim(), false, null, force)
      setDuplicate(null)
      queryClient.invalidateQueries({ queryKey: ['videos'] })
      navigate(`/videos/${video.id}`)
    } catch (err) {
      const info = alreadyDownloadedInfo(err)
      if (info && !force) {
        setDuplicate(info)
        setBusy(false)
        return
      }
      setDuplicate(null)
      const data = err.response?.data
      notify(data?.source_url?.[0] || data?.detail || 'Impossible d’ajouter cette vidéo.', 'error')
      setBusy(false)
    }
  }

  return (
    <>
    {duplicate && (
      <AlreadyDownloadedModal info={duplicate} busy={busy} onAccept={() => submit(null, true)} onRefuse={() => setDuplicate(null)} />
    )}
    <form onSubmit={submit} className="card flex items-center gap-2 p-2 pl-3.5">
      <Link2 size={16} className="shrink-0 text-zinc-400" />
      <input
        className="min-w-0 flex-1 bg-transparent py-1.5 text-sm outline-none placeholder:text-zinc-400"
        placeholder="Colle une URL YouTube pour démarrer…"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        disabled={busy}
        aria-label="URL de la vidéo"
      />
      <button className="action-button-primary btn-sm" disabled={!url.trim() || busy}>
        {busy && <Loader2 size={13} className="animate-spin" />}
        Ajouter
      </button>
    </form>
    </>
  )
}

export default function Dashboard() {
  const videosQuery = useQuery({
    queryKey: ['videos', 'latest'],
    queryFn: () => fetchVideos(1),
    refetchInterval: (q) => ((q.state.data?.results || []).some((v) => isRunning(v.status)) ? 4000 : false),
  })
  const dashQuery = useQuery({ queryKey: ['dashboard'], queryFn: () => client.get('/videos/dashboard/').then((r) => r.data) })

  const latest = (videosQuery.data?.results || []).slice(0, 8)

  return (
    <div className="space-y-8">
      <PageHeader title="Tableau de bord" subtitle="De la vidéo YouTube aux clips verticaux prêts à publier." />

      <QuickAdd />

      {videosQuery.isError && <ErrorState error={videosQuery.error} onRetry={videosQuery.refetch} />}

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-zinc-200 bg-zinc-200 sm:grid-cols-4">
        {STATS.map((s) => (
          <div key={s.key} className="bg-white px-5 py-4">
            <div className="text-2xl font-semibold tabular-nums text-zinc-900">
              {dashQuery.isLoading ? <span className="skeleton inline-block h-7 w-10" /> : dashQuery.data?.[s.key] ?? '—'}
            </div>
            <div className="mt-0.5 text-xs text-zinc-500">{s.label}</div>
          </div>
        ))}
      </div>

      <section>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="section-title">Vidéos récentes</h2>
          <Link to="/videos" className="inline-flex items-center gap-1 text-xs font-medium text-zinc-500 hover:text-zinc-900">
            Tout voir <ArrowRight size={13} />
          </Link>
        </div>

        {videosQuery.isLoading ? (
          <div className="card divide-y divide-zinc-100">
            {[0, 1, 2].map((i) => (
              <div key={i} className="flex items-center gap-4 p-3">
                <div className="skeleton h-12 w-20" />
                <div className="flex-1 space-y-2">
                  <div className="skeleton h-3 w-2/3" />
                  <div className="skeleton h-3 w-1/4" />
                </div>
              </div>
            ))}
          </div>
        ) : latest.length === 0 ? (
          <EmptyState icon={Film} title="Aucune vidéo pour l’instant">
            Colle une URL ci-dessus ou appuie sur <span className="kbd">N</span>.
          </EmptyState>
        ) : (
          <ul className="card divide-y divide-zinc-100">
            {latest.map((v) => (
              <li key={v.id}>
                <Link to={`/videos/${v.id}`} className="flex items-center gap-4 p-3 transition hover:bg-zinc-50">
                  <VideoThumb video={v} className="w-20 sm:w-28" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-zinc-900">{v.title || v.source_url}</div>
                    <div className="mt-1 flex items-center gap-3 text-xs text-zinc-500">
                      <span>{formatDate(v.created_at)}</span>
                      <span>{v.clips_count || 0} clips</span>
                    </div>
                    {isRunning(v.status) && (
                      <div className="mt-2 h-1 w-40 overflow-hidden rounded-full bg-zinc-100">
                        <div className="h-full bg-zinc-900 transition-[width]" style={{ width: `${v.progress_percentage || 0}%` }} />
                      </div>
                    )}
                  </div>
                  <StatusBadge status={v.status} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
