import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Les variables déjà définies priment sur le fichier .env.
try {
  process.loadEnvFile()
} catch {}

type Saved = { origin?: string; clientId?: string; clientSecret?: string; adminLogin?: string; secret?: string }

const env = (name: string) => process.env[name]?.trim() || undefined
const dataDir = env('DATA_DIR') ?? 'data'
/** Réglages saisis dans la page de configuration. Les variables d'environnement priment. */
const file = join(dataDir, 'config.json')
mkdirSync(dataDir, { recursive: true, mode: 0o700 })

function load(): Saved {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw e
  }
  return JSON.parse(text)
}
let saved = load()

/** Écrit à côté puis renomme : une coupure ne peut pas laisser un fichier à moitié écrit. */
export function saveConfig(changes: Saved): void {
  const next = { ...saved, ...changes }
  writeFileSync(`${file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 })
  renameSync(`${file}.tmp`, file)
  saved = next
}

/** `null` si ce n'est pas l'adresse d'un site, sans chemin. */
export function parseOrigin(text: string): string | null {
  try {
    const url = new URL(text)
    return /^https?:$/.test(url.protocol) && url.pathname === '/' && !url.search && !url.username ? url.origin : null
  } catch {
    return null
  }
}

const publicUrl = env('PUBLIC_URL')
const fixedOrigin = publicUrl === undefined ? undefined : parseOrigin(publicUrl)
if (fixedOrigin === null) throw new Error('Configuration : PUBLIC_URL doit être une adresse http(s) sans chemin.')

const secret = env('APP_SECRET')
if (secret && secret.length < 32) throw new Error('Configuration : APP_SECRET doit faire au moins 32 caractères.')
if (!secret && !saved.secret) saveConfig({ secret: randomBytes(32).toString('hex') })

export const config = {
  dataDir,
  github: process.env.GITHUB_URL ?? 'https://github.com',
  api: process.env.GITHUB_API_URL ?? 'https://api.github.com',
  /** Chiffre les jetons GitHub dans la base. */
  secret: secret ?? saved.secret!,
  /** Adresse imposée par PUBLIC_URL, s'il y en a une. */
  fixedOrigin,
  /** Adresse à laquelle les navigateurs joignent le serveur, sans barre finale. */
  get origin() { return fixedOrigin ?? saved.origin ?? `http://localhost:${env('PORT') ?? 4180}` },
  get secure() { return this.origin.startsWith('https:') },
  get clientId() { return env('GITHUB_CLIENT_ID') ?? saved.clientId ?? '' },
  get clientSecret() { return env('GITHUB_CLIENT_SECRET') ?? saved.clientSecret ?? '' },
  /** Compte qui devient administrateur tant que le serveur n'en a aucun. */
  get adminLogin() { return (env('ADMIN_LOGIN') ?? saved.adminLogin ?? '').toLowerCase() },
  get ready() { return !!(this.clientId && this.clientSecret && this.adminLogin) },
}
