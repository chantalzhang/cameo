export type Platform = 'tiktok' | 'instagram'

export interface Creator {
  id: string
  name: string
  handle: string
  avatar: string
  bio: string
  disciplines: string[]
  platforms: Platform[]
  mutualIds: string[]
  interests: string[]
  portfolioIds: string[]
}

export interface Acquaintance {
  id: string
  name: string
  handle: string
}

export interface FeedVideo {
  id: string
  creatorId: string
  mutualId: string
  platform: Platform
  videoUrl: string
  poster: string
  sourceUrl?: string
  caption: string
  category: string
}

export interface Message {
  id: string
  sender: 'you' | 'creator' | 'mutual'
  text: string
  timestamp: string
}

export interface TrailerConcept {
  id: string
  title: string
  synopsis: string
  poster: string
  storyboard: { image: string; caption: string }[]
  roles: string[]
  durationSeconds: number
  videoUrl?: string
}

export type TrailerJob =
  | { status: 'idle' }
  | { status: 'generating'; readyAt: number; jobId: string }
  | { status: 'completed'; result?: TrailerConcept }
  | { status: 'failed'; message: string }

export interface Cameo {
  id: string
  creatorId: string
  mutualId: string
  matchedAt: string
  introductionStatus: 'new' | 'pending' | 'introduced'
  introductionReadyAt?: number
  messages: Message[]
  concept: TrailerConcept
  trailer: TrailerJob
  trailerWatched?: boolean
}

export interface PublicProfilePreview {
  platform: Platform
  username: string
  name: string
  bio: string
  profile_url: string
  roles: string[]
  styles: string[]
}

export interface DemoSession {
  kind?: 'demo'
  platform: Platform
  preview?: PublicProfilePreview
}

export interface LiveSession {
  kind: 'live'
  memberId: string
  platform: 'instagram'
}

export type Session = DemoSession | LiveSession

export interface LiveMatchPerson {
  avatarUrl?: string
  memberId: string
  handle: string
  name: string
  platforms?: Platform[]
}

export interface LiveMessage {
  id: number
  senderMemberId: string | null
  kind: 'message' | 'collaboration_idea'
  text: string
  timestamp: string
}

export interface LiveTrailer {
  status: 'processing' | 'ready' | 'failed'
  videoUrl?: string
  posterUrl?: string
}

export interface LiveMatch {
  id: string
  partner: LiveMatchPerson
  mutual?: LiveMatchPerson
  conversationMode?: 'adult_pair' | 'moderated_group'
  idea: LiveMessage | null
  latestMessage?: LiveMessage | null
  trailer: LiveTrailer | null
}
