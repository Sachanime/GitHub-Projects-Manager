import type { Run, RunPage } from './types.ts'

/**
 * Les runs sont paginés par dépôt. On masque ceux plus anciens que la partie déjà chargée des
 * autres dépôts : la liste fusionnée reste ainsi chronologique, sans trou.
 */
export function mergeRuns(pages: RunPage[]): Run[] {
  const all = [...new Map(pages.flatMap((p) => p.runs).map((r) => [r.id, r])).values()].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  )
  const cutoff = (pages.at(-1)?.more ?? [])
    .map((repo) => all.findLast((r) => r.repo === repo)?.createdAt ?? '')
    .reduce((a, b) => (a > b ? a : b), '')
  return all.filter((r) => r.createdAt >= cutoff)
}
