import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Role } from '../shared/types.ts'
import * as auth from './auth.ts'
import { config } from './config.ts'
import { HttpError, query, rest, withToken } from './github.ts'
import * as projects from './projects.ts'
import * as read from './queries.ts'
import { setup, setupInfo } from './setup.ts'

type Ctx = { user: auth.User; args: string[]; params: URLSearchParams; body: Record<string, unknown> }
type Handler = (ctx: Ctx) => unknown
type Route = [method: string, pattern: RegExp, handler: Handler]

const REPO = '([A-Za-z0-9_-]+/(?!\\.{1,2}(?:/|$))[A-Za-z0-9._-]+)'
const NUM = '(\\d{1,15})'
const REPO_NAME = new RegExp(`^${REPO}$`)
const route = (method: string, path: string, handler: Handler): Route => [method, new RegExp(`^/api${path}$`), handler]

/** Route d'un projet : le rôle du membre est vérifié avant d'appeler `handler`. */
const project = (
  method: string, min: Role, path: string,
  handler: (project: number, ctx: Ctx, target: number) => unknown,
): Route =>
  route(method, `/projects/${NUM}${path}`, (ctx) => {
    const id = Number(ctx.args[0])
    projects.need(ctx.user, id, min)
    return handler(id, ctx, Number(ctx.args[1]))
  })

/** Route d'administration du serveur. */
const admin = (method: string, path: string, handler: Handler): Route =>
  route(method, `/admin${path}`, (ctx) => {
    if (!ctx.user.admin) throw new HttpError(403, 'Réservé aux administrateurs du serveur')
    return handler(ctx)
  })

function flag(body: Ctx['body'], key: string): boolean {
  const value = body[key]
  if (typeof value !== 'boolean') throw new HttpError(400, `Champ invalide : ${key}`)
  return value
}

function repoList(params: URLSearchParams): string[] {
  const repos = (params.get('repos') ?? '').split(',').filter(Boolean)
  if (!repos.every((r) => REPO_NAME.test(r))) throw new HttpError(400, 'Nom de dépôt invalide')
  return repos
}

const routes: Route[] = [
  route('GET', '/me', ({ user }) => ({ id: user.id, login: user.login, avatarUrl: user.avatar_url, admin: !!user.admin })),

  // Comptes autorisés
  admin('GET', '/users', () => auth.users()),
  admin('POST', '/users', ({ body }) => auth.allowUser(projects.text(body, 'login').replace(/^@/, ''))),
  admin('PATCH', `/users/${NUM}`, ({ args, body }) => auth.setAdmin(Number(args[0]), flag(body, 'admin'))),
  admin('DELETE', `/users/${NUM}`, ({ args, user }) => auth.removeUser(Number(args[0]), user)),

  // Projets
  route('GET', '/projects', ({ user }) => projects.listProjects(user)),
  route('POST', '/projects', ({ user, body }) => projects.createProject(user, body)),
  project('GET', 'read', '', (id, { user }) => projects.readProject(user, id)),
  project('PATCH', 'admin', '', (id, { body }) => projects.updateProject(id, body)),
  project('DELETE', 'admin', '', (id) => projects.deleteProject(id)),
  project('POST', 'admin', '/members', (id, { body }) => projects.addMember(id, body)),
  project('PATCH', 'admin', `/members/${NUM}`, (id, { body }, member) => projects.setRole(id, member, projects.role(body))),
  // Chacun peut quitter un projet ; retirer quelqu'un d'autre demande d'en être administrateur.
  project('DELETE', 'read', `/members/${NUM}`, (id, { user }, member) => {
    if (member !== user.id) projects.need(user, id, 'admin')
    projects.removeMember(id, member)
  }),
  project('POST', 'write', '/repos', (id, { body }) => projects.linkRepo(id, body)),
  project('POST', 'admin', '/statuses', (id, { body }) => projects.addStatus(id, body)),
  project('PATCH', 'admin', `/statuses/${NUM}`, (id, { body }, status) => projects.updateStatus(id, status, body)),
  project('DELETE', 'admin', `/statuses/${NUM}`, (id, _, status) => projects.removeStatus(id, status)),
  project('POST', 'write', '/milestones', (id, { body }) => projects.addMilestone(id, body)),
  project('PATCH', 'write', `/milestones/${NUM}`, (id, { body }, milestone) => projects.updateMilestone(id, milestone, body)),
  project('DELETE', 'write', `/milestones/${NUM}`, (id, _, milestone) => projects.removeMilestone(id, milestone)),
  project('POST', 'write', '/items', (id, { body }) => projects.addContent(id, projects.text(body, 'contentId'))),
  project('POST', 'write', '/tasks', (id, { body }) => projects.addTask(id, body)),
  project('PATCH', 'write', `/items/${NUM}`, (id, { body }, item) => projects.updateItem(id, item, body)),
  project('DELETE', 'write', `/items/${NUM}`, (id, _, item) => projects.removeItem(id, item)),

  // Dépôts
  route('GET', '/repos', () => read.allRepos()),

  // Issues et pull requests
  route('GET', '/issues', ({ params }) =>
    read.issues({
      type: params.get('type') === 'pr' ? 'pr' : 'issue',
      state: params.get('state') === 'closed' ? 'closed' : 'open',
      repos: repoList(params),
      text: params.get('q')?.trim() ?? '',
      after: params.get('after'),
    }),
  ),
  route('GET', `/repos/${REPO}/issues/${NUM}`, ({ args }) => {
    const [owner, name] = args[0]!.split('/') as [string, string]
    return read.issue(owner, name, Number(args[1]))
  }),
  route('POST', `/repos/${REPO}/issues`, async ({ args, body, user }) => {
    if (typeof body.projectId === 'number') projects.need(user, body.projectId, 'write')
    const created = await rest(`/repos/${args[0]}/issues`, {
      method: 'POST',
      body: { title: projects.text(body, 'title'), body: typeof body.body === 'string' ? body.body : '' },
    })
    // L'issue existe déjà à ce stade : on signale l'échec d'ajout sans faire croire que rien n'a été créé.
    let warning: string | null = null
    if (typeof body.projectId === 'number') {
      await projects.addContent(body.projectId, created.node_id).catch((e: Error) => {
        warning = `Issue créée, mais non ajoutée au projet : ${e.message}`
      })
    }
    return { number: created.number, warning }
  }),
  route('POST', `/repos/${REPO}/issues/${NUM}/comments`, async ({ args, body }) => {
    await rest(`/repos/${args[0]}/issues/${args[1]}/comments`, { method: 'POST', body: { body: projects.text(body, 'body') } })
  }),
  route('PATCH', `/repos/${REPO}/issues/${NUM}`, async ({ args, body }) => {
    const state = projects.text(body, 'state')
    if (state !== 'open' && state !== 'closed') throw new HttpError(400, 'État invalide')
    await rest(`/repos/${args[0]}/issues/${args[1]}`, { method: 'PATCH', body: { state } })
  }),

  // Workflows
  route('GET', '/workflows', ({ params }) => read.workflows(repoList(params))),
  route('GET', '/runs', ({ params }) =>
    read.runs({
      repos: repoList(params),
      workflow: Number(params.get('workflow')) || null,
      status: params.get('status'),
      page: Math.max(1, Number(params.get('page')) || 1),
    }),
  ),
  route('POST', `/repos/${REPO}/runs/${NUM}/(rerun|rerun-failed-jobs|cancel)`, async ({ args }) => {
    await rest(`/repos/${args[0]}/actions/runs/${args[1]}/${args[2]}`, { method: 'POST' })
  }),
  route('PUT', `/repos/${REPO}/workflows/${NUM}/(enable|disable)`, async ({ args }) => {
    await rest(`/repos/${args[0]}/actions/workflows/${args[1]}/${args[2]}`, { method: 'PUT' })
  }),
  route('POST', `/repos/${REPO}/workflows/${NUM}/dispatch`, async ({ args }) => {
    const { data } = await query(
      `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { defaultBranchRef { name } } }`,
      { owner: args[0]!.split('/')[0], name: args[0]!.split('/')[1] },
    )
    const ref = data.repository?.defaultBranchRef?.name
    if (!ref) throw new HttpError(422, 'Ce dépôt n’a pas de branche par défaut')
    await rest(`/repos/${args[0]}/actions/workflows/${args[1]}/dispatches`, { method: 'POST', body: { ref } })
  }),
]

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > 1_000_000) throw new HttpError(413, 'Requête trop volumineuse')
    chunks.push(chunk)
  }
  if (!size) return {}
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {}
  throw new HttpError(400, 'JSON invalide')
}

