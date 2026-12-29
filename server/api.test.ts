import assert from 'node:assert/strict'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, beforeEach, test } from 'node:test'

// Faux GitHub : les tests ne touchent jamais au vrai compte.
type Call = { method: string; path: string; body: any; token: string }
let calls: Call[] = []
let reply: (c: Call) => { status?: number; body: unknown }
let github: Server
let app: Server
let base = ''
const dataDir = mkdtempSync(join(tmpdir(), 'gpm-test-'))

const listen = (s: Server) =>
  new Promise<string>((ok) =>
    s.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)),
  )
async function text(req: IncomingMessage) {
  let out = ''
  for await (const c of req) out += c
  return out
}


const IDS: Record<string, number> = { patron: 1, alice: 2, bob: 3, intrus: 4 }
const account = (login: string) => ({ id: IDS[login], login, avatar_url: 'https://a/x', type: 'User' })
/** R1 est à patron, R2 à bob, R3 à une organisation. */
const OWNERS: Record<string, object> = { R1: { databaseId: 1 }, R2: { databaseId: 3 }, R3: {} }
/** Dépôts et issues que chaque compte peut voir sur le faux GitHub. */
const visible: Record<string, string[]> = { patron: ['R1', 'I1'], alice: ['R1', 'R2', 'R3', 'I1', 'I2'], bob: [] }
const repoNode = (id: string) => ({
  id, nameWithOwner: `autre/${id}`, owner: OWNERS[id], description: null, isPrivate: true, isArchived: false, isFork: false, url: '', pushedAt: null,
  stargazerCount: 0, primaryLanguage: null, issues: { totalCount: 0 }, pullRequests: { totalCount: 0 },
})
const issueNode = (id: string) => ({
  __typename: 'Issue', id, title: `Secret ${id}`, number: 1, state: 'OPEN', repository: { id: `R${id[1]}`, nameWithOwner: `autre/R${id[1]}`, owner: OWNERS[`R${id[1]}`] },
})

function fakeGitHub(c: Call): { status?: number; body: unknown } {
  const login = c.token.replace('jeton-', '')
  if (c.path === '/login/oauth/access_token') return { body: { access_token: `jeton-${c.body.code}` } }
  if (c.path === '/user') return { body: account(login) }
  if (c.path.startsWith('/users/')) {
    const who = c.path.slice(7)
    return IDS[who] ? { body: account(who) } : { status: 404, body: { message: 'Not Found' } }
  }
  if (c.path === '/markdown') return { body: 'html' }
  if (c.path === '/graphql' && c.body.variables.ids) {
    const make = c.body.query.includes('on Repository') ? repoNode : issueNode
    return { body: { data: { nodes: c.body.variables.ids.map((id: string) => (visible[login]?.includes(id) ? make(id) : null)) } } }
  }
  return { body: { data: {} } }
}

before(async () => {
  github = createServer(async (req, res) => {
    const raw = await text(req)
    const token = (req.headers.authorization ?? '').replace('Bearer ', '')
    const c = { method: req.method!, path: req.url!, body: raw ? JSON.parse(raw) : null, token }
    calls.push(c)
    const { status = 200, body } = reply(c)
    res.writeHead(status).end(JSON.stringify(body))
  })
  const url = await listen(github)
  Object.assign(process.env, {
    GITHUB_API_URL: url, GITHUB_URL: url, GITHUB_CLIENT_ID: 'id', GITHUB_CLIENT_SECRET: 'secret-oauth',
    ADMIN_LOGIN: 'Patron', APP_SECRET: 'x'.repeat(32), DATA_DIR: dataDir,
  })
  // PUBLIC_URL doit être connu avant de charger l'application.
  let handle: typeof import('./api.ts').handleApi
  app = createServer((req, res) => void handle(req, res))
  base = await listen(app)
  process.env.PUBLIC_URL = base
  handle = (await import('./api.ts')).handleApi
  cookies.patron = (await login('patron')).session!
  for (const who of ['alice', 'bob']) {
    assert.equal((await send('POST', '/admin/users', { login: who })).status, 200)
    cookies[who] = (await login(who)).session!
  }
})
after(async () => {
  github.close()
  app.close()
  ;(await import('./db.ts')).closeDb()
  rmSync(dataDir, { recursive: true })
})
beforeEach(() => { calls = []; reply = fakeGitHub })
reply = fakeGitHub

const cookies: Record<string, string> = {}

