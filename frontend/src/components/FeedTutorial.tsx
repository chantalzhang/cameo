import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { memberApi } from '../services/memberApi'
import { useCameoStore } from '../state/useCameoStore'
import './feedTutorial.css'

const tutorialKeyPrefix = 'cameo-feed-tutorial-v2'
const completedScopes = new Set<string>()

function storageKey(scope = 'default') {
  return `${tutorialKeyPrefix}:${scope}`
}

export function shouldShowFeedTutorial(scope = 'default') {
  try {
    return !completedScopes.has(scope) && localStorage.getItem(storageKey(scope)) !== 'done'
  } catch {
    return !completedScopes.has(scope)
  }
}

export function resetFeedTutorial(scope = 'default') {
  completedScopes.delete(scope)
  try {
    localStorage.removeItem(storageKey(scope))
  } catch {
    // Ignore storage errors.
  }
}

export function completeFeedTutorial(scope = 'default') {
  completedScopes.add(scope)
  try {
    localStorage.setItem(storageKey(scope), 'done')
  } catch {
    // Keep dismissal for the current visit when browser storage is unavailable.
  }
}

/* ── Catalog subset (mirrors public.role_complements) ─────────────────── */

const LABELS: Record<string, string> = {
  fashion_designer: 'Clothing brand',
  fashion_creator_stylist: 'Fashion creator',
  photographer: 'Photographer',
  filmmaker: 'Filmmaker',
  model: 'Model',
  musician: 'Musician',
  music_producer: 'Producer',
  dancer: 'Dancer',
  visual_artist: 'Visual artist',
  illustrator: 'Illustrator',
  animator_3d: '3D artist',
  creative_coder: 'Creative coder',
  chef: 'Chef',
  lifestyle: 'Lifestyle',
  travel: 'Travel',
  fitness_wellness: 'Fitness',
  beauty: 'Beauty',
  comedy: 'Comedy',
  storytelling: 'Storyteller',
  street_social: 'Street interviews',
  tech: 'Tech',
  startup_builder: 'Startup founder',
  gaming: 'Gaming',
  thrifting: 'Thrifting',
  sneakers: 'Sneakers',
}

const COMPLEMENTS: Record<string, string[]> = {
  fashion_designer: ['fashion_creator_stylist', 'photographer'],
  fashion_creator_stylist: ['fashion_designer', 'photographer'],
  photographer: ['model', 'fashion_designer'],
  filmmaker: ['musician', 'dancer'],
  model: ['fashion_designer', 'photographer'],
  musician: ['music_producer', 'filmmaker'],
  music_producer: ['musician', 'filmmaker'],
  dancer: ['musician', 'filmmaker'],
  visual_artist: ['photographer', 'filmmaker'],
  illustrator: ['animator_3d', 'fashion_designer'],
  animator_3d: ['musician', 'filmmaker'],
  creative_coder: ['visual_artist', 'startup_builder'],
  chef: ['photographer', 'filmmaker'],
  lifestyle: ['filmmaker', 'photographer'],
  travel: ['lifestyle', 'filmmaker'],
  fitness_wellness: ['chef', 'lifestyle'],
  beauty: ['fashion_creator_stylist', 'photographer'],
  comedy: ['filmmaker', 'storytelling'],
  storytelling: ['comedy', 'filmmaker'],
  street_social: ['comedy', 'filmmaker'],
  tech: ['creative_coder', 'startup_builder'],
  startup_builder: ['tech', 'creative_coder'],
  gaming: ['tech', 'animator_3d'],
  thrifting: ['fashion_creator_stylist', 'sneakers'],
  sneakers: ['thrifting', 'fashion_creator_stylist'],
}

const label = (slug: string) => LABELS[slug] ?? slug.replace(/_/g, ' ')

interface TutorialSelf {
  handle: string
  avatar?: string
  roles: string[]
}

let cachedTutorialSelf: TutorialSelf | null = null
const decodedImages = new Set<string>()

function preloadImage(src?: string, timeoutMs = 3000): Promise<void> {
  if (!src || decodedImages.has(src)) return Promise.resolve()
  return new Promise((resolve) => {
    const img = new Image()
    img.referrerPolicy = 'no-referrer'
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      window.clearTimeout(timer)
      decodedImages.add(src)
      resolve()
    }
    const timer = window.setTimeout(finish, timeoutMs)
    img.onload = () => {
      if (typeof img.decode === 'function') {
        void img.decode().catch(() => {}).finally(finish)
      } else {
        finish()
      }
    }
    img.onerror = finish
    img.src = src
  })
}

