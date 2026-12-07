import type { LiveMatch, LiveMatchPerson, LiveMessage, LiveTrailer, Platform } from '../data/types'

type MatchPersonResponse = {
  member_id: string
  username: string
  name: string | null
  avatar_url?: string | null
  platforms?: string[] | null
}

type MessageResponse = {
  id: number
  sender_member_id: string | null
  kind: LiveMessage['kind']
  body: string
  created_at: string
}

type MatchResponse = {
  id: string
  partner: MatchPersonResponse
  mutual?: MatchPersonResponse | null
  conversation_mode?: LiveMatch['conversationMode']
  idea: MessageResponse | null
  latest_message?: MessageResponse | null
  trailer?: {
    status: LiveTrailer['status']
    video_url?: string | null
    poster_url?: string | null
  } | null
}

export const livePageSize = 100

async function request<T>(path: string, options: RequestInit): Promise<T> {
  const response = await fetch(`/fastapi${path}`, { ...options, credentials: 'same-origin', cache: 'no-store' })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    throw new Error(typeof data?.detail === 'string' ? data.detail : 'CAMEO is temporarily unavailable. Try again.')
  }
  if (data === null) throw new Error('CAMEO did not return a response. Try again.')
  return data as T
}

function post<T>(path: string, body: object, signal?: AbortSignal) {
  return request<T>(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
}

function person(row: MatchPersonResponse): LiveMatchPerson {
  const username = row.username.replace(/^@/, '')
  const platforms = (row.platforms ?? []).filter((platform): platform is Platform => platform === 'tiktok' || platform === 'instagram')
  return {
    memberId: row.member_id,
    handle: `@${username}`,
    name: row.name || username,
    avatarUrl: mediaUrl(row.avatar_url),
    platforms,
  }
}

function message(row: MessageResponse): LiveMessage {
  return { id: row.id, senderMemberId: row.sender_member_id, kind: row.kind, text: row.body, timestamp: row.created_at }
}

function mediaUrl(value?: string | null) {
  if (!value) return undefined
  try {
    const url = new URL(value, window.location.origin)
    return url.protocol === 'https:' || url.origin === window.location.origin ? url.href : undefined
  } catch {
    return undefined
  }
}

export const liveCameoApi = {
  like(memberId: string, signal?: AbortSignal) {
    return post<{ matched: boolean; match_id: string | null }>('/likes?defer_idea=true', { target_member_id: memberId }, signal)
  },

  async getMatches(offset: number, signal?: AbortSignal): Promise<LiveMatch[]> {
    const rows = await request<MatchResponse[]>(`/matches?limit=${livePageSize}&offset=${offset}`, { signal })
    return rows.map((row) => ({
      id: row.id,
      partner: person(row.partner),
      mutual: row.mutual ? person(row.mutual) : undefined,
      conversationMode: row.conversation_mode,
      idea: row.idea ? message(row.idea) : null,
      latestMessage: row.latest_message ? message(row.latest_message) : null,
      trailer: row.trailer ? {
        status: row.trailer.status,
        videoUrl: mediaUrl(row.trailer.video_url),
        posterUrl: mediaUrl(row.trailer.poster_url),
      } : null,
    }))
  },

  async getMessages(matchId: string, afterId: number, signal?: AbortSignal) {
    const rows = await request<MessageResponse[]>(
      `/matches/${encodeURIComponent(matchId)}/messages?after_id=${afterId}&limit=${livePageSize}`,
      { signal },
    )
    return rows.map(message)
  },

  async sendMessage(matchId: string, text: string, signal?: AbortSignal) {
    return message(await post<MessageResponse>(`/matches/${encodeURIComponent(matchId)}/messages`, { body: text }, signal))
  },
}

export function canUseLiveChat(match: LiveMatch) {
  // The messages API serves pairs. A moderated group needs its own server contract.
  return match.conversationMode === 'adult_pair'
}
