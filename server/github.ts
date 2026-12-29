import { AsyncLocalStorage } from 'node:async_hooks'
import { config } from './config.ts'

export class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const current = new AsyncLocalStorage<string>()

/** Tous les appels à GitHub faits dans `fn` utilisent ce jeton : chacun ne voit que ce que son compte peut voir. */
export const withToken = <T>(token: string, fn: () => T): T => current.run(token, fn)

async function request(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  let res: Response
  const auth = current.getStore()
  if (!auth) throw new Error('Appel à GitHub sans jeton')
  try {
    res = await fetch(config.api + path, {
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
    throw new HttpError(502, 'GitHub est injoignable depuis le serveur.')
  }
  if (res.ok) return res

  if (res.status === 401) {
    throw new HttpError(401, 'GitHub a refusé votre session. Reconnectez-vous.')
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

function toHttpError(errors: GraphQLError[] = []): HttpError {
  const first = errors[0]
  const status = first?.type === 'NOT_FOUND' ? 404 : first?.type === 'FORBIDDEN' ? 403 : 422
  return new HttpError(status, errors.map((e) => e.message).join(' · ') || 'Réponse GitHub invalide')
}
