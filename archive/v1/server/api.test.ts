import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, beforeEach, test } from 'node:test'

// Faux GitHub : les tests ne touchent jamais au vrai compte.
type Call = { method: string; path: string; body: any }
let calls: Call[] = []
let reply: (c: Call) => { status?: number; body: unknown }
let github: Server
let app: Server
let base = ''

const listen = (s: Server) =>
  new Promise<string>((ok) =>
    s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)),
  )
async function text(req: IncomingMessage) {
  let out = ''
  for await (const c of req) out += c
  return out
}

before(async () => {
  github = createServer(async (req, res) => {
    const raw = await text(req)
    const c = { method: req.method!, path: req.url!, body: raw ? JSON.parse(raw) : null }
    calls.push(c)
    const { status = 200, body } = reply(c)
    res.writeHead(status).end(JSON.stringify(body))
  })
  process.env.GITHUB_API_URL = await listen(github)
  process.env.GITHUB_TOKEN = 'test'
  delete process.env.READ_ONLY
  const { handleApi } = await import('./api.ts')
  app = createServer((req, res) => void handleApi(req, res))
  base = await listen(app)
})
after(() => { github.close(); app.close() })
beforeEach(() => { calls = []; reply = () => ({ body: { data: {} } }) })

const send = (method: string, path: string, body: unknown = {}, headers: Record<string, string> = {}) =>
  fetch(`${base}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  })

test('refuse les écritures venant d’un autre site', async () => {
  const body = { projectId: 'P', itemId: 'I' }
  assert.equal((await send('DELETE', '/items', body, { origin: 'http://evil.com' })).status, 403)
  assert.equal((await send('DELETE', '/items', body, { 'content-type': 'text/plain' })).status, 415)
  assert.equal(calls.length, 0)
  assert.equal((await send('DELETE', '/items', body, { origin: base })).status, 200)
})

test('refuse les noms de dépôt invalides', async () => {
  for (const repo of ['../x', 'a/..', 'a/b/c', 'a/b is:open']) {
    assert.equal((await send('GET', `/runs?repos=${encodeURIComponent(repo)}`)).status, 400, repo)
  }
  assert.equal((await send('PATCH', '/repos/a/%2e%2e/issues/1', { state: 'open' })).status, 404)
  assert.equal(calls.length, 0)
})

test('change puis efface une valeur de champ', async () => {
  const input = { projectId: 'P', itemId: 'I', fieldId: 'F' }
  await send('PATCH', '/items', { ...input, optionId: 'O' })
  await send('PATCH', '/items', { ...input, optionId: '' })
  assert.match(calls[0]!.body.query, /updateProjectV2ItemFieldValue/)
  assert.deepEqual(calls[0]!.body.variables.input, { ...input, value: { singleSelectOptionId: 'O' } })
  assert.match(calls[1]!.body.query, /clearProjectV2ItemFieldValue/)
  assert.deepEqual(calls[1]!.body.variables.input, input)
})

test('lie et dissocie un dépôt', async () => {
  await send('POST', '/projects/repos', { projectId: 'P', repositoryId: 'R', linked: true })
  await send('POST', '/projects/repos', { projectId: 'P', repositoryId: 'R', linked: false })
  assert.match(calls[0]!.body.query, /\blinkProjectV2ToRepository/)
  assert.match(calls[1]!.body.query, /unlinkProjectV2FromRepository/)
})

test('ferme une issue, commente, relance et annule un run', async () => {
  await send('PATCH', '/repos/a/b.c/issues/4', { state: 'closed' })
  await send('POST', '/repos/a/b.c/issues/4/comments', { body: 'ok' })
  await send('POST', '/repos/a/b.c/runs/9/rerun-failed-jobs')
  await send('POST', '/repos/a/b.c/runs/9/cancel')
  await send('PUT', '/repos/a/b.c/workflows/7/disable')
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    'PATCH /repos/a/b.c/issues/4',
    'POST /repos/a/b.c/issues/4/comments',
    'POST /repos/a/b.c/actions/runs/9/rerun-failed-jobs',
    'POST /repos/a/b.c/actions/runs/9/cancel',
    'PUT /repos/a/b.c/actions/workflows/7/disable',
  ])
})

test('signale une issue créée mais non ajoutée au projet', async () => {
  reply = (c) =>
    c.path === '/graphql'
      ? { body: { data: { addProjectV2ItemById: null }, errors: [{ message: 'refusé', type: 'FORBIDDEN' }] } }
      : { status: 201, body: { number: 12, node_id: 'N' } }
  const res = await send('POST', '/repos/a/b/issues', { title: 'T', projectId: 'P' })
  const data = (await res.json()) as { number: number; warning: string }
  assert.equal(res.status, 200)
  assert.equal(data.number, 12)
  assert.match(data.warning, /refusé/)
})

test('une mutation en erreur GraphQL (HTTP 200) est bien une erreur', async () => {
  reply = () => ({ body: { data: { x: null }, errors: [{ message: 'non', type: 'FORBIDDEN' }] } })
  assert.equal((await send('PATCH', '/projects', { projectId: 'P', closed: true })).status, 403)
})

test('une recherche sans dépôt n’interroge pas tout GitHub', async () => {
  assert.deepEqual(await (await send('GET', '/issues?type=issue&repos=')).json(), { rows: [], open: 0, closed: 0, next: null })
  assert.equal(calls.length, 0)
})

test('un dépôt en échec n’empêche pas d’afficher les runs des autres', async () => {
  const run = { id: 1, workflow_id: 2, name: 'CI', display_title: 't', run_number: 1, created_at: '2026-01-01T00:00:00Z' }
  reply = (c) =>
    c.path.startsWith('/repos/a/ko/') ? { status: 404, body: { message: 'Not Found' } } : { body: { total_count: 31, workflow_runs: [run] } }
  const data = (await (await send('GET', '/runs?repos=a/ok,a/ko')).json()) as any
  assert.equal(data.runs.length, 1)
  assert.deepEqual(data.more, ['a/ok'])
  assert.deepEqual(data.errors, ['a/ko : Not Found'])
})

test('trouve les projets partagés, sans les projets publics d’autrui ni les siens', async () => {
  const p = (id: string, login: string, isPublic: boolean, viewerCanUpdate: boolean) => ({
    id, number: 1, title: id, public: isPublic, viewerCanUpdate, updatedAt: '2026-01-01', owner: { login },
    repositories: { totalCount: 0 }, items: { totalCount: 0 },
  })
  const last = { hasNextPage: false, endCursor: null }
  reply = ({ body: { query: q, variables: v } }) => {
    if (q.includes('ownerAffiliations')) return { body: { data: { viewer: { repositories: { pageInfo: last, nodes: [{ owner: { login: 'ami' } }] } } } } }
    if (q.includes('recentProjects')) return { body: { data: { viewer: { recentProjects: { nodes: [p('mien', 'moi', false, true), p('prive', 'ami', false, false)] } } } } }
    if (q.includes('involves')) return { status: 500, body: { message: 'panne' } }
    if (q.includes('projectV2(number')) {
      return { body: { data: { repositoryOwner: { projectV2: v.owner === 'epingle' ? p('epingle', 'epingle', true, false) : null } } } }
    }
    if (q.includes('projectsV2(first')) {
      return { body: { data: { repositoryOwner: { projectsV2: { pageInfo: last, nodes: [p('prive', 'ami', false, false), p('public', 'ami', true, false), p('editable', 'ami', true, true)] } } } } }
    }
    return { body: { data: { viewer: { login: 'moi', organizations: { nodes: [] } } } } }
  }
  const data = (await (await send('GET', '/shared?pins=epingle/1,perdu/2')).json()) as any
  assert.deepEqual(data.projects.map((x: any) => x.id).sort(), ['editable', 'epingle', 'prive'])
  assert.deepEqual(data.missing, ['perdu/2'])
  assert.equal((await send('GET', '/shared?pins=../1')).status, 400)
})
