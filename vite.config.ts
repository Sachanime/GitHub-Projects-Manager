import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// En développement, l'API est servie par le même processus que Vite.
const api = (): Plugin => ({
  name: 'gpm-api',
  async configureServer(server) {
    // Importé ici : « vite build » n'a besoin ni de configuration ni de base.
    const { handleApi } = await import('./server/api.ts')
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
