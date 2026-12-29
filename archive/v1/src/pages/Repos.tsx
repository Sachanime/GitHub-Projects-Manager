import {
  GitPullRequestIcon, IssueOpenedIcon, LinkIcon, LockIcon, PlayIcon, ProjectIcon, RepoForkedIcon, RepoIcon, SearchIcon,
  StarIcon,
} from '@primer/octicons-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { Repo } from '../../shared/types.ts'
import { useAction, useAllRepos } from '../api.ts'
import { Ago, Blank, Button, COLORS, External, FormDialog, Html, plural } from '../ui.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

export function Repos() {
  const p = useCurrentProject()
  const action = useAction()
  const [text, setText] = useState('')
  const [linking, setLinking] = useState(false)
  const { base } = p
  const rows = p.repos.filter((r) =>
    `${r.nameWithOwner} ${r.description ?? ''}`.toLowerCase().includes(text.trim().toLowerCase()),
  )
  const setLinked = (repositoryId: string, linked: boolean) =>
    action('POST', '/projects/repos', { projectId: p.id, repositoryId, linked }, linked ? 'Dépôt lié' : 'Dépôt dissocié')

  return (
    <div className="with-aside">
      <div>
        <div className="toolbar">
          <label className="search">
            <SearchIcon />
            <input type="search" placeholder="Rechercher un dépôt" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {!p.standalone && (
            <button type="button" className="btn primary" onClick={() => setLinking(true)}><LinkIcon /> Lier un dépôt</button>
          )}
        </div>
        <section className="box">
          <header><strong>{plural(rows.length, 'dépôt')}</strong></header>
          {rows.map((r) => {
            const filter = `?repo=${encodeURIComponent(r.nameWithOwner)}`
            const [owner, name] = r.nameWithOwner.split('/')
            return (
              <article key={r.id} className="row">
                <span className="icon muted">{r.isFork ? <RepoForkedIcon /> : <RepoIcon />}</span>
                <div className="grow">
                  <External className="title" href={r.url}>{owner !== p.owner && `${owner}/`}{name}</External>{' '}
                  {r.isPrivate && <span className="pill"><LockIcon size={12} /> Privé</span>}{' '}
                  {r.isArchived && <span className="pill">Archivé</span>}{' '}
                  {p.attached.has(r.nameWithOwner) ? (
                    <span className="pill" title="Associé dans ce navigateur seulement">Lié dans l’application</span>
                  ) : !r.linked && !p.standalone && (
                    <span className="pill" title="Présent via un élément du projet, sans être lié au projet">Non lié</span>
                  )}
                  {r.description && <p>{r.description}</p>}
                  <small className="meta">
                    {r.language && (
                      <span><i className="dot" style={{ background: r.language.color ?? '#888' }} /> {r.language.name}</span>
                    )}
                    {r.stars > 0 && <span><StarIcon size={12} /> {r.stars}</span>}
                    {r.pushedAt && <span>mis à jour <Ago date={r.pushedAt} /></span>}
                  </small>
                </div>
                <div className="links">
                  <Link to={`${base}/issues${filter}`} title="Issues ouvertes"><IssueOpenedIcon /> {r.openIssues}</Link>
                  <Link to={`${base}/pulls${filter}`} title="Pull requests ouvertes"><GitPullRequestIcon /> {r.openPRs}</Link>
                  <Link to={`${base}/actions${filter}`} title="Workflows" aria-label="Workflows"><PlayIcon /></Link>
                  {p.attached.has(r.nameWithOwner) ? (
                    <Button onClick={() => p.attach(r.nameWithOwner, false)}>Dissocier</Button>
                  ) : p.viewerCanUpdate && (r.linked ? (
                    <Button confirm={`Dissocier ${r.nameWithOwner} du projet ?`} onClick={() => setLinked(r.id, false)}>
                      Dissocier
                    </Button>
                  ) : (
                    <Button onClick={() => (owner === p.owner ? setLinked(r.id, true) : p.attach(r.nameWithOwner, true))}>Lier</Button>
                  ))}
                </div>
              </article>
            )
          })}
          {!rows.length && (
            <Blank icon={RepoIcon} title={text ? 'Aucun résultat' : 'Aucun dépôt associé'}>
              {!text && 'Liez un dépôt pour voir ici ses issues, pull requests et workflows.'}
            </Blank>
          )}
        </section>
        {p.readmeHtml && (
          <section className="box">
            <header><strong>README</strong></header>
            <div className="pad"><Html html={p.readmeHtml} /></div>
          </section>
        )}
      </div>
      <About p={p} />
      {linking && (
        <LinkDialog onClose={() => setLinking(false)} link={async (id) => (await setLinked(id, true)) !== undefined} />
      )}
    </div>
  )
}

