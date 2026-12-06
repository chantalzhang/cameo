import { Heart, Play, Volume2, VolumeX, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { PlatformIcon } from '../components/PlatformIcon'
import { feedVideos, getAcquaintance, getCreator } from '../data/mock'
import type { Creator, FeedVideo } from '../data/types'
import { useCameoStore } from '../state/useCameoStore'
import './feed.css'

interface ReelEntry {
  reel: FeedVideo
  creator: Creator
}

interface ReelProps extends ReelEntry {
  active: boolean
  nearby: boolean
  muted: boolean
  setMuted: (muted: boolean) => void
  suspended: boolean
  liked: boolean
  onLike: () => void
  onDetails: (view: 'creator' | 'source') => void
}

const entries = feedVideos.flatMap((reel) => {
  const creator = getCreator(reel.creatorId)
  return creator ? [{ reel, creator }] : []
})

function platformName(platform: FeedVideo['platform']) {
  return platform === 'tiktok' ? 'TikTok' : 'Instagram'
}

function Reel({ reel, creator, active, nearby, muted, setMuted, suspended, liked, onLike, onDetails }: ReelProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const tapTimer = useRef<number | undefined>(undefined)
  const [playing, setPlaying] = useState(false)
  const [userPaused, setUserPaused] = useState(false)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const reduceMotion = useReducedMotion()
  const shouldPlay = active && !suspended && !userPaused

  useEffect(() => {
    const video = videoRef.current
    if (!video || !shouldPlay) {
      video?.pause()
      return
    }

    let cancelled = false
    setAutoplayBlocked(false)
    void video.play().catch((error: unknown) => {
      if (cancelled || video.muted || !(error instanceof DOMException) || error.name !== 'NotAllowedError') throw error
      video.muted = true
      setMuted(true)
      return video.play()
    }).catch((error: unknown) => {
      if (!cancelled && !(error instanceof DOMException && error.name === 'AbortError')) {
        setAutoplayBlocked(true)
      }
    })
    return () => {
      cancelled = true
      video.pause()
    }
  }, [shouldPlay, setMuted])

  useEffect(() => () => {
    window.clearTimeout(tapTimer.current)
    tapTimer.current = undefined
  }, [active, suspended])

  function togglePlayback() {
    const video = videoRef.current
    if (!video || unavailable) return

    if (video.paused) {
      setUserPaused(false)
      void video.play().catch((error: unknown) => {
        if (!(error instanceof DOMException && error.name === 'AbortError')) setAutoplayBlocked(true)
      })
    } else {
      setUserPaused(true)
      video.pause()
    }
  }

  function handleVideoTap(event: MouseEvent<HTMLButtonElement>) {
    if (event.detail === 0) {
      togglePlayback()
      return
    }
    if (tapTimer.current !== undefined) {
      window.clearTimeout(tapTimer.current)
      tapTimer.current = undefined
      if (!liked) onLike()
      return
    }
    tapTimer.current = window.setTimeout(() => {
      tapTimer.current = undefined
      togglePlayback()
    }, 300)
  }

  const sourceLabel = platformName(reel.platform)
  return (
    <article
      className="feed-reel"
      data-reel-id={reel.id}
      inert={!active}
      aria-hidden={!active}
      aria-label={reel.caption}
    >
      <img className="feed-media" src={reel.poster} alt="" loading={nearby ? 'eager' : 'lazy'} />
      <video
        ref={videoRef}
        className="feed-media"
        poster={reel.poster}
        src={nearby ? reel.videoUrl : undefined}
        muted={muted}
        autoPlay={shouldPlay && muted}
        loop
        playsInline
        preload={active ? 'auto' : nearby ? 'metadata' : 'none'}
        aria-hidden="true"
        onPlay={() => {
          setPlaying(true)
          setAutoplayBlocked(false)
        }}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false)
          setUnavailable(true)
        }}
        onLoadedData={() => setUnavailable(false)}
      />
      <div className="feed-scrim" aria-hidden="true" />
      <button
        className="feed-playback"
        type="button"
        onClick={handleVideoTap}
        disabled={unavailable}
        aria-label={playing ? 'Pause video' : 'Play video'}
      >
        {active && !playing && !unavailable && (userPaused || autoplayBlocked) && (
          <span className="feed-play-icon"><Play size={25} fill="currentColor" aria-hidden="true" /></span>
        )}
      </button>
      {unavailable && <p className="feed-unavailable" role="status">Video unavailable</p>}

      <div className="feed-creator-bar">
        <button
          className="feed-handle"
          type="button"
          onClick={() => onDetails('creator')}
          aria-label={`About ${creator.handle}`}
        >
          {creator.handle}
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <button className="feed-source" type="button" aria-label={`Watch on ${sourceLabel}`} onClick={() => onDetails('source')}>
            <PlatformIcon platform={reel.platform} size={20} />
          </button>
          <motion.button
            className="feed-like"
            type="button"
            initial={false}
            animate={{ scale: liked && active && !reduceMotion ? [1, 1.17, 1] : 1 }}
            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            aria-label={`Cameo like for ${creator.handle}`}
            aria-pressed={liked}
            onClick={onLike}
          >
            <Heart size={20} strokeWidth={1.65} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
          </motion.button>
        </div>
      </div>
    </article>
  )
}

