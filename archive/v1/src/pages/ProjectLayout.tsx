import {
  GearIcon, GitPullRequestIcon, IssueOpenedIcon, LinkExternalIcon, PlayIcon, ProjectIcon, RepoIcon, SyncIcon, type Icon,
} from '@primer/octicons-react'
import { useQueryClient } from '@tanstack/react-query'
import { NavLink, Outlet, useLocation, useOutletContext } from 'react-router'
import type { Project, Repo } from '../../shared/types.ts'
import { useAllRepos, useAttached, useHome, useProject } from '../api.ts'
import { Button, External, Failure, Loading } from '../ui.tsx'

/** `standalone` : vue de tous les dépôts accessibles, sans projet GitHub derrière. */
type Scope = Project & { base: string; standalone: boolean } & ReturnType<typeof useAttached>

export const useCurrentProject = () => useOutletContext<Scope>()

const sum = (repos: Repo[], key: 'openIssues' | 'openPRs') => repos.reduce((n, r) => n + r[key], 0)

export function ProjectLayout() {
  const { data: p, error, refetch } = useProject()
  const local = useAttached(p?.id ?? '')
  const all = useAllRepos(local.attached.size > 0)
  if (!p || (local.attached.size > 0 && all.isLoading)) {
    return error ? <div className="container"><Failure error={error} retry={refetch} /></div> : <Loading />
  }
  const known = new Set(p.repos.map((r) => r.id))
  const repos = [...p.repos, ...(all.data ?? []).filter((r) => local.attached.has(r.nameWithOwner) && !known.has(r.id))]
  const scope = { ...p, ...local, repos, base: `/${p.owner}/${p.number}`, standalone: false }
  return <Layout p={scope} error={error ?? all.error} refetch={error ? refetch : all.refetch} />
}

export function AllReposLayout() {
  const { data: repos, error, refetch } = useAllRepos()
  const viewer = useHome().data?.viewer
  if (!repos) return error ? <div className="container"><Failure error={error} retry={refetch} /></div> : <Loading />
  const p: Scope = {
    id: '', number: 0, title: 'Tous mes dépôts', base: '/repos', standalone: true,
    shortDescription: 'Tous les dépôts auxquels vous avez accès, y compris comme collaborateur, qu’ils fassent partie d’un projet ou non.',
    owner: viewer?.login ?? '', ownerAvatarUrl: viewer?.avatarUrl ?? '', url: 'https://github.com/repos',
    closed: false, public: false, updatedAt: '', readme: null, readmeHtml: '', viewerCanUpdate: false,
    repos, fields: [], items: [], attached: new Set(), attach: () => {},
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
    ...(p.standalone ? [] : [['/board', 'Tableau', ProjectIcon, p.items.length] as [string, string, Icon, number]]),
    ...(p.viewerCanUpdate ? [['/settings', 'Paramètres', GearIcon] as [string, string, Icon]] : []),
  ]
  return (
    <>
      <title>{p.standalone ? p.title : `${p.title} · ${p.owner}`}</title>
      <nav className="tabs" aria-label="Projet">
        {tabs.map(([path, text, I, count]) => (
          <NavLink key={path} to={base + path} end={!path}><I /> {text}
            {!!count && <span className="counter">{count}</span>}
          </NavLink>
        ))}
      </nav>
      <div className={pathname.endsWith('/board') ? 'container wide' : 'container'}>
        <div className="page-head">
          {p.ownerAvatarUrl && <img className="avatar" src={p.ownerAvatarUrl} width={24} height={24} alt="" />}
          <h1>{p.title}</h1>
          {!p.standalone && <span className="pill">{p.public ? 'Public' : 'Privé'}</span>}
          {p.closed && <span className="pill">Fermé</span>}
          <span className="grow" />
          <Button aria-label="Actualiser" title="Actualiser" onClick={() => client.invalidateQueries()}><SyncIcon /></Button>
          <External className="btn" href={p.url}><LinkExternalIcon /> Ouvrir sur GitHub</External>
        </div>
        {error && <Failure error={error} retry={refetch} />}
        {/* La clé évite qu'une saisie en cours soit envoyée à un autre projet ou une autre issue. */}
        <Outlet key={pathname} context={p} />
      </div>
    </>
  )
}
