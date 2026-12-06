import type { Platform } from '../data/types'

export interface MemberProfile {
  id: string
  username: string
  name: string | null
  bio: string | null
  niches?: string[]
  connected_platforms?: Platform[]
  roles: string[]
  styles: string[]
}

export interface CatalogItem {
  slug: string
  label: string
}

export interface MemberCatalog {
  roles: CatalogItem[]
  styles: CatalogItem[]
}

export interface ProfileUpdate {
  name: string
  bio: string
  roles: string[]
  styles: string[]
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...init?.headers },
  })
  if (!response.ok) throw new Error(`CAMEO request failed (${response.status})`)
  return response.status === 204 ? undefined as T : response.json()
}

export const memberApi = {
  async currentMember(signal?: AbortSignal): Promise<{ id: string } | null> {
    const response = await fetch('/fastapi/me', {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    })
    if (response.status === 401) return null
    if (!response.ok) throw new Error('Could not check your session.')
    return response.json()
  },
  profile: (signal: AbortSignal) => request<MemberProfile>('/fastapi/me/profile', { signal }),
  catalog: (signal: AbortSignal) => request<MemberCatalog>('/fastapi/catalog', { signal }),
  autoTagProfile: () => request<MemberProfile>('/fastapi/me/profile/auto-tag', { method: 'POST' }),
  updateProfile: (profile: ProfileUpdate) => request<MemberProfile>('/fastapi/me/profile', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(profile),
  }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
}
