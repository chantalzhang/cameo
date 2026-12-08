import type { Platform, PublicProfilePreview } from '../data/types'

interface FeedTag {
  slug: string
  label: string
}

interface FeedDiscoverySignals {
  complementary_roles?: FeedTag[]
  profile_styles?: FeedTag[]
  liked_roles?: FeedTag[]
  liked_styles?: FeedTag[]
  reason?: string | null
}

interface LiveFeedPost {
  id: string | number
  platform: Platform
  url?: string | null
  caption?: string | null
  transcript?: string | null
  playback_url?: string | null
  poster_url?: string | null
  inline_playable?: boolean | null
  liked?: boolean
  reason?: string | null
  recommendation?: FeedDiscoverySignals | null
  mutual?: { kind?: 'connection' | 'shared_follower'; name?: string | null; username?: string | null } | null
  introduction?: { mutual_name?: string | null; mutualCreatorName?: string | null } | null
  creator: {
    username: string
    name?: string | null
    bio?: string | null
    category?: string | null
    avatar_url?: string | null
    profile_url?: string | null
    member_id?: string | null
  }
}

export interface LiveReelEntry {
  reel: {
    id: string
    platform: Platform
    caption: string
    category: string
    videoUrl?: string
    poster?: string
    sourceUrl?: string
    embedUrl?: string
  }
  creator: { id: string; name: string; handle: string; bio: string; avatar?: string; profileUrl?: string }
  postId: string
  memberId?: string
  mutualName?: string
  mutualKind?: 'connection' | 'shared_follower'
  reason?: string
  matchNiche?: string
  liked: boolean
}

const platformHosts: Record<Platform, readonly string[]> = {
  instagram: ['www.instagram.com', 'instagram.com'],
  tiktok: ['www.tiktok.com', 'tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com'],
}

function allowedUrl(value?: string | null) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) return url
  } catch {
    return undefined
  }
  return undefined
}

function mediaUrl(value?: string | null) {
  return value && /^\/(?![\\/])/.test(value) ? value : allowedUrl(value)?.href
}

function embedFor(platform: Platform, source?: URL) {
  if (!source) return undefined
  if (platform === 'instagram') {
    const post = source.pathname.match(/^\/(reel|reels|p)\/([\w-]+)\/?$/)
    return post ? `https://www.instagram.com/${post[1] === 'p' ? 'p' : 'reel'}/${post[2]}/embed/` : undefined
  }
  const videoId = source.pathname.match(/^\/@[^/]+\/video\/(\d+)\/?$/)?.[1]
  return videoId ? `https://www.tiktok.com/player/v1/${videoId}?controls=0&autoplay=1&muted=1&force_muted=1&loop=1` : undefined
}

function recommendationReason(row: LiveFeedPost) {
  if (row.reason?.trim()) return row.reason.trim()
  if (row.recommendation?.reason?.trim()) return row.recommendation.reason.trim()

  const signals = row.recommendation
  if (!signals) return undefined
  const labelList = (tags?: FeedTag[]) => tags?.map(({ label }) => label).filter(Boolean).join(', ')
  const complementaryRoles = labelList(signals.complementary_roles)
  const sharedStyles = labelList(signals.profile_styles)
  const likedRoles = labelList(signals.liked_roles)
  const likedStyles = labelList(signals.liked_styles)
  const reasons = [
    complementaryRoles && `Complements your roles with ${complementaryRoles}.`,
    sharedStyles && `Shares your creative styles: ${sharedStyles}.`,
    likedRoles && `Shares roles with creators you liked: ${likedRoles}.`,
    likedStyles && `Shares styles with creators you liked: ${likedStyles}.`,
  ].filter(Boolean)
  return reasons.length ? reasons.join(' ') : undefined
}

function toEntry(row: LiveFeedPost): LiveReelEntry[] {
  const username = row?.creator?.username?.trim().replace(/^@/, '')
  if (!username || (row.platform !== 'instagram' && row.platform !== 'tiktok') || row.id == null) return []

  const url = allowedUrl(row.url)
  const source = url && platformHosts[row.platform].includes(url.hostname) ? url : undefined
  const memberId = row.creator.member_id || undefined
  return [{
    postId: String(row.id),
    reel: {
      id: `${row.platform}:${row.id}`,
      platform: row.platform,
      caption: row.caption?.trim() || row.transcript?.trim().slice(0, 250) || '',
      category: row.creator.category?.trim() || '',
      videoUrl: mediaUrl(row.playback_url),
      poster: mediaUrl(row.poster_url),
      sourceUrl: source?.href,
      embedUrl: row.inline_playable === false ? undefined : embedFor(row.platform, source),
    },
    creator: {
      id: memberId || `${row.platform}:${username.toLowerCase()}`,
      name: row.creator.name?.trim() || username,
      handle: `@${username}`,
      avatar: mediaUrl(row.creator.avatar_url),
      bio: row.creator.bio?.trim() || '',
      profileUrl: allowedUrl(row.creator.profile_url)?.href,
    },
    memberId,
    mutualName: row.mutual?.kind ? row.mutual.name || row.mutual.username || undefined
      : row.introduction?.mutual_name || row.introduction?.mutualCreatorName || undefined,
    mutualKind: row.mutual?.kind,
    reason: recommendationReason(row),
    matchNiche: [...(row.recommendation?.complementary_roles ?? []), ...(row.recommendation?.liked_roles ?? [])]
      .find(tag => tag.label.trim())?.label.trim(),
    liked: row.liked === true,
  }]
}

export const feedPageSize = 20

export async function loadLiveFeed(mode: 'member' | 'public', offset: number, signal: AbortSignal, excluded: string[] = [], preview?: PublicProfilePreview) {
  const path = preview ? '/fastapi/demo/feed' : mode === 'member' ? '/fastapi/me/feed' : '/fastapi/feed'
  const query = new URLSearchParams({ limit: String(feedPageSize), offset: String(offset) })
  if (preview) {
    query.set('platform', preview.platform)
    query.set('username', preview.username)
    for (const role of preview.roles) query.append('roles', role)
    for (const style of preview.styles) query.append('styles', style)
  }
  if (mode === 'member') {
    for (const id of excluded) query.append('exclude', id)
  }
  const response = await fetch(`${path}?${query}`, { credentials: 'same-origin', cache: 'no-store', signal })
  if (!response.ok) {
    throw new Error(response.status === 401 ? 'Your session ended. Sign in again to see your feed.' : 'The feed could not load.')
  }
  const payload: unknown = await response.json()
  if (!Array.isArray(payload)) throw new Error('The feed could not load.')
  const entries = (payload as LiveFeedPost[]).flatMap(toEntry).filter(entry =>
    !preview || entry.reel.platform !== preview.platform || entry.creator.handle.toLowerCase() !== `@${preview.username}`,
  )
  const uniqueEntries = new Map(entries.map((entry) => [entry.reel.id, entry]))
  return { entries: [...uniqueEntries.values()], received: payload.length }
}