function About({ p }: { p: ReturnType<typeof useCurrentProject> }) {
  const status = p.fields.find((f) => f.name === 'Status') ?? p.fields[0]
  const parts = status?.options
    .map((o) => ({ ...o, count: p.items.filter((i) => i.values[status.id] === o.id).length }))
    .filter((o) => o.count)
  return (
    <aside>
      <h2>À propos</h2>
      <p>{p.shortDescription || <span className="muted">Aucune description.</span>}</p>
      {!p.standalone && (
        <>
          <p className="muted"><ProjectIcon /> {plural(p.items.length, 'élément')}</p>
          <p className="muted">Mis à jour <Ago date={p.updatedAt} /></p>
        </>
      )}
      {!!parts?.length && (
        <>
          <hr />
          <h2>{status!.name}</h2>
          <div className="bar">
            {parts.map((o) => <span key={o.id} style={{ flexGrow: o.count, background: COLORS[o.color] }} />)}
          </div>
          <ul className="legend">
            {parts.map((o) => (
              <li key={o.id}><i className="dot" style={{ background: COLORS[o.color] }} /> {o.name}{' '}
                <span className="muted">{o.count}</span></li>
            ))}
          </ul>
        </>
      )}
    </aside>
  )
}

function LinkDialog({ link, onClose }: { link: (id: string) => Promise<boolean>; onClose: () => void }) {
  const p = useCurrentProject()
  const { data, error } = useAllRepos()
  const mine = (r: Repo) => r.nameWithOwner.split('/')[0] === p.owner
  const present = new Set(p.repos.filter((r) => r.linked || p.attached.has(r.nameWithOwner)).map((r) => r.id))
  const choices = data?.filter((r) => !present.has(r.id)) ?? []
  const official = p.viewerCanUpdate ? choices.filter(mine) : []
  const local = choices.filter((r) => !mine(r))
  return (
    <FormDialog
      title="Lier un dépôt"
      submit="Lier"
      onClose={onClose}
      onSubmit={async ({ repositoryId }) => {
        const other = local.find((r) => r.id === repositoryId)
        if (!other) return link(repositoryId!)
        p.attach(other.nameWithOwner, true)
        return true
      }}
    >
      {error && <p className="fg-closed">{error.message}</p>}
      <label>Dépôt
        <select name="repositoryId" required disabled={!data}>
          {!data && <option value="">Chargement…</option>}
          {!!official.length && (
            <optgroup label={`Dépôts de ${p.owner} : lien GitHub`}>
              {official.map((r) => <option key={r.id} value={r.id}>{r.nameWithOwner}</option>)}
            </optgroup>
          )}
          {!!local.length && (
            <optgroup label="Autres propriétaires : lien dans l’application">
              {local.map((r) => <option key={r.id} value={r.id}>{r.nameWithOwner}</option>)}
            </optgroup>
          )}
        </select>
      </label>
      <p className="muted">
        GitHub ne lie un projet qu’aux dépôts du même propriétaire. Les autres sont associés seulement ici, dans ce
        navigateur ; leurs issues et PR peuvent être ajoutées au projet normalement.
      </p>
    </FormDialog>
  )
}
