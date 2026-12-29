import type {
  Actor, Comment, IssueDetail, IssuePage, IssueRow, IssueType, ProjectItem, Repo, Run, RunPage, Workflow,
} from '../shared/types.ts'
import { HttpError, query, rest } from './github.ts'

const compact = <T>(list: (T | null | undefined)[] | null | undefined): T[] =>
  (list ?? []).filter((x): x is T => x != null)

const OWNER = `owner { ... on User { databaseId } }`
const REPO = `
  id nameWithOwner ${OWNER} description isPrivate isArchived isFork url pushedAt stargazerCount
  primaryLanguage { name color }
  issues(states: OPEN) { totalCount }
  pullRequests(states: OPEN) { totalCount }`

const toRepo = (r: any, linked: boolean): Repo => ({
  id: r.id,
  nameWithOwner: r.nameWithOwner,
  ownerId: r.owner?.databaseId ?? null,
  description: r.description,
  isPrivate: r.isPrivate,
  isArchived: r.isArchived,
  isFork: r.isFork,
  url: r.url,
  pushedAt: r.pushedAt,
  stars: r.stargazerCount,
  language: r.primaryLanguage,
  openIssues: r.issues.totalCount,
  openPRs: r.pullRequests.totalCount,
  linked,
})

const LABELS = `labels(first: 20) { nodes { name color } }`
const ASSIGNEES = `assignees(first: 10) { nodes { login avatarUrl } }`

/** Lit des nœuds par identifiant. Ceux que le compte ne peut pas voir sont simplement absents. */
async function nodes(ids: string[], body: string): Promise<any[]> {
  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100))
  const pages = await Promise.all(chunks.map(async (chunk) =>
    compact<any>((await query(`query($ids: [ID!]!) { nodes(ids: $ids) { ${body} } }`, { ids: chunk })).data.nodes)))
  return pages.flat().filter((n) => n.id)
}

export const reposById = async (ids: string[], linked: boolean): Promise<Repo[]> =>
  (await nodes(ids, `... on Repository { ${REPO} }`)).map((r) => toRepo(r, linked))

const CONTENT = `id title number state repository { id nameWithOwner ${OWNER} } ${LABELS} ${ASSIGNEES}`

export type Content = Pick<ProjectItem,
  'kind' | 'title' | 'number' | 'repo' | 'state' | 'stateReason' | 'isDraft' | 'labels' | 'assignees'>
  & { id: string; repoId: string; ownerId: number | null }

export const contentsById = async (ids: string[]): Promise<Content[]> =>
  (await nodes(ids, `__typename
    ... on Issue { ${CONTENT} stateReason }
    ... on PullRequest { ${CONTENT} isDraft }`)).map((c) => ({
    id: c.id,
    repoId: c.repository.id,
    ownerId: c.repository.owner?.databaseId ?? null,
    kind: c.__typename === 'Issue' ? 'issue' : 'pr',
    title: c.title,
    number: c.number,
    repo: c.repository.nameWithOwner,
    state: c.state,
    stateReason: c.stateReason ?? null,
    isDraft: c.isDraft ?? false,
    labels: compact(c.labels?.nodes),
    assignees: compact<Actor>(c.assignees?.nodes),
  }))

/** Tous les dépôts accessibles (possédés, d'organisation ou en collaboration), avec ou sans projet. */
export async function allRepos(): Promise<Repo[]> {
  const out: Repo[] = []
  let after: string | null = null
  do {
    const { data }: { data: any } = await query(
      `query($after: String) { viewer { repositories(first: 100, after: $after,
        affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
        ownerAffiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER],
        orderBy: { field: PUSHED_AT, direction: DESC }) {
        pageInfo { hasNextPage endCursor } nodes { ${REPO} }
      } } }`,
      { after },
    )
    const page: any = data.viewer.repositories
    out.push(...compact<any>(page.nodes).map((r) => toRepo(r, false)))
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
  } while (after)
  return out
}

