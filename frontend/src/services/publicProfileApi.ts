import type { Platform, PublicProfilePreview } from '../data/types'

export async function loadPublicProfile(profile: string, platform: Platform): Promise<PublicProfilePreview> {
  const response = await fetch('/fastapi/demo/profile', {
    method: 'POST',
    credentials: 'omit',
    signal: AbortSignal.timeout(60000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ profile, platform }),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || !body) {
    throw new Error(typeof body?.detail === 'string' ? body.detail : 'The profile could not load. Please try again.')
  }
  return body as PublicProfilePreview
}
