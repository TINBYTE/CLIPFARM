import React from 'react'
import { Outlet } from 'react-router-dom'
import Navbar from './Navbar'

const Layout = () => {
  return (
    <div className="flex min-h-screen flex-col bg-[#f4f1ea]">
      <Navbar />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 lg:px-6">
        <Outlet />
      </main>
      <footer className="border-t border-slate-200/60 bg-white/60 py-4 text-center text-xs text-slate-400">
        CLIPFARM — Pipeline de création de contenu vertical
      </footer>
    </div>
  )
}

export default Layout
