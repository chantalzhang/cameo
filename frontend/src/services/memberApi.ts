import type { Platform } from '../data/types'

export interface MemberProfile {
  id: string
  username: string
  name: string | null
  bio: string | null
  avatar_url?: string | null
  profile_url?: string | null
  niches?: string[]
  connected_platforms?: Platform[]
  primary_role_slug?: string | null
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
  primary_role_slug?: string | null
  roles: string[]
  styles: string[]
}

export interface EmailAuthResponse {
  status: 'signed_in' | 'confirm_email'
  id: string
  username: string
  message?: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...init?.headers },
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const detail = typeof body?.detail === 'string' ? body.detail : `CAMEO request failed (${response.status})`
    throw new Error(detail)
  }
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
  emailSignup: (payload: { email: string; password: string; platform: Platform; profile: string }) =>
    request<EmailAuthResponse>('/fastapi/auth/signup', {
      method: 'POST',
      signal: AbortSignal.timeout(65000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  emailLogin: (payload: { email: string; password: string }) =>
    request<EmailAuthResponse>('/fastapi/auth/login', {
      method: 'POST',
      signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  resetPassword: (email: string) =>
    request<{ sent: boolean; message: string }>('/fastapi/auth/reset-password', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }),
  updatePassword: (payload: { access_token: string; password: string }) =>
    request<{ updated: boolean; message: string }>('/fastapi/auth/update-password', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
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
