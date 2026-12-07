import { Heart, Play, Volume2, VolumeX, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import TikTokPlayer from '../components/TikTokPlayer'
import FeedTutorial, { completeFeedTutorial, shouldShowFeedTutorial } from '../components/FeedTutorial'
import MatchRevealOverlay from '../components/MatchRevealOverlay'
import { PlatformIcon } from '../components/PlatformIcon'
import { feedVideos, getAcquaintance, getCreator } from '../data/mock'
import type { FeedVideo, PublicProfilePreview } from '../data/types'
import { feedPageSize, loadLiveFeed } from '../services/feedApi'
import type { LiveReelEntry } from '../services/feedApi'
import { memberApi } from '../services/memberApi'
import { selectPublicPreview, useCameoStore } from '../state/useCameoStore'
import './feed.css'

interface ReelEntry extends Omit<LiveReelEntry, 'creator' | 'liked' | 'postId'> {
  creator: LiveReelEntry['creator'] & { interests?: string[] }
  liked?: boolean
  demo?: boolean
}

interface ReelProps extends ReelEntry {
  active: boolean
  nearby: boolean
  warming: boolean
  muted: boolean
  setMuted: (muted: boolean) => void
  suspended: boolean
  liked: boolean
  likeEnabled: boolean
  likeDisabled: boolean
  onSwipe: (direction: number) => void
  onLike: () => void
  onDetails: (view: 'creator' | 'source') => void
}

const demoEntries: ReelEntry[] = feedVideos.flatMap((reel) => {
  const creator = getCreator(reel.creatorId)
  return creator ? [{ reel, creator, demo: true, mutualName: getAcquaintance(reel.mutualId)?.name }] : []
})

function platformName(platform: FeedVideo['platform']) {
  return platform === 'tiktok' ? 'TikTok' : 'Instagram'
}

function Reel({ reel, creator, matchNiche, active, nearby, warming, muted, setMuted, suspended, liked, likeEnabled, likeDisabled, onSwipe, onLike, onDetails }: ReelProps) {
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const tapTimer = useRef<number | undefined>(undefined)
  const [playing, setPlaying] = useState(false)
  const [userPaused, setUserPaused] = useState(false)
  const [autoplayBlocked, setAutoplayBlocked] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const reduceMotion = useReducedMotion()
  const shouldPlay = active && !suspended && !warming && !userPaused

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
      if (likeEnabled && !likeDisabled && !liked) onLike()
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
      aria-label={reel.caption || `Reel by ${creator.handle}`}
    >
      {reel.poster && <img className="feed-media" src={reel.poster} alt="" loading={nearby ? 'eager' : 'lazy'} />}
      {reel.videoUrl && <video
        ref={videoRef}
        className="feed-media"
        poster={reel.poster}
        src={nearby ? reel.videoUrl : undefined}
        muted={muted}
        autoPlay={shouldPlay && muted}
        loop
        playsInline
        preload={active || warming ? 'auto' : nearby ? 'metadata' : 'none'}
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
      />}
      <div className="feed-scrim" aria-hidden="true" />
      {reel.videoUrl && <button
        className="feed-playback"
        type="button"
        onClick={handleVideoTap}
        disabled={unavailable}
        aria-label={playing ? 'Pause video' : 'Play video'}
      >
        {active && !playing && !unavailable && (userPaused || autoplayBlocked) && (
          <span className="feed-play-icon"><Play size={25} fill="currentColor" aria-hidden="true" /></span>
        )}
      </button>}
      {unavailable && <p className="feed-unavailable" role="status">Video unavailable</p>}

      {!reel.videoUrl && (
        (active || nearby) && !suspended && reel.embedUrl ? (
          <div className="feed-live-frame" data-platform={reel.platform}>
            {reel.platform === 'tiktok' ? (
              <TikTokPlayer src={reel.embedUrl} title={`TikTok video by ${creator.handle}`} warming={warming || !active} />
            ) : (
              <iframe
                className="feed-live-player"
                src={reel.embedUrl}
                title={`${sourceLabel} reel by ${creator.handle}`}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                sandbox="allow-scripts allow-same-origin allow-popups"
                allowFullScreen
                scrolling="no"
              />
            )}
            {reel.platform === 'instagram' && (
              <div
                className="feed-live-swipe"
                aria-hidden="true"
                onPointerDown={(event) => {
                  if (event.pointerType !== 'touch' || !event.isPrimary) return
                  swipeStart.current = { x: event.clientX, y: event.clientY }
                  event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onPointerCancel={() => { swipeStart.current = null }}
                onPointerUp={(event) => {
                  const start = swipeStart.current
                  swipeStart.current = null
                  if (!start) return
                  const distance = start.y - event.clientY
                  if (Math.abs(distance) >= 42 && Math.abs(distance) > Math.abs(start.x - event.clientX)) {
                    onSwipe(Math.sign(distance))
                  }
                }}
              >
                <span /><span /><span /><span />
              </div>
            )}
          </div>
        ) : (
          <div className="feed-live-preview">
            <span className="feed-details-meta">{sourceLabel}</span>
            {reel.caption && <p>{reel.caption}</p>}
            {reel.sourceUrl ? (
              <a className="feed-live-action" href={reel.sourceUrl} target="_blank" rel="noreferrer">
                View on {sourceLabel}
              </a>
            ) : null}
          </div>
        )
      )}

      <div className="feed-creator-bar">
        <div className="feed-creator-info">
          <button
            className="feed-handle"
            type="button"
            onClick={() => onDetails('creator')}
            aria-label={`About ${creator.handle}`}
          >
            {creator.handle}
          </button>
          {matchNiche && (
            <span className="feed-match-niche" aria-label={`Suggested collaboration niche: ${matchNiche}`} title={matchNiche}>
              <span className="feed-match-niche-value">{matchNiche}</span>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {(creator.profileUrl || reel.sourceUrl || reel.videoUrl) && (
            <a
              className="feed-source"
              href={
                creator.profileUrl ||
                (reel.platform === 'tiktok'
                  ? `https://www.tiktok.com/@${creator.handle.replace(/^@/, '')}`
                  : `https://www.instagram.com/${creator.handle.replace(/^@/, '')}/`)
              }
              target="_blank"
              rel="noreferrer"
              aria-label={`Open ${creator.handle} on ${sourceLabel}`}
            >
              <PlatformIcon platform={reel.platform} size={20} />
            </a>
          )}
          {likeEnabled && <motion.button
            className="feed-like"
            type="button"
            initial={false}
            animate={{ scale: liked && active && !reduceMotion ? [1, 1.17, 1] : 1 }}
            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            aria-label={`Cameo like for ${creator.handle}`}
            aria-pressed={liked}
            disabled={likeDisabled}
            onClick={onLike}
          >
            <Heart size={20} strokeWidth={1.65} fill={liked ? 'currentColor' : 'none'} aria-hidden="true" />
          </motion.button>}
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
                {details.creator.avatar && <img src={details.creator.avatar} alt="" width="48" height="48" />}
                <div>
                  <h2 id="feed-details-heading">{details.creator.name}</h2>
                  <p className="feed-details-meta">{details.creator.handle}</p>
                </div>
              </div>
              {details.mutualName && <p className="feed-details-meta">Connected through {details.mutualName}</p>}
              {details.reason && <p>{details.reason}</p>}
              <p>{details.creator.bio}</p>
              <p className="feed-details-meta">{details.reel.category}</p>
              <p>{details.reel.caption}</p>
              {details.creator.interests?.length ? <p className="feed-details-interests">Open to {details.creator.interests.join(', ')}.</p> : null}
            </>
          ) : (
            <>
              <h2 id="feed-details-heading">{platformName(details.reel.platform)} preview</h2>
              <p>{details.reel.caption}</p>
              {details.demo && <p className="feed-details-meta">This demo uses stock footage with fictional creator and platform credits.</p>}
              <a className="feed-details-link" href={details.reel.sourceUrl || details.reel.videoUrl} target="_blank" rel="noreferrer">
                {details.demo ? 'View footage source' : details.reel.sourceUrl ? `View on ${platformName(details.reel.platform)}` : 'View video'}
              </a>
            </>
          )}
        </div>
      )}
    </dialog>
  )
}

