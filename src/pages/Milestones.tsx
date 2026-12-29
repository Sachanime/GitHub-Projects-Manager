import { CheckIcon, MilestoneIcon } from '@primer/octicons-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { Milestone, ProjectItem } from '../../shared/types.ts'
import { useAction } from '../api.ts'
import { Blank, Button, COLORS, FormDialog, plural } from '../ui.tsx'
import { useFilters } from './Issues.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

export function Milestones() {
  const p = useCurrentProject()
  const action = useAction()
  const [params, set] = useFilters()
  const [editing, setEditing] = useState<Milestone | 'new' | null>(null)
  const closed = params.get('state') === 'closed'
  const rows = p.milestones.filter((m) => m.closed === closed)
  const finished = new Set(p.statuses.filter((s) => s.done).map((s) => String(s.id)))
  // Terminé : fermé sur GitHub, ou placé dans un statut marqué comme final.
  const isDone = (i: ProjectItem) => i.state === 'CLOSED' || i.state === 'MERGED' || finished.has(i.values.status ?? '')
  const edited = editing === 'new' ? null : editing

  return (
    <>
      {p.canWrite && (
        <div className="toolbar">
          <span className="grow" />
          <button type="button" className="btn primary" onClick={() => setEditing('new')}>Nouveau jalon</button>
        </div>
      )}
      <section className="box">
        <header>
          <button type="button" className="tab" aria-pressed={!closed} onClick={() => set({ state: '' })}>
            <MilestoneIcon /> {plural(p.milestones.filter((m) => !m.closed).length, 'ouvert')}
          </button>
          <button type="button" className="tab" aria-pressed={closed} onClick={() => set({ state: 'closed' })}>
            <CheckIcon /> {plural(p.milestones.filter((m) => m.closed).length, 'fermé')}
          </button>
        </header>
        {rows.map((m) => {
          const items = p.items.filter((i) => i.values.milestone === String(m.id))
          const done = items.filter(isDone).length
          return (
            <article key={m.id} className="row">
              <span className="icon muted"><MilestoneIcon /></span>
              <div className="grow">
                <Link className="title" to={`${p.base}/board?field=milestone`}>{m.title}</Link>
                {m.description ? <p>{m.description}</p> : <br />}
                <small><Due milestone={m} /> · {done} sur {plural(items.length, 'élément')} terminé{done > 1 && 's'}</small>
                <div className="bar track">
                  {done > 0 && <span style={{ width: `${(done / items.length) * 100}%`, background: COLORS.GREEN }} />}
                </div>
              </div>
              {p.canWrite && (
                <div className="links">
                  <Button onClick={() => setEditing(m)}>Modifier</Button>
                  <Button onClick={() => action('PATCH', `${p.base}/milestones/${m.id}`, { closed: !m.closed }, m.closed ? 'Jalon rouvert' : 'Jalon fermé')}>
                    {m.closed ? 'Rouvrir' : 'Fermer'}
                  </Button>
                </div>
              )}
            </article>
          )
        })}
        {!rows.length && (
          <Blank icon={MilestoneIcon} title={closed ? 'Aucun jalon fermé' : 'Aucun jalon ouvert'}>
            {!closed && 'Un jalon regroupe des tâches, issues et PR autour d’une échéance.'}
          </Blank>
        )}
      </section>
      {editing && (
        <FormDialog
          title={edited ? 'Modifier le jalon' : 'Nouveau jalon'}
          submit={edited ? 'Enregistrer' : 'Créer le jalon'}
          onClose={() => setEditing(null)}
          onSubmit={async (f) => (await (edited
            ? action('PATCH', `${p.base}/milestones/${edited.id}`, f, 'Jalon enregistré')
            : action('POST', `${p.base}/milestones`, f, 'Jalon créé'))) !== undefined}
          extra={edited && (
            <Button tone="danger" confirm={`Supprimer le jalon « ${edited.title} » ? Ses éléments sont conservés.`}
              onClick={async () => {
                if ((await action('DELETE', `${p.base}/milestones/${edited.id}`, {}, 'Jalon supprimé')) !== undefined) setEditing(null)
              }}>Supprimer</Button>
          )}
        >
          <label>Titre<input name="title" required defaultValue={edited?.title} /></label>
          <label>Échéance<input name="dueOn" type="date" defaultValue={edited?.dueOn ?? ''} /></label>
          <label>Description<textarea name="description" rows={4} defaultValue={edited?.description} /></label>
        </FormDialog>
      )}
    </>
  )
}

function Due({ milestone: { dueOn, closed } }: { milestone: Milestone }) {
  if (!dueOn) return <>Sans échéance</>
  const text = new Date(`${dueOn}T00:00:00`).toLocaleDateString('fr', { dateStyle: 'long' })
  const today = new Date().toLocaleDateString('sv')
  return !closed && dueOn < today ? <span className="fg-closed">En retard, prévu le {text}</span> : <>Échéance le {text}</>
}
