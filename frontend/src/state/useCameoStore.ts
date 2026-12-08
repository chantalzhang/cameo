import { useEffect } from 'react'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { getAcquaintance, getCreator, makeCameo, reciprocates, seedCameos } from '../data/mock'
import type { Cameo, DemoSession, LiveMatch, LiveMessage, Message, Platform, PublicProfilePreview, Session, TrailerJob } from '../data/types'
import { demoTrailerService } from '../services/demoTrailerService'
import { canUseLiveChat, liveCameoApi, livePageSize } from '../services/liveCameoApi'
import { validateMessage } from '../services/messageRules'
import type { TrailerService } from '../services/trailerService'

interface LiveThread {
  messages: LiveMessage[]
  cursor: number
  ready: boolean
  error?: string
}

interface CameoState {
  session: Session | null
  liveMatches: LiveMatch[]
  liveMatchesStatus: 'idle' | 'loading' | 'ready' | 'error'
  liveThreads: Record<string, LiveThread>
  liveWatchedTrailers: string[]
  setLiveSession: (memberId: string) => void
  clearLiveSession: () => void
  loadLiveMatches: () => Promise<void>
  likeMember: (memberId: string) => Promise<boolean>
  loadLiveMessages: (matchId: string) => Promise<void>
  sendLiveMessage: (matchId: string, text: string) => Promise<number>
  markLiveTrailerWatched: (matchId: string) => void
  connectedPlatforms: Platform[]
  setPlatformConnected: (platform: Platform, connected: boolean) => void
  muted: boolean
  likedCreatorIds: string[]
  cameos: Cameo[]
  connectPlatform: (platform: Platform) => void
  startPublicPreview: (profile: PublicProfilePreview) => void
  endPublicPreview: () => void
  setMuted: (muted: boolean) => void
  toggleLike: (creatorId: string) => { liked: boolean; matched: boolean }
  requestIntroduction: (cameoId: string) => void
  sendMessage: (cameoId: string, text: string) => boolean
  generateTrailer: (cameoId: string) => void
  markTrailerWatched: (cameoId: string) => void
  reconcileDemo: () => void
}

const introductionDelay = 3_500

type DemoSnapshot = Pick<CameoState, 'connectedPlatforms' | 'muted' | 'likedCreatorIds' | 'cameos'> & {
  session: DemoSession | null
}

const liveDefaults = {
  liveMatches: [],
  liveMatchesStatus: 'idle',
  liveThreads: {},
  liveWatchedTrailers: [],
} satisfies Pick<CameoState, 'liveMatches' | 'liveMatchesStatus' | 'liveThreads' | 'liveWatchedTrailers'>

const emptyThread: LiveThread = { messages: [], cursor: 0, ready: false }

function getDemoSnapshot({ session, connectedPlatforms, muted, likedCreatorIds, cameos }: CameoState): DemoSnapshot {
  return { session: session?.kind === 'live' ? null : session, connectedPlatforms, muted, likedCreatorIds, cameos }
}

function mergeMessages(previous: LiveMessage[], incoming: LiveMessage[]) {
  const messages = new Map(previous.map((item) => [item.id, item]))
  for (const item of incoming) messages.set(item.id, item)
  return [...messages.values()].sort((a, b) => a.id - b.id)
}

const message = (sender: Message['sender'], text: string): Message => ({
  id: crypto.randomUUID(),
  sender,
  text,
  timestamp: new Date().toISOString(),
})

function completeIntroduction(cameo: Cameo): Cameo {
  const contact = getAcquaintance(cameo.mutualId)
  const creator = getCreator(cameo.creatorId)
  return {
    ...cameo,
    introductionStatus: 'introduced',
    introductionReadyAt: undefined,
    messages: [
      message('mutual', `I’m ${contact?.name.split(' ')[0] ?? 'your mutual contact'}. I’m opening this group for you and ${creator?.name.split(' ')[0] ?? 'your collaborator'} to put together a shoot plan.`),
      message('creator', 'Good to meet you! What kind of footage should we start with?'),
    ],
  }
}

export const selectNextDemoUpdateAt = (state: CameoState): number | null => {
  if (state.session?.kind === 'live') return null
  const times = state.cameos.flatMap(({ introductionReadyAt, trailer }) => [
    introductionReadyAt ?? Infinity,
    trailer.status === 'generating' ? trailer.readyAt : Infinity,
  ])
  const next = Math.min(...times)
  return Number.isFinite(next) ? next : null
}

