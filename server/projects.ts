import type { Member, Milestone, Project, ProjectItem, ProjectSummary, Role, Status } from '../shared/types.ts'
import type { User } from './auth.ts'
import { all, one, run, tx } from './db.ts'
import { HttpError, markdown } from './github.ts'
import { contentsById, reposById } from './queries.ts'

type Body = Record<string, unknown>

const RANK: Record<Role, number> = { read: 0, write: 1, admin: 2 }
const COLORS = ['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE']
const DEFAULT_STATUSES: [name: string, color: string, done: number][] = [
  ['À faire', 'GREEN', 0], ['En cours', 'YELLOW', 0], ['Terminé', 'PURPLE', 1],
]

/**
 * À appeler avant toute lecture ou écriture : un projet dont on n'est pas membre n'existe pas.
 * Un administrateur du serveur administre tous les projets, sans en être membre pour autant.
 */
export function need(user: User, project: number, min: Role): Role {
  const role: Role | undefined = user.admin
    ? (one('SELECT 1 FROM projects WHERE id = ?', project) ? 'admin' : undefined)
    : one<{ role: Role }>('SELECT role FROM members WHERE project_id = ? AND user_id = ?', project, user.id)?.role
  if (!role) throw new HttpError(404, 'Projet introuvable')
  if (RANK[role] < RANK[min]) throw new HttpError(403, 'Votre rôle dans ce projet ne permet pas cette action')
  return role
}

const touch = (project: number) =>
  run('UPDATE projects SET updated_at = ? WHERE id = ?', new Date().toISOString(), project)

// Lecture des champs reçus

export function text(body: Body, key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `Champ requis : ${key}`)
  return value.trim()
}

/** `undefined` si le champ est absent : il ne doit alors pas être modifié. */
function optional<T>(body: Body, key: string, type: 'string' | 'boolean'): T | undefined {
  const value = body[key]
  if (value === undefined) return undefined
  if (typeof value !== type) throw new HttpError(400, `Champ invalide : ${key}`)
  return value as T
}
const optionalText = (body: Body, key: string) => optional<string>(body, key, 'string')
const optionalFlag = (body: Body, key: string) => {
  const value = optional<boolean>(body, key, 'boolean')
  return value === undefined ? undefined : Number(value)
}
const optionalTitle = (body: Body, key: string) => (body[key] === undefined ? undefined : text(body, key))

function color(body: Body): string | undefined {
  const value = optionalText(body, 'color')
  if (value !== undefined && !COLORS.includes(value)) throw new HttpError(400, 'Couleur invalide')
  return value
}

function dueOn(body: Body): string | null | undefined {
  const value = optionalText(body, 'dueOn')
  if (!value) return value === undefined ? undefined : null
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new HttpError(400, 'Date invalide')
  return value
}

export function role(body: Body): Role {
  const value = body.role
  if (value !== 'read' && value !== 'write' && value !== 'admin') throw new HttpError(400, 'Rôle invalide')
  return value
}

type Table = 'projects' | 'statuses' | 'milestones' | 'items'

/** Les noms de colonnes viennent toujours du code, jamais de la requête. */
function update(table: Table, project: number, id: number, changes: Record<string, string | number | null | undefined>): void {
  const entries = Object.entries(changes).filter((e): e is [string, string | number | null] => e[1] !== undefined)
  const scope = table === 'projects' ? 'id = ? AND id = ?' : 'id = ? AND project_id = ?'
  if (!one(`SELECT 1 FROM ${table} WHERE ${scope}`, id, project)) throw new HttpError(404, 'Élément introuvable')
  if (entries.length) {
    run(`UPDATE ${table} SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE ${scope}`,
      ...entries.map(([, v]) => v), id, project)
  }
  touch(project)
}

function remove(table: Exclude<Table, 'projects'>, project: number, id: number): void {
  if (!run(`DELETE FROM ${table} WHERE id = ? AND project_id = ?`, id, project).changes) {
    throw new HttpError(404, 'Élément introuvable')
  }
  touch(project)
}

// Projets

const SUMMARY = `
  SELECT p.*, m.role, u.login, u.avatar_url,
    (SELECT count(*) FROM project_repos WHERE project_id = p.id) AS repos,
    (SELECT count(*) FROM items WHERE project_id = p.id) AS items,
    (SELECT count(*) FROM members WHERE project_id = p.id) AS members
  FROM projects p LEFT JOIN members m ON m.project_id = p.id AND m.user_id = ? LEFT JOIN users u ON u.id = p.created_by`

