import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('configuration au premier lancement', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'gpm-setup-'))
  const listen = async (s: ReturnType<typeof createServer>) => {
    await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok))
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`
  }
  const good = `Basic ${Buffer.from('bonid:bonsecret').toString('base64')}`
  const github = createServer((req, res) => {
    const known = req.headers.authorization === good
    const status = !known ? 401 : req.url === '/users/Patron' ? 200 : 404
    res.writeHead(status).end('{}')
  })
  const url = await listen(github)
  // Vides plutôt qu'absentes : un vrai fichier .env ne doit pas être utilisé ici.
  Object.assign(process.env, {
    GITHUB_API_URL: url, GITHUB_URL: url, DATA_DIR: dir,
    PUBLIC_URL: '', GITHUB_CLIENT_ID: '', GITHUB_CLIENT_SECRET: '', ADMIN_LOGIN: '', APP_SECRET: '',
  })
  const log = t.mock.method(console, 'log', () => {})
  const { handleApi } = await import('./api.ts')
  const code = /[0-9a-f]{32}/.exec(String(log.mock.calls[0]!.arguments[0]))![0]
  log.mock.restore()
  const app = createServer((req, res) => void handleApi(req, res))
  const base = await listen(app)
  t.after(async () => {
    github.close()
    app.close()
    ;(await import('./db.ts')).closeDb()
    rmSync(dir, { recursive: true })
  })

  const post = (body: object) =>
    fetch(`${base}/api/setup`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(body) })
  const form = { code, origin: base, clientId: 'bonid', clientSecret: 'bonsecret', adminLogin: 'Patron' }

  assert.equal((await fetch(`${base}/api/me`)).status, 503)
  assert.equal((await fetch(`${base}/api/auth/login`, { redirect: 'manual' })).status, 503)
  assert.equal((await post({ ...form, code: 'x' })).status, 403)
  assert.equal((await post({ ...form, clientSecret: 'faux' })).status, 422)
  assert.equal((await post({ ...form, adminLogin: 'fantome' })).status, 422)
  assert.equal((await post({ ...form, origin: 'javascript:alert(1)' })).status, 400)
  assert.equal((await fetch(`${base}/api/me`)).status, 503, 'rien n’est enregistré après un échec')

  assert.equal((await post(form)).status, 200)
  assert.equal((await fetch(`${base}/api/me`)).status, 401)
  assert.equal((await post(form)).status, 404, 'impossible à refaire une fois configuré')
  assert.equal((await fetch(`${base}/api/setup`)).status, 404)
  const login = await fetch(`${base}/api/auth/login`, { redirect: 'manual' })
  const authorize = new URL(login.headers.get('location')!)
  assert.equal(authorize.searchParams.get('client_id'), 'bonid')
  assert.equal(authorize.searchParams.get('redirect_uri'), `${base}/api/auth/callback`)

  const file = join(dir, 'config.json')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.ok(JSON.parse(readFileSync(file, 'utf8')).secret.length >= 64)
})
