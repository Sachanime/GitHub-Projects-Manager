import { PlusIcon, ProjectIcon, SearchIcon } from '@primer/octicons-react'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router'
import type { Project, ProjectItem } from '../../shared/types.ts'
import { useAction } from '../api.ts'
import { Avatars, Blank, COLORS, FieldSelect, FormDialog, LabelTag, StateIcon } from '../ui.tsx'
import { RepoFilter, useFilters } from './Issues.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

export function Board() {
  const p = useCurrentProject()
  const client = useQueryClient()
  const action = useAction()
  const [params, set] = useFilters()
  const [text, setText] = useState('')
  const [over, setOver] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const repo = params.get('repo') ?? ''
  const field =
    p.fields.find((f) => f.id === params.get('field')) ?? p.fields.find((f) => f.name === 'Status') ?? p.fields[0]
  if (!field) return <Blank icon={ProjectIcon} title="Ce projet n’a aucun champ à choix unique" />

  const items = p.items.filter(
    (i) => (!repo || i.repo === repo) && i.title.toLowerCase().includes(text.trim().toLowerCase()),
  )
  const known = new Set(field.options.map((o) => o.id))
  const columns = [{ id: '', name: `Aucun ${field.name}`, color: 'GRAY' }, ...field.options].map((o) => ({
    ...o,
    items: items.filter((i) => (o.id ? i.values[field.id] === o.id : !known.has(i.values[field.id] ?? ''))),
  }))

  const move = async (itemId: string, optionId: string) => {
    const item = p.items.find((i) => i.id === itemId)
    if (!item || (item.values[field.id] ?? '') === optionId) return
    const key = ['project', p.owner, String(p.number)]
    // Déplacement immédiat à l'écran ; en cas d'échec, on relit l'état réel.
    await client.cancelQueries({ queryKey: key })
    client.setQueryData<Project>(key, (old) => old && {
      ...old,
      items: old.items.map((i) => (i.id === itemId ? { ...i, values: { ...i.values, [field.id]: optionId } } : i)),
    })
    const ok = await action('PATCH', '/items', { projectId: p.id, itemId, fieldId: field.id, optionId })
    if (ok === undefined) void client.invalidateQueries({ queryKey: key })
  }

  return (
    <>
      <div className="toolbar">
        <label className="search">
          <SearchIcon />
          <input type="search" placeholder="Filtrer les éléments" value={text} onChange={(e) => setText(e.target.value)} />
        </label>
        <RepoFilter value={repo} onChange={(v) => set({ repo: v })} />
        {p.fields.length > 1 && (
          <select aria-label="Colonnes" value={field.id} onChange={(e) => set({ field: e.target.value })}>
            {p.fields.map((f) => <option key={f.id} value={f.id}>Colonnes : {f.name}</option>)}
          </select>
        )}
        {p.viewerCanUpdate && (
          <button type="button" className="btn primary" onClick={() => setAdding(true)}><PlusIcon /> Brouillon</button>
        )}
      </div>
      <div className="board">
        {columns.filter((c) => c.id || c.items.length).map((c) => (
          <section
            key={c.id}
            className={over === c.id ? 'column over' : 'column'}
            onDragOver={(e) => { e.preventDefault(); setOver(c.id) }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
            onDrop={(e) => { e.preventDefault(); setOver(null); void move(e.dataTransfer.getData('text/plain'), c.id) }}
          >
            <h2><i className="dot" style={{ background: COLORS[c.color] }} /> {c.name} <span className="counter">{c.items.length}</span></h2>
            {c.items.map((i) => (
              <Card key={i.id} i={i} p={p} draggable={p.viewerCanUpdate}>
                <FieldSelect field={field} value={i.values[field.id]} disabled={!p.viewerCanUpdate} onChange={(v) => void move(i.id, v)} />
              </Card>
            ))}
          </section>
        ))}
      </div>
      {adding && (
        <FormDialog title="Nouveau brouillon" submit="Ajouter" onClose={() => setAdding(false)}
          onSubmit={async ({ title }) =>
            (await action('POST', '/items/draft', { projectId: p.id, title }, 'Brouillon ajouté')) !== undefined}>
          <label>Titre<input name="title" required /></label>
        </FormDialog>
      )}
    </>
  )
}

function Card({ i, p, draggable, children }: {
  i: ProjectItem; p: Project; draggable: boolean; children: React.ReactNode
}) {
  return (
    <article className="card" draggable={draggable} onDragStart={(e) => e.dataTransfer.setData('text/plain', i.id)}>
      <small><StateIcon item={i} /> {i.repo ? `${i.repo.split('/')[1]} #${i.number}` : 'Brouillon'}</small>
      {i.repo
        ? <Link draggable={false} to={`/${p.owner}/${p.number}/items/${i.repo}/${i.number}`}>{i.title}</Link>
        : <span>{i.title}</span>}
      {!!i.labels.length && <div>{i.labels.map((l) => <LabelTag key={l.name} label={l} />)}</div>}
      <footer>{children}<Avatars actors={i.assignees} /></footer>
    </article>
  )
}
