import type {
  Actor, Comment, Home, IssueDetail, IssuePage, IssueRow, IssueType, Project, ProjectItem,
  ProjectSummary, Repo, Run, RunPage, SelectField, Shared, Workflow,
} from '../shared/types.ts'
import { HttpError, markdown, query, rest } from './github.ts'

const compact = <T>(list: (T | null | undefined)[] | null | undefined): T[] =>
  (list ?? []).filter((x): x is T => x != null)

const SUMMARY = `
  id number title shortDescription closed public updatedAt
  repositories { totalCount }
  items { totalCount }`

const summary = (p: any, owner: string): ProjectSummary => ({
  id: p.id,
  number: p.number,
  title: p.title,
  shortDescription: p.shortDescription,
  closed: p.closed,
  public: p.public,
  updatedAt: p.updatedAt,
  owner,
  repoCount: p.repositories.totalCount,
  itemCount: p.items.totalCount,
})

/** `first` : première page déjà chargée, s'il y en a une. */
async function ownerProjects(login: string, first?: any): Promise<any[]> {
  const list = compact<any>(first?.nodes)
  let page = first ? first.pageInfo : { hasNextPage: true, endCursor: null }
  while (page?.hasNextPage) {
    const { data } = await query(
      `query($login: String!, $after: String) {
        repositoryOwner(login: $login) { ... on ProjectV2Owner {
          projectsV2(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${SUMMARY} } }
        } }
      }`,
      { login, after: page.endCursor },
    )
    const next = data.repositoryOwner?.projectsV2
    list.push(...compact<any>(next?.nodes))
    page = next?.pageInfo
  }
  return list
}

export async function home(): Promise<Home> {
  const PROJECTS = `projectsV2(first: 100) { pageInfo { hasNextPage endCursor } nodes { ${SUMMARY} } }`
  const { data, errors } = await query(`{
    viewer {
      id login avatarUrl
      ${PROJECTS}
      organizations(first: 100) { nodes { id login avatarUrl viewerCanCreateProjects ${PROJECTS} } }
    }
  }`)
  const v = data.viewer
  const orgs = compact<any>(v.organizations?.nodes)
  const lists = await Promise.all([v, ...orgs].map(async (o) => (await ownerProjects(o.login, o.projectsV2)).map((p) => summary(p, o.login))))
  return {
    viewer: { login: v.login, avatarUrl: v.avatarUrl },
    owners: [
      { id: v.id, login: v.login, avatarUrl: v.avatarUrl, canCreate: true },
      ...orgs.map((o) => ({ id: o.id, login: o.login, avatarUrl: o.avatarUrl, canCreate: o.viewerCanCreateProjects })),
    ],
    projects: lists.flat().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    warnings: [...new Set(errors.map((e) => e.message))],
  }
}

const SHARED = `${SUMMARY} viewerCanUpdate owner { ... on User { login } ... on Organization { login } }`

/**
 * GitHub ne sait pas lister les projets où l'on est collaborateur. On les cherche donc chez les
 * propriétaires des dépôts partagés, dans les projets récents et via les issues et PR suivies.
 * Les projets épinglés couvrent ce que cette recherche ne trouve pas.
 */
export async function shared(pins: { owner: string; number: number }[]): Promise<Shared> {
  const ITEMS = `projectItems(first: 10) { nodes { project { ${SHARED} } } }`
  const collaborators = async () => {
    const logins = new Set<string>()
    let after: string | null = null
    do {
      const { data }: { data: any } = await query(
        `query($after: String) { viewer { repositories(first: 100, after: $after,
          affiliations: [COLLABORATOR], ownerAffiliations: [COLLABORATOR]) {
          pageInfo { hasNextPage endCursor } nodes { owner { login } }
        } } }`,
        { after },
      )
      const page: any = data.viewer.repositories
      for (const r of compact<any>(page.nodes)) logins.add(r.owner.login)
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null
    } while (after)
    const lists = await Promise.allSettled(
      [...logins].map(async (login) => (await ownerProjects(login)).map((p) => ({ ...p, owner: { login } }))),
    )
    return lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []))
  }
  const recent = async () =>
    compact<any>((await query(`{ viewer { recentProjects(first: 50) { nodes { ${SHARED} } } } }`)).data.viewer.recentProjects?.nodes)
  const involved = async () => {
    const { data } = await query(`{ search(type: ISSUE, query: "involves:@me sort:updated-desc", first: 50) {
      nodes { ... on Issue { ${ITEMS} } ... on PullRequest { ${ITEMS} } } } }`)
    return compact<any>(data.search.nodes).flatMap((n) => compact<any>(n.projectItems?.nodes).map((i) => i.project))
  }

  const [me, found, pinned] = await Promise.all([
    query(`{ viewer { login organizations(first: 100) { nodes { login } } } }`),
    Promise.allSettled([collaborators(), recent(), involved()]),
    Promise.all(pins.map(async ({ owner, number }) => {
      const { data } = await query(
        `query($owner: String!, $number: Int!) { repositoryOwner(login: $owner) {
          ... on ProjectV2Owner { projectV2(number: $number) { ${SHARED} } } } }`,
        { owner, number },
      )
      return data.repositoryOwner?.projectV2 ?? null
    })),
  ])
  // Déjà présents dans la liste principale.
  const mine = new Set([me.data.viewer, ...compact<any>(me.data.viewer.organizations?.nodes)].map((o) => o.login))
  // Un projet public visible sans droit d'écriture n'est pas forcément partagé avec l'utilisateur.
  const invited = found
    .flatMap((f) => (f.status === 'fulfilled' ? compact<any>(f.value) : []))
    .filter((p) => p.owner?.login && (!p.public || p.viewerCanUpdate))
  const unique = new Map([...invited, ...compact<any>(pinned)].filter((p) => !mine.has(p.owner.login)).map((p) => [p.id, p]))
  return {
    projects: [...unique.values()].map((p) => summary(p, p.owner.login)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    missing: pins.filter((_, i) => !pinned[i]).map((p) => `${p.owner}/${p.number}`),
  }
}

