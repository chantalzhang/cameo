import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { getAcquaintance, getCreator, makeCameo, reciprocates, seedCameos } from '../data/mock'
import type { Cameo, DemoSession, Message, Platform, TrailerJob } from '../data/types'
import { demoTrailerService } from '../services/demoTrailerService'
import { validateMessage } from '../services/messageRules'
import type { TrailerService } from '../services/trailerService'

interface CameoState {
  session: DemoSession | null
  connectedPlatforms: Platform[]
  setPlatformConnected: (platform: Platform, connected: boolean) => void
  muted: boolean
  likedCreatorIds: string[]
  cameos: Cameo[]
  connectPlatform: (platform: Platform) => void
  setMuted: (muted: boolean) => void
  toggleLike: (creatorId: string) => { liked: boolean; matched: boolean }
  requestIntroduction: (cameoId: string) => void
  sendMessage: (cameoId: string, text: string) => boolean
  generateTrailer: (cameoId: string) => void
  markTrailerWatched: (cameoId: string) => void
  reconcileDemo: () => void
}

const introductionDelay = 3_500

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

  return create<CameoState>()(persist((set, get) => {
    const updateCameo = (id: string, update: (cameo: Cameo) => Cameo) =>
      set((state) => ({ cameos: state.cameos.map((cameo) => cameo.id === id ? update(cameo) : cameo) }))

    return {
      session: null,
      connectedPlatforms: [],
      muted: true,
      likedCreatorIds: [],
      cameos: [],

      connectPlatform(platform) {
        set((state) => {
          const session = { platform }
          const connectedPlatforms = [...new Set([...state.connectedPlatforms, platform])]
          if (state.cameos.length > 0) return { session, connectedPlatforms }
          const cameos = seedCameos(Date.now())
          return { session, connectedPlatforms, cameos, likedCreatorIds: cameos.map(({ creatorId }) => creatorId) }
        })
        get().reconcileDemo()
      },

      setPlatformConnected(platform, connected) {
        set((state) => ({
          connectedPlatforms: connected
            ? [...new Set([...state.connectedPlatforms, platform])]
            : state.connectedPlatforms.filter((current) => current !== platform),
        }))
      },

      setMuted(muted) {
        set({ muted })
      },

      toggleLike(creatorId) {
        const { likedCreatorIds, cameos } = get()
        if (likedCreatorIds.includes(creatorId)) {
          set({ likedCreatorIds: likedCreatorIds.filter((id) => id !== creatorId) })
          return { liked: false, matched: false }
        }
        if (!getCreator(creatorId)) return { liked: false, matched: false }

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
    migrate(persisted) {
      const state = persisted as Partial<CameoState>
      return { ...state, connectedPlatforms: state.session ? [state.session.platform] : [] } as CameoState
    },
  }))
}

export const useCameoStore = createCameoStore(demoTrailerService)
