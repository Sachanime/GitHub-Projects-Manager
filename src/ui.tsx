import {
  AlertIcon, CheckCircleFillIcon, CircleSlashIcon, ClockIcon, DotFillIcon, GitMergeIcon, GitPullRequestClosedIcon,
  GitPullRequestDraftIcon, GitPullRequestIcon, IssueClosedIcon, IssueOpenedIcon, LockIcon, SkipIcon, TasklistIcon,
  XCircleFillIcon, XIcon, type Icon,
} from '@primer/octicons-react'
import { useEffect, useRef, useState, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import type { Actor, Label, Member, ProjectItem, Role, SelectField } from '../shared/types.ts'

const relative = new Intl.RelativeTimeFormat('fr', { numeric: 'auto' })
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000], ['month', 2_592_000], ['week', 604_800], ['day', 86_400], ['hour', 3600], ['minute', 60],
]

export function Ago({ date }: { date: string }) {
  const seconds = (Date.parse(date) - Date.now()) / 1000
  const [unit, size] = UNITS.find(([, s]) => Math.abs(seconds) >= s) ?? ['second', 1]
  return (
    <time dateTime={date} title={new Date(date).toLocaleString('fr')}>
      {relative.format(Math.round(seconds / size), unit)}
    </time>
  )
}

export function duration(from: string, to: string): string {
  const s = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000))
  if (s < 60) return `${s} s`
  if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`
  return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`
}

export const plural = (n: number, word: string) =>
  `${n.toLocaleString('fr')} ${n > 1 ? word.split(' ').map((w) => `${w}s`).join(' ') : word}`

export function Avatar({ actor, size = 20 }: { actor: Actor | null; size?: number }) {
  if (!actor) return null
  const src = `${actor.avatarUrl}${actor.avatarUrl.includes('?') ? '&' : '?'}s=${size * 2}`
  return <img className="avatar" src={src} width={size} height={size} alt={actor.login} title={actor.login} />
}

export const Avatars = ({ actors }: { actors: Actor[] }) => (
  <span className="avatars">{actors.map((a) => <Avatar key={a.login} actor={a} />)}</span>
)

export function LabelTag({ label }: { label: Label }) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(label.color.slice(i, i + 2), 16)) as [number, number, number]
  const dark = r * 0.299 + g * 0.587 + b * 0.114 < 150
  return (
    <span className="label" style={{ background: `#${label.color}`, color: dark ? '#fff' : '#1f2328' }}>
      {label.name}
    </span>
  )
}

type Stateful = Pick<ProjectItem, 'kind' | 'state' | 'stateReason' | 'isDraft'>

function stateOf(i: Stateful): [Icon, tone: string, text: string] {
  if (i.kind === 'task') return [TasklistIcon, 'muted', 'Tâche']
  if (i.kind === 'redacted') return [LockIcon, 'muted', 'Inaccessible']
  if (i.kind === 'issue') {
    if (i.state === 'OPEN') return [IssueOpenedIcon, 'open', 'Ouverte']
    return i.stateReason === 'NOT_PLANNED' || i.stateReason === 'DUPLICATE'
      ? [SkipIcon, 'muted', 'Fermée, non planifiée']
      : [IssueClosedIcon, 'done', 'Fermée']
  }
  if (i.state === 'MERGED') return [GitMergeIcon, 'done', 'Fusionnée']
  if (i.state === 'CLOSED') return [GitPullRequestClosedIcon, 'closed', 'Fermée']
  return i.isDraft ? [GitPullRequestDraftIcon, 'muted', 'Brouillon'] : [GitPullRequestIcon, 'open', 'Ouverte']
}

export function StateIcon({ item }: { item: Stateful }) {
  const [I, tone, text] = stateOf(item)
  return <span className={`fg-${tone} icon`}><I aria-label={text} /></span>
}

export function StateBadge({ item }: { item: Stateful }) {
  const [I, tone, text] = stateOf(item)
  return <span className={`state bg-${tone}`}><I /> {text}</span>
}

const RESULTS: Record<string, [Icon, string, string]> = {
  success: [CheckCircleFillIcon, 'open', 'Réussi'],
  failure: [XCircleFillIcon, 'closed', 'Échec'],
  error: [XCircleFillIcon, 'closed', 'Erreur'],
  timed_out: [XCircleFillIcon, 'closed', 'Délai dépassé'],
  startup_failure: [XCircleFillIcon, 'closed', 'Échec au démarrage'],
  action_required: [AlertIcon, 'attention', 'Action requise'],
  cancelled: [CircleSlashIcon, 'muted', 'Annulé'],
  skipped: [SkipIcon, 'muted', 'Ignoré'],
  in_progress: [DotFillIcon, 'attention', 'En cours'],
  pending: [DotFillIcon, 'attention', 'En attente'],
  expected: [DotFillIcon, 'attention', 'Attendu'],
}

export function ResultIcon({ value }: { value: string }) {
  const [I, tone, text] = RESULTS[value.toLowerCase()] ?? [ClockIcon, 'attention', 'En file d’attente']
  return <span className={`fg-${tone} icon`}><I aria-label={text} /></span>
}

