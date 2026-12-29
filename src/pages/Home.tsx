import { PeopleIcon, ProjectIcon, SearchIcon } from '@primer/octicons-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { useAction, useMe, useProjects } from '../api.ts'
import { Ago, Blank, Failure, FormDialog, Loading, plural, ROLES } from '../ui.tsx'

export function HomePage() {
  const { data: projects, error, refetch } = useProjects()
  const viewer = useMe().data
  const action = useAction()
  const navigate = useNavigate()
  const [text, setText] = useState('')
  const [closed, setClosed] = useState(false)
  const [creating, setCreating] = useState(false)

  if (!projects) return error ? <div className="container"><Failure error={error} retry={refetch} /></div> : <Loading />
  const found = projects.filter((p) =>
    `${p.owner?.login ?? ''} ${p.title} ${p.description}`.toLowerCase().includes(text.trim().toLowerCase()))
  const rows = found.filter((p) => p.closed === closed)

  return (
    <div className="container">
      <title>Projets · GitHub Projects Manager</title>
      {error && <Failure error={error} retry={refetch} />}
      <div className="toolbar">
        <label className="search">
          <SearchIcon />
          <input type="search" placeholder="Rechercher un projet" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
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
              <Link className="title" to={`/projects/${p.id}`}>{p.title}</Link>{' '}
              {p.owner?.login !== viewer?.login && <span className="pill">Partagé</span>}{' '}
              {p.role !== 'admin' && <span className="pill">{ROLES[p.role]}</span>}
              {p.description && <p>{p.description}</p>}
              <small>{p.owner?.login} #{p.id} · mis à jour <Ago date={p.updatedAt} /></small>
            </div>
            {p.memberCount > 1 && <small title="Membres"><PeopleIcon size={12} /> {p.memberCount}</small>}
            <small className="aside">{plural(p.repoCount, 'dépôt')}<br />{plural(p.itemCount, 'élément')}</small>
          </article>
        ))}
        {!rows.length && (
          <Blank icon={ProjectIcon} title={text ? 'Aucun résultat' : 'Aucun projet ici'}>
            {!text && !closed && 'Créez un projet, ou demandez à être ajouté à un projet existant.'}
          </Blank>
        )}
      </section>
      {creating && (
        <FormDialog
          title="Nouveau projet"
          submit="Créer le projet"
          onClose={() => setCreating(false)}
          onSubmit={async (f) => {
            const p = await action<{ id: number }>('POST', '/projects', f, 'Projet créé')
            if (p) navigate(`/projects/${p.id}`)
            return !!p
          }}
        >
          <label>Titre<input name="title" required /></label>
          <label>Description courte<input name="description" /></label>
        </FormDialog>
      )}
    </div>
  )
}
