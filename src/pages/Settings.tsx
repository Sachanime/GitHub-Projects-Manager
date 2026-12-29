import { ArrowDownIcon, ArrowUpIcon } from '@primer/octicons-react'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import type { Role, Status } from '../../shared/types.ts'
import { useAction, useMe } from '../api.ts'
import { Avatar, Button, COLORS, FormDialog, ROLES } from '../ui.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

const COLOR_NAMES: Record<string, string> = {
  GRAY: 'Gris', BLUE: 'Bleu', GREEN: 'Vert', YELLOW: 'Jaune', ORANGE: 'Orange', RED: 'Rouge', PINK: 'Rose', PURPLE: 'Violet',
}

export function Settings() {
  const p = useCurrentProject()
  return (
    <div className="settings">
      {p.canAdmin && <General />}
      <Members />
      {p.canAdmin && <><Statuses /><Danger /></>}
    </div>
  )
}

function General() {
  const p = useCurrentProject()
  const action = useAction()
  const [title, setTitle] = useState(p.title)
  const [description, setDescription] = useState(p.description)
  const [readme, setReadme] = useState(p.readme)
  return (
    <>
      <h2>Général</h2>
      <label>Titre<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Description courte<input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
      <label>README (Markdown)<textarea rows={12} value={readme} onChange={(e) => setReadme(e.target.value)} /></label>
      <Button tone="primary" disabled={!title.trim()}
        onClick={() => action('PATCH', p.base, { title, description, readme }, 'Projet enregistré')}>Enregistrer</Button>
    </>
  )
}

const roleOptions = Object.entries(ROLES).map(([id, name]) => <option key={id} value={id}>{name}</option>)

function Members() {
  const p = useCurrentProject()
  const me = useMe().data
  const action = useAction()
  const navigate = useNavigate()
  const [adding, setAdding] = useState(false)
  return (
    <>
      <h2>Membres</h2>
      <section className="box">
        {p.members.map((m) => (
          <div key={m.id} className="row">
            <Avatar actor={m} size={32} />
            <div className="grow"><strong>{m.login}</strong></div>
            {p.canAdmin ? (
              <select aria-label={`Rôle de ${m.login}`} value={m.role}
                onChange={(e) => void action('PATCH', `${p.base}/members/${m.id}`, { role: e.target.value as Role }, 'Rôle modifié')}>
                {roleOptions}
              </select>
            ) : <span className="pill">{ROLES[m.role]}</span>}
            {m.id === me?.id ? (
              <Button tone="danger" confirm={`Quitter le projet « ${p.title} » ?`}
                onClick={async () => {
                  if ((await action('DELETE', `${p.base}/members/${m.id}`, {}, 'Projet quitté')) !== undefined) navigate('/')
                }}>Quitter</Button>
            ) : p.canAdmin && (
              <Button tone="danger" confirm={`Retirer ${m.login} du projet ?`}
                onClick={() => action('DELETE', `${p.base}/members/${m.id}`, {}, 'Membre retiré')}>Retirer</Button>
            )}
          </div>
        ))}
      </section>
      {p.canAdmin && <Button onClick={() => setAdding(true)}>Ajouter un membre</Button>}
      {adding && (
        <FormDialog title="Ajouter un membre" submit="Ajouter" onClose={() => setAdding(false)}
          onSubmit={async (f) => (await action('POST', `${p.base}/members`, f, 'Membre ajouté')) !== undefined}>
          <label>Compte GitHub<input name="login" required autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
          <label>Rôle<select name="role" defaultValue="write">{roleOptions}</select></label>
          <p className="muted">Le compte doit déjà être autorisé sur ce serveur.</p>
        </FormDialog>
      )}
    </>
  )
}

function Statuses() {
  const p = useCurrentProject()
  const action = useAction()
  const [editing, setEditing] = useState<Status | 'new' | null>(null)
  const edited = editing === 'new' ? null : editing
  const move = (s: Status, by: -1 | 1) => action('PATCH', `${p.base}/statuses/${s.id}`, { move: by })
  return (
    <>
      <h2>Statuts du tableau</h2>
      <section className="box">
        {p.statuses.map((s, i) => (
          <div key={s.id} className="row">
            <div className="grow"><i className="dot" style={{ background: COLORS[s.color] }} /> <strong>{s.name}</strong>{' '}
              {s.done && <span className="pill">Final</span>}</div>
            <Button aria-label={`Monter ${s.name}`} disabled={!i} onClick={() => move(s, -1)}><ArrowUpIcon /></Button>
            <Button aria-label={`Descendre ${s.name}`} disabled={i === p.statuses.length - 1} onClick={() => move(s, 1)}><ArrowDownIcon /></Button>
            <Button onClick={() => setEditing(s)}>Modifier</Button>
          </div>
        ))}
        {!p.statuses.length && <div className="row muted">Aucun statut</div>}
      </section>
      <Button onClick={() => setEditing('new')}>Ajouter un statut</Button>
      {editing && (
        <FormDialog
          title={edited ? 'Modifier le statut' : 'Nouveau statut'}
          submit={edited ? 'Enregistrer' : 'Ajouter'}
          onClose={() => setEditing(null)}
          onSubmit={async ({ name, color, done }) => {
            const body = { name, color, done: !!done }
            return (await (edited
              ? action('PATCH', `${p.base}/statuses/${edited.id}`, body, 'Statut enregistré')
              : action('POST', `${p.base}/statuses`, body, 'Statut ajouté'))) !== undefined
          }}
          extra={edited && (
            <Button tone="danger" confirm={`Supprimer le statut « ${edited.name} » ? Ses éléments n’auront plus de statut.`}
              onClick={async () => {
                if ((await action('DELETE', `${p.base}/statuses/${edited.id}`, {}, 'Statut supprimé')) !== undefined) setEditing(null)
              }}>Supprimer</Button>
          )}
        >
          <label>Nom<input name="name" required defaultValue={edited?.name} /></label>
          <label>Couleur
            <select name="color" defaultValue={edited?.color ?? 'GRAY'}>
              {Object.entries(COLOR_NAMES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="check"><input type="checkbox" name="done" defaultChecked={edited?.done} />
            Statut final : ses éléments comptent comme terminés dans les jalons</label>
        </FormDialog>
      )}
    </>
  )
}

function Danger() {
  const p = useCurrentProject()
  const action = useAction()
  const navigate = useNavigate()
  return (
    <>
      <h2 className="fg-closed">Zone sensible</h2>
      <section className="box">
        <div className="row">
          <div className="grow"><strong>{p.closed ? 'Rouvrir' : 'Fermer'} le projet</strong><br />
            <small>Un projet fermé garde son contenu et peut être rouvert.</small></div>
          <Button tone="danger" confirm={`${p.closed ? 'Rouvrir' : 'Fermer'} le projet « ${p.title} » ?`}
            onClick={() => action('PATCH', p.base, { closed: !p.closed }, p.closed ? 'Projet rouvert' : 'Projet fermé')}>
            {p.closed ? 'Rouvrir' : 'Fermer'}
          </Button>
        </div>
        <div className="row">
          <div className="grow"><strong>Supprimer le projet</strong><br />
            <small>Définitif : tâches, jalons et README sont perdus. Rien n’est supprimé sur GitHub.</small></div>
          <Button tone="danger" confirm={`Supprimer DÉFINITIVEMENT le projet « ${p.title} » ?`}
            onClick={async () => {
              if ((await action('DELETE', p.base, {}, 'Projet supprimé')) !== undefined) navigate('/')
            }}>
            Supprimer
          </Button>
        </div>
      </section>
    </>
  )
}
