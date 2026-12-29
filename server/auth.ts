import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { config } from './config.ts'
import { all, one, run, tx } from './db.ts'
import { HttpError, rest, withToken } from './github.ts'

export type User = { id: number; login: string; avatar_url: string; admin: number }

const SESSION_DAYS = 30
const callback = () => `${config.origin}/api/auth/callback`
// __Host- : le navigateur refuse ce cookie s'il vient d'un sous-domaine ou sans HTTPS.
const cookieName = (name: string) => (config.secure ? `__Host-${name}` : name)
const SESSION = 'gpm'
const FLOW = 'gpm-login'

const now = () => new Date().toISOString()
const random = () => randomBytes(32).toString('base64url')
const sha256 = (text: string) => createHash('sha256').update(text).digest('base64url')

const KEY = Buffer.from(hkdfSync('sha256', config.secret, '', 'gpm-token', 32))

function encrypt(text: string): Buffer {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', KEY, iv)
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), data])
}

/** `null` si APP_SECRET a changé : la session n'est alors plus utilisable. */
function decrypt(blob: Uint8Array): string | null {
  const b = Buffer.from(blob)
  try {
    const decipher = createDecipheriv('aes-256-gcm', KEY, b.subarray(0, 12), { authTagLength: 16 })
    decipher.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([decipher.update(b.subarray(28)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

const cookie = (name: string, value: string, maxAge: number) =>
  `${cookieName(name)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${config.secure ? '; Secure' : ''}`

function readCookie(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const at = part.indexOf('=')
    if (part.slice(0, at).trim() === cookieName(name)) return part.slice(at + 1).trim()
  }
  return null
}

function redirect(res: ServerResponse, location: string, cookies: string[]): void {
  res.writeHead(302, { location, 'set-cookie': cookies, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end()
}

/** Relu à chaque requête : retirer un compte ou un droit prend effet immédiatement. */
export function currentSession(req: IncomingMessage): { user: User; token: string; hash: string } | null {
  const id = readCookie(req, SESSION)
  if (!id) return null
  const hash = sha256(id)
  const row = one(
    `SELECT u.id, u.login, u.avatar_url, u.admin, s.token FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.hash = ? AND s.expires_at > ?`, hash, now())
  const token = row && decrypt(row.token)
  if (!token) return null
  return { user: { id: row.id, login: row.login, avatar_url: row.avatar_url, admin: row.admin }, token, hash }
}

/** Sans effet si GitHub ne répond pas : la session locale est supprimée de toute façon. */
async function revoke(token: string): Promise<void> {
  await fetch(`${config.api}/applications/${config.clientId}/token`, {
    method: 'DELETE',
    headers: {
      authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64')}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'user-agent': 'github-projects-manager',
    },
    body: JSON.stringify({ access_token: token }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {})
}

export function endSession(hash: string): string {
  run('DELETE FROM sessions WHERE hash = ?', hash)
  return cookie(SESSION, '', 0)
}

export async function logout(session: { hash: string; token: string }): Promise<string> {
  const cleared = endSession(session.hash)
  await revoke(session.token)
  return cleared
}

/** Le retour après connexion ne peut mener que vers ce serveur. */
function safeReturn(next: string | null): string {
  try {
    const url = new URL(next ?? '/', config.origin)
    if (url.origin === config.origin) return url.href
  } catch {}
  return config.origin
}

export function startLogin(res: ServerResponse, next: string | null): void {
  const [state, verifier] = [random(), random()]
  const url = new URL(`${config.github}/login/oauth/authorize`)
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: callback(),
    scope: 'repo read:org',
    state,
    code_challenge: sha256(verifier),
    code_challenge_method: 'S256',
  }).toString()
  redirect(res, url.href, [cookie(FLOW, `${state}.${verifier}.${Buffer.from(safeReturn(next)).toString('base64url')}`, 600)])
}

async function exchange(code: string, verifier: string): Promise<string> {
  const out = (await fetch(`${config.github}/login/oauth/access_token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/json' },
    body: JSON.stringify({
      client_id: config.clientId, client_secret: config.clientSecret, code,
      redirect_uri: callback(), code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(15_000),
  }).then((r) => r.json())) as { access_token?: string; error?: string }
  if (!out.access_token) throw new Error(`échange OAuth refusé : ${out.error ?? 'réponse invalide'}`)
  return out.access_token
}

function admit(gh: { id: number; login: string; avatar_url: string }): boolean {
  return tx(() => {
    const known = run('UPDATE users SET login = ?, avatar_url = ?, last_login_at = ? WHERE id = ?',
      gh.login, gh.avatar_url, now(), gh.id).changes
    if (known) return true
    if (gh.login.toLowerCase() !== config.adminLogin || one('SELECT 1 FROM users WHERE admin = 1')) return false
    run('INSERT INTO users (id, login, avatar_url, admin, created_at, last_login_at) VALUES (?, ?, ?, 1, ?, ?)',
      gh.id, gh.login, gh.avatar_url, now(), now())
    return true
  })
}

export async function finishLogin(req: IncomingMessage, res: ServerResponse, params: URLSearchParams): Promise<void> {
  const [state = '', verifier = '', next = ''] = (readCookie(req, FLOW) ?? '').split('.', 3)
  const done = (path: string, cookies: string[] = []) =>
    redirect(res, path, [cookie(FLOW, '', 0), ...cookies])
  const failed = (reason: string) => done(`${config.origin}/?login=${reason}`)

  const received = Buffer.from(params.get('state') ?? '')
  const expected = Buffer.from(state)
  if (!state || received.length !== expected.length || !timingSafeEqual(received, expected)) return failed('expired')
  const code = params.get('code')
  if (!code) return failed('cancelled')

  try {
    const token = await exchange(code, verifier)
    const gh = await withToken(token, () => rest('/user'))
    if (!admit(gh)) {
      await revoke(token)
      return failed('denied')
    }
    const id = random()
    run('DELETE FROM sessions WHERE expires_at <= ?', now())
    run('INSERT INTO sessions (hash, user_id, token, expires_at) VALUES (?, ?, ?, ?)',
      sha256(id), gh.id, encrypt(token), new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString())
    done(safeReturn(Buffer.from(next, 'base64url').toString()), [cookie(SESSION, id, SESSION_DAYS * 86_400)])
  } catch (e) {
    console.error('Connexion :', e instanceof Error ? e.message : e)
    failed('error')
  }
}

// Comptes autorisés (réservé aux administrateurs du serveur ; vérifié par la route)

export const users = () =>
  all('SELECT id, login, avatar_url, admin, last_login_at FROM users ORDER BY login COLLATE NOCASE').map((u) => ({
    id: u.id, login: u.login, avatarUrl: u.avatar_url, admin: !!u.admin, lastLoginAt: u.last_login_at,
  }))

export async function allowUser(login: string): Promise<{ login: string }> {
  if (!/^[A-Za-z0-9_-]+$/.test(login)) throw new HttpError(400, 'Nom de compte GitHub invalide')
  const gh = await rest(`/users/${login}`).catch((e) => {
    throw e instanceof HttpError && e.status === 404 ? new HttpError(404, `Le compte GitHub « ${login} » n’existe pas`) : e
  })
  if (gh.type !== 'User') throw new HttpError(422, `« ${login} » n’est pas un compte personnel`)
  const { changes } = run(
    'INSERT INTO users (id, login, avatar_url, created_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING',
    gh.id, gh.login, gh.avatar_url, now())
  if (!changes) throw new HttpError(409, `${gh.login} est déjà autorisé`)
  return { login: gh.login }
}

function keepOneAdmin(id: number): void {
  if (!one('SELECT 1 FROM users WHERE id = ?', id)) throw new HttpError(404, 'Compte introuvable')
  if (!one('SELECT 1 FROM users WHERE admin = 1 AND id <> ?', id)) {
    throw new HttpError(422, 'Le serveur doit garder au moins un administrateur')
  }
}

export function setAdmin(id: number, admin: boolean): void {
  tx(() => {
    keepOneAdmin(id)
    run('UPDATE users SET admin = ? WHERE id = ?', Number(admin), id)
  })
}

/** Les projets qui perdraient leur seul administrateur passent à `by`, pour ne pas devenir inaccessibles. */
export function removeUser(id: number, by: User): void {
  const tokens = tx(() => {
    keepOneAdmin(id)
    const sessions = all<{ token: Uint8Array }>('SELECT token FROM sessions WHERE user_id = ?', id)
    run(
      `INSERT INTO members (project_id, user_id, role)
       SELECT project_id, ?, 'admin' FROM members m WHERE user_id = ? AND role = 'admin' AND NOT EXISTS (
         SELECT 1 FROM members o WHERE o.project_id = m.project_id AND o.role = 'admin' AND o.user_id <> m.user_id)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = 'admin'`, by.id, id)
    run('DELETE FROM users WHERE id = ?', id)
    return sessions.map((s) => decrypt(s.token))
  })
  for (const token of tokens) if (token) void revoke(token)
}
