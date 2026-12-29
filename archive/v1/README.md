# GitHub Projects Manager

Application web locale pour gérer ses Projets GitHub (Projects v2), avec une interface proche de celle d'un dépôt GitHub.

| Onglet | Contenu |
| --- | --- |
| **Dépôts** | Dépôts liés au projet et dépôts présents via un élément ; lier ou dissocier ; README du projet |
| **Issues** / **Pull requests** | Liste commune à tous les dépôts, recherche GitHub (`label:bug`, `assignee:@me`…), détail, commentaires, fermeture et réouverture, création d'issue |
| **Workflows** | Workflows et exécutions de tous les dépôts ; relancer, annuler, lancer, activer ou désactiver |
| **Tableau** | Éléments par statut (ou autre champ à choix unique), glisser-déposer, brouillons |
| **Paramètres** | Titre, description, README, visibilité, fermeture |

## Dépôts hors projet

**Dépôts**, dans l'en-tête, réunit tous les dépôts accessibles (les vôtres, ceux de vos organisations et ceux où vous êtes collaborateur), avec leurs issues, pull requests et workflows, même sans projet.

GitHub ne lie un projet qu'aux dépôts du même propriétaire. Pour les autres, **Lier un dépôt** crée une association propre à l'application, mémorisée dans le navigateur ; leurs issues et PR peuvent être ajoutées au projet GitHub.

## Projets partagés

GitHub ne permet pas de lister les projets d'autres comptes où l'on est collaborateur. L'application les cherche chez les propriétaires des dépôts partagés, dans les projets récents et via les issues et PR suivies. Si un projet manque, utilisez **Ouvrir par URL** : il est ensuite mémorisé dans le navigateur.

## Démarrage

Prérequis : Node.js 22.18 ou plus récent, et [GitHub CLI](https://cli.github.com).

```sh
gh auth login -s project     # déjà connecté ? gh auth refresh -s project
npm install
npm start                    # http://localhost:4180
```

| Variable | Rôle |
| --- | --- |
| `GITHUB_TOKEN` | Jeton à utiliser à la place de celui de `gh` (scopes `repo`, `project`, `read:org`, `workflow`) |
| `PORT` | Port de `npm start` (4180 par défaut) |
| `READ_ONLY=1` | Refuse toute modification sur GitHub |

## Développement

```sh
npm run dev         # rechargement à chaud de l'interface (relancer après une modification de server/)
npm run typecheck
npm test            # utilise un faux GitHub, jamais le vrai compte
```

- `server/` : API locale et appels à GitHub. Le jeton n'est jamais envoyé au navigateur et le serveur n'écoute que sur `127.0.0.1`.
- `src/` : interface React.
- `shared/` : types et logique communs.