export function clearTutorialSelfCache() {
  cachedTutorialSelf = null
}

export function primeTutorialSelf(profile: { username: string; roles: string[]; avatar_url?: string | null }) {
  const avatar = profile.avatar_url || undefined
  cachedTutorialSelf = {
    handle: `@${profile.username}`,
    avatar,
    roles: profile.roles.filter((slug) => slug in LABELS),
  }
  void preloadImage(avatar)
}

function useTutorialSelf(enabled: boolean, partnerAvatar?: string): { self: TutorialSelf; ready: boolean } {
  const hasDecodedCache = cachedTutorialSelf !== null && (!cachedTutorialSelf.avatar || decodedImages.has(cachedTutorialSelf.avatar))
  const [self, setSelf] = useState<TutorialSelf>(() => cachedTutorialSelf ?? { handle: '@you', roles: [] })
  const [ready, setReady] = useState(() => !enabled || hasDecodedCache)

  useEffect(() => {
    if (!enabled) {
      setReady(true)
      return
    }
    let active = true
    const controller = new AbortController()
    const cached = cachedTutorialSelf

    if (cached) {
      setSelf(cached)
      if (!cached.avatar || decodedImages.has(cached.avatar)) {
        setReady(true)
        void preloadImage(partnerAvatar)
      } else {
        setReady(false)
        void Promise.all([preloadImage(cached.avatar), preloadImage(partnerAvatar)]).then(() => {
          if (active) setReady(true)
        })
      }
      return () => {
        active = false
        controller.abort()
      }
    }

    setReady(false)
    void memberApi.profile(controller.signal)
      .then(async (profile) => {
        if (!active || controller.signal.aborted) return
        const avatar = profile.avatar_url || undefined
        const next: TutorialSelf = {
          handle: `@${profile.username}`,
          avatar,
          roles: profile.roles.filter((slug) => slug in LABELS),
        }
        await Promise.all([preloadImage(avatar), preloadImage(partnerAvatar)])
        if (!active || controller.signal.aborted) return
        cachedTutorialSelf = next
        setSelf(next)
        setReady(true)
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setReady(true)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [enabled, partnerAvatar])

  return { self, ready }
}

function Avatar({ src, fallback, className }: { src?: string; fallback: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setFailed(false)
  }, [src])
  const initial = fallback.replace(/^@/, '').slice(0, 1).toUpperCase() || 'C'
  return (
    <span className={`tut-avatar ${className ?? ''}`}>
      {src && !failed ? (
        <img src={src} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} />
      ) : (
        <span className="tut-avatar-monogram">{initial}</span>
      )}
    </span>
  )
}

const ease = [0.22, 1, 0.36, 1] as const

function ScanLanes({ self, reduceMotion }: { self: TutorialSelf; reduceMotion: boolean | null }) {
  const mine = self.roles[0] && COMPLEMENTS[self.roles[0]] ? self.roles[0] : 'tech'
  const complements = COMPLEMENTS[mine].slice(0, 2)
  return (
    <motion.div
      key="lanes"
      className="tut-scene"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, y: reduceMotion ? 0 : -12 }}
      transition={{ duration: 0.3 }}
    >
      <div className="tut-lanes" aria-hidden="true">
        <svg className="tut-lane-lines" viewBox="0 0 300 120" preserveAspectRatio="none">
          <motion.path
            d="M150 0 C150 50, 70 50, 70 120"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.7, ease, delay: 0.15 }}
          />
          <motion.path
            d="M150 0 C150 50, 230 50, 230 120"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.7, ease, delay: 0.15 }}
          />
        </svg>
        <div className="tut-lanes-top">
          <Avatar src={self.avatar} fallback={self.handle} className="tut-avatar--sm" />
          <span className="tut-chip tut-chip--solid">{label(mine)}</span>
        </div>
        <div className="tut-lanes-cols">
          <motion.div
            className="tut-lane"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease, delay: 0.6 }}
          >
            <span className="tut-lane-kicker">Similar</span>
            <span className="tut-chip">{label(mine)}</span>
          </motion.div>
          <motion.div
            className="tut-lane"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease, delay: 0.8 }}
          >
            <span className="tut-lane-kicker">Complementary</span>
            {complements.map((slug) => <span key={slug} className="tut-chip tut-chip--accent">{label(slug)}</span>)}
          </motion.div>
        </div>
      </div>
      <motion.h2
        className="tut-title"
        initial={{ opacity: 0, y: reduceMotion ? 0 : 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease, delay: 1.0 }}
      >
        Similar &amp; complementary.
      </motion.h2>
      <motion.p
        className="tut-body"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.4, delay: 1.2 }}
      >
        Creators nearby and in your circle &mdash; like a <b>clothing brand</b> and a <b>fashion creator</b>.
      </motion.p>
    </motion.div>
  )
}