interface FeedPage {
  entries: LiveReelEntry[]
  offset: number
  done: boolean
  excluded: string[]
  notice?: string
}

type FeedMode = 'member' | 'public' | 'demo' | 'preview'
const initialPage: FeedPage = { entries: [], offset: 0, done: false, excluded: [] }

const feedSnapshots = new Map<string, { page: FeedPage; activeIndex: number; seen: number; fetchedAt: number }>()

function mergeFeedEntries(existing: LiveReelEntry[], incoming: LiveReelEntry[]) {
  const byId = new Map(existing.map((entry) => [entry.reel.id, entry]))
  for (const entry of incoming) byId.set(entry.reel.id, entry)
  return [...byId.values()]
}

export function Feed({ publicFeed = false }: { publicFeed?: boolean }) {
  const memberId = useCameoStore((state) => state.session?.kind === 'live' ? state.session.memberId : undefined)
  const preview = useCameoStore(selectPublicPreview)
  const mode = publicFeed ? 'public' : memberId ? 'member' : preview ? 'preview' : 'demo'
  const feedKey = mode === 'member' ? `member:${memberId}` : `${mode}:${preview?.platform}:${preview?.username}`
  return <FeedContent key={feedKey} feedKey={feedKey} mode={mode} preview={mode === 'preview' ? preview : undefined} />
}

