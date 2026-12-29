# GitHub Projects Manager

Serveur auto-hébergeable pour gérer des projets qui réunissent des dépôts GitHub de plusieurs propriétaires, avec une interface proche de celle de GitHub. Les projets sont propres au serveur : ils n'utilisent pas les Projets GitHub.

| Onglet | Contenu |
| --- | --- |
| **Dépôts** | Dépôts liés au projet, README du projet |
| **Issues** / **Pull requests** | Liste commune à tous les dépôts, recherche GitHub (`label:bug`, `assignee:@me`…), détail, commentaires, fermeture et réouverture, création d'issue |
| **Workflows** | Workflows et exécutions de tous les dépôts ; relancer, annuler, lancer, activer ou désactiver |
| **Tableau** | Tâches du projet, issues et PR, par statut ou par jalon |
| **Jalons** | Échéances et avancement |
| **Paramètres** | Titre, description, README, membres, statuts, fermeture, suppression |

## Accès

- **Serveur** : seuls les comptes GitHub autorisés peuvent se connecter. Les administrateurs du serveur gèrent la liste dans **Comptes**. Retirer un compte le déconnecte immédiatement.
- **Projet** : chacun ne voit que ses projets et ceux dont il est membre. Les administrateurs du serveur voient et gèrent tous les projets, sans droit de plus sur les dépôts GitHub. Rôles : lecture ; écriture (dépôts, tâches, jalons, éléments) ; administration (paramètres, membres, statuts).
- **Dépôts** : un dépôt n'est utilisable dans un projet que si son propriétaire en est membre. S'il quitte le projet, ses dépôts, leurs issues et leurs PR y sont aussitôt masqués pour tous. Les dépôts d'une organisation ne peuvent donc pas être liés.
- **GitHub** : chaque membre agit avec son propre compte. Un dépôt privé auquel il n'a pas accès lui reste masqué, même s'il est lié au projet. À l'inverse, son rôle dans le projet ne limite pas ce que son compte peut faire sur GitHub.

Si le compte retiré était seul administrateur d'un projet, ce projet revient à l'administrateur qui l'a retiré.

## Installation

1. Lancez le serveur :

```sh
docker compose up -d --build
docker compose logs gpm      # affiche le code de configuration
```

ou sans Docker, avec Node.js 22.18 ou plus récent :

```sh
npm ci
npm start
```

2. Ouvrez le serveur dans un navigateur, à son adresse définitive. La page de configuration demande le code affiché dans les logs et vous guide pour créer l'OAuth App GitHub.
3. Connectez-vous avec le compte administrateur choisi, puis autorisez les autres dans **Comptes**.

Ces réglages sont enregistrés dans `DATA_DIR/config.json`. Pour refaire la configuration, supprimez ce fichier et relancez le serveur : tout le monde est déconnecté, les projets sont conservés.

Pour un essai sur votre machine, ouvrez `http://localhost:4180`. Sinon, placez devant le serveur un proxy qui gère HTTPS, par exemple avec Caddy :

```
projets.exemple.fr {
  reverse_proxy 127.0.0.1:4180
}
```

Tout peut aussi être défini par variables d'environnement ou dans `.env` (voir `.env.example`). Elles priment sur la page de configuration, qui ne s'affiche pas si `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` et `ADMIN_LOGIN` sont définis.

| Variable | Rôle |
| --- | --- |
| `PUBLIC_URL` | Adresse du serveur dans le navigateur (par défaut, celle de la page de configuration) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Identifiants de l'OAuth App |
| `ADMIN_LOGIN` | Devient administrateur à sa connexion, tant que le serveur n'en a aucun |
| `APP_SECRET` | Chiffre les jetons GitHub dans la base. Généré tout seul par défaut. Le changer déconnecte tout le monde |
| `DATA_DIR` | Dossier de la base SQLite (`data` par défaut, volume `/data` avec Docker) |
| `HOST`, `PORT` | Adresse et port d'écoute (`127.0.0.1:4180` par défaut) |

**Sauvegarde** : arrêtez le serveur, puis copiez `DATA_DIR`. Gardez aussi `.env` si vous en avez un.

Une organisation GitHub peut exiger d'approuver l'OAuth App avant de donner accès à ses dépôts.

## Sécurité

L'application demande les scopes `repo` et `read:org`, soit un accès en lecture et écriture aux dépôts du compte : n'utilisez qu'un serveur dont vous connaissez l'administrateur. Celui qui possède `DATA_DIR` (et `APP_SECRET` s'il est défini à part) peut lire les jetons. Ils ne sont jamais envoyés au navigateur et sont révoqués à la déconnexion.

## Développement

```sh
npm run dev         # rechargement à chaud de l'interface (relancer après une modification de server/)
npm run typecheck
npm test            # utilise un faux GitHub, jamais un vrai compte
```

- `server/` : API, connexion, base SQLite et appels à GitHub, sans dépendance externe.
- `src/` : interface React.
- `shared/` : types et logique communs.
- `archive/v1/` : première version, locale et fondée sur les Projets GitHub.