function Finale({ self, partnerAvatar, reduceMotion }: {
  self: TutorialSelf
  partnerAvatar?: string
  reduceMotion: boolean | null
}) {
  return (
    <motion.div
      key="finale"
      className="tut-scene"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.3 }}
    >
      <div className="tut-merge" aria-hidden="true">
        {!reduceMotion && (
          <>
            <motion.span
              className="tut-merge-ring"
              initial={{ scale: 0.6, opacity: 0.5 }}
              animate={{ scale: 2.1, opacity: 0 }}
              transition={{ duration: 1.6, ease: [0.16, 1, 0.3, 1], delay: 0.45, repeat: Infinity, repeatDelay: 0.6 }}
            />
            <motion.span
              className="tut-merge-ring"
              initial={{ scale: 0.6, opacity: 0.3 }}
              animate={{ scale: 2.6, opacity: 0 }}
              transition={{ duration: 1.9, ease: [0.16, 1, 0.3, 1], delay: 0.65, repeat: Infinity, repeatDelay: 0.3 }}
            />
          </>
        )}
        <motion.div
          initial={{ x: reduceMotion ? 0 : -60, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 220, damping: 22, delay: 0.1 }}
        >
          <Avatar src={self.avatar} fallback={self.handle} className="tut-avatar--merge tut-avatar--left" />
        </motion.div>
        <motion.div
          initial={{ x: reduceMotion ? 0 : 60, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 220, damping: 22, delay: 0.1 }}
        >
          <Avatar src={partnerAvatar} fallback="C" className="tut-avatar--merge tut-avatar--right" />
        </motion.div>
      </div>
      <motion.h2
        className="tut-title"
        initial={{ opacity: 0, y: reduceMotion ? 0 : 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease, delay: 0.35 }}
      >
        Like each other&rsquo;s content.<br />Film a cameo.
      </motion.h2>
    </motion.div>
  )
}

export default function FeedTutorial({ canLike = true, onDone }: { canLike?: boolean; onDone: () => void }) {
  const reduceMotion = useReducedMotion()
  const partnerAvatar = useCameoStore((state) => state.liveMatches[0]?.partner.avatarUrl)
  const { self, ready } = useTutorialSelf(canLike, partnerAvatar)
  const [step, setStep] = useState(0)

  const stepCount = 2
  const isLast = step === stepCount - 1

  useEffect(() => {
    if (!ready) return
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onDone()
      if (event.key === 'ArrowRight' || event.key === 'Enter') {
        if (step < stepCount - 1) setStep((s) => s + 1)
        else onDone()
      }
      if (event.key === 'ArrowLeft' && step > 0) setStep((s) => s - 1)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onDone, ready, step])

  if (!ready) return null

  const scene = step === 0
    ? <ScanLanes self={self} reduceMotion={reduceMotion} />
    : <Finale self={self} partnerAvatar={partnerAvatar} reduceMotion={reduceMotion} />

  const overlay = (
    <motion.div
      className="tut-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="How CAMEO works"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.25 }}
    >
      <div className="tut-spotlight" aria-hidden="true" />
      <div className="tut-shell">
        <header className="tut-header">
          <div className="tut-progress" style={{ gridTemplateColumns: `repeat(${stepCount}, 1fr)` }} aria-hidden="true">
            {Array.from({ length: stepCount }, (_, i) => (
              <span key={i} className={`tut-progress-seg${i <= step ? ' is-active' : ''}`} />
            ))}
          </div>
          <div className="tut-header-row">
            <span className="tut-brand">cameo.</span>
            <button type="button" className="tut-skip" onClick={onDone}>Skip</button>
          </div>
        </header>

        <div className="tut-stage">
          <AnimatePresence mode="wait">{scene}</AnimatePresence>
        </div>

        <footer className="tut-footer">
          <button
            type="button"
            className="tut-primary"
            onClick={() => (isLast ? onDone() : setStep((s) => s + 1))}
          >
            {isLast ? 'Start browsing' : 'Continue'}
          </button>
        </footer>
      </div>
    </motion.div>
  )

  return typeof document !== 'undefined' ? createPortal(overlay, document.body) : overlay
}