export function hasUnwatchedTrailer(cameo: Cameo) {
  return !cameo.trailerWatched && cameo.trailer.status === 'completed' &&
    Boolean((cameo.trailer.result ?? cameo.concept).videoUrl)
}

export function createCameoStore(trailers: TrailerService) {
  const starting = new Set<string>()
  const polling = new Set<string>()
  let liveRequests: AbortController | undefined
  let matchesRequest: Promise<void> | undefined
  let demoSnapshot: DemoSnapshot | undefined
  const threadRequests = new Map<string, Promise<void>>()
  const likeRequests = new Map<string, Promise<boolean>>()

  return create<CameoState>()(persist((set, get) => {
    const updateCameo = (id: string, update: (cameo: Cameo) => Cameo) =>
      set((state) => state.session?.kind === 'live' ? state : {
        cameos: state.cameos.map((cameo) => cameo.id === id ? update(cameo) : cameo),
      })
    const updateThread = (id: string, update: (thread: LiveThread) => LiveThread) =>
      set((state) => ({ liveThreads: { ...state.liveThreads, [id]: update(state.liveThreads[id] ?? emptyThread) } }))
    const resetLiveRequests = () => {
      liveRequests?.abort()
      liveRequests = undefined
      matchesRequest = undefined
      threadRequests.clear()
      likeRequests.clear()
    }

    return {
      ...liveDefaults,

      setLiveSession(memberId) {
        const state = get()
        if (state.session?.kind === 'live' && state.session.memberId === memberId) return
        if (state.session?.kind !== 'live') demoSnapshot = getDemoSnapshot(state)
        resetLiveRequests()
        liveRequests = new AbortController()
        set({
          ...liveDefaults,
          session: { kind: 'live', memberId, platform: 'instagram' },
          cameos: [],
          connectedPlatforms: ['instagram'],
          likedCreatorIds: [],
        })
      },

      clearLiveSession() {
        if (get().session?.kind !== 'live') return
        resetLiveRequests()
        const snapshot = demoSnapshot
        demoSnapshot = undefined
        set({ ...liveDefaults, ...snapshot, session: null })
      },

      loadLiveMatches() {
        const signal = liveRequests?.signal
        if (!signal || signal.aborted) return Promise.resolve()
        if (matchesRequest) return matchesRequest
        if (get().liveMatchesStatus !== 'ready') set({ liveMatchesStatus: 'loading' })

        const fetchMatches = async () => {
          const matches = new Map<string, LiveMatch>()
          for (let offset = 0; ; offset += livePageSize) {
            const page = await liveCameoApi.getMatches(offset, signal)
            for (const match of page) matches.set(match.id, match)
            if (page.length < livePageSize) break
          }
          if (signal.aborted) return
          const liveMatches = [...matches.values()]
          set((state) => ({
            liveMatches,
            liveMatchesStatus: 'ready',
            likedCreatorIds: [...new Set([...state.likedCreatorIds, ...liveMatches.map((match) => match.partner.memberId)])],
          }))
        }
        matchesRequest = fetchMatches().catch(() => {
          if (!signal.aborted && get().liveMatches.length === 0) set({ liveMatchesStatus: 'error' })
        }).finally(() => {
          if (!signal.aborted) matchesRequest = undefined
        })
        return matchesRequest
      },

      likeMember(memberId) {
        const signal = liveRequests?.signal
        if (!signal || signal.aborted) return Promise.reject(new Error('Sign in to send a Cameo like.'))
        const pending = likeRequests.get(memberId)
        if (pending) return pending
        if (get().likedCreatorIds.includes(memberId)) return Promise.resolve(false)

        const request = liveCameoApi.like(memberId, signal).then((result) => {
          if (signal.aborted) return false
          set((state) => ({ likedCreatorIds: [...new Set([...state.likedCreatorIds, memberId])] }))
          if (result.matched) {
            // A list request already in flight may have started before this match existed.
            void (matchesRequest ?? Promise.resolve()).then(() => {
              if (!signal.aborted) return get().loadLiveMatches()
            })
          }
          return result.matched && !signal.aborted
        }).finally(() => {
          if (!signal.aborted) likeRequests.delete(memberId)
        })
        likeRequests.set(memberId, request)
        return request
      },

      loadLiveMessages(matchId) {
        const signal = liveRequests?.signal
        const match = get().liveMatches.find((item) => item.id === matchId)
        if (!signal || signal.aborted || !match || !canUseLiveChat(match)) return Promise.resolve()
        const pending = threadRequests.get(matchId)
        if (pending) return pending

        const fetchMessages = async () => {
          let afterId = get().liveThreads[matchId]?.cursor ?? 0
          for (;;) {
            const page = await liveCameoApi.getMessages(matchId, afterId, signal)
            if (signal.aborted) return
            const cursor = page.at(-1)?.id ?? afterId
            updateThread(matchId, (thread) => ({
              messages: mergeMessages(thread.messages, page),
              cursor,
              ready: true,
            }))
            if (page.length < livePageSize || cursor <= afterId) break
            afterId = cursor
          }
        }
        const request = fetchMessages().catch(() => {
          if (!signal.aborted) updateThread(matchId, (thread) => ({
            ...thread, error: 'Unable to refresh this conversation. Try again.',
          }))
        }).finally(() => {
          if (!signal.aborted) threadRequests.delete(matchId)
        })
        threadRequests.set(matchId, request)
        return request
      },

      async sendLiveMessage(matchId, text) {
        const signal = liveRequests?.signal
        const match = get().liveMatches.find((item) => item.id === matchId)
        if (!signal || signal.aborted || !match || !canUseLiveChat(match)) throw new Error('Messaging is unavailable for this match.')
        const validation = validateMessage(text)
        if (validation) throw new Error(validation)

        const message = await liveCameoApi.sendMessage(matchId, text.trim(), signal)
        if (!signal.aborted) {
          // Leave the read cursor unchanged so an earlier incoming message cannot be skipped.
          updateThread(matchId, (thread) => ({ ...thread, messages: mergeMessages(thread.messages, [message]) }))
          void get().loadLiveMessages(matchId)
        }
        return message.id
      },

      markLiveTrailerWatched(matchId) {
        set((state) => ({
          liveWatchedTrailers: state.liveWatchedTrailers.includes(matchId)
            ? state.liveWatchedTrailers
            : [...state.liveWatchedTrailers, matchId],
        }))
      },
      session: null,
      connectedPlatforms: [],
      muted: true,
      likedCreatorIds: [],
      cameos: [],

      connectPlatform(platform) {
        get().clearLiveSession()
        set((state) => {
          const session = { platform }
          const connectedPlatforms = [...new Set([...state.connectedPlatforms, platform])]
          if (state.cameos.length > 0) return { session, connectedPlatforms }
          const cameos = seedCameos(Date.now())
          return { session, connectedPlatforms, cameos, likedCreatorIds: cameos.map(({ creatorId }) => creatorId) }
        })
        get().reconcileDemo()
      },

      startPublicPreview(profile) {
        get().clearLiveSession()
        const cameos = seedCameos(Date.now())
        set({
          ...liveDefaults,
          session: { kind: 'demo', platform: profile.platform, preview: profile },
          connectedPlatforms: [],
          cameos,
          likedCreatorIds: cameos.map(({ creatorId }) => creatorId),
        })
        get().reconcileDemo()
      },

      endPublicPreview() {
        set({ session: null, cameos: [], likedCreatorIds: [], connectedPlatforms: [] })
      },

      setPlatformConnected(platform, connected) {
        set((state) => ({
          connectedPlatforms: connected
            ? [...new Set([...state.connectedPlatforms, platform])]
            : state.connectedPlatforms.filter((current) => current !== platform),
        }))
      },

      setMuted(muted) {
        if (demoSnapshot) demoSnapshot = { ...demoSnapshot, muted }
        set({ muted })
      },

      toggleLike(creatorId) {
        const { likedCreatorIds, cameos, session } = get()
        if (session?.kind === 'live') return { liked: false, matched: false }
        if (likedCreatorIds.includes(creatorId)) {
          set({ likedCreatorIds: likedCreatorIds.filter((id) => id !== creatorId) })
          return { liked: false, matched: false }
        }
        if (!getCreator(creatorId) && !session?.preview) return { liked: false, matched: false }

        const canMatch = reciprocates.includes(creatorId) && !cameos.some((cameo) => cameo.creatorId === creatorId)
        const match = canMatch ? makeCameo(creatorId, new Date().toISOString()) : undefined
        set({
          likedCreatorIds: [...likedCreatorIds, creatorId],
          cameos: match ? [match, ...cameos] : cameos,
        })
        if (match) get().generateTrailer(match.id)
        return { liked: true, matched: Boolean(match) }
      },

      requestIntroduction(cameoId) {
        updateCameo(cameoId, (cameo) => {
          if (cameo.introductionStatus === 'introduced' || cameo.introductionReadyAt) return cameo
          return { ...cameo, introductionStatus: 'pending', introductionReadyAt: Date.now() + introductionDelay }
        })
      },

      sendMessage(cameoId, text) {
        const cameo = get().cameos.find(({ id }) => id === cameoId)
        if (cameo?.introductionStatus !== 'introduced' || validateMessage(text)) return false
        updateCameo(cameoId, (current) => ({ ...current, messages: [...current.messages, message('you', text.trim())] }))
        return true
      },

      generateTrailer(cameoId) {
        const cameo = get().cameos.find(({ id }) => id === cameoId)
        if (!cameo || (cameo.trailer.status !== 'idle' && cameo.trailer.status !== 'failed') || starting.has(cameoId)) return
        starting.add(cameoId)
        void trailers.start({ cameoId, creatorId: cameo.creatorId, concept: cameo.concept })
          .then((trailer) => updateCameo(cameoId, (current) => ({ ...current, trailer })))
          .catch(() => updateCameo(cameoId, (current) => ({
            ...current,
            trailer: { status: 'failed', message: 'The preview could not start. Try again.' },
          })))
          .finally(() => starting.delete(cameoId))
      },

      markTrailerWatched(cameoId) {
        const cameo = get().cameos.find(({ id }) => id === cameoId)
        if (cameo && hasUnwatchedTrailer(cameo)) {
          updateCameo(cameoId, (current) => ({ ...current, trailerWatched: true }))
        }
      },

      reconcileDemo() {
        if (get().session?.kind === 'live') return
        const now = Date.now()
        const cameos = get().cameos
        if (cameos.some(({ introductionReadyAt }) => introductionReadyAt && introductionReadyAt <= now)) {
          set({ cameos: cameos.map((cameo) => cameo.introductionReadyAt && cameo.introductionReadyAt <= now ? completeIntroduction(cameo) : cameo) })
        }

        for (const { id, trailer } of cameos) {
          if (trailer.status === 'idle') get().generateTrailer(id)
          if (trailer.status !== 'generating' || trailer.readyAt > now || polling.has(trailer.jobId)) continue
          const jobId = trailer.jobId
          const saveStatus = (next: TrailerJob) => updateCameo(id, (current) =>
            current.trailer.status === 'generating' && current.trailer.jobId === jobId
              ? { ...current, trailer: next }
              : current,
          )
          polling.add(jobId)
          void trailers.inspect(trailer)
            .then(saveStatus)
            .catch(() => saveStatus({ ...trailer, readyAt: Date.now() + 3_000 }))
            .finally(() => polling.delete(jobId))
        }
      },
    }
  }, {
    name: 'cameo-demo',
    version: 1,
    partialize: (state): DemoSnapshot => state.session?.kind === 'live' && demoSnapshot ? demoSnapshot : getDemoSnapshot(state),
    migrate(persisted) {
      const state = persisted as Partial<DemoSnapshot>
      return { ...state, connectedPlatforms: state.session ? [state.session.platform] : [] } as DemoSnapshot
    },
  }))
}

export const useCameoStore = createCameoStore(demoTrailerService)

export const selectPublicPreview = (state: CameoState) => state.session?.kind !== 'live' ? state.session?.preview : undefined


export function useLiveMatches() {
  const memberId = useCameoStore((state) => state.session?.kind === 'live' ? state.session.memberId : undefined)
  const loadMatches = useCameoStore((state) => state.loadLiveMatches)

  useEffect(() => {
    if (!memberId) return
    const refresh = () => {
      if (!document.hidden) void loadMatches()
    }
    refresh()
    const timer = window.setInterval(refresh, 5_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [loadMatches, memberId])
}