/** Le cookie identifie le membre : une écriture ne doit pouvoir venir que des pages de ce serveur. */
function guard(req: IncomingMessage): void {
  if (req.method === 'GET') return
  const origin = req.headers.origin
  // Avant la configuration, l'adresse n'est pas connue : c'est le code des logs qui protège.
  if (config.ready && origin && origin !== config.origin) {
    throw new HttpError(403, `Origine refusée : ce serveur est configuré pour ${config.origin} (PUBLIC_URL)`)
  }
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'JSON attendu')
}

export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const send = (status: number, data: unknown, cookie?: string) => {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...(cookie ? { 'set-cookie': cookie } : {}),
    })
    res.end(JSON.stringify(data ?? null))
  }
  let session: ReturnType<typeof auth.currentSession> = null
  try {
    guard(req)
    const url = new URL(req.url ?? '/', 'http://localhost')
    const { pathname, searchParams: params } = url
    if (!config.ready) {
      if (pathname !== '/api/setup') return send(503, { error: 'Serveur à configurer' })
      return send(200, req.method === 'POST' ? await setup(await readBody(req)) : setupInfo())
    }
    if (req.method === 'GET' && pathname === '/api/auth/login') return auth.startLogin(res, params.get('next'))
    if (req.method === 'GET' && pathname === '/api/auth/callback') return await auth.finishLogin(req, res, params)

    if (pathname === '/api/setup') return send(404, { error: 'Le serveur est déjà configuré' })

    session = auth.currentSession(req)
    if (!session) return send(401, { error: 'Connexion requise' })
    const { user, token } = session
    if (req.method === 'POST' && pathname === '/api/auth/logout') return send(200, null, await auth.logout(session))

    for (const [method, pattern, handler] of routes) {
      const match = method === req.method && pattern.exec(pathname)
      if (!match) continue
      const body = method === 'GET' ? {} : await readBody(req)
      return send(200, await withToken(token, async () => handler({ user, args: match.slice(1), params, body })))
    }
    send(404, { error: 'Route inconnue' })
  } catch (e) {
    if (!(e instanceof HttpError)) {
      console.error(e)
      return send(500, { error: 'Erreur interne du serveur' })
    }
    // Jeton révoqué côté GitHub : la session ne sert plus à rien.
    send(e.status, { error: e.message }, e.status === 401 && session ? auth.endSession(session.hash) : undefined)
  }
}
