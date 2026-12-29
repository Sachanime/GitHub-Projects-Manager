import { MarkGithubIcon } from '@primer/octicons-react'
import { useLocation } from 'react-router'

const REASONS: Record<string, string> = {
  denied: 'Ce compte GitHub n’est pas autorisé sur ce serveur. Demandez à un administrateur de l’ajouter.',
  cancelled: 'Connexion annulée.',
  expired: 'La demande de connexion a expiré. Réessayez.',
  error: 'GitHub n’a pas pu confirmer la connexion. Réessayez.',
}

export function LoginPage() {
  const { pathname, search } = useLocation()
  const params = new URLSearchParams(search)
  const reason = REASONS[params.get('login') ?? '']
  params.delete('login')
  const next = pathname + (params.size ? `?${params}` : '')
  return (
    <main className="login">
      <title>Connexion · GitHub Projects Manager</title>
      <MarkGithubIcon size={48} />
      <h1>GitHub Projects Manager</h1>
      {reason && <div className="flash attention" role="alert"><span>{reason}</span></div>}
      <p><a className="btn primary" href={`/api/auth/login?next=${encodeURIComponent(next)}`}>
        <MarkGithubIcon /> Se connecter avec GitHub</a></p>
      <p className="muted">L’accès est réservé aux comptes autorisés par l’administrateur du serveur.</p>
    </main>
  )
}
