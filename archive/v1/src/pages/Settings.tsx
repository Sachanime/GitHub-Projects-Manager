import { useState } from 'react'
import { useAction } from '../api.ts'
import { Button } from '../ui.tsx'
import { useCurrentProject } from './ProjectLayout.tsx'

export function Settings() {
  const p = useCurrentProject()
  const action = useAction()
  const [title, setTitle] = useState(p.title)
  const [shortDescription, setDescription] = useState(p.shortDescription ?? '')
  const [readme, setReadme] = useState(p.readme ?? '')
  const patch = (body: object, ok: string) => action('PATCH', '/projects', { projectId: p.id, ...body }, ok)

  if (!p.viewerCanUpdate) return <p>Vous n’avez pas les droits de modification sur ce projet.</p>
  return (
    <div className="settings">
      <h2>Général</h2>
      <label>Titre<input value={title} onChange={(e) => setTitle(e.target.value)} /></label>
      <label>Description courte<input value={shortDescription} onChange={(e) => setDescription(e.target.value)} /></label>
      <label>README (Markdown)<textarea rows={12} value={readme} onChange={(e) => setReadme(e.target.value)} /></label>
      <Button tone="primary" disabled={!title.trim()}
        onClick={() => patch({ title, shortDescription, readme }, 'Projet enregistré')}>Enregistrer</Button>

      <h2 className="fg-closed">Zone sensible</h2>
      <section className="box">
        <div className="row">
          <div className="grow"><strong>Visibilité</strong><br /><small>Ce projet est {p.public ? 'public' : 'privé'}.</small></div>
          <Button tone="danger"
            confirm={p.public ? 'Rendre ce projet privé ?' : 'Rendre ce projet PUBLIC ? Tout le monde pourra le voir.'}
            onClick={() => patch({ public: !p.public }, 'Visibilité modifiée')}>
            Rendre {p.public ? 'privé' : 'public'}
          </Button>
        </div>
        <div className="row">
          <div className="grow"><strong>{p.closed ? 'Rouvrir' : 'Fermer'} le projet</strong><br />
            <small>Un projet fermé garde son contenu et peut être rouvert.</small></div>
          <Button tone="danger" confirm={`${p.closed ? 'Rouvrir' : 'Fermer'} le projet « ${p.title} » ?`}
            onClick={() => patch({ closed: !p.closed }, p.closed ? 'Projet rouvert' : 'Projet fermé')}>
            {p.closed ? 'Rouvrir' : 'Fermer'}
          </Button>
        </div>
      </section>
    </div>
  )
}
