import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useState } from 'react'
import { useParams } from 'react-router'
import type { Home, Project, Repo, Shared } from '../shared/types.ts'
import { useToast } from './toast.tsx'

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    })
  } catch {
    throw new Error('Le serveur local ne répond pas. Est-il toujours lancé ?')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new Error(data?.error ?? `Erreur ${res.status}`)
  return data as T
}

export const get = <T>(path: string) => call<T>('GET', path)

export const useHome = () => useQuery({ queryKey: ['home'], queryFn: () => get<Home>('/home') })

const PINS = 'gpm-pins'
const readPins = (): string[] => {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PINS) ?? '[]')
    return Array.isArray(list) ? list.filter((p) => typeof p === 'string' && /^[\w-]+\/\d+$/.test(p)) : []
  } catch {
    return []
  }
}

/** Projets d'autres comptes, dont ceux ouverts par URL (mémorisés dans ce navigateur). */
export function useShared() {
  const [pins, setPins] = useState(readPins)
  const save = (next: string[]) => {
    localStorage.setItem(PINS, JSON.stringify(next))
    setPins(next)
  }
  return {
    pins,
    pin: (id: string) => save([...new Set([...pins, id])]),
    unpin: (id: string) => save(pins.filter((p) => p !== id)),
    query: useQuery({ queryKey: ['shared', pins], queryFn: () => get<Shared>(`/shared?pins=${pins.join(',')}`), placeholderData: keepPreviousData }),
  }
}

export const useAllRepos = (enabled = true) =>
  useQuery({ queryKey: ['all-repos'], queryFn: () => get<Repo[]>('/repos'), enabled })

const ATTACHED = 'gpm-attached'
const readAttached = (): Record<string, string[]> => {
  try {
    const map: unknown = JSON.parse(localStorage.getItem(ATTACHED) ?? '{}')
    if (map && typeof map === 'object') {
      return Object.fromEntries(Object.entries(map).filter(([, names]) => Array.isArray(names)))
    }
  } catch {}
  return {}
}

/**
 * Dépôts associés à un projet dans ce navigateur seulement : GitHub refuse de lier un projet
 * à un dépôt qui n'a pas le même propriétaire.
 */
export function useAttached(projectId: string) {
  const [map, setMap] = useState(readAttached)
  const names = new Set(map[projectId] ?? [])
  const attach = (name: string, on: boolean) => {
    const next = new Set(names)
    if (on) next.add(name)
    else next.delete(name)
    const all = { ...readAttached(), [projectId]: [...next] }
    localStorage.setItem(ATTACHED, JSON.stringify(all))
    setMap(all)
  }
  return { attached: names, attach }
}

export function useProject() {
  const { owner = '', number = '' } = useParams()
  return useQuery({
    queryKey: ['project', owner, number],
    queryFn: () => get<Project>(`/projects/${owner}/${number}`),
    enabled: !!owner,
  })
}

/** Exécute une écriture, affiche le résultat, puis rafraîchit les données. Renvoie `undefined` en cas d'échec. */
export function useAction() {
  const client = useQueryClient()
  const toast = useToast()
  return useCallback(
    async <T = unknown>(method: string, path: string, body?: unknown, ok?: string): Promise<T | undefined> => {
      try {
        const data = await call<T>(method, path, body)
        if (ok) toast(ok, 'success')
        void client.invalidateQueries()
        // L'index de recherche et les runs de GitHub se mettent à jour avec quelques secondes de retard.
        setTimeout(() => {
          void client.invalidateQueries({ queryKey: ['issues'] })
          void client.invalidateQueries({ queryKey: ['runs'] })
        }, 3000)
        return data
      } catch (e) {
        toast((e as Error).message, 'danger')
        return undefined
      }
    },
    [client, toast],
  )
}