const REPO = `
  id nameWithOwner description isPrivate isArchived isFork url pushedAt stargazerCount
  primaryLanguage { name color }
  issues(states: OPEN) { totalCount }
  pullRequests(states: OPEN) { totalCount }`

const toRepo = (r: any, linked: boolean): Repo => ({
  id: r.id,
  nameWithOwner: r.nameWithOwner,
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

const ITEMS = `
  pageInfo { hasNextPage endCursor }
  nodes {
    id type isArchived
    fieldValues(first: 50) { nodes {
      ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2SingleSelectField { id } } }
    } }
    content {
      ... on DraftIssue { id title ${ASSIGNEES} }
      ... on Issue { id title number state stateReason repository { id nameWithOwner } ${LABELS} ${ASSIGNEES} }
      ... on PullRequest { id title number state isDraft repository { id nameWithOwner } ${LABELS} ${ASSIGNEES} }
    }
  }`

const KINDS: Record<string, ProjectItem['kind']> = {
  ISSUE: 'issue', PULL_REQUEST: 'pr', DRAFT_ISSUE: 'draft', REDACTED: 'redacted',
}

function toItem(i: any): ProjectItem {
  const c = i.content
  const values: Record<string, string> = {}
  for (const v of compact<any>(i.fieldValues?.nodes)) {
    if (v.field?.id && v.optionId) values[v.field.id] = v.optionId
  }
  return {
    id: i.id,
    kind: c ? (KINDS[i.type] ?? 'redacted') : 'redacted',
    contentId: c?.id ?? null,
    title: c?.title ?? 'Élément inaccessible',
    number: c?.number ?? null,
    repo: c?.repository?.nameWithOwner ?? null,
    state: c?.state ?? null,
    stateReason: c?.stateReason ?? null,
    isDraft: c?.isDraft ?? false,
    labels: compact(c?.labels?.nodes),
    assignees: compact<Actor>(c?.assignees?.nodes),
    values,
  }
}

export async function project(owner: string, number: number): Promise<Project> {
  const { data, errors } = await query(
    `query($owner: String!, $number: Int!) {
      repositoryOwner(login: $owner) {
        login avatarUrl
        ... on ProjectV2Owner { projectV2(number: $number) {
          id number title shortDescription readme closed public updatedAt url viewerCanUpdate
          fields(first: 100) { nodes { ... on ProjectV2SingleSelectField { id name options { id name color } } } }
          repositories(first: 100) { pageInfo { hasNextPage endCursor } nodes { ${REPO} } }
          items(first: 100) { ${ITEMS} }
        } }
      }
    }`,
    { owner, number },
  )
  const p = data.repositoryOwner?.projectV2
  if (!p) throw new HttpError(404, errors[0]?.message ?? 'Projet introuvable')

  const more = async (connection: 'items' | 'repositories', body: string) => {
    const nodes = compact<any>(p[connection].nodes)
    let page = p[connection].pageInfo
    while (page.hasNextPage) {
      const next = (
        await query(
          `query($id: ID!, $after: String) { node(id: $id) { ... on ProjectV2 {
            ${connection}(first: 100, after: $after) { ${body} }
          } } }`,
          { id: p.id, after: page.endCursor },
        )
      ).data.node[connection]
      nodes.push(...compact<any>(next.nodes))
      page = next.pageInfo
    }
    return nodes
  }

  const [items, linked, readmeHtml] = await Promise.all([
    more('items', ITEMS),
    more('repositories', `pageInfo { hasNextPage endCursor } nodes { ${REPO} }`),
    // Un README qui ne se convertit pas ne doit pas bloquer tout le projet.
    markdown(p.readme ?? '').catch(() => ''),
  ])

  const active = items.filter((i) => !i.isArchived)
  const known = new Set(linked.map((r) => r.id))
  const missing = [
    ...new Set(active.map((i) => i.content?.repository?.id).filter((id) => id && !known.has(id))),
  ]
  const extra: any[] = []
  for (let i = 0; i < missing.length; i += 100) {
    const { data } = await query(`query($ids: [ID!]!) { nodes(ids: $ids) { ... on Repository { ${REPO} } } }`, {
      ids: missing.slice(i, i + 100),
    })
    extra.push(...compact<any>(data.nodes))
  }

  return {
    id: p.id,
    number: p.number,
    title: p.title,
    shortDescription: p.shortDescription,
    closed: p.closed,
    public: p.public,
    updatedAt: p.updatedAt,
    owner: data.repositoryOwner.login,
    ownerAvatarUrl: data.repositoryOwner.avatarUrl,
    url: p.url,
    readme: p.readme,
    readmeHtml,
    viewerCanUpdate: p.viewerCanUpdate,
    repos: [...linked.map((r) => toRepo(r, true)), ...extra.map((r) => toRepo(r, false))].sort((a, b) =>
      (b.pushedAt ?? '').localeCompare(a.pushedAt ?? ''),
    ),
    fields: compact<any>(p.fields.nodes).filter((f) => f.options) as SelectField[],
    items: active.map(toItem),
  }
}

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
