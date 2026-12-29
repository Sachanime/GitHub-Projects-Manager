import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { config, parseOrigin, saveConfig } from './config.ts'
import { HttpError } from './github.ts'
import { text } from './projects.ts'

/** Prouve que la personne qui configure a accès aux logs du serveur, donc qu'elle l'héberge. */
const code = config.ready ? null : randomBytes(16).toString('hex')
if (code) console.log(`\nServeur à configurer : ouvrez-le dans un navigateur et saisissez ce code :\n\n    ${code}\n`)

const digest = (value: string) => createHash('sha256').update(value).digest()

export const setupInfo = () => ({ origin: config.fixedOrigin ?? null })

export async function setup(body: Record<string, unknown>): Promise<void> {
  if (!code || !timingSafeEqual(digest(text(body, 'code')), digest(code))) {
    throw new HttpError(403, 'Code de configuration incorrect. Il est affiché dans les logs du serveur.')
  }
  const origin = config.fixedOrigin ?? parseOrigin(text(body, 'origin'))
  if (!origin) throw new HttpError(400, 'Adresse du serveur invalide')
  const [clientId, clientSecret] = [text(body, 'clientId'), text(body, 'clientSecret')]
  const adminLogin = text(body, 'adminLogin').replace(/^@/, '')
  if (!/^[A-Za-z0-9]+$/.test(clientId)) throw new HttpError(400, 'Client ID invalide')
  if (!/^[A-Za-z0-9_-]+$/.test(adminLogin)) throw new HttpError(400, 'Nom de compte GitHub invalide')

  // Vérifié avant d'enregistrer : une erreur ici empêcherait toute connexion ensuite.
  const headers = {
    authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
    accept: 'application/vnd.github+json',
    'content-type': 'application/json',
    'user-agent': 'github-projects-manager',
  }
  const ask = (path: string, init: RequestInit = {}) =>
    fetch(config.api + path, { ...init, headers, signal: AbortSignal.timeout(15_000) }).catch(() => {
      throw new HttpError(502, 'GitHub est injoignable depuis le serveur.')
    })
  // Un jeton inventé donne 404 (ou 422) si l'application est reconnue, 401 sinon.
  const app = await ask(`/applications/${clientId}/token`, { method: 'POST', body: JSON.stringify({ access_token: 'verification' }) })
  if (app.status !== 404 && app.status !== 422) {
    throw new HttpError(422, app.status === 401
      ? 'GitHub ne reconnaît pas ce Client ID ou ce Client secret'
      : `GitHub n’a pas pu vérifier l’application (${app.status}). Réessayez.`)
  }
  const user = await ask(`/users/${adminLogin}`)
  if (user.status === 404) throw new HttpError(422, `Le compte GitHub « ${adminLogin} » n’existe pas`)
  if (!user.ok) throw new HttpError(502, `GitHub n’a pas pu vérifier le compte (${user.status}). Réessayez.`)

  if (config.ready) throw new HttpError(409, 'Le serveur est déjà configuré')
  saveConfig({ origin, clientId, clientSecret, adminLogin })
}
