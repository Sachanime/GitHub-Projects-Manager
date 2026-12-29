import '@primer/primitives/dist/css/base/size/size.css'
import '@primer/primitives/dist/css/base/typography/typography.css'
import '@primer/primitives/dist/css/functional/size/border.css'
import '@primer/primitives/dist/css/functional/size/radius.css'
import '@primer/primitives/dist/css/functional/typography/typography.css'
import '@primer/primitives/dist/css/functional/themes/light.css'
import '@primer/primitives/dist/css/functional/themes/dark.css'
import './styles.css'
import { MarkGithubIcon, MoonIcon, SignOutIcon, SunIcon } from '@primer/octicons-react'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Outlet, Route, Routes, useParams } from 'react-router'
import { ApiError, call, useMe, useProject } from './api.ts'
import { Accounts } from './pages/Accounts.tsx'
import { Actions } from './pages/Actions.tsx'
import { Board } from './pages/Board.tsx'
import { HomePage } from './pages/Home.tsx'
import { IssueDetailPage } from './pages/IssueDetail.tsx'
import { Issues } from './pages/Issues.tsx'
import { LoginPage } from './pages/Login.tsx'
import { Milestones } from './pages/Milestones.tsx'
import { AllReposLayout, ProjectLayout } from './pages/ProjectLayout.tsx'
import { Repos } from './pages/Repos.tsx'
import { Settings } from './pages/Settings.tsx'
import { SetupPage } from './pages/Setup.tsx'
import { ToastProvider } from './toast.tsx'
import { Avatar, Blank, Button, Failure, Loading } from './ui.tsx'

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
  const { projectId } = useParams()
  const me = useMe()
  const title = useProject().data?.title
  if (!me.data) {
    if (me.error instanceof ApiError && me.error.status === 401) return <LoginPage />
    if (me.error instanceof ApiError && me.error.status === 503) return <SetupPage />
    return me.error ? <div className="container"><Failure error={me.error} retry={me.refetch} /></div> : <Loading />
  }
  return (
    <>
      <header className="topbar">
        <Link to="/" aria-label="Accueil" className="logo"><MarkGithubIcon size={32} /></Link>
        <nav aria-label="Fil d’Ariane">
          {projectId ? (
            <><Link to="/">Projets</Link><span className="muted">/</span>
              <Link to={`/projects/${projectId}`}><strong>{title ?? `Projet ${projectId}`}</strong></Link></>
          ) : (
            <><NavLink to="/" end>Projets</NavLink><NavLink to="/repos">Dépôts</NavLink>
              {me.data.admin && <NavLink to="/accounts">Comptes</NavLink>}</>
          )}
        </nav>
        <button type="button" className="btn invisible theme" aria-label="Changer de thème" onClick={toggleTheme}>
          <SunIcon className="sun" /><MoonIcon className="moon" />
        </button>
        <Avatar actor={me.data} size={32} />
        <Button tone="invisible" aria-label="Se déconnecter" title="Se déconnecter"
          onClick={() => call('POST', '/auth/logout').finally(() => location.assign('/'))}><SignOutIcon /></Button>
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

const client: QueryClient = new QueryClient({
  // Session terminée ou compte retiré : « me » échoue à son tour et la page de connexion s'affiche.
  queryCache: new QueryCache({
    onError: (e, query) => {
      if (e instanceof ApiError && e.status === 401 && query.queryKey[0] !== 'me') void client.resetQueries({ queryKey: ['me'] })
    },
  }),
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
              <Route path="accounts" element={<Accounts />} />
              <Route path="projects/:projectId" element={<ProjectLayout />}>
                {views}
                <Route path="board" element={<Board />} />
                <Route path="milestones" element={<Milestones />} />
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
