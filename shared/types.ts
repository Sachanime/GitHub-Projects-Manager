export type Label = { name: string; color: string }
export type Actor = { login: string; avatarUrl: string }

export type Viewer = Actor & { id: number; admin: boolean }

/** Compte autorisé à se connecter au serveur. */
export type Account = Viewer & { lastLoginAt: string | null }

/** Droits sur un projet, du plus faible au plus fort. */
export type Role = 'read' | 'write' | 'admin'

export type Member = Actor & { id: number; role: Role }

export type ProjectSummary = {
  id: number
  title: string
  description: string
  closed: boolean
  updatedAt: string
  /** Compte qui a créé le projet, s'il existe toujours sur le serveur. */
  owner: Actor | null
  role: Role
  repoCount: number
  itemCount: number
  memberCount: number
}

export type Repo = {
  id: string
  nameWithOwner: string
  /** Id GitHub du propriétaire ; `null` pour une organisation. */
  ownerId: number | null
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
  /** Dépôt lié au projet (sinon : présent via un élément du projet). */
  linked: boolean
}

export type SelectField = {
  id: string
  name: string
  options: { id: string; name: string; color: string }[]
}

export type Status = { id: number; name: string; color: string; done: boolean }

export type Milestone = {
  id: number
  title: string
  description: string
  /** AAAA-MM-JJ */
  dueOn: string | null
  closed: boolean
}

/** `redacted` : issue ou PR que le compte connecté ne peut pas voir sur GitHub. */
export type ItemKind = 'issue' | 'pr' | 'task' | 'redacted'

export type ProjectItem = {
  id: number
  kind: ItemKind
  contentId: string | null
  title: string
  body: string
  bodyHtml: string
  number: number | null
  repo: string | null
  state: 'OPEN' | 'CLOSED' | 'MERGED' | null
  stateReason: string | null
  isDraft: boolean
  labels: Label[]
  assignees: Actor[]
  /** id du champ (`status` ou `milestone`) → id de l'option sélectionnée */
  values: Record<string, string>
}

export type Project = Omit<ProjectSummary, 'repoCount' | 'itemCount' | 'memberCount'> & {
  readme: string
  readmeHtml: string
  members: Member[]
  repos: Repo[]
  /** Identifiants des dépôts liés que le compte connecté ne peut pas voir sur GitHub. */
  hiddenRepos: string[]
  /** Dépôts liés mais bloqués : leur propriétaire n'est pas membre du projet. */
  blockedRepos: { id: string; nameWithOwner: string }[]
  statuses: Status[]
  milestones: Milestone[]
  /** Champs utilisables comme colonnes du tableau. */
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
