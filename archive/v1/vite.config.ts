import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { handleApi } from './server/api.ts'

// En développement, l'API est servie par le même processus que Vite.
const api = (): Plugin => ({
  name: 'gpm-api',
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      if (req.url?.startsWith('/api/')) void handleApi(req, res)
      else next()
    })
  },
})

export default defineConfig({
  plugins: [react(), api()],
  server: { host: '127.0.0.1', port: 4180 },
})
