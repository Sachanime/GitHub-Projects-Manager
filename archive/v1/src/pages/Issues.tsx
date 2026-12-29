import {
  CheckIcon, CommentIcon, GitPullRequestIcon, IssueOpenedIcon, SearchIcon,
} from '@primer/octicons-react'
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import type { IssuePage, IssueType } from '../../shared/types.ts'
import { get, useAction } from '../api.ts'
import { useToast } from '../toast.tsx'
import {
  Ago, Avatars, Blank, Button, Failure, FormDialog, LabelTag, Loading, ResultIcon, StateIcon,
} from '../ui.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

/** Filtres conservés dans l'URL, pour que retour arrière et liens fonctionnent. */
export function useFilters() {
  const [params, setParams] = useSearchParams()
  const set = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries(changes)) v ? next.set(k, v) : next.delete(k)
    setParams(next)
  }
  return [params, set] as const
}

export function RepoFilter({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const p = useCurrentProject()
  return (
    <select aria-label="Dépôt" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Tous les dépôts</option>
      {p.repos.map((r) => <option key={r.id} value={r.nameWithOwner}>{r.nameWithOwner}</option>)}
    </select>
  )
}

const REVIEWS: Record<string, string> = {
  APPROVED: 'Approuvée', CHANGES_REQUESTED: 'Modifications demandées', REVIEW_REQUIRED: 'Revue requise',
}

export function Issues({ type }: { type: IssueType }) {
  const p = useCurrentProject()
  const [params, set] = useFilters()
  const [creating, setCreating] = useState(false)
  const repo = params.get('repo') ?? ''
  const text = params.get('q') ?? ''
  const state = params.get('state') === 'closed' ? 'closed' : 'open'
  const repos = repo ? [repo] : p.repos.map((r) => r.nameWithOwner).sort()

  const list = useInfiniteQuery({
    queryKey: ['issues', type, state, repos, text],
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({ type, state, repos: repos.join(','), q: text })
      if (pageParam) qs.set('after', pageParam)
      return get<IssuePage>(`/issues?${qs}`)
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    placeholderData: keepPreviousData,
  })
  const page = list.data?.pages[0]
  const seen = new Set<string>()
  const rows = list.data?.pages.flatMap((x) => x.rows).filter((r) => !seen.has(r.id) && seen.add(r.id)) ?? []
  const TypeIcon = type === 'issue' ? IssueOpenedIcon : GitPullRequestIcon

  return (
    <>
      <div className="toolbar">
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault()
            set({ q: String(new FormData(e.currentTarget).get('q') ?? '').trim() })
          }}
        >
          <SearchIcon />
          <input key={text} name="q" type="search" defaultValue={text} aria-label="Rechercher"
            placeholder="Rechercher : texte, label:bug, assignee:@me, author:…" />
        </form>
        <RepoFilter value={repo} onChange={(v) => set({ repo: v })} />
        {type === 'issue' && (
          <button type="button" className="btn primary" disabled={!p.repos.length} onClick={() => setCreating(true)}>
            Nouvelle issue
          </button>
        )}
      </div>
      {list.error && <Failure error={list.error} retry={list.refetch} />}
      <section className="box" aria-busy={list.isFetching}>
        <header>
          <button type="button" className="tab" aria-pressed={state === 'open'} onClick={() => set({ state: '' })}>
            <TypeIcon /> {page?.open ?? '…'} ouvertes
          </button>
          <button type="button" className="tab" aria-pressed={state === 'closed'} onClick={() => set({ state: 'closed' })}>
            <CheckIcon /> {page?.closed ?? '…'} fermées
          </button>
        </header>
        {list.isLoading && <Loading />}
        {rows.map((r) => (
          <article key={r.id} className="row">
            <StateIcon item={r} />
            <div className="grow">
              <Link className="title" to={`${p.base}/items/${r.repo}/${r.number}`}>{r.title}</Link>{' '}
              {r.checks && <ResultIcon value={r.checks} />}{' '}
              {r.labels.map((l) => <LabelTag key={l.name} label={l} />)}
              <br />
              <small>
                {r.repo}#{r.number} · ouverte <Ago date={r.createdAt} /> par {r.author?.login ?? 'ghost'}
                {r.review && ` · ${REVIEWS[r.review] ?? r.review}`}
              </small>
            </div>
            <Avatars actors={r.assignees} />
            <small className="aside">{r.comments > 0 && <><CommentIcon /> {r.comments}</>}</small>
          </article>
        ))}
        {page && !rows.length && (
          <Blank icon={TypeIcon} title={`Aucune ${type === 'issue' ? 'issue' : 'pull request'} ${state === 'open' ? 'ouverte' : 'fermée'}`}>
            {(text || repo) && 'Essayez d’élargir les filtres.'}
          </Blank>
        )}
      </section>
      {list.hasNextPage && <div className="more"><Button onClick={() => list.fetchNextPage()}>Charger la suite</Button></div>}
      {creating && <NewIssue repo={repo} onClose={() => setCreating(false)} />}
    </>
  )
}

function NewIssue({ repo, onClose }: { repo: string; onClose: () => void }) {
  const p = useCurrentProject()
  const action = useAction()
  const toast = useToast()
  const navigate = useNavigate()
  return (
    <FormDialog
      title="Nouvelle issue"
      submit="Créer l’issue"
      onClose={onClose}
      onSubmit={async (f) => {
        const made = await action<{ number: number; warning: string | null }>('POST', `/repos/${f.repo}/issues`, {
          title: f.title, body: f.body, projectId: f.add ? p.id : undefined,
        })
        if (!made) return false
        toast(made.warning ?? `Issue #${made.number} créée`, made.warning ? 'danger' : 'success')
        navigate(`${p.base}/items/${f.repo}/${made.number}`)
        return true
      }}
    >
      <label>Dépôt
        <select name="repo" defaultValue={repo || undefined}>
          {p.repos.filter((r) => !r.isArchived).map((r) => <option key={r.id}>{r.nameWithOwner}</option>)}
        </select>
      </label>
      <label>Titre<input name="title" required /></label>
      <label>Description (Markdown)<textarea name="body" rows={8} /></label>
      {p.viewerCanUpdate && (
        <label className="check"><input type="checkbox" name="add" defaultChecked /> Ajouter au projet {p.title}</label>
      )}
    </FormDialog>
  )
}
