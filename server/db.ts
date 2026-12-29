import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { config } from './config.ts'

/** Une entrée par version du schéma : n'ajouter qu'à la fin, ne jamais modifier une entrée publiée. */
const MIGRATIONS = [`
  -- Un compte présent ici est autorisé à se connecter. L'id est celui de GitHub : un login peut changer de main.
  CREATE TABLE users (
    id INTEGER PRIMARY KEY, login TEXT NOT NULL, avatar_url TEXT NOT NULL,
    admin INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, last_login_at TEXT
  ) STRICT;
  CREATE TABLE sessions (
    hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    token BLOB NOT NULL, expires_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    readme TEXT NOT NULL DEFAULT '', readme_html TEXT NOT NULL DEFAULT '', closed INTEGER NOT NULL DEFAULT 0,
    created_by INTEGER REFERENCES users ON DELETE SET NULL, updated_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE members (
    project_id INTEGER NOT NULL REFERENCES projects ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('read', 'write', 'admin')),
    PRIMARY KEY (project_id, user_id)
  ) STRICT;
  CREATE INDEX members_user ON members (user_id);
  CREATE TABLE project_repos (
    project_id INTEGER NOT NULL REFERENCES projects ON DELETE CASCADE, repo_id TEXT NOT NULL,
    PRIMARY KEY (project_id, repo_id)
  ) STRICT;
  CREATE TABLE statuses (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects ON DELETE CASCADE,
    name TEXT NOT NULL, color TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX statuses_project ON statuses (project_id);
  CREATE TABLE milestones (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects ON DELETE CASCADE,
    title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', due_on TEXT, closed INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX milestones_project ON milestones (project_id);
  -- Tâche du projet (content_id NULL), ou issue ou PR de GitHub, dont on ne garde que l'identifiant.
  CREATE TABLE items (
    id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects ON DELETE CASCADE,
    content_id TEXT, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', body_html TEXT NOT NULL DEFAULT '',
    status_id INTEGER REFERENCES statuses ON DELETE SET NULL,
    milestone_id INTEGER REFERENCES milestones ON DELETE SET NULL,
    UNIQUE (project_id, content_id)
  ) STRICT;
  CREATE TABLE assignees (
    item_id INTEGER NOT NULL REFERENCES items ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    PRIMARY KEY (item_id, user_id)
  ) STRICT;
`]

mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })
const file = join(config.dataDir, 'gpm.db')
const db = new DatabaseSync(file)
chmodSync(file, 0o600)
db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON')

export const all = <T = any>(sql: string, ...args: SQLInputValue[]) => db.prepare(sql).all(...args) as T[]
export const one = <T = any>(sql: string, ...args: SQLInputValue[]) => db.prepare(sql).get(...args) as T | undefined
export const run = (sql: string, ...args: SQLInputValue[]) => db.prepare(sql).run(...args)
export const closeDb = () => db.close()

/** `fn` doit être synchrone : aucune autre requête ne s'intercale. */
export function tx<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const out = fn()
    db.exec('COMMIT')
    return out
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

const version = one<{ user_version: number }>('PRAGMA user_version')!.user_version
if (version > MIGRATIONS.length) throw new Error('La base vient d’une version plus récente de l’application.')
MIGRATIONS.slice(version).forEach((sql, i) =>
  tx(() => db.exec(`${sql}; PRAGMA user_version = ${version + i + 1}`)))
