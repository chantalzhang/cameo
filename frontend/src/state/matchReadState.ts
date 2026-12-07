import type { LiveMatch } from '../data/types'

const STORAGE_KEY = 'cameo-match-seen-v1'
const EVENT_NAME = 'cameo:match-seen-changed'

type SeenMap = Record<string, number>

function readMap(): SeenMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? (parsed as SeenMap) : {}
  } catch {
    return {}
  }
}

export function markMatchSeen(matchId: string, latestMessageId = 0) {
  try {
    const map = readMap()
    const prev = map[matchId] ?? -1
    const next = Math.max(prev, latestMessageId)
    if (next !== prev) {
      map[matchId] = next
      localStorage.setItem(STORAGE_KEY, JSON.stringify(map))
      window.dispatchEvent(new CustomEvent(EVENT_NAME))
    }
  } catch {
    // Ignore storage errors.
  }
}

export function getMatchBadge(match: LiveMatch, selfMemberId?: string): 'new_match' | 'unread_message' | null {
  const map = readMap()
  const seen = map[match.id]
  const latest = match.latestMessage
  if (latest) {
    if (selfMemberId && latest.senderMemberId === selfMemberId) return null
    if (seen === undefined || latest.id > seen) return 'unread_message'
    return null
  }
  return seen === undefined ? 'new_match' : null
}

export function hasAnyMatchBadge(matches: LiveMatch[], selfMemberId?: string): boolean {
  return matches.some((m) => getMatchBadge(m, selfMemberId) !== null)
}

export function subscribeMatchReadState(listener: () => void) {
  window.addEventListener(EVENT_NAME, listener)
  window.addEventListener('storage', listener)
  return () => {
    window.removeEventListener(EVENT_NAME, listener)
    window.removeEventListener('storage', listener)
  }
}
