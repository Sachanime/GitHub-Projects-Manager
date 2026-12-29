import {
  GitPullRequestIcon, IssueOpenedIcon, LinkIcon, LockIcon, PlayIcon, ProjectIcon, RepoForkedIcon, RepoIcon, SearchIcon,
  StarIcon,
} from '@primer/octicons-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { useAction, useAllRepos } from '../api.ts'
import { Ago, Avatars, Blank, Button, COLORS, External, FormDialog, Html, plural } from '../ui.tsx'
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
    action('POST', `${base}/repos`, { repositoryId, linked }, linked ? 'Dépôt lié' : 'Dépôt dissocié')

  return (
    <div className="with-aside">
      <div>
        <div className="toolbar">
          <label className="search">
            <SearchIcon />
            <input type="search" placeholder="Rechercher un dépôt" value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {p.canWrite && (
            <button type="button" className="btn primary" onClick={() => setLinking(true)}><LinkIcon /> Lier un dépôt</button>
          )}
        </div>
        <section className="box">
          <header><strong>{plural(rows.length, 'dépôt')}</strong></header>
          {rows.map((r) => {
            const filter = `?repo=${encodeURIComponent(r.nameWithOwner)}`
            return (
              <article key={r.id} className="row">
                <span className="icon muted">{r.isFork ? <RepoForkedIcon /> : <RepoIcon />}</span>
                <div className="grow">
                  <External className="title" href={r.url}>{r.nameWithOwner}</External>{' '}
                  {r.isPrivate && <span className="pill"><LockIcon size={12} /> Privé</span>}{' '}
                  {r.isArchived && <span className="pill">Archivé</span>}{' '}
                  {!r.linked && !p.standalone && (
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
                  {p.canWrite && (r.linked ? (
                    <Button confirm={`Dissocier ${r.nameWithOwner} du projet ?`} onClick={() => setLinked(r.id, false)}>
                      Dissocier
                    </Button>
                  ) : (
                    <Button onClick={() => setLinked(r.id, true)}>Lier</Button>
                  ))}
                </div>
              </article>
            )
          })}
          {!text && p.blockedRepos.map((r) => (
            <article key={r.id} className="row">
              <span className="icon muted"><LockIcon /></span>
              <div className="grow muted">{r.nameWithOwner} : bloqué, son propriétaire n’est pas membre du projet</div>
              {p.canWrite && (
                <Button confirm={`Dissocier ${r.nameWithOwner} du projet ?`} onClick={() => setLinked(r.id, false)}>Dissocier</Button>
              )}
            </article>
          ))}
          {!text && p.hiddenRepos.map((id) => (
            <article key={id} className="row">
              <span className="icon muted"><LockIcon /></span>
              <div className="grow muted">Dépôt lié, inaccessible avec votre compte GitHub</div>
              {p.canWrite && (
                <Button confirm="Dissocier ce dépôt du projet ?" onClick={() => setLinked(id, false)}>Dissocier</Button>
              )}
            </article>
          ))}
          {!rows.length && (!!text || !(p.hiddenRepos.length + p.blockedRepos.length)) && (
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
  const status = p.fields.find((f) => f.id === 'status')
  const parts = status?.options
    .map((o) => ({ ...o, count: p.items.filter((i) => i.values[status.id] === o.id).length }))
    .filter((o) => o.count)
  return (
    <aside>
      <h2>À propos</h2>
      <p>{p.description || <span className="muted">Aucune description.</span>}</p>
      {!p.standalone && (
        <>
          <p className="muted"><ProjectIcon /> {plural(p.items.length, 'élément')}</p>
          <p className="muted">Mis à jour <Ago date={p.updatedAt} /></p>
          <hr />
          <h2>Membres</h2>
          <p><Avatars actors={p.members} /></p>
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
  const present = new Set([...p.repos.filter((r) => r.linked), ...p.blockedRepos].map((r) => r.id))
  const members = new Set<number | null>(p.members.map((m) => m.id))
  const owners = Map.groupBy(data?.filter((r) => !present.has(r.id)) ?? [], (r) => r.nameWithOwner.split('/')[0]!)
  return (
    <FormDialog title="Lier un dépôt" submit="Lier" onClose={onClose} onSubmit={({ repositoryId }) => link(repositoryId!)}>
      {error && <p className="fg-closed">{error.message}</p>}
      <label>Dépôt
        <select name="repositoryId" required disabled={!data}>
          {!data && <option value="">Chargement…</option>}
          {[...owners].map(([owner, repos]) => (
            <optgroup key={owner} disabled={!members.has(repos[0]!.ownerId)}
              label={members.has(repos[0]!.ownerId) ? owner : `${owner} (pas membre du projet)`}>
              {repos.map((r) => <option key={r.id} value={r.id}>{r.nameWithOwner}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <p className="muted">
        Le propriétaire d’un dépôt doit être membre du projet. Un membre du projet ne voit un dépôt privé que si son compte GitHub y a accès.
      </p>
    </FormDialog>
  )
}
