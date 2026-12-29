import {
  GearIcon, GitPullRequestIcon, IssueOpenedIcon, LinkExternalIcon, MilestoneIcon, PlayIcon, ProjectIcon, RepoIcon, SyncIcon, type Icon,
} from '@primer/octicons-react'
import { useQueryClient } from '@tanstack/react-query'
import { NavLink, Outlet, useLocation, useOutletContext } from 'react-router'
import type { Project, Repo } from '../../shared/types.ts'
import { useAllRepos, useMe, useProject } from '../api.ts'
import { Avatar, Button, External, Failure, Loading, ROLES } from '../ui.tsx'

/** `standalone` : vue de tous les dépôts accessibles, sans projet derrière. */
type Scope = Project & { base: string; standalone: boolean; canWrite: boolean; canAdmin: boolean }

export const useCurrentProject = () => useOutletContext<Scope>()

const sum = (repos: Repo[], key: 'openIssues' | 'openPRs') => repos.reduce((n, r) => n + r[key], 0)

export function ProjectLayout() {
  const { data: p, error, refetch } = useProject()
  if (!p) return error ? <div className="container"><Failure error={error} retry={refetch} /></div> : <Loading />
  const scope = {
    ...p, base: `/projects/${p.id}`, standalone: false, canWrite: p.role !== 'read', canAdmin: p.role === 'admin',
  }
  return <Layout p={scope} error={error} refetch={refetch} />
}

export function AllReposLayout() {
  const { data: repos, error, refetch } = useAllRepos()
  const viewer = useMe().data
  if (!repos) return error ? <div className="container"><Failure error={error} retry={refetch} /></div> : <Loading />
  const p: Scope = {
    id: 0, title: 'Tous mes dépôts', base: '/repos', standalone: true, canWrite: false, canAdmin: false,
    description: 'Tous les dépôts auxquels vous avez accès, y compris comme collaborateur, qu’ils fassent partie d’un projet ou non.',
    owner: viewer ?? null, role: 'read', closed: false, updatedAt: '', readme: '', readmeHtml: '',
    members: [], repos, hiddenRepos: [], blockedRepos: [], statuses: [], milestones: [], fields: [], items: [],
  }
  return <Layout p={p} error={error} refetch={refetch} />
}

function Layout({ p, error, refetch }: { p: Scope; error: Error | null; refetch: () => unknown }) {
  const client = useQueryClient()
  const { pathname } = useLocation()
  const { base } = p
  const tabs: [path: string, text: string, icon: Icon, count?: number][] = [
    ['', 'Dépôts', RepoIcon, p.repos.length],
    ['/issues', 'Issues', IssueOpenedIcon, sum(p.repos, 'openIssues')],
    ['/pulls', 'Pull requests', GitPullRequestIcon, sum(p.repos, 'openPRs')],
    ['/actions', 'Workflows', PlayIcon],
    ...(p.standalone ? [] : [
      ['/board', 'Tableau', ProjectIcon, p.items.length],
      ['/milestones', 'Jalons', MilestoneIcon, p.milestones.filter((m) => !m.closed).length],
      ['/settings', 'Paramètres', GearIcon],
    ] as [string, string, Icon, number?][]),
  ]
  return (
    <>
      <title>{`${p.title} · GitHub Projects Manager`}</title>
      <nav className="tabs" aria-label="Projet">
        {tabs.map(([path, text, I, count]) => (
          <NavLink key={path} to={base + path} end={!path}><I /> {text}
            {!!count && <span className="counter">{count}</span>}
          </NavLink>
        ))}
      </nav>
      <div className={pathname.endsWith('/board') ? 'container wide' : 'container'}>
        <div className="page-head">
          <Avatar actor={p.owner} size={24} />
          <h1>{p.title}</h1>
          {!p.standalone && <span className="pill">{ROLES[p.role]}</span>}
          {p.closed && <span className="pill">Fermé</span>}
          <span className="grow" />
          <Button aria-label="Actualiser" title="Actualiser" onClick={() => client.invalidateQueries()}><SyncIcon /></Button>
          {p.standalone && (
            <External className="btn" href="https://github.com/repos"><LinkExternalIcon /> Ouvrir sur GitHub</External>
          )}
        </div>
        {error && <Failure error={error} retry={refetch} />}
        {/* La clé évite qu'une saisie en cours soit envoyée à un autre projet ou une autre issue. */}
        <Outlet key={pathname} context={p} />
      </div>
    </>
  )
}
