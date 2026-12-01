import React, { Suspense, lazy } from 'react'
import { Routes, Route, Navigate, Link, useParams } from 'react-router-dom'
import Layout from './components/Layout'
import { Spinner, EmptyState } from './components/ui'
import { Compass } from 'lucide-react'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Videos = lazy(() => import('./pages/Videos'))
const VideoDetail = lazy(() => import('./pages/VideoDetail'))
const Clips = lazy(() => import('./pages/Clips'))
const Sources = lazy(() => import('./pages/Sources'))
const ClipEditor = lazy(() => import('./pages/ClipEditor'))
const Transcribe = lazy(() => import('./pages/Transcribe'))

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
        <Route path="/editor" element={page(<ClipEditor />)} />
        <Route path="/videos/:videoId/clips/batch-editor" element={<LegacyEditorRedirect />} />
        <Route path="/clips" element={page(<Clips />)} />
        <Route path="/sources" element={page(<Sources />)} />
        <Route path="/transcribe" element={page(<Transcribe />)} />
        <Route path="/transcribe/:id" element={page(<Transcribe />)} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  )
}
