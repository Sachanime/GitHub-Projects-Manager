import '@primer/primitives/dist/css/base/size/size.css'
import '@primer/primitives/dist/css/base/typography/typography.css'
import '@primer/primitives/dist/css/functional/size/border.css'
import '@primer/primitives/dist/css/functional/size/radius.css'
import '@primer/primitives/dist/css/functional/typography/typography.css'
import '@primer/primitives/dist/css/functional/themes/light.css'
import '@primer/primitives/dist/css/functional/themes/dark.css'
import './styles.css'
import { MarkGithubIcon, MoonIcon, SunIcon } from '@primer/octicons-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useParams } from 'react-router'
import { useHome, useProject } from './api.ts'
import { Actions } from './pages/Actions.tsx'
import { Board } from './pages/Board.tsx'
import { HomePage } from './pages/Home.tsx'
import { IssueDetailPage } from './pages/IssueDetail.tsx'
import { Issues } from './pages/Issues.tsx'
import { AllReposLayout, ProjectLayout } from './pages/ProjectLayout.tsx'
import { Repos } from './pages/Repos.tsx'
import { Settings } from './pages/Settings.tsx'
import { ToastProvider } from './toast.tsx'
import { Avatar, Blank } from './ui.tsx'

const html = document.documentElement
const THEME = 'gpm-theme'
html.dataset.colorMode = localStorage.getItem(THEME) ?? 'auto'

function toggleTheme() {
  const mode = html.dataset.colorMode
  const dark = mode === 'dark' || (mode === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches)
  html.dataset.colorMode = dark ? 'light' : 'dark'
  localStorage.setItem(THEME, html.dataset.colorMode)
}

function Shell() {
  const { owner, number } = useParams()
  const home = useHome()
  const title = useProject().data?.title
  return (
    <>
      <header className="topbar">
        <Link to="/" aria-label="Accueil" className="logo"><MarkGithubIcon size={32} /></Link>
        <nav aria-label="Fil d’Ariane">
          {owner ? (
            <><Link to="/">{owner}</Link><span className="muted">/</span>
              <Link to={`/${owner}/${number}`}><strong>{title ?? `Projet ${number}`}</strong></Link></>
          ) : (
            <><NavLink to="/" end>Projets</NavLink><NavLink to="/repos">Dépôts</NavLink></>
          )}
        </nav>
        <button type="button" className="btn invisible theme" aria-label="Changer de thème" onClick={toggleTheme}>
          <SunIcon className="sun" /><MoonIcon className="moon" />
        </button>
        <Avatar actor={home.data?.viewer ?? null} size={32} />
      </header>
      <main><Outlet /></main>
    </>
  )
}

// Onglets communs à un projet et à la vue de tous les dépôts.
const views = (
  <>
    <Route index element={<Repos />} />
    <Route path="issues" element={<Issues key="issue" type="issue" />} />
    <Route path="pulls" element={<Issues key="pr" type="pr" />} />
    <Route path="items/:repoOwner/:repoName/:item" element={<IssueDetailPage />} />
    <Route path="actions" element={<Actions />} />
  </>
)

const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 30_000, retry: false } },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <ToastProvider>
        <BrowserRouter>
          <Routes>
            <Route element={<Shell />}>
              <Route index element={<HomePage />} />
              <Route path="repos" element={<AllReposLayout />}>{views}</Route>
              <Route path=":owner/:number" element={<ProjectLayout />}>
                {views}
                <Route path="board" element={<Board />} />
                <Route path="settings" element={<Settings />} />
              </Route>
              <Route path="*" element={<Blank icon={MarkGithubIcon} title="Page introuvable" />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  </StrictMode>,
)
