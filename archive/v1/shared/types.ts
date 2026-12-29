export type Label = { name: string; color: string }
export type Actor = { login: string; avatarUrl: string }

export type ProjectSummary = {
  id: string
  number: number
  title: string
  shortDescription: string | null
  closed: boolean
  public: boolean
  updatedAt: string
  owner: string
  repoCount: number
  itemCount: number
}

export type Home = {
  viewer: Actor
  owners: { id: string; login: string; avatarUrl: string; canCreate: boolean }[]
  projects: ProjectSummary[]
  warnings: string[]
}

/** Projets d'autres comptes auxquels l'utilisateur a accès. */
export type Shared = {
  projects: ProjectSummary[]
  /** Projets épinglés que GitHub refuse de montrer. */
  missing: string[]
}

export type Repo = {
  id: string
  nameWithOwner: string
  description: string | null
  isPrivate: boolean
  isArchived: boolean
  isFork: boolean
  url: string
  pushedAt: string | null
  stars: number
  language: { name: string; color: string | null } | null
  openIssues: number
  openPRs: number
  /** Dépôt officiellement lié au projet (sinon : présent via un élément du projet). */
  linked: boolean
}

export type SelectField = {
  id: string
  name: string
  options: { id: string; name: string; color: string }[]
}

export type ItemKind = 'issue' | 'pr' | 'draft' | 'redacted'

export type ProjectItem = {
  id: string
  kind: ItemKind
  contentId: string | null
  title: string
  number: number | null
  repo: string | null
  state: 'OPEN' | 'CLOSED' | 'MERGED' | null
  stateReason: string | null
  isDraft: boolean
  labels: Label[]
  assignees: Actor[]
  /** id du champ → id de l'option sélectionnée */
  values: Record<string, string>
}

export type Project = Omit<ProjectSummary, 'repoCount' | 'itemCount'> & {
  url: string
  readme: string | null
  readmeHtml: string
  ownerAvatarUrl: string
  viewerCanUpdate: boolean
  repos: Repo[]
  fields: SelectField[]
  items: ProjectItem[]
}

export type IssueType = 'issue' | 'pr'

export type IssueRow = {
  id: string
  kind: IssueType
  number: number
  title: string
  state: 'OPEN' | 'CLOSED' | 'MERGED'
  stateReason: string | null
  isDraft: boolean
  repo: string
  createdAt: string
  author: Actor | null
  labels: Label[]
  assignees: Actor[]
  comments: number
  checks: string | null
  review: string | null
}

export type IssuePage = {
  rows: IssueRow[]
  open: number
  closed: number
  next: string | null
}

export type Comment = {
  id: string
  author: Actor | null
  bodyHtml: string
  createdAt: string
  review: string | null
}

export type IssueDetail = IssueRow & {
  url: string
  bodyHtml: string
  closedAt: string | null
  canUpdate: boolean
  timeline: Comment[]
  milestone: string | null
  diff: {
    additions: number
    deletions: number
    files: number
    commits: number
    base: string
    head: string
    mergeable: string
  } | null
}

export type Workflow = {
  id: number
  repo: string
  name: string
  path: string
  state: string
  url: string
}

export type Run = {
  id: number
  repo: string
  workflowId: number
  workflow: string
  title: string
  number: number
  event: string
  status: string
  conclusion: string | null
  branch: string | null
  actor: Actor | null
  createdAt: string
  startedAt: string
  updatedAt: string
  url: string
}

export type RunPage = {
  runs: Run[]
  /** Dépôts pour lesquels il reste des pages. */
  more: string[]
  errors: string[]
}