/** Bouton désactivé tant que son action n'est pas terminée. */
export function Button({
  tone = '', confirm, onClick, className = '', ...props
}: Omit<ComponentProps<'button'>, 'onClick'> & {
  tone?: '' | 'primary' | 'danger' | 'invisible'
  confirm?: string
  onClick?: () => unknown
}) {
  const [busy, setBusy] = useState(false)
  const click = async () => {
    if (!onClick || (confirm && !window.confirm(confirm))) return
    setBusy(true)
    try {
      await onClick()
    } finally {
      setBusy(false)
    }
  }
  return (
    <button
      type="button"
      {...props}
      className={`btn ${tone} ${className}`}
      disabled={busy || props.disabled}
      aria-busy={busy}
      onClick={onClick && (() => void click())}
    />
  )
}

export const ROLES: Record<Role, string> = { read: 'Lecture', write: 'Écriture', admin: 'Administration' }

/** `onSubmit` renvoie true pour fermer la boîte de dialogue. */
export function FormDialog({ title, submit, onSubmit, onClose, extra, children }: {
  title: string
  submit: string
  /** Bouton supplémentaire, à gauche. */
  extra?: ReactNode
  onSubmit: (data: Record<string, string>) => Promise<boolean>
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    ref.current?.showModal()
    ref.current?.querySelector<HTMLElement>('input[required], select')?.focus()
  }, [])
  return (
    <dialog ref={ref} onClose={onClose} aria-label={title}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
          setBusy(true)
          const done = await onSubmit(data)
          setBusy(false)
          if (done) onClose()
        }}
      >
        <header>
          <h2>{title}</h2>
          <button type="button" className="btn invisible" aria-label="Fermer" onClick={onClose}><XIcon /></button>
        </header>
        <div className="dialog-body">{children}</div>
        <footer>
          {extra && <span className="grow">{extra}</span>}
          <button type="button" className="btn" onClick={onClose}>Annuler</button>
          <button className="btn primary" disabled={busy}>{submit}</button>
        </footer>
      </form>
    </dialog>
  )
}

/** HTML déjà assaini par GitHub (bodyHTML et API Markdown). */
export function Html({ html }: { html: string }) {
  const openOutside = (e: MouseEvent) => {
    const link = (e.target as Element).closest('a')
    if (link) {
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
    }
  }
  return <div className="markdown" onClick={openOutside} dangerouslySetInnerHTML={{ __html: html }} />
}

export const External = (props: ComponentProps<'a'>) => <a {...props} target="_blank" rel="noopener noreferrer" />

export function Blank({ icon: I, title, children }: { icon: Icon; title: string; children?: ReactNode }) {
  return <div className="blank"><I size={24} /><h3>{title}</h3>{children && <p>{children}</p>}</div>
}

export const Loading = () => <div className="loading" role="status"><span className="spinner" /> Chargement…</div>

export function Failure({ error, retry }: { error: Error; retry: () => unknown }) {
  return (
    <div className="flash danger" role="alert">
      <AlertIcon /> <span>{error.message}</span> <Button onClick={retry}>Réessayer</Button>
    </div>
  )
}

export function Warnings({ list }: { list: string[] }) {
  if (!list.length) return null
  return (
    <div className="flash attention" role="alert">
      <AlertIcon /> <ul>{list.map((w) => <li key={w}>{w}</li>)}</ul>
    </div>
  )
}

export const COLORS: Record<string, string> = {
  GRAY: '#848d97', BLUE: '#4493f8', GREEN: '#3fb950', YELLOW: '#d29922',
  ORANGE: '#db6d28', RED: '#f85149', PINK: '#db61a2', PURPLE: '#ab7df8',
}

export function FieldSelect({ field, value, onChange, disabled }: {
  field: SelectField
  value: string | undefined
  onChange: (optionId: string) => void
  disabled?: boolean
}) {
  return (
    <select aria-label={field.name} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">Aucun {field.name.toLowerCase()}</option>
      {field.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
    </select>
  )
}

/** Champs communs à la création et à la modification d'une tâche. `taskBody` relit le formulaire. */
export function TaskFields({ task, fields, members, values }: {
  task?: ProjectItem
  fields: SelectField[]
  members: Member[]
  values?: Record<string, string>
}) {
  const current = task?.values ?? values ?? {}
  return (
    <>
      <label>Titre<input name="title" required defaultValue={task?.title} /></label>
      <label>Description (Markdown)<textarea name="body" rows={6} defaultValue={task?.body} /></label>
      {fields.map((f) => (
        <label key={f.id}>{f.name}
          <select name={f.id} defaultValue={current[f.id] ?? ''}>
            <option value="">Aucun {f.name.toLowerCase()}</option>
            {f.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </label>
      ))}
      <fieldset>
        <legend>Assignés</legend>
        {members.map((m) => (
          <label key={m.id} className="check">
            <input type="checkbox" name={`assignee:${m.login}`} defaultChecked={task?.assignees.some((a) => a.login === m.login)} />
            <Avatar actor={m} /> {m.login}
          </label>
        ))}
      </fieldset>
    </>
  )
}

export function taskBody(form: Record<string, string>) {
  const { title, body, status, milestone, ...rest } = form
  return { title, body, status, milestone, assignees: Object.keys(rest).map((k) => k.slice('assignee:'.length)) }
}