const ISSUE = `
  id number title createdAt repository { nameWithOwner } author { login avatarUrl }
  ${LABELS} ${ASSIGNEES} comments { totalCount }`
const ROW = `
  __typename
  ... on Issue { ${ISSUE} state stateReason }
  ... on PullRequest { ${ISSUE} state isDraft reviewDecision
    commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } }`

const toRow = (n: any): IssueRow => ({
  id: n.id,
  kind: n.__typename === 'Issue' ? 'issue' : 'pr',
  number: n.number,
  title: n.title,
  state: n.state,
  stateReason: n.stateReason ?? null,
  isDraft: n.isDraft ?? false,
  repo: n.repository.nameWithOwner,
  createdAt: n.createdAt,
  author: n.author,
  labels: compact(n.labels?.nodes),
  assignees: compact<Actor>(n.assignees?.nodes),
  comments: n.comments.totalCount,
  checks: n.commits?.nodes?.[0]?.commit.statusCheckRollup?.state ?? null,
  review: n.reviewDecision ?? null,
})

export async function issues(opts: {
  type: IssueType
  state: 'open' | 'closed'
  repos: string[]
  text: string
  after: string | null
}): Promise<IssuePage> {
  // Sans dépôt, la recherche porterait sur tout GitHub.
  if (!opts.repos.length) return { rows: [], open: 0, closed: 0, next: null }
  const base = [`is:${opts.type}`, ...opts.repos.map((r) => `repo:${r}`), opts.text].join(' ')
  const { data } = await query(
    `query($q: String!, $open: String!, $closed: String!, $after: String) {
      list: search(type: ISSUE, query: $q, first: 25, after: $after) {
        pageInfo { hasNextPage endCursor } nodes { ${ROW} }
      }
      open: search(type: ISSUE, query: $open) { issueCount }
      closed: search(type: ISSUE, query: $closed) { issueCount }
    }`,
    {
      q: `${base} state:${opts.state}${/\bsort:/.test(opts.text) ? '' : ' sort:created-desc'}`,
      open: `${base} state:open`,
      closed: `${base} state:closed`,
      after: opts.after,
    },
  )
  return {
    rows: compact<any>(data.list.nodes).filter((n) => n.id).map(toRow),
    open: data.open.issueCount,
    closed: data.closed.issueCount,
    next: data.list.pageInfo.hasNextPage ? data.list.pageInfo.endCursor : null,
  }
}

const COMMENTS = `pageInfo { hasNextPage endCursor } nodes { id author { login avatarUrl } bodyHTML createdAt }`

export async function issue(owner: string, name: string, number: number): Promise<IssueDetail> {
  const common = `url bodyHTML closedAt viewerCanUpdate milestone { title }`
  const { data, errors } = await query(
    `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) {
      issueOrPullRequest(number: $number) {
        ${ROW}
        ... on Issue { ${common} thread: comments(first: 100) { ${COMMENTS} } }
        ... on PullRequest { ${common} thread: comments(first: 100) { ${COMMENTS} }
          additions deletions changedFiles baseRefName headRefName mergeable
          total: commits { totalCount }
          reviews(last: 100) { nodes { id state author { login avatarUrl } bodyHTML submittedAt } } }
      }
    } }`,
    { owner, name, number },
  )
  const n = data.repository?.issueOrPullRequest
  if (!n) throw new HttpError(404, errors[0]?.message ?? 'Introuvable')

  const thread = compact<any>(n.thread.nodes)
  let page = n.thread.pageInfo
  while (page.hasNextPage) {
    const next = (
      await query(
        `query($id: ID!, $after: String) { node(id: $id) {
          ... on Issue { comments(first: 100, after: $after) { ${COMMENTS} } }
          ... on PullRequest { comments(first: 100, after: $after) { ${COMMENTS} } }
        } }`,
        { id: n.id, after: page.endCursor },
      )
    ).data.node.comments
    thread.push(...compact<any>(next.nodes))
    page = next.pageInfo
  }

  const timeline: Comment[] = [
    ...thread.map((c) => ({
      id: c.id, author: c.author, bodyHtml: c.bodyHTML, createdAt: c.createdAt, review: null,
    })),
    ...compact<any>(n.reviews?.nodes)
      .filter((r) => r.submittedAt && (r.bodyHTML || r.state !== 'COMMENTED'))
      .map((r) => ({ id: r.id, author: r.author, bodyHtml: r.bodyHTML, createdAt: r.submittedAt, review: r.state })),
  ].sort((a, b) => a.createdAt.localeCompare(b.createdAt))

  return {
    ...toRow(n),
    url: n.url,
    bodyHtml: n.bodyHTML,
    closedAt: n.closedAt,
    canUpdate: n.viewerCanUpdate,
    milestone: n.milestone?.title ?? null,
    timeline,
    diff:
      n.__typename === 'PullRequest'
        ? {
            additions: n.additions, deletions: n.deletions, files: n.changedFiles, commits: n.total.totalCount,
            base: n.baseRefName, head: n.headRefName, mergeable: n.mergeable,
          }
        : null,
  }
}

