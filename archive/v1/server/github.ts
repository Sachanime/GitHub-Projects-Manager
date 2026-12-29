import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const API = process.env.GITHUB_API_URL ?? 'https://api.github.com'
const exec = promisify(execFile)

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

let cached: Promise<string> | null = null

/** Le jeton reste côté serveur : il n'est jamais transmis au navigateur. */
function token(): Promise<string> {
  const fromEnv = process.env.GITHUB_TOKEN || process.env.GH_TOKEN
  if (fromEnv) return Promise.resolve(fromEnv)
  cached ??= exec('gh', ['auth', 'token', '--hostname', 'github.com']).then(
    ({ stdout }) => stdout.trim(),
    () => {
      cached = null
      throw new HttpError(
        401,
        'Aucun jeton GitHub trouvé. Lancez « gh auth login -s project » ou définissez GITHUB_TOKEN.',
      )
    },
  )
  return cached
}

async function request(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  let res: Response
  const auth = await token()
  try {
    res = await fetch(API + path, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${auth}`,
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'user-agent': 'github-projects-manager',
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(30_000),
    })
  } catch {
    throw new HttpError(502, 'GitHub est injoignable. Vérifiez votre connexion.')
  }
  if (res.ok) return res

  if (res.status === 401) {
    cached = null
    throw new HttpError(401, 'Jeton GitHub refusé ou expiré. Relancez « gh auth login -s project ».')
  }
  const data = (await res.json().catch(() => null)) as { message?: string } | null
  throw new HttpError(res.status, data?.message ?? `Erreur GitHub ${res.status}`)
}

export async function rest<T = any>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const text = await (await request(path, init)).text()
  return (text ? JSON.parse(text) : null) as T
}

export async function markdown(text: string): Promise<string> {
  if (!text.trim()) return ''
  return (await request('/markdown', { method: 'POST', body: { text, mode: 'gfm' } })).text()
}

type GraphQLError = { message: string; type?: string; path?: (string | number)[] }

/** Lecture tolérante : GitHub peut renvoyer des données partielles (SSO d'organisation, dépôt inaccessible…). */
export async function query<T = any>(
  text: string,
  variables: Record<string, unknown> = {},
): Promise<{ data: T; errors: GraphQLError[] }> {
  const out = await rest<{ data: T | null; errors?: GraphQLError[] }>('/graphql', {
    method: 'POST',
    body: { query: text, variables },
  })
  if (!out.data) throw toHttpError(out.errors)
  return { data: out.data, errors: out.errors ?? [] }
}

export async function mutate<T = any>(text: string, input: Record<string, unknown>): Promise<T> {
  const { data, errors } = await query<T>(text, { input })
  if (errors.length) throw toHttpError(errors)
  return data
}

function toHttpError(errors: GraphQLError[] = []): HttpError {
  const first = errors[0]
  if (first?.type === 'INSUFFICIENT_SCOPES') {
    return new HttpError(403, 'Le jeton n’a pas le scope « project ». Lancez « gh auth refresh -s project ».')
  }
  const status = first?.type === 'NOT_FOUND' ? 404 : first?.type === 'FORBIDDEN' ? 403 : 422
  return new HttpError(status, errors.map((e) => e.message).join(' · ') || 'Réponse GitHub invalide')
}