function FeedContent({ mode, preview, feedKey }: { mode: FeedMode; preview?: PublicProfilePreview; feedKey: string }) {
  const [showTutorial, setShowTutorial] = useState(() => shouldShowFeedTutorial(feedKey))
  const [snapshot] = useState(() => {
    const recent = feedSnapshots.get(feedKey)
    return recent && Date.now() - recent.fetchedAt < 120_000 ? recent : undefined
  })
  const fetchedAt = useRef(snapshot?.fetchedAt ?? 0)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const [activeIndex, setActiveIndex] = useState(snapshot?.activeIndex ?? 0)
  const [suspended, setSuspended] = useState(document.hidden)
  const [details, setDetails] = useState<(ReelEntry & { view: 'creator' | 'source' }) | null>(null)
  const [matchedCreator, setMatchedCreator] = useState<ReelEntry['creator'] | null>(null)
  const [selfProfile, setSelfProfile] = useState<{ handle?: string; avatar?: string } | null>(null)
  useEffect(() => {
    if (mode !== 'member') return
    const controller = new AbortController()
    void memberApi.profile(controller.signal)
      .then((profile) => {
        if (controller.signal.aborted) return
        setSelfProfile({ handle: `@${profile.username}`, avatar: profile.avatar_url || undefined })
      })
      .catch(() => {})
    return () => controller.abort()
  }, [mode])
  const [page, setPage] = useState(snapshot?.page ?? initialPage)
  const [loading, setLoading] = useState(false)
  const [likeNotice, setLikeNotice] = useState('')
  const [pendingLike, setPendingLike] = useState<string | null>(null)
  const newestSeen = useRef(snapshot?.seen ?? 0)
  const pageRequest = useRef<AbortController | null>(null)
  const likeInFlight = useRef(false)
  const mounted = useRef(false)
  const pullStartY = useRef<number | null>(null)
  const pullTriggered = useRef(false)
  const lastTopRefresh = useRef(0)
  const entries: ReelEntry[] = mode === 'demo' ? demoEntries : page.entries
  const muted = useCameoStore((state) => state.muted)
  const setMuted = useCameoStore((state) => state.setMuted)
  const likedIds = useCameoStore((state) => state.likedCreatorIds)
  const toggleLike = useCameoStore((state) => state.toggleLike)
  const likeMember = useCameoStore((state) => state.likeMember)
  const reduceMotion = useReducedMotion()

  const fetchPage = useCallback(async (offset: number, excluded: string[] = [], refresh = false) => {
    if (mode === 'demo' || (pageRequest.current && !refresh)) return
    pageRequest.current?.abort()
    const request = new AbortController()
    pageRequest.current = request
    setLoading(true)
    setPage((current) => ({ ...current, notice: undefined }))

    try {
      const result = await loadLiveFeed(mode === 'preview' ? 'public' : mode, offset, request.signal, excluded, preview)
      if (request.signal.aborted) return
      fetchedAt.current = Date.now()
      setPage((current) => {
        const kept = refresh ? (excluded.length ? current.entries.slice(0, newestSeen.current + 1) : []) : current.entries
        return {
          entries: mergeFeedEntries(kept, result.entries),
          offset: offset + result.received,
          done: result.received < feedPageSize,
          excluded,
        }
      })
    } catch (error: unknown) {
      if (!request.signal.aborted) setPage((current) => ({
        ...current,
        notice: error instanceof Error ? error.message : 'The feed could not load.',
      }))
    } finally {
      if (pageRequest.current === request) {
        pageRequest.current = null
        setLoading(false)
      }
    }
  }, [mode, preview])

  const refreshFromTop = useCallback(() => {
    if (mode === 'demo') return
    const now = Date.now()
    if (now - lastTopRefresh.current < 1200) return
    lastTopRefresh.current = now
    newestSeen.current = 0
    setActiveIndex(0)
    scrollerRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
    setPage(initialPage)
    void fetchPage(0, [], true)
  }, [fetchPage, mode])

  useEffect(() => {
    const onRefreshEvent = () => refreshFromTop()
    window.addEventListener('cameo:refresh-feed', onRefreshEvent)
    return () => window.removeEventListener('cameo:refresh-feed', onRefreshEvent)
  }, [refreshFromTop])

  useLayoutEffect(() => {
    if (snapshot) scrollerRef.current?.children[snapshot.activeIndex]?.scrollIntoView({ block: 'start', behavior: 'instant' })
  }, [snapshot])

  useEffect(() => {
    if (!page.entries.length) return
    // Retain only the most recent feed and scope it to the current identity or preview.
    feedSnapshots.clear()
    feedSnapshots.set(feedKey, {
      page: { ...page, notice: undefined },
      activeIndex,
      seen: newestSeen.current,
      fetchedAt: fetchedAt.current,
    })
  }, [activeIndex, feedKey, page])

  useEffect(() => {
    mounted.current = true
    if (!snapshot) void fetchPage(0)
    else if (Date.now() - snapshot.fetchedAt >= 15_000) {
      const excluded = snapshot.page.entries.slice(0, snapshot.seen + 1).slice(-100).map((entry) => entry.postId)
      void fetchPage(0, excluded, true)
    }
    return () => {
      mounted.current = false
      pageRequest.current?.abort()
      pageRequest.current = null
    }
  }, [fetchPage, snapshot])

  useEffect(() => {
    if (mode === 'demo' || page.done || page.notice || loading || !entries.length) return
    if (activeIndex >= entries.length - 3) void fetchPage(page.offset, page.excluded)
  }, [activeIndex, entries.length, fetchPage, loading, mode, page.done, page.excluded, page.notice, page.offset])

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
      if (next !== undefined) {
        newestSeen.current = Math.max(newestSeen.current, next)
        setActiveIndex(next)
      }
    }, { root: scroller, threshold: [0, 0.49, 0.5, 0.51, 0.75, 1] })

    items.forEach((item) => observer.observe(item))
    return () => observer.disconnect()
  }, [entries])

  useEffect(() => {
    function onVisibilityChange() {
      setSuspended(document.hidden)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [])


  async function handleLike(entry: ReelEntry) {
    if (mode === 'preview') {
      toggleLike(entry.creator.id)
      setLikeNotice('Preview only — no like was sent. Matches and chat use fictional demo partners.')
      return
    }
    if (mode === 'demo') {
      if (toggleLike(entry.creator.id).matched) setMatchedCreator(entry.creator)
      return
    }

    const target = entry.memberId
    if (!target || entry.liked || likedIds.includes(target) || likeInFlight.current) return
    likeInFlight.current = true
    setPendingLike(target)
    setLikeNotice('')
    try {
      const matched = await likeMember(target)
      if (!mounted.current) return
      if (matched) setMatchedCreator(entry.creator)
      const excluded = page.entries.slice(0, newestSeen.current + 1).slice(-100).map((entry) => entry.postId)
      await fetchPage(0, excluded, true)
    } catch {
      if (mounted.current) setLikeNotice('Could not send your like. Try again.')
    } finally {
      likeInFlight.current = false
      if (mounted.current) setPendingLike(null)
    }
  }

  function scrollFromKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    const direction = event.key === 'ArrowDown' || event.key === 'PageDown' ? 1
      : event.key === 'ArrowUp' || event.key === 'PageUp' ? -1 : 0
    if (!direction) return

    event.preventDefault()
    scrollerRef.current?.focus({ preventScroll: true })
    scrollToNeighbor(direction)
  }

  function scrollToNeighbor(direction: number) {
    scrollerRef.current?.children[activeIndex + direction]?.scrollIntoView({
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
        {entries[activeIndex]?.reel.videoUrl && (
          <button
            className="feed-mute"
            type="button"
            aria-label={muted ? 'Unmute video' : 'Mute video'}
            onClick={changeMute}
          >
            {muted ? <VolumeX size={18} aria-hidden="true" /> : <Volume2 size={18} aria-hidden="true" />}
          </button>
        )}
      </header>

      <div
        className="feed-scroller"
        ref={scrollerRef}
        tabIndex={0}
        aria-label="Creator reels"
        onKeyDown={scrollFromKeyboard}
        onTouchStart={(event) => {
          const scroller = scrollerRef.current
          if (scroller && scroller.scrollTop <= 2 && event.touches.length === 1) {
            pullStartY.current = event.touches[0].clientY
            pullTriggered.current = false
          } else {
            pullStartY.current = null
          }
        }}
        onTouchMove={(event) => {
          if (pullStartY.current === null || pullTriggered.current || event.touches.length !== 1) return
          const delta = event.touches[0].clientY - pullStartY.current
          if (delta >= 64 && (scrollerRef.current?.scrollTop ?? 0) <= 2) {
            pullTriggered.current = true
            refreshFromTop()
          }
        }}
        onTouchEnd={() => {
          pullStartY.current = null
          pullTriggered.current = false
        }}
        onWheel={(event) => {
          if ((scrollerRef.current?.scrollTop ?? 0) <= 2 && event.deltaY < -45) {
            refreshFromTop()
          }
        }}
      >
        {entries.map((entry, index) => (
          <Reel
            key={entry.reel.id}
            {...entry}
            active={index === activeIndex}
            nearby={Math.abs(index - activeIndex) <= 1 || (showTutorial && index < 3)}
            warming={false}
            muted={muted}
            setMuted={setMuted}
            suspended={suspended || !!details}
            liked={Boolean(entry.liked || likedIds.includes(entry.creator.id))}
            likeEnabled={mode === 'demo' || mode === 'preview' || (mode === 'member' && Boolean(entry.memberId))}
            likeDisabled={mode === 'member' && (Boolean(pendingLike) || Boolean(entry.liked || likedIds.includes(entry.creator.id)))}
            onDetails={(view) => setDetails({ ...entry, view })}
            onSwipe={scrollToNeighbor}
            onLike={() => void handleLike(entry)}
          />
        ))}
      </div>

      {mode !== 'demo' && !entries.length && loading && !page.notice && !likeNotice && (
        <div className="feed-loader" role="status" aria-label="Loading feed">
          <span className="feed-loader-mark">cameo.</span>
        </div>
      )}
      {mode !== 'demo' && ((entries.length && (page.notice || likeNotice)) || (!entries.length && (!loading || page.notice || likeNotice))) && (
        <div className={entries.length ? 'feed-match-notice' : 'feed-live-preview'} role="status">
          <p>{likeNotice || page.notice || 'No posts to show yet.'}</p>
          {page.notice && (
            <button className="feed-live-action" type="button" onClick={() => void fetchPage(page.offset, page.excluded)}>
              Retry
            </button>
          )}
        </div>
      )}
      <AnimatePresence>
        {matchedCreator && (
          <MatchRevealOverlay
            partnerHandle={matchedCreator.handle}
            partnerName={matchedCreator.name}
            partnerAvatar={matchedCreator.avatar}
            selfHandle={selfProfile?.handle}
            selfAvatar={selfProfile?.avatar}
            onDismiss={() => setMatchedCreator(null)}
          />
        )}
      </AnimatePresence>
      {showTutorial && (
        <FeedTutorial canLike={mode === 'member' || mode === 'demo'} onDone={() => {
          completeFeedTutorial(feedKey)
          setShowTutorial(false)
          requestAnimationFrame(() => scrollerRef.current?.focus({ preventScroll: true }))
        }} />
      )}
      <ReelDialog details={details} onClose={() => setDetails(null)} />
    </main>
  )
}

export default Feed
