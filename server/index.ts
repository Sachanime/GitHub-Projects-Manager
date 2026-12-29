import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { handleApi } from './api.ts'
import { config } from './config.ts'
import { closeDb } from './db.ts'

const DIST = fileURLToPath(new URL('../dist', import.meta.url))
const PORT = Number(process.env.PORT) || 4180
const HOST = process.env.HOST?.trim() || '127.0.0.1'
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
}
const CSP =
  "default-src 'self'; img-src 'self' https: data:; media-src https:; style-src 'self' 'unsafe-inline'; " +
  "object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'"

const server = createServer(async (req, res) => {
  if (req.url?.startsWith('/api/')) return handleApi(req, res)

  let path = '/'
  try {
    path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
  } catch {}
  const asset = normalize(join(DIST, path))
  // Toute URL sans fichier correspondant est une route de l'interface.
  const file = asset.startsWith(DIST + sep) && TYPES[extname(asset)] ? asset : join(DIST, 'index.html')
  const content = await readFile(file).catch(() => null)
  if (!content) return res.writeHead(404).end('Introuvable (lancez « npm run build »)')
  res.writeHead(200, {
    'content-type': TYPES[extname(file)]!,
    'content-security-policy': CSP,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
  })
  res.end(content)
}).listen(PORT, HOST, () => console.log(`GitHub Projects Manager : ${config.origin} (écoute sur ${HOST}:${PORT})`))

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    server.close(() => {
      closeDb()
      process.exit(0)
    })
    server.closeIdleConnections()
    setTimeout(() => process.exit(0), 5000).unref()
  })
}
