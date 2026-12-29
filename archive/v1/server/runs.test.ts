import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeRuns } from '../shared/runs.ts'
import type { Run } from '../shared/types.ts'

const run = (id: number, repo: string, day: number) =>
  ({ id, repo, createdAt: `2026-01-${String(day).padStart(2, '0')}T00:00:00Z` }) as Run
const ids = (runs: Run[]) => runs.map((r) => r.id)

test('la fusion masque les runs plus anciens que la partie chargée, puis les révèle', () => {
  const first = { runs: [run(1, 'a', 20), run(2, 'a', 15), run(3, 'b', 18), run(4, 'b', 2)], more: ['a'], errors: [] }
  assert.deepEqual(ids(mergeRuns([first])), [1, 3, 2])
  const second = { runs: [run(2, 'a', 15), run(5, 'a', 10)], more: [], errors: [] }
  assert.deepEqual(ids(mergeRuns([first, second])), [1, 3, 2, 5, 4])
})
