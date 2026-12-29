import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import { useParams } from 'react-router'
import type { Account, Project, ProjectSummary, Repo, Viewer } from '../shared/types.ts'
import { useToast } from './toast.tsx'

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    })
  } catch {
    throw new ApiError(0, 'Le serveur ne répond pas.')
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Erreur ${res.status}`)
  return data as T
}

export const get = <T>(path: string) => call<T>('GET', path)

export const useMe = () =>
  useQuery({
    queryKey: ['me'],
    queryFn: () => get<Viewer>('/me'),
    // Sans session, relire au retour sur l'onglet repasserait par « Chargement… » et viderait la page de configuration.
    refetchOnWindowFocus: (q) => q.state.status !== 'error',
    refetchOnReconnect: (q) => q.state.status !== 'error',
  })

export const useProjects = () => useQuery({ queryKey: ['projects'], queryFn: () => get<ProjectSummary[]>('/projects') })

export const useAccounts = () => useQuery({ queryKey: ['accounts'], queryFn: () => get<Account[]>('/admin/users') })

export const useAllRepos = (enabled = true) =>
  useQuery({ queryKey: ['all-repos'], queryFn: () => get<Repo[]>('/repos'), enabled })

export function useProject() {
  const { projectId = '' } = useParams()
  return useQuery({
    queryKey: ['project', projectId],
    queryFn: () => get<Project>(`/projects/${projectId}`),
    enabled: !!projectId,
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
