import type { IncomingMessage, ServerResponse } from 'node:http'
import { HttpError, mutate, query, rest } from './github.ts'
import * as read from './queries.ts'

type Ctx = { args: string[]; params: URLSearchParams; body: Record<string, unknown> }
type Route = [method: string, pattern: RegExp, handler: (ctx: Ctx) => Promise<unknown>]

const OWNER = '([A-Za-z0-9_-]+)'
const REPO = '([A-Za-z0-9_-]+/(?!\\.{1,2}(?:/|$))[A-Za-z0-9._-]+)'
const NUM = '(\\d+)'
const PIN = new RegExp(`^${OWNER}/${NUM}$`)
const REPO_NAME = new RegExp(`^${REPO}$`)
const route = (method: string, path: string, handler: Route[2]): Route => [
  method,
  new RegExp(`^/api${path}$`),
  handler,
]

function str(body: Ctx['body'], key: string): string {
  const value = body[key]
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `Champ requis : ${key}`)
  return value
}

function repoList(params: URLSearchParams): string[] {
  const repos = (params.get('repos') ?? '').split(',').filter(Boolean)
  if (!repos.every((r) => REPO_NAME.test(r))) throw new HttpError(400, 'Nom de dépôt invalide')
  return repos
}

const addItem = (projectId: string, contentId: string) =>
  mutate(
    `mutation($input: AddProjectV2ItemByIdInput!) { addProjectV2ItemById(input: $input) { item { id } } }`,
    { projectId, contentId },
  )

const routes: Route[] = [
  // Projets
  route('GET', '/home', () => read.home()),
  route('GET', '/shared', ({ params }) => {
    const pins = (params.get('pins') ?? '').split(',').filter(Boolean).slice(0, 50)
    return read.shared(pins.map((pin) => {
      const match = PIN.exec(pin)
      if (!match) throw new HttpError(400, 'Projet épinglé invalide')
      return { owner: match[1]!, number: Number(match[2]) }
    }))
  }),
  route('POST', '/projects', async ({ body }) => {
    const data = await mutate(
      `mutation($input: CreateProjectV2Input!) { createProjectV2(input: $input) { projectV2 { number } } }`,
      { ownerId: str(body, 'ownerId'), title: str(body, 'title') },
    )
    return data.createProjectV2.projectV2
  }),
  route('GET', `/projects/${OWNER}/${NUM}`, ({ args }) => read.project(args[0]!, Number(args[1]))),
  route('PATCH', '/projects', async ({ body }) => {
    const input: Record<string, unknown> = { projectId: str(body, 'projectId') }
    for (const key of ['title', 'shortDescription', 'readme']) {
      if (typeof body[key] === 'string') input[key] = body[key]
    }
    for (const key of ['public', 'closed']) if (typeof body[key] === 'boolean') input[key] = body[key]
    await mutate(`mutation($input: UpdateProjectV2Input!) { updateProjectV2(input: $input) { clientMutationId } }`, input)
  }),

  // Dépôts
  route('GET', '/repos', () => read.allRepos()),
  route('POST', '/projects/repos', async ({ body }) => {
    const input = { projectId: str(body, 'projectId'), repositoryId: str(body, 'repositoryId') }
    await (body.linked === false
      ? mutate(`mutation($input: UnlinkProjectV2FromRepositoryInput!) { unlinkProjectV2FromRepository(input: $input) { clientMutationId } }`, input)
      : mutate(`mutation($input: LinkProjectV2ToRepositoryInput!) { linkProjectV2ToRepository(input: $input) { clientMutationId } }`, input))
  }),

  // Éléments du projet
  route('POST', '/items', ({ body }) => addItem(str(body, 'projectId'), str(body, 'contentId'))),
  route('POST', '/items/draft', ({ body }) =>
    mutate(`mutation($input: AddProjectV2DraftIssueInput!) { addProjectV2DraftIssue(input: $input) { clientMutationId } }`, {
      projectId: str(body, 'projectId'),
      title: str(body, 'title'),
    }),
  ),
  route('PATCH', '/items', async ({ body }) => {
    const input = { projectId: str(body, 'projectId'), itemId: str(body, 'itemId'), fieldId: str(body, 'fieldId') }
    await (body.optionId
      ? mutate(`mutation($input: UpdateProjectV2ItemFieldValueInput!) { updateProjectV2ItemFieldValue(input: $input) { clientMutationId } }`, {
          ...input,
          value: { singleSelectOptionId: str(body, 'optionId') },
        })
      : mutate(`mutation($input: ClearProjectV2ItemFieldValueInput!) { clearProjectV2ItemFieldValue(input: $input) { clientMutationId } }`, input))
  }),
  route('DELETE', '/items', ({ body }) =>
    mutate(`mutation($input: DeleteProjectV2ItemInput!) { deleteProjectV2Item(input: $input) { deletedItemId } }`, {
      projectId: str(body, 'projectId'),
      itemId: str(body, 'itemId'),
    }),
  ),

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
  route('POST', `/repos/${REPO}/issues`, async ({ args, body }) => {
    const created = await rest(`/repos/${args[0]}/issues`, {
      method: 'POST',
      body: { title: str(body, 'title'), body: typeof body.body === 'string' ? body.body : '' },
    })
    // L'issue existe déjà à ce stade : on signale l'échec d'ajout sans faire croire que rien n'a été créé.
    let warning: string | null = null
    if (typeof body.projectId === 'string') {
      await addItem(body.projectId, created.node_id).catch((e: Error) => {
        warning = `Issue créée, mais non ajoutée au projet : ${e.message}`
      })
    }
    return { number: created.number, warning }
  }),
  route('POST', `/repos/${REPO}/issues/${NUM}/comments`, async ({ args, body }) => {
    await rest(`/repos/${args[0]}/issues/${args[1]}/comments`, { method: 'POST', body: { body: str(body, 'body') } })
  }),
  route('PATCH', `/repos/${REPO}/issues/${NUM}`, async ({ args, body }) => {
    const state = str(body, 'state')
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

/**
 * Le serveur agit avec le jeton de l'utilisateur : il ne doit répondre qu'à sa propre page.
 * Host bloque le DNS rebinding ; Origin et Content-Type bloquent les requêtes d'autres sites.
 */
function guard(req: IncomingMessage): void {
  const host = req.headers.host ?? ''
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) throw new HttpError(403, 'Hôte refusé')
  if (req.method === 'GET') return
  const origin = req.headers.origin
  if (origin && origin !== `http://${host}`) throw new HttpError(403, 'Origine refusée')
  if (!req.headers['content-type']?.startsWith('application/json')) throw new HttpError(415, 'JSON attendu')
  if (process.env.READ_ONLY === '1') throw new HttpError(403, 'Application en lecture seule (READ_ONLY=1)')
}

export async function handleApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const send = (status: number, data: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
    res.end(JSON.stringify(data ?? null))
  }
  try {
    guard(req)
    const url = new URL(req.url ?? '/', 'http://localhost')
    for (const [method, pattern, handler] of routes) {
      const match = method === req.method && pattern.exec(url.pathname)
      if (!match) continue
      const body = method === 'GET' ? {} : await readBody(req)
      return send(200, await handler({ args: match.slice(1), params: url.searchParams, body }))
    }
    send(404, { error: 'Route inconnue' })
  } catch (e) {
    if (!(e instanceof HttpError)) console.error(e)
    send(e instanceof HttpError ? e.status : 500, { error: e instanceof Error ? e.message : String(e) })
  }
}
