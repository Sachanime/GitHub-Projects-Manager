import { LockIcon, ProjectIcon, SearchIcon } from '@primer/octicons-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { Project } from '../../shared/types.ts'
import { get, useAction, useHome, useShared } from '../api.ts'
import { useToast } from '../toast.tsx'
import { Ago, Blank, Button, Failure, FormDialog, Loading, plural, Warnings } from '../ui.tsx'

export function HomePage() {
  const home = useHome()
  const action = useAction()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [closed, setClosed] = useState(false)
  const [creating, setCreating] = useState(false)
  const [opening, setOpening] = useState(false)
  const shared = useShared()
  const toast = useToast()

  if (home.error) return <div className="container"><Failure error={home.error} retry={home.refetch} /></div>
  if (!home.data) return <Loading />
  const { owners, warnings, viewer } = home.data
  const others = shared.query.data?.projects ?? []
  const projects = [...home.data.projects, ...others].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  const foreign = new Set(others.map((p) => p.id))
  const found = projects.filter((p) => `${p.owner} ${p.title}`.toLowerCase().includes(text.trim().toLowerCase()))
  const rows = found.filter((p) => p.closed === closed)

  return (
    <div className="container">
      <title>Projets · GitHub Projects Manager</title>
      <Warnings list={warnings} />
      {shared.query.error && <Failure error={shared.query.error} retry={shared.query.refetch} />}
      {shared.query.data?.missing.filter((id) => shared.pins.includes(id)).map((id) => (
        <div key={id} className="flash attention" role="alert">
          <span>Le projet {id} n’est plus accessible avec le compte {viewer.login}.</span>
          <Button onClick={() => shared.unpin(id)}>Oublier</Button>
        </div>
      ))}
      <div className="toolbar">
        <label className="search">
          <SearchIcon />
          <input type="search" placeholder="Rechercher un projet" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <button type="button" className="btn" onClick={() => setOpening(true)}>Ouvrir par URL</button>
        <button type="button" className="btn primary" onClick={() => setCreating(true)}>Nouveau projet</button>
      </div>
      <section className="box">
        <header>
          <button type="button" className="tab" aria-pressed={!closed} onClick={() => setClosed(false)}>
            <ProjectIcon /> {plural(found.filter((p) => !p.closed).length, 'ouvert')}
          </button>
          <button type="button" className="tab" aria-pressed={closed} onClick={() => setClosed(true)}>
            {plural(found.filter((p) => p.closed).length, 'fermé')}
          </button>
        </header>
        {rows.map((p) => (
          <article key={p.id} className="row">
            <span className="icon muted"><ProjectIcon /></span>
            <div className="grow">
              <Link className="title" to={`/${p.owner}/${p.number}`}>{p.title}</Link>{' '}
              {!p.public && <span className="pill"><LockIcon size={12} /> Privé</span>}{' '}
              {foreign.has(p.id) && <span className="pill">Partagé</span>}
              {p.shortDescription && <p>{p.shortDescription}</p>}
              <small>{p.owner} #{p.number} · mis à jour <Ago date={p.updatedAt} /></small>
            </div>
            {shared.pins.includes(`${p.owner}/${p.number}`) && (
              <Button title="Ne plus mémoriser ce projet ouvert par URL" onClick={() => shared.unpin(`${p.owner}/${p.number}`)}>
                Oublier
              </Button>
            )}
            <small className="aside">{plural(p.repoCount, 'dépôt')}<br />{plural(p.itemCount, 'élément')}</small>
          </article>
        ))}
        {!rows.length && <Blank icon={ProjectIcon} title={text ? 'Aucun résultat' : 'Aucun projet ici'} />}
      </section>
      {opening && (
        <FormDialog
          title="Ouvrir un projet partagé"
          submit="Ouvrir"
          onClose={() => setOpening(false)}
          onSubmit={async ({ url }) => {
            const m = /^(?:(?:https?:\/\/)?github\.com\/(?:users|orgs)\/([\w-]+)\/projects\/(\d+)(?:[/?#].*)?|([\w-]+)\/(\d+))$/.exec(url!.trim())
            if (!m) {
              toast('Adresse attendue : https://github.com/users/NOM/projects/1', 'danger')
              return false
            }
            const [owner, number] = [m[1] ?? m[3], m[2] ?? m[4]]
            try {
              const p = await get<Project>(`/projects/${owner}/${number}`)
              if (!owners.some((o) => o.login === p.owner)) shared.pin(`${p.owner}/${p.number}`)
              navigate(`/${p.owner}/${p.number}`)
              return true
            } catch (e) {
              toast(`Impossible d’ouvrir ${owner}/${number} avec le compte ${viewer.login} : ${(e as Error).message}`, 'danger')
              return false
            }
          }}
        >
          <label>Adresse du projet<input name="url" required placeholder="https://github.com/users/NOM/projects/1" /></label>
          <p className="muted">Il sera mémorisé dans ce navigateur et affiché dans la liste.</p>
        </FormDialog>
      )}
      {creating && (
        <FormDialog
          title="Nouveau projet"
          submit="Créer le projet"
          onClose={() => setCreating(false)}
          onSubmit={async ({ ownerId, title }) => {
            const p = await action<{ number: number }>('POST', '/projects', { ownerId, title }, 'Projet créé')
            if (p) navigate(`/${owners.find((o) => o.id === ownerId)!.login}/${p.number}`)
            return !!p
          }}
        >
          <label>Propriétaire
            <select name="ownerId">
              {owners.filter((o) => o.canCreate).map((o) => <option key={o.id} value={o.id}>{o.login}</option>)}
            </select>
          </label>
          <label>Titre<input name="title" required /></label>
        </FormDialog>
      )}
    </div>
  )
}
