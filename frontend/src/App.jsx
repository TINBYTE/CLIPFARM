import React, { Suspense, lazy, useEffect } from 'react'
import { Routes, Route, Navigate, Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { createClipLot } from './api/clips'
import Layout from './components/layout/Layout'
import { Spinner, EmptyState } from './components/common/ui'
import { Compass } from 'lucide-react'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Videos = lazy(() => import('./pages/Videos'))
const VideoDetail = lazy(() => import('./pages/VideoDetail'))
const Clips = lazy(() => import('./pages/Clips'))
const Sources = lazy(() => import('./pages/Sources'))
const ClipEditor = lazy(() => import('./pages/ClipEditor'))
const Transcribe = lazy(() => import('./pages/Transcribe'))
const Montages = lazy(() => import('./pages/Montages'))
const MontageEditor = lazy(() => import('./pages/MontageEditor'))
const Stories = lazy(() => import('./pages/Stories'))

const PageLoader = () => (
  <div className="flex h-72 items-center justify-center">
    <Spinner size={20} />
  </div>
)

const page = (element) => <Suspense fallback={<PageLoader />}>{element}</Suspense>

function LegacyEditorRedirect() {
  const { videoId } = useParams()
  return <Navigate to={`/videos/${videoId}/editor`} replace />
}

/** Anciens liens /editor?clips=1,2,3… -> lien court /editor/<lot>. */
function LegacyLotRedirect() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  useEffect(() => {
    const ids = (params.get('clips') || '').split(',').map(Number).filter(Boolean)
    const clip = params.get('clip')
    let cancelled = false
    if (!ids.length) {
      navigate('/videos', { replace: true })
      return undefined
    }
    createClipLot({ ids, back: params.get('back') || '' })
      .then((lot) => !cancelled && navigate(`/editor/${lot.id}${clip ? `?clip=${clip}` : ''}`, { replace: true }))
      .catch(() => !cancelled && navigate('/videos', { replace: true }))
    return () => {
      cancelled = true
    }
  }, [params, navigate])
  return <PageLoader />
}

/** Ancienne adresse des montages rendus : /clips?view=montages. */
function ClipsRoute() {
  const [params] = useSearchParams()
  if (params.get('view') === 'montages') return <Navigate to="/montage?view=rendus" replace />
  return page(<Clips />)
}

function NotFound() {
  return (
    <EmptyState
      icon={Compass}
      title="Page introuvable"
      action={
        <Link to="/" className="action-button-secondary btn-sm">
          Retour au tableau de bord
        </Link>
      }
    >
      Cette adresse ne correspond à aucune page.
    </EmptyState>
  )
}

export default function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route path="/" element={page(<Dashboard />)} />
        <Route path="/videos" element={page(<Videos />)} />
        <Route path="/videos/:id" element={page(<VideoDetail />)} />
        <Route path="/videos/:videoId/editor" element={page(<ClipEditor />)} />
        <Route path="/editor" element={<LegacyLotRedirect />} />
        <Route path="/editor/:lotId" element={page(<ClipEditor />)} />
        <Route path="/videos/:videoId/clips/batch-editor" element={<LegacyEditorRedirect />} />
        <Route path="/clips" element={<ClipsRoute />} />
        <Route path="/sources" element={page(<Sources />)} />
        <Route path="/transcribe" element={page(<Transcribe />)} />
        <Route path="/transcribe/:id" element={page(<Transcribe />)} />
        <Route path="/stories" element={page(<Stories />)} />
        <Route path="/montage" element={page(<Montages />)} />
        <Route path="/montage/:id" element={page(<MontageEditor />)} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