/** Applique `fn` à chaque dépôt ; un dépôt en échec n'empêche pas d'afficher les autres. */
async function eachRepo<T>(repos: string[], fn: (repo: string) => Promise<T>) {
  const settled = await Promise.allSettled(repos.map(fn))
  const ok: T[] = []
  const errors: string[] = []
  settled.forEach((s, i) => {
    if (s.status === 'fulfilled') ok.push(s.value)
    else errors.push(`${repos[i]} : ${(s.reason as Error).message}`)
  })
  return { ok, errors }
}

export async function workflows(repos: string[]): Promise<{ workflows: Workflow[]; errors: string[] }> {
  const { ok, errors } = await eachRepo(repos, async (repo) => {
    const out: Workflow[] = []
    for (let page = 1; ; page++) {
      const res = await rest(`/repos/${repo}/actions/workflows?per_page=100&page=${page}`)
      for (const w of res.workflows) {
        out.push({ id: w.id, repo, name: w.name, path: w.path, state: w.state, url: w.html_url })
      }
      if (!res.workflows.length || out.length >= res.total_count) return out
    }
  })
  return { workflows: ok.flat().filter((w) => w.state !== 'deleted'), errors }
}

const PER_PAGE = 30

export async function runs(opts: {
  repos: string[]
  workflow: number | null
  status: string | null
  page: number
}): Promise<RunPage> {
  const params = new URLSearchParams({ per_page: String(PER_PAGE), page: String(opts.page) })
  if (opts.status) params.set('status', opts.status)
  const { ok, errors } = await eachRepo(opts.repos, async (repo) => {
    const scope = opts.workflow ? `workflows/${opts.workflow}/runs` : 'runs'
    const res = await rest(`/repos/${repo}/actions/${scope}?${params}`)
    const list: Run[] = res.workflow_runs.map((r: any) => ({
      id: r.id,
      repo,
      workflowId: r.workflow_id,
      workflow: r.name ?? r.path,
      title: r.display_title,
      number: r.run_number,
      event: r.event,
      status: r.status,
      conclusion: r.conclusion,
      branch: r.head_branch,
      actor: r.actor ? { login: r.actor.login, avatarUrl: r.actor.avatar_url } : null,
      createdAt: r.created_at,
      startedAt: r.run_started_at ?? r.created_at,
      updatedAt: r.updated_at,
      url: r.html_url,
    }))
    return { repo, list, more: opts.page * PER_PAGE < res.total_count && list.length > 0 }
  })
  return { runs: ok.flatMap((r) => r.list), more: ok.filter((r) => r.more).map((r) => r.repo), errors }
}
