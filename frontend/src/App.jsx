import React, { Suspense, lazy } from 'react'
import { Routes, Route } from 'react-router-dom'
import Layout from './components/Layout'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Videos = lazy(() => import('./pages/Videos'))
const VideoDetail = lazy(() => import('./pages/VideoDetail'))
const Clips = lazy(() => import('./pages/Clips'))
const BatchClipEditor = lazy(() => import('./pages/BatchClipEditor'))

const PageLoader = () => (
  <div className="flex h-96 items-center justify-center">
    <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-slate-900" />
  </div>
)

function App() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route
          path="/"
          element={
            <Suspense fallback={<PageLoader />}>
              <Dashboard />
            </Suspense>
          }
        />
        <Route
          path="/videos"
          element={
            <Suspense fallback={<PageLoader />}>
              <Videos />
            </Suspense>
          }
        />
        <Route
          path="/videos/:id"
          element={
            <Suspense fallback={<PageLoader />}>
              <VideoDetail />
            </Suspense>
          }
        />
        <Route
          path="/clips"
          element={
            <Suspense fallback={<PageLoader />}>
              <Clips />
            </Suspense>
          }
        />
        <Route
          path="/videos/:videoId/clips/batch-editor"
          element={
            <Suspense fallback={<PageLoader />}>
              <BatchClipEditor />
            </Suspense>
          }
        />
      </Route>
    </Routes>
  )
}

export default App
