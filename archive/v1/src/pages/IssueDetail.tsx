import { LinkExternalIcon } from '@primer/octicons-react'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useParams } from 'react-router'
import type { Actor, IssueDetail } from '../../shared/types.ts'
import { get, useAction } from '../api.ts'
import {
  Ago, Avatar, Button, External, Failure, FieldSelect, Html, LabelTag, Loading, plural, ResultIcon, StateBadge,
} from '../ui.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

const REVIEWS: Record<string, string> = {
  APPROVED: 'a approuvé', CHANGES_REQUESTED: 'a demandé des modifications', DISMISSED: 'revue écartée',
}

export function IssueDetailPage() {
  const { repoOwner, repoName, item } = useParams()
  const path = `/repos/${repoOwner}/${repoName}/issues/${item}`
  const p = useCurrentProject()
  const action = useAction()
  const [comment, setComment] = useState('')
  const { data: d, error, refetch } = useQuery({
    queryKey: ['issue', repoOwner, repoName, item],
    queryFn: () => get<IssueDetail>(path),
  })
  if (error) return <Failure error={error} retry={refetch} />
  if (!d) return <Loading />

  const inProject = p.items.find((i) => i.contentId === d.id)
  const open = d.state === 'OPEN'
  const noun = d.kind === 'issue' ? 'l’issue' : 'la pull request'

  return (
    <>
      <title>{`${d.title} · ${d.repo}#${d.number}`}</title>
      <div className="issue-head">
        <h2>{d.title} <span className="muted">#{d.number}</span></h2>
        <External className="btn" href={d.url}><LinkExternalIcon /> GitHub</External>
      </div>
      <p className="issue-sub">
        <StateBadge item={d} />
        <span className="muted">
          <strong>{d.author?.login ?? 'ghost'}</strong> a ouvert {noun} <Ago date={d.createdAt} /> dans {d.repo}
          {d.diff && <> · <code>{d.diff.head}</code> → <code>{d.diff.base}</code></>}
        </span>
      </p>
      <hr />
      <div className="with-aside">
        <div>
          <Post author={d.author} date={d.createdAt} html={d.bodyHtml} />
          {d.timeline.map((c) => (
            <Post key={c.id} author={c.author} date={c.createdAt} html={c.bodyHtml} verb={c.review ? REVIEWS[c.review] : undefined} />
          ))}
          <div className="composer">
            <textarea rows={5} aria-label="Commentaire" placeholder="Ajouter un commentaire (Markdown)" value={comment}
              onChange={(e) => setComment(e.target.value)} />
            <div className="actions">
              {d.canUpdate && d.state !== 'MERGED' && (
                <Button
                  confirm={`${open ? 'Fermer' : 'Rouvrir'} ${noun} ${d.repo}#${d.number} ?`}
                  onClick={() => action('PATCH', path, { state: open ? 'closed' : 'open' }, open ? 'Fermée' : 'Rouverte')}
                >
                  {open ? 'Fermer' : 'Rouvrir'} {noun}
                </Button>
              )}
              <Button
                tone="primary"
                disabled={!comment.trim()}
                onClick={async () => {
                  const sent = await action('POST', `${path}/comments`, { body: comment }, 'Commentaire publié')
                  if (sent !== undefined) setComment('')
                }}
              >
                Commenter
              </Button>
            </div>
          </div>
        </div>
        <aside>
          {!p.standalone && (
            <>
              <h2>Projet</h2>
              {inProject ? (
                <>
                  {p.fields.map((f) => (
                    <label key={f.id}>{f.name}
                      <FieldSelect field={f} value={inProject.values[f.id]} disabled={!p.viewerCanUpdate}
                        onChange={(optionId) => void action('PATCH', '/items',
                          { projectId: p.id, itemId: inProject.id, fieldId: f.id, optionId }, `${f.name} mis à jour`)} />
                    </label>
                  ))}
                  {p.viewerCanUpdate && (
                    <Button tone="danger" confirm="Retirer cet élément du projet ? L’issue ou la PR elle-même est conservée."
                      onClick={() => action('DELETE', '/items', { projectId: p.id, itemId: inProject.id }, 'Retiré du projet')}>
                      Retirer du projet
                    </Button>
                  )}
                </>
              ) : p.viewerCanUpdate ? (
                <Button onClick={() => action('POST', '/items', { projectId: p.id, contentId: d.id }, 'Ajouté au projet')}>
                  Ajouter à {p.title}
                </Button>
              ) : <p className="muted">Pas dans ce projet</p>}
              <hr />
            </>
          )}
          <h2>Assignés</h2>
          {d.assignees.length ? d.assignees.map((a) => <p key={a.login}><Avatar actor={a} /> {a.login}</p>) : <p className="muted">Personne</p>}
          <hr />
          <h2>Labels</h2>
          <p>{d.labels.length ? d.labels.map((l) => <LabelTag key={l.name} label={l} />) : <span className="muted">Aucun</span>}</p>
          {d.milestone && <><hr /><h2>Milestone</h2><p>{d.milestone}</p></>}
          {d.diff && (
            <>
              <hr />
              <h2>Modifications</h2>
              <p><span className="fg-open">+{d.diff.additions}</span> <span className="fg-closed">−{d.diff.deletions}</span></p>
              <p className="muted">{plural(d.diff.files, 'fichier')}, {plural(d.diff.commits, 'commit')}</p>
              {d.checks && <p><ResultIcon value={d.checks} /> Vérifications</p>}
              {open && d.diff.mergeable === 'CONFLICTING' && <p className="fg-closed">Conflits à résoudre</p>}
            </>
          )}
        </aside>
      </div>
    </>
  )
}

function Post({ author, date, html, verb = 'a commenté' }: { author: Actor | null; date: string; html: string; verb?: string }) {
  return (
    <section className="box">
      <header><Avatar actor={author} /> <span><strong>{author?.login ?? 'ghost'}</strong>{' '}
        <span className="muted">{verb} <Ago date={date} /></span></span></header>
      <div className="pad">{html ? <Html html={html} /> : <em className="muted">Aucune description fournie.</em>}</div>
    </section>
  )
}