function ReelDialog({ details, onClose }: {
  details: (ReelEntry & { view: 'creator' | 'source' }) | null
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (details && dialog && !dialog.open) dialog.showModal()
    if (!details && dialog?.open) dialog.close()
  }, [details])

  const acquaintance = details && getAcquaintance(details.reel.mutualId)

  return (
    <dialog
      ref={dialogRef}
      className="feed-details"
      aria-labelledby="feed-details-heading"
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      {details && (
        <div className="feed-details-body">
          <button className="feed-details-close" type="button" aria-label="Close details" onClick={onClose}>
            <X size={20} aria-hidden="true" />
          </button>
          {details.view === 'creator' ? (
            <>
              <div className="feed-details-person">
                <img src={details.creator.avatar} alt="" width="48" height="48" />
                <div>
                  <h2 id="feed-details-heading">{details.creator.name}</h2>
                  <p className="feed-details-meta">{details.creator.handle}</p>
                </div>
              </div>
              {acquaintance && <p className="feed-details-meta">Connected through {acquaintance.name}</p>}
              <p>{details.creator.bio}</p>
              <p className="feed-details-meta">{details.reel.category}</p>
              <p>{details.reel.caption}</p>
              <p className="feed-details-interests">Open to {details.creator.interests.join(', ')}.</p>
            </>
          ) : (
            <>
              <h2 id="feed-details-heading">{platformName(details.reel.platform)} preview</h2>
              <p>{details.reel.caption}</p>
              <p className="feed-details-meta">This demo uses stock footage with fictional creator and platform credits.</p>
              <a className="feed-details-link" href={details.reel.sourceUrl || details.reel.videoUrl} target="_blank" rel="noreferrer">
                View footage source
              </a>
            </>
          )}
        </div>
      )}
    </dialog>
  )
}

export function Feed() {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [suspended, setSuspended] = useState(document.hidden)
  const [details, setDetails] = useState<(ReelEntry & { view: 'creator' | 'source' }) | null>(null)
  const [matchedCreator, setMatchedCreator] = useState<Creator | null>(null)
  const muted = useCameoStore((state) => state.muted)
  const setMuted = useCameoStore((state) => state.setMuted)
  const likedIds = useCameoStore((state) => state.likedCreatorIds)
  const toggleLike = useCameoStore((state) => state.toggleLike)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    const scroller = scrollerRef.current
    if (!scroller) return

    const items = [...scroller.querySelectorAll<HTMLElement>('.feed-reel')]
    const indices = new Map(items.map((item, index) => [item, index]))
    const ratios = new Map<Element, number>()
    const observer = new IntersectionObserver((changes) => {
      for (const change of changes) ratios.set(change.target, change.intersectionRatio)

      let bestRatio = 0.5
      let next: number | undefined
      for (const item of items) {
        const ratio = ratios.get(item) ?? 0
        if (ratio > bestRatio) {
          bestRatio = ratio
          next = indices.get(item)
        }
      }
      if (next !== undefined) setActiveIndex(next)
    }, { root: scroller, threshold: [0, 0.49, 0.5, 0.51, 0.75, 1] })

    items.forEach((item) => observer.observe(item))
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    function onVisibilityChange() {
      setSuspended(document.hidden)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])

  useEffect(() => {
    if (!matchedCreator) return
    const timer = window.setTimeout(() => setMatchedCreator(null), 4500)
    return () => window.clearTimeout(timer)
  }, [matchedCreator])

  function scrollFromKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const direction = event.key === 'ArrowDown' || event.key === 'PageDown' ? 1
      : event.key === 'ArrowUp' || event.key === 'PageUp' ? -1 : 0
    if (!direction) return

    event.preventDefault()
    const scroller = scrollerRef.current
    scroller?.focus({ preventScroll: true })
    scroller?.children[activeIndex + direction]?.scrollIntoView({
      block: 'start',
      behavior: reduceMotion ? 'instant' : 'smooth',
    })
  }

  function changeMute() {
    const video = scrollerRef.current?.children[activeIndex]?.querySelector('video')
    if (video) video.muted = !muted
    setMuted(!muted)
  }

  return (
    <main className="feed-stage" aria-label="Feed">
      <header className="feed-header">
        <span className="feed-wordmark">cameo.</span>
        <button
          className="feed-mute"
          type="button"
          aria-label={muted ? 'Unmute video' : 'Mute video'}
          onClick={changeMute}
        >
          {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
        </button>
      </header>

      <div className="feed-scroller" ref={scrollerRef} tabIndex={0} aria-label="Creator reels" onKeyDown={scrollFromKeyboard}>
        {entries.map(({ reel, creator }, index) => (
          <Reel
            key={reel.id}
            reel={reel}
            creator={creator}
            active={index === activeIndex}
            nearby={Math.abs(index - activeIndex) <= 1}
            muted={muted}
            setMuted={setMuted}
            suspended={suspended || !!details}
            liked={likedIds.includes(creator.id)}
            onDetails={(view) => setDetails({ reel, creator, view })}
            onLike={() => {
              if (toggleLike(creator.id).matched) setMatchedCreator(creator)
            }}
          />
        ))}
      </div>

      <AnimatePresence>
        {matchedCreator && (
          <motion.div
            className="feed-match-notice"
            role="status"
            initial={{ opacity: 0, y: reduceMotion ? 0 : 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            You and {matchedCreator.handle} made a Cameo. <Link viewTransition to="/cameos">View matches</Link>
          </motion.div>
        )}
      </AnimatePresence>
      <ReelDialog details={details} onClose={() => setDetails(null)} />
    </main>
  )
}

export default Feed
