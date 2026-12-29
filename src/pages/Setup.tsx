import { MarkGithubIcon } from '@primer/octicons-react'
import { useQuery } from '@tanstack/react-query'
import { get, useAction } from '../api.ts'
import { Button, External, Failure, Loading } from '../ui.tsx'
import { useState } from 'react'

/** Premier lancement : crée la configuration, protégée par le code affiché dans les logs. */
export function SetupPage() {
  const { data, error, refetch } = useQuery({ queryKey: ['setup'], queryFn: () => get<{ origin: string | null }>('/setup') })
  const action = useAction()
  const [form, setForm] = useState({ code: '', clientId: '', clientSecret: '', adminLogin: '' })
  if (!data) return error ? <div className="container"><Failure error={error} retry={refetch} /></div> : <Loading />
  const origin = data.origin ?? location.origin
  const field = (key: keyof typeof form, type = 'text') => (
    <input type={type} value={form[key]} autoComplete="off" autoCapitalize="none" spellCheck={false}
      onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
  )
  return (
    <main className="container settings">
      <title>Configuration · GitHub Projects Manager</title>
      <div className="page-head"><MarkGithubIcon size={24} /><h1>Configurer le serveur</h1></div>
      {!origin.startsWith('https:') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|$)/.test(origin) && (
        <div className="flash danger" role="alert">
          <span>Cette page n’est pas en HTTPS : le secret et les sessions circuleraient en clair. Ouvrez-la en HTTPS avant de continuer.</span>
        </div>
      )}
      <h2>1. Code de configuration</h2>
      <label>Code affiché dans les logs du serveur{field('code')}</label>

      <h2>2. OAuth App GitHub</h2>
      <p><External href="https://github.com/settings/applications/new">Créez une OAuth App sur GitHub</External> avec ces deux adresses,
        en laissant les autres options décochées :</p>
      <label>Homepage URL<input readOnly value={origin} onFocus={(e) => e.target.select()} /></label>
      <label>Authorization callback URL
        <input readOnly value={`${origin}/api/auth/callback`} onFocus={(e) => e.target.select()} /></label>
      <p>Puis cliquez sur « Generate a new client secret » et copiez les deux valeurs ici.</p>
      <label>Client ID{field('clientId')}</label>
      <label>Client secret{field('clientSecret', 'password')}</label>

      <h2>3. Administrateur</h2>
      <label>Votre compte GitHub{field('adminLogin')}</label>
      <p className="muted">Ce compte gérera les accès au serveur et verra tous les projets.</p>
      <div className="actions">
        <Button tone="primary" disabled={Object.values(form).some((v) => !v.trim())}
          onClick={() => action('POST', '/setup', { ...form, origin }, 'Serveur configuré')}>Enregistrer</Button>
      </div>
    </main>
  )
}