const summary = (user: User, p: any): ProjectSummary => ({
  id: p.id,
  title: p.title,
  description: p.description,
  closed: !!p.closed,
  updatedAt: p.updated_at,
  owner: p.login ? { login: p.login, avatarUrl: p.avatar_url } : null,
  role: user.admin ? 'admin' : p.role,
  repoCount: p.repos,
  itemCount: p.items,
  memberCount: p.members,
})

export const listProjects = (user: User): ProjectSummary[] =>
  all(`${SUMMARY} WHERE ? OR m.role IS NOT NULL ORDER BY p.updated_at DESC`, user.id, user.admin).map((p) => summary(user, p))

export function createProject(user: User, body: Body): { id: number } {
  const title = text(body, 'title')
  return tx(() => {
    const id = Number(run('INSERT INTO projects (title, description, created_by, updated_at) VALUES (?, ?, ?, ?)',
      title, optionalText(body, 'description') ?? '', user.id, new Date().toISOString()).lastInsertRowid)
    run(`INSERT INTO members (project_id, user_id, role) VALUES (?, ?, 'admin')`, id, user.id)
    DEFAULT_STATUSES.forEach(([name, tone, done], i) =>
      run('INSERT INTO statuses (project_id, name, color, done, position) VALUES (?, ?, ?, ?, ?)', id, name, tone, done, i))
    return { id }
  })
}

export async function readProject(user: User, id: number): Promise<Project> {
  need(user, id, 'read')
  const p = one(`${SUMMARY} WHERE p.id = ?`, user.id, id)
  const members = all('SELECT u.id, u.login, u.avatar_url, m.role FROM members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY u.login COLLATE NOCASE', id)
    .map((m): Member => ({ id: m.id, login: m.login, avatarUrl: m.avatar_url, role: m.role }))
  const statuses = all('SELECT id, name, color, done FROM statuses WHERE project_id = ? ORDER BY position, id', id)
    .map((s): Status => ({ ...s, done: !!s.done }))
  const milestones = all('SELECT * FROM milestones WHERE project_id = ? ORDER BY due_on IS NULL, due_on, id', id)
    .map((m): Milestone => ({ id: m.id, title: m.title, description: m.description, dueOn: m.due_on, closed: !!m.closed }))
  const items = all('SELECT * FROM items WHERE project_id = ? ORDER BY id', id)
  const linkedIds = all('SELECT repo_id FROM project_repos WHERE project_id = ?', id).map((r) => r.repo_id as string)
  const assigned = all('SELECT a.item_id, u.login, u.avatar_url FROM assignees a JOIN items i ON i.id = a.item_id JOIN users u ON u.id = a.user_id WHERE i.project_id = ? ORDER BY u.login COLLATE NOCASE', id)

  // Tout ce qui vient de GitHub est lu avec le jeton du membre, donc selon ses propres droits.
  const [visible, allContents] = await Promise.all([
    reposById(linkedIds, true),
    contentsById(items.map((i) => i.content_id).filter(Boolean)),
  ])
  // Relu à chaque fois : si un propriétaire quitte le projet, ses dépôts et leur contenu disparaissent aussitôt.
  const allowed = (x: { ownerId: number | null }) => members.some((m) => m.id === x.ownerId)
  const linked = visible.filter(allowed)
  const contents = allContents.filter(allowed)
  const known = new Set(visible.map((r) => r.id))
  const extra = await reposById([...new Set(contents.map((c) => c.repoId))].filter((r) => !known.has(r)), false)
  const byId = new Map(contents.map((c) => [c.id, c]))

  const toItem = (i: any): ProjectItem => {
    const values: Record<string, string> = {}
    if (i.status_id) values.status = String(i.status_id)
    if (i.milestone_id) values.milestone = String(i.milestone_id)
    const task = !i.content_id
    const c = byId.get(i.content_id)
    return {
      id: i.id,
      kind: task ? 'task' : (c?.kind ?? 'redacted'),
      contentId: c?.id ?? null,
      title: task ? i.title : (c?.title ?? 'Élément inaccessible'),
      body: i.body,
      bodyHtml: i.body_html,
      number: c?.number ?? null,
      repo: c?.repo ?? null,
      state: c?.state ?? null,
      stateReason: c?.stateReason ?? null,
      isDraft: c?.isDraft ?? false,
      labels: c?.labels ?? [],
      assignees: task
        ? assigned.filter((a) => a.item_id === i.id).map((a) => ({ login: a.login, avatarUrl: a.avatar_url }))
        : (c?.assignees ?? []),
      values,
    }
  }

  const { repoCount, itemCount, memberCount, ...rest } = summary(user, p)
  return {
    ...rest,
    readme: p.readme,
    readmeHtml: p.readme_html,
    members,
    repos: [...linked, ...extra].sort((a, b) => (b.pushedAt ?? '').localeCompare(a.pushedAt ?? '')),
    hiddenRepos: linkedIds.filter((r) => !known.has(r)),
    blockedRepos: visible.filter((r) => !allowed(r)).map(({ id, nameWithOwner }) => ({ id, nameWithOwner })),
    statuses,
    milestones,
    fields: [
      { id: 'status', name: 'Statut', options: statuses.map((s) => ({ id: String(s.id), name: s.name, color: s.color })) },
      ...(milestones.length
        ? [{ id: 'milestone', name: 'Jalon', options: milestones.map((m) => ({ id: String(m.id), name: m.title, color: m.closed ? 'PURPLE' : 'BLUE' })) }]
        : []),
    ],
    items: items.map(toItem),
  }
}

