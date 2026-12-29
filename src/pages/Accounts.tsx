import { PersonAddIcon, ShieldLockIcon } from '@primer/octicons-react'
import { useState } from 'react'
import { useAccounts, useAction, useMe } from '../api.ts'
import { Ago, Avatar, Button, Failure, FormDialog, Loading, plural } from '../ui.tsx'

/** Comptes GitHub autorisés à se connecter au serveur. */
export function Accounts() {
  const { data, error, refetch } = useAccounts()
  const me = useMe().data
  const action = useAction()
  const [adding, setAdding] = useState(false)
  if (!data) return error ? <div className="container"><Failure error={error} retry={refetch} /></div> : <Loading />
  return (
    <div className="container">
      <title>Comptes · GitHub Projects Manager</title>
      <div className="page-head">
        <h1>Comptes autorisés</h1>
        <span className="grow" />
        <button type="button" className="btn primary" onClick={() => setAdding(true)}><PersonAddIcon /> Autoriser un compte</button>
      </div>
      <section className="box">
        <header><strong>{plural(data.length, 'compte')}</strong></header>
        {data.map((u) => (
          <article key={u.id} className="row">
            <Avatar actor={u} size={32} />
            <div className="grow">
              <strong>{u.login}</strong>{' '}
              {u.admin && <span className="pill"><ShieldLockIcon size={12} /> Administrateur</span>}<br />
              <small>{u.lastLoginAt ? <>dernière connexion <Ago date={u.lastLoginAt} /></> : 'jamais connecté'}</small>
            </div>
            <Button confirm={u.admin ? `Retirer les droits d’administration de ${u.login} ?` : `Donner à ${u.login} l’accès à tous les projets et le droit de gérer les comptes du serveur ?`}
              onClick={() => action('PATCH', `/admin/users/${u.id}`, { admin: !u.admin }, 'Droits modifiés')}>
              {u.admin ? 'Retirer l’administration' : 'Rendre administrateur'}
            </Button>
            {u.id !== me?.id && (
              <Button tone="danger"
                confirm={`Retirer ${u.login} ? Ce compte est déconnecté immédiatement et perd l’accès à tous ses projets. Ceux dont il est seul administrateur vous reviennent.`}
                onClick={() => action('DELETE', `/admin/users/${u.id}`, {}, 'Compte retiré')}>Retirer</Button>
            )}
          </article>
        ))}
      </section>
      <p className="muted">
        Un compte autorisé peut se connecter et créer des projets. Il ne voit que les siens et ceux dont il est membre.
        Un administrateur voit et gère tous les projets.
      </p>
      {adding && (
        <FormDialog title="Autoriser un compte" submit="Autoriser" onClose={() => setAdding(false)}
          onSubmit={async (f) => (await action('POST', '/admin/users', f, 'Compte autorisé')) !== undefined}>
          <label>Compte GitHub<input name="login" required autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        </FormDialog>
      )}
    </div>
  )
}