const send = (method: string, path: string, body: unknown = {}, headers: Record<string, string> = {}, as = 'patron') =>
  fetch(`${base}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie: cookies[as] ?? '', ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  })
const as = (who: string, method: string, path: string, body?: unknown) => send(method, path, body, {}, who)
const json = async (res: Promise<Response>): Promise<any> => (await res).json()

/** Parcourt la connexion comme un navigateur ; sur le faux GitHub, le code est le nom du compte. */
async function login(who: string, next = '/', tamper = false) {
  const start = await fetch(`${base}/api/auth/login?next=${encodeURIComponent(next)}`, { redirect: 'manual' })
  const authorize = new URL(start.headers.get('location')!)
  const flow = start.headers.getSetCookie()[0]!.split(';')[0]!
  const state = tamper ? 'x' : authorize.searchParams.get('state')
  const back = await fetch(`${base}/api/auth/callback?code=${who}&state=${state}`, { redirect: 'manual', headers: { cookie: flow } })
  const set = back.headers.getSetCookie().find((c) => c.startsWith('gpm='))
  return { session: set?.split(';')[0], set, location: back.headers.get('location'), authorize }
}

async function newProject(members: Record<string, string> = {}): Promise<string> {
  const { id } = await json(send('POST', '/projects', { title: 'P' }))
  for (const [who, role] of Object.entries(members)) {
    assert.equal((await send('POST', `/projects/${id}/members`, { login: who, role })).status, 200)
  }
  return `/projects/${id}`
}

test('seul un compte autorisé peut se connecter', async () => {
  const denied = await login('intrus')
  assert.equal(denied.session, undefined)
  assert.equal(denied.location, `${base}/?login=denied`)
  assert.ok(calls.some((c) => c.method === 'DELETE' && c.path === '/applications/id/token'), 'le jeton refusé est révoqué')

  const ok = await login('alice', '/projects/3?x=1')
  assert.equal(ok.location, `${base}/projects/3?x=1`)
  assert.match(ok.set!, /HttpOnly; SameSite=Lax/)
  assert.equal(ok.authorize.searchParams.get('code_challenge_method'), 'S256')
})

test('la connexion refuse un state falsifié et une redirection externe', async () => {
  const bad = await login('alice', '/', true)
  assert.equal(bad.session, undefined)
  assert.equal(calls.length, 0)
  for (const next of ['https://evil.com', '//evil.com', '/\\evil.com']) {
    assert.ok((await login('alice', next)).location!.startsWith(base), next)
  }
})

test('sans session, rien n’est accessible', async () => {
  for (const path of ['/me', '/projects', '/repos', '/admin/users', '/runs?repos=a/b']) {
    assert.equal((await as('personne', 'GET', path)).status, 401, path)
  }
  assert.equal(calls.length, 0)
})

test('le jeton GitHub n’est ni renvoyé ni stocké en clair', async () => {
  assert.doesNotMatch(await (await send('GET', '/me')).text(), /jeton/)
  for (const file of ['gpm.db', 'gpm.db-wal']) {
    assert.doesNotMatch(readFileSync(join(dataDir, file), 'latin1'), /jeton-/, file)
  }
})

test('seul un administrateur du serveur gère les comptes, et il en reste toujours un', async () => {
  assert.equal((await as('alice', 'GET', '/admin/users')).status, 403)
  assert.equal((await as('alice', 'POST', '/admin/users', { login: 'intrus' })).status, 403)
  assert.equal((await send('DELETE', '/admin/users/1')).status, 422)
  assert.equal((await send('PATCH', '/admin/users/1', { admin: false })).status, 422)
  assert.equal((await send('POST', '/admin/users', { login: 'fantome' })).status, 404)
  assert.equal((await send('POST', '/admin/users', { login: 'alice' })).status, 409)
})

test('retirer un compte coupe sa session et transmet ses projets', async () => {
  await send('POST', '/admin/users', { login: 'intrus' })
  cookies.intrus = (await login('intrus')).session!
  const { id } = await json(as('intrus', 'POST', '/projects', { title: 'Orphelin' }))
  assert.equal((await send('DELETE', '/admin/users/4')).status, 200)
  assert.equal((await as('intrus', 'GET', '/me')).status, 401)
  assert.equal((await login('intrus')).session, undefined)
  assert.equal((await json(send('GET', `/projects/${id}`))).role, 'admin')
})

test('les rôles d’un projet sont respectés', async () => {
  const p = await newProject({ alice: 'write' })
  assert.equal((await as('bob', 'GET', p)).status, 404)
  assert.equal((await as('bob', 'POST', `${p}/tasks`, { title: 'T' })).status, 404)
  assert.equal((await json(as('bob', 'GET', '/projects'))).some((x: any) => `/projects/${x.id}` === p), false)

  await send('POST', `${p}/members`, { login: 'bob', role: 'read' })
  assert.equal((await as('bob', 'GET', p)).status, 200)
  assert.equal((await as('bob', 'POST', `${p}/tasks`, { title: 'T' })).status, 403)
  assert.equal((await as('bob', 'POST', `/repos/a/b/issues`, { title: 'T', projectId: Number(p.slice(10)) })).status, 403)
  assert.equal(calls.some((c) => c.path === '/repos/a/b/issues'), false, 'aucune issue créée sans droit sur le projet')

  assert.equal((await as('alice', 'POST', `${p}/tasks`, { title: 'T' })).status, 200)
  for (const [method, path, body] of [
    ['PATCH', '', { title: 'x' }], ['DELETE', '', {}], ['POST', '/members', { login: 'bob', role: 'admin' }],
    ['PATCH', '/members/2', { role: 'admin' }], ['DELETE', '/members/3', {}], ['POST', '/statuses', { name: 'x' }],
  ] as const) assert.equal((await as('alice', method, p + path, body)).status, 403, `${method} ${path}`)

  assert.equal((await as('bob', 'DELETE', `${p}/members/3`)).status, 200, 'chacun peut quitter un projet')
  assert.equal((await send('DELETE', `${p}/members/1`)).status, 422, 'le dernier administrateur reste')
  assert.equal((await send('PATCH', `${p}/members/1`, { role: 'read' })).status, 422)
  assert.equal((await send('POST', `${p}/members`, { login: 'intrus', role: 'read' })).status, 404)
})

test('un administrateur du serveur administre tous les projets', async () => {
  const { id } = await json(as('alice', 'POST', '/projects', { title: 'À alice' }))
  const p = `/projects/${id}`
  assert.equal((await as('bob', 'GET', p)).status, 404)
  const seen = await json(send('GET', p))
  assert.equal(seen.role, 'admin')
  assert.deepEqual(seen.members.map((m: any) => m.login), ['alice'], 'sans en devenir membre')
  const listed = (who: string) => json(as(who, 'GET', '/projects')).then((l) => l.find((x: any) => x.id === id)?.role)
  assert.deepEqual(await Promise.all(['patron', 'alice', 'bob'].map(listed)), ['admin', 'admin', undefined])
  assert.equal((await send('PATCH', p, { title: 'Renommé' })).status, 200)
  // L'accès au projet ne donne aucun droit de plus sur les dépôts.
  assert.equal((await send('POST', `${p}/repos`, { repositoryId: 'R1' })).status, 403)

  await send('PATCH', '/admin/users/3', { admin: true })
  assert.equal((await as('bob', 'GET', p)).status, 200)
  await send('PATCH', '/admin/users/3', { admin: false })
  assert.equal((await as('bob', 'GET', p)).status, 404, 'perdu avec les droits d’administration')
  assert.equal((await send('GET', '/projects/99999')).status, 404)
})

test('un membre ne voit pas ce que GitHub lui cache', async () => {
  const p = await newProject({ alice: 'write', bob: 'read' })
  assert.equal((await as('alice', 'POST', `${p}/repos`, { repositoryId: 'R2', linked: true })).status, 200)
  assert.equal((await send('POST', `${p}/repos`, { repositoryId: 'R2' })).status, 404)
  for (const contentId of ['I1', 'I2']) assert.equal((await as('alice', 'POST', `${p}/items`, { contentId })).status, 200)
  assert.equal((await as('alice', 'POST', `${p}/items`, { contentId: 'I1' })).status, 409)

  const seen = await json(as('alice', 'GET', p))
  assert.deepEqual(seen.repos.map((r: any) => [r.id, r.linked]).sort(), [['R1', false], ['R2', true]])
  const res = await as('bob', 'GET', p)
  const raw = await res.text()
  assert.doesNotMatch(raw, /Secret|autre/)
  const hidden = JSON.parse(raw)
  assert.deepEqual(hidden.items.map((i: any) => i.kind), ['redacted', 'redacted'])
  assert.deepEqual(hidden.hiddenRepos, ['R2'])
})

test('un dépôt n’est accessible que si son propriétaire est membre du projet', async () => {
  const p = await newProject({ alice: 'write' })
  const link = (repositoryId: string) => as('alice', 'POST', `${p}/repos`, { repositoryId })
  assert.equal((await link('R2')).status, 403)
  assert.equal((await link('R3')).status, 403, 'organisation')
  assert.equal((await as('alice', 'POST', `${p}/items`, { contentId: 'I2' })).status, 403)

  await send('POST', `${p}/members`, { login: 'bob', role: 'read' })
  assert.equal((await link('R2')).status, 200)
  assert.equal((await as('alice', 'POST', `${p}/items`, { contentId: 'I2' })).status, 200)
  assert.equal((await json(as('alice', 'GET', p))).repos.length, 1)

  await as('bob', 'DELETE', `${p}/members/3`)
  const data = await json(as('alice', 'GET', p))
  assert.deepEqual(data.repos, [])
  assert.deepEqual(data.blockedRepos.map((r: any) => r.id), ['R2'])
  assert.equal(data.items[0].kind, 'redacted')
  assert.doesNotMatch(JSON.stringify(data.items), /Secret/)
})

test('tâches, statuts et jalons', async () => {
  const p = await newProject({ alice: 'write' })
  const other = await newProject()
  await send('POST', `${p}/milestones`, { title: 'V1', dueOn: '2027-02-01' })
  assert.equal((await send('POST', `${p}/milestones`, { title: 'V1', dueOn: '2027-02-31' })).status, 400)
  let data = await json(send('GET', p))
  const [todo, doing] = data.statuses
  const milestone = String(data.milestones[0].id)
  await send('POST', `${p}/tasks`, { title: 'T', body: '**b**', status: String(todo.id), milestone, assignees: ['alice'] })
  data = await json(send('GET', p))
  const item = data.items[0]
  assert.deepEqual(item.values, { status: String(todo.id), milestone })
  assert.deepEqual(item.assignees.map((a: any) => a.login), ['alice'])
  assert.deepEqual(data.fields.map((f: any) => f.id), ['status', 'milestone'])

  assert.equal((await send('PATCH', `${p}/items/${item.id}`, { status: String(doing.id) })).status, 200)
  const foreign = (await json(send('GET', other))).statuses[0].id
  assert.equal((await send('PATCH', `${p}/items/${item.id}`, { status: String(foreign) })).status, 422)
  assert.equal((await send('PATCH', `${other}/items/${item.id}`, { status: '' })).status, 404)
  assert.equal((await send('PATCH', `${p}/items/${item.id}`, { title: 'X', assignees: ['bob'] })).status, 422)

  await send('PATCH', `${p}/statuses/${doing.id}`, { move: -1 })
  await send('DELETE', `${p}/milestones/${milestone}`)
  await send('DELETE', `${p}/members/2`)
  data = await json(send('GET', p))
  assert.deepEqual(data.statuses.map((s: any) => s.name), ['En cours', 'À faire', 'Terminé'])
  assert.equal(data.items[0].title, 'T', 'une modification refusée est entièrement annulée')
  assert.deepEqual(data.items[0].values, { status: String(doing.id) })
  assert.deepEqual(data.items[0].assignees, [])
})

test('refuse les écritures venant d’un autre site', async () => {
  const body = { title: 'T' }
  assert.equal((await send('POST', '/projects', body, { origin: 'http://evil.com' })).status, 403)
  assert.equal((await send('POST', '/projects', body, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await send('POST', '/projects', body, { origin: base })).status, 200)
})

test('refuse les noms de dépôt invalides', async () => {
  for (const repo of ['../x', 'a/..', 'a/b/c', 'a/b is:open']) {
    assert.equal((await send('GET', `/runs?repos=${encodeURIComponent(repo)}`)).status, 400, repo)
  }
  assert.equal((await send('PATCH', '/repos/a/%2e%2e/issues/1', { state: 'open' })).status, 404)
  assert.equal(calls.length, 0)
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

test('chaque appel à GitHub utilise le jeton du membre connecté', async () => {
  await Promise.all(['patron', 'alice', 'bob'].map((who) => as(who, 'POST', `/repos/a/${who}/issues/1/comments`, { body: 'ok' })))
  for (const c of calls) assert.equal(c.path, `/repos/a/${c.token.replace('jeton-', '')}/issues/1/comments`)
  assert.equal(calls.length, 3)
})

test('signale une issue créée mais non ajoutée au projet', async () => {
  const p = await newProject()
  reply = (c) => (c.path === '/repos/a/b/issues' ? { status: 201, body: { number: 12, node_id: 'inconnu' } } : fakeGitHub(c))
  const data = await json(send('POST', '/repos/a/b/issues', { title: 'T', projectId: Number(p.slice(10)) }))
  assert.equal(data.number, 12)
  assert.match(data.warning, /non ajoutée/)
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

test('un jeton révoqué sur GitHub met fin à la session', async () => {
  cookies.temp = (await login('bob')).session!
  reply = () => ({ status: 401, body: { message: 'Bad credentials' } })
  assert.equal((await as('temp', 'GET', '/repos')).status, 401)
  reply = fakeGitHub
  assert.equal((await as('temp', 'GET', '/me')).status, 401)
  assert.equal((await as('bob', 'GET', '/me')).status, 200, 'les autres sessions restent valides')
})

test('la déconnexion révoque le jeton', async () => {
  cookies.temp = (await login('bob')).session!
  calls = []
  assert.equal((await as('temp', 'POST', '/auth/logout')).status, 200)
  assert.deepEqual(calls.map((c) => [c.path, c.body.access_token]), [['/applications/id/token', 'jeton-bob']])
  assert.equal((await as('temp', 'GET', '/me')).status, 401)
})