export async function updateProject(id: number, body: Body): Promise<void> {
  const readme = optionalText(body, 'readme')
  const changes = {
    title: optionalTitle(body, 'title'),
    description: optionalText(body, 'description'),
    closed: optionalFlag(body, 'closed'),
    readme,
    // Converti à l'enregistrement : l'affichage du projet ne dépend alors pas de l'API Markdown.
    readme_html: readme === undefined ? undefined : await markdown(readme),
  }
  update('projects', id, id, changes)
}

export const deleteProject = (id: number) => void run('DELETE FROM projects WHERE id = ?', id)

// Membres

export function addMember(project: number, body: Body): void {
  const login = text(body, 'login').replace(/^@/, '')
  const account = one('SELECT id, login FROM users WHERE login = ? COLLATE NOCASE', login)
  if (!account) {
    throw new HttpError(404, `« ${login} » n’est pas autorisé sur ce serveur. Un administrateur du serveur doit d’abord ajouter ce compte.`)
  }
  const { changes } = run('INSERT INTO members (project_id, user_id, role) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    project, account.id, role(body))
  if (!changes) throw new HttpError(409, `${account.login} est déjà membre du projet`)
}

function keepOneAdmin(project: number, member: number): void {
  const current = one('SELECT role FROM members WHERE project_id = ? AND user_id = ?', project, member)
  if (!current) throw new HttpError(404, 'Membre introuvable')
  if (current.role !== 'admin') return
  if (!one(`SELECT 1 FROM members WHERE project_id = ? AND role = 'admin' AND user_id <> ?`, project, member)) {
    throw new HttpError(422, 'Le projet doit garder au moins un administrateur')
  }
}

export function setRole(project: number, member: number, next: Role): void {
  tx(() => {
    if (next !== 'admin') keepOneAdmin(project, member)
    if (!run('UPDATE members SET role = ? WHERE project_id = ? AND user_id = ?', next, project, member).changes) {
      throw new HttpError(404, 'Membre introuvable')
    }
  })
}

export function removeMember(project: number, member: number): void {
  tx(() => {
    keepOneAdmin(project, member)
    run('DELETE FROM assignees WHERE user_id = ? AND item_id IN (SELECT id FROM items WHERE project_id = ?)', member, project)
    run('DELETE FROM members WHERE project_id = ? AND user_id = ?', project, member)
  })
}

// Dépôts

/** Un dépôt n'est utilisable dans un projet que si son propriétaire en est membre. */
function needOwner(project: number, repo: string, ownerId: number | null): void {
  const owner = repo.split('/')[0]
  if (ownerId === null) {
    throw new HttpError(403, `${repo} appartient à une organisation, qui ne peut pas être membre du projet`)
  }
  if (!one('SELECT 1 FROM members WHERE project_id = ? AND user_id = ?', project, ownerId)) {
    throw new HttpError(403, `${owner}, propriétaire de ${repo}, doit d’abord être ajouté au projet`)
  }
}

export async function linkRepo(project: number, body: Body): Promise<void> {
  const repo = text(body, 'repositoryId')
  if (body.linked === false) {
    run('DELETE FROM project_repos WHERE project_id = ? AND repo_id = ?', project, repo)
  } else {
    const [found] = await reposById([repo], true)
    if (!found) throw new HttpError(404, 'Dépôt introuvable avec votre compte GitHub')
    needOwner(project, found.nameWithOwner, found.ownerId)
    run('INSERT INTO project_repos (project_id, repo_id) VALUES (?, ?) ON CONFLICT DO NOTHING', project, repo)
  }
  touch(project)
}

// Statuts et jalons

export function addStatus(project: number, body: Body): void {
  run(`INSERT INTO statuses (project_id, name, color, done, position)
       VALUES (?, ?, ?, ?, (SELECT coalesce(max(position), -1) + 1 FROM statuses WHERE project_id = ?))`,
    project, text(body, 'name'), color(body) ?? 'GRAY', optionalFlag(body, 'done') ?? 0, project)
  touch(project)
}

export function updateStatus(project: number, id: number, body: Body): void {
  tx(() => {
    update('statuses', project, id, { name: optionalTitle(body, 'name'), color: color(body), done: optionalFlag(body, 'done') })
    if (body.move !== -1 && body.move !== 1) return
    const order = all('SELECT id FROM statuses WHERE project_id = ? ORDER BY position, id', project).map((s) => s.id as number)
    const from = order.indexOf(id)
    const to = from + body.move
    if (to < 0 || to >= order.length) return
    ;[order[from], order[to]] = [order[to]!, order[from]!]
    order.forEach((s, i) => run('UPDATE statuses SET position = ? WHERE id = ?', i, s))
  })
}

export const removeStatus = (project: number, id: number) => remove('statuses', project, id)

export function addMilestone(project: number, body: Body): void {
  run('INSERT INTO milestones (project_id, title, description, due_on) VALUES (?, ?, ?, ?)',
    project, text(body, 'title'), optionalText(body, 'description') ?? '', dueOn(body) ?? null)
  touch(project)
}

export const updateMilestone = (project: number, id: number, body: Body) =>
  update('milestones', project, id, {
    title: optionalTitle(body, 'title'), description: optionalText(body, 'description'),
    due_on: dueOn(body), closed: optionalFlag(body, 'closed'),
  })

export const removeMilestone = (project: number, id: number) => remove('milestones', project, id)

// Éléments : tâches du projet, issues et PR

/** Une valeur vide efface le champ. L'option doit appartenir au même projet. */
function option(project: number, body: Body, key: 'status' | 'milestone'): number | null | undefined {
  const value = optionalText(body, key)
  if (!value) return value === undefined ? undefined : null
  const table = key === 'status' ? 'statuses' : 'milestones'
  if (!one(`SELECT 1 FROM ${table} WHERE id = ? AND project_id = ?`, Number(value) || 0, project)) {
    throw new HttpError(422, key === 'status' ? 'Statut introuvable' : 'Jalon introuvable')
  }
  return Number(value)
}

function assign(project: number, item: number, body: Body): void {
  const logins = body.assignees
  if (logins === undefined) return
  if (!Array.isArray(logins) || !logins.every((l) => typeof l === 'string')) throw new HttpError(400, 'Champ invalide : assignees')
  run('DELETE FROM assignees WHERE item_id = ?', item)
  for (const login of new Set<string>(logins)) {
    const { changes } = run(
      `INSERT INTO assignees (item_id, user_id) SELECT ?, u.id FROM users u
       JOIN members m ON m.user_id = u.id AND m.project_id = ? WHERE u.login = ?`, item, project, login)
    if (!changes) throw new HttpError(422, `${login} n’est pas membre du projet`)
  }
}

export async function addContent(project: number, contentId: string): Promise<void> {
  const [found] = await contentsById([contentId])
  if (!found) throw new HttpError(404, 'Issue ou PR introuvable avec votre compte GitHub')
  needOwner(project, found.repo!, found.ownerId)
  const { changes } = run('INSERT INTO items (project_id, content_id) VALUES (?, ?) ON CONFLICT DO NOTHING', project, contentId)
  if (!changes) throw new HttpError(409, 'Déjà dans le projet')
  touch(project)
}

export async function addTask(project: number, body: Body): Promise<void> {
  const title = text(body, 'title')
  const source = optionalText(body, 'body') ?? ''
  const html = await markdown(source)
  tx(() => {
    const id = Number(run(
      'INSERT INTO items (project_id, title, body, body_html, status_id, milestone_id) VALUES (?, ?, ?, ?, ?, ?)',
      project, title, source, html, option(project, body, 'status') ?? null, option(project, body, 'milestone') ?? null,
    ).lastInsertRowid)
    assign(project, id, body)
    touch(project)
  })
}

export async function updateItem(project: number, id: number, body: Body): Promise<void> {
  const source = optionalText(body, 'body')
  const task = ['title', 'body', 'assignees'].some((key) => body[key] !== undefined)
  if (task && one('SELECT content_id FROM items WHERE id = ? AND project_id = ?', id, project)?.content_id) {
    throw new HttpError(422, 'Une issue ou une PR se modifie sur GitHub')
  }
  const html = source === undefined ? undefined : await markdown(source)
  tx(() => {
    update('items', project, id, {
      title: optionalTitle(body, 'title'), body: source, body_html: html,
      status_id: option(project, body, 'status'), milestone_id: option(project, body, 'milestone'),
    })
    assign(project, id, body)
  })
}

export const removeItem = (project: number, id: number) => remove('items', project, id)
