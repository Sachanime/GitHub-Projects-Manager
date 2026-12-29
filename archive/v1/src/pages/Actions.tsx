import { GitBranchIcon, KebabHorizontalIcon, PlayIcon, StopIcon, SyncIcon } from '@primer/octicons-react'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { mergeRuns } from '../../shared/runs.ts'
import type { Run, RunPage, Workflow } from '../../shared/types.ts'
import { get, useAction } from '../api.ts'
import { Ago, Blank, Button, duration, External, Failure, Loading, ResultIcon, Warnings } from '../ui.tsx'
import { RepoFilter, useFilters } from './Issues.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

const STATUSES: [string, string][] = [
  ['', 'Tous les statuts'], ['success', 'Réussis'], ['failure', 'En échec'], ['in_progress', 'En cours'],
  ['queued', 'En file d’attente'], ['cancelled', 'Annulés'],
]

export function Actions() {
  const p = useCurrentProject()
  const [params, set] = useFilters()
  const repo = params.get('repo') ?? ''
  const workflow = params.get('workflow') ?? ''
  const status = params.get('status') ?? ''
  const repos = repo ? [repo] : p.repos.map((r) => r.nameWithOwner).sort()

  const flows = useQuery({
    queryKey: ['workflows', repos],
    queryFn: () => get<{ workflows: Workflow[]; errors: string[] }>(`/workflows?repos=${repos.join(',')}`),
    placeholderData: keepPreviousData,
  })
  const list = useInfiniteQuery({
    queryKey: ['runs', repos, workflow, status],
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ repos: pageParam.repos.join(','), page: String(pageParam.page), workflow })
      if (status) qs.set('status', status)
      return get<RunPage>(`/runs?${qs}`)
    },
    initialPageParam: { page: 1, repos },
    getNextPageParam: (last, _all, param) => (last.more.length ? { page: param.page + 1, repos: last.more } : undefined),
    placeholderData: keepPreviousData,
    refetchInterval: (q) =>
      q.state.data?.pages.some((x) => x.runs.some((r) => r.status !== 'completed')) ? 10_000 : false,
  })
  const runs = mergeRuns(list.data?.pages ?? [])
  const byRepo = Map.groupBy(flows.data?.workflows ?? [], (w) => w.repo)
  const current = flows.data?.workflows.find((w) => String(w.id) === workflow)

  return (
    <div className="with-nav">
      <nav className="sidenav" aria-label="Workflows">
        <h2>Workflows</h2>
        <button type="button" aria-pressed={!workflow} onClick={() => set({ workflow: '', repo: '' })}>Tous les workflows</button>
        {flows.isLoading && <Loading />}
        {flows.error && <Failure error={flows.error} retry={flows.refetch} />}
        {[...byRepo].map(([name, items]) => (
          <section key={name}>
            <h3>{name}</h3>
            {items.map((w) => (
              <button key={w.id} type="button" aria-pressed={workflow === String(w.id)}
                onClick={() => set({ workflow: String(w.id), repo: w.repo })}>
                {w.name}{w.state !== 'active' && <span className="muted"> (désactivé)</span>}
              </button>
            ))}
          </section>
        ))}
      </nav>
      <div>
        <Warnings list={[...new Set([...(flows.data?.errors ?? []), ...(list.data?.pages.flatMap((x) => x.errors) ?? [])])]} />
        <div className="toolbar">
          <h2 className="grow">{current?.name ?? 'Tous les workflows'}</h2>
          <RepoFilter value={repo} onChange={(v) => set({ repo: v, workflow: '' })} />
          <select aria-label="Statut" value={status} onChange={(e) => set({ status: e.target.value })}>
            {STATUSES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
          </select>
          {current && <WorkflowMenu w={current} />}
        </div>
        {list.error && <Failure error={list.error} retry={list.refetch} />}
        <section className="box" aria-busy={list.isFetching}>
          <header><strong>Exécutions</strong></header>
          {list.isLoading && <Loading />}
          {runs.map((r) => <RunRow key={r.id} r={r} />)}
          {list.data && !runs.length && <Blank icon={PlayIcon} title="Aucune exécution" />}
        </section>
        {list.hasNextPage && <div className="more"><Button onClick={() => list.fetchNextPage()}>Charger la suite</Button></div>}
      </div>
    </div>
  )
}

function RunRow({ r }: { r: Run }) {
  const action = useAction()
  const post = (verb: string, ok: string) => action('POST', `/repos/${r.repo}/runs/${r.id}/${verb}`, {}, ok)
  const done = r.status === 'completed'
  return (
    <article className="row">
      <ResultIcon value={r.conclusion ?? r.status} />
      <div className="grow">
        <External className="title" href={r.url}>{r.title}</External>
        <br />
        <small><strong>{r.workflow}</strong> #{r.number} · {r.repo} · {r.event}{r.actor && ` par ${r.actor.login}`}</small>
      </div>
      {r.branch && <span className="branch" title={r.branch}><GitBranchIcon size={12} /> {r.branch}</span>}
      <small className="aside"><Ago date={r.createdAt} />{done && <><br />{duration(r.startedAt, r.updatedAt)}</>}</small>
      {done ? (
        <details className="menu">
          <summary className="btn invisible" aria-label="Actions"><KebabHorizontalIcon /></summary>
          <div>
            <Button tone="invisible" confirm={`Relancer « ${r.title} » (${r.workflow}, ${r.repo}) ?`}
              onClick={() => post('rerun', 'Exécution relancée')}><SyncIcon /> Tout relancer</Button>
            {r.conclusion !== 'success' && (
              <Button tone="invisible" confirm={`Relancer les jobs en échec de « ${r.title} » ?`}
                onClick={() => post('rerun-failed-jobs', 'Jobs en échec relancés')}><SyncIcon /> Relancer les échecs</Button>
            )}
          </div>
        </details>
      ) : (
        <Button tone="danger" confirm={`Annuler « ${r.title} » ?`} aria-label="Annuler l’exécution" title="Annuler"
          onClick={() => post('cancel', 'Annulation demandée')}><StopIcon /></Button>
      )}
    </article>
  )
}

function WorkflowMenu({ w }: { w: Workflow }) {
  const action = useAction()
  const active = w.state === 'active'
  const base = `/repos/${w.repo}/workflows/${w.id}`
  return (
    <details className="menu">
      <summary className="btn">Gérer</summary>
      <div>
        <External className="btn invisible" href={w.url}>Voir le fichier</External>
        {active && (
          <Button tone="invisible" confirm={`Lancer « ${w.name} » sur la branche par défaut de ${w.repo} ?`}
            onClick={() => action('POST', `${base}/dispatch`, {}, 'Workflow lancé')}>Lancer (workflow_dispatch)</Button>
        )}
        <Button tone="invisible" confirm={`${active ? 'Désactiver' : 'Activer'} « ${w.name} » dans ${w.repo} ?`}
          onClick={() => action('PUT', `${base}/${active ? 'disable' : 'enable'}`, {}, active ? 'Workflow désactivé' : 'Workflow activé')}>
          {active ? 'Désactiver' : 'Activer'}
        </Button>
      </div>
    </details>
  )
}
