import { useLocation } from 'react-router-dom'
import { animationTestBuild } from '../components/AnimationTestMenu'
import { Heart, Play, Volume2, VolumeX, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import TikTokPlayer from '../components/TikTokPlayer'
import FeedWalkthrough, { type LikeWalkthroughStyle } from '../components/FeedWalkthrough'
import { completeHint, shouldShowHint } from '../state/tutorialProgress'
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
  onPlaying: (id: string) => void
  likeEnabled: boolean
  likeDisabled: boolean
  likeGuide?: LikeWalkthroughStyle
  onSwipe: (direction: number) => void
  onLike: () => void
  onDetails: (view: 'creator' | 'source') => void
}

const demoEntries: ReelEntry[] = feedVideos.flatMap((reel) => {
  const creator = getCreator(reel.creatorId)
  return creator ? [{ reel, creator, demo: true, mutualName: getAcquaintance(reel.mutualId)?.name }] : []
})

// Put the reciprocal-like fixture one swipe into the animation preview.
const animationTestEntries = [
  ...demoEntries.slice(0, 1),
  ...demoEntries.filter(entry => entry.reel.id === 'city-dusk'),
  ...demoEntries.slice(1).filter(entry => entry.reel.id !== 'city-dusk'),
]

function platformName(platform: FeedVideo['platform']) {
  return platform === 'tiktok' ? 'TikTok' : 'Instagram'
}

function Reel({ reel, creator, matchNiche, active, nearby, warming, muted, setMuted, suspended, liked, likeEnabled, likeDisabled, likeGuide, onPlaying, onSwipe, onLike, onDetails }: ReelProps) {
  const swipeStart = useRef<{ x: number; y: number } | null>(null)
  const videoRef = useRef<HTMLVideoElement>(null)
  const tapTimer = useRef<number | undefined>(undefined)
  const [firstFrame, setFirstFrame] = useState(false)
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
        onEmptied={() => setFirstFrame(false)}
        onPlaying={(event) => {
          const player = event.currentTarget
          const source = player.currentSrc
          const showFrame = () => {
            if (!player.isConnected || player.currentSrc !== source) return
            setFirstFrame(true)
            onPlaying(reel.id)
          }
          if (!firstFrame && player.requestVideoFrameCallback) player.requestVideoFrameCallback(showFrame)
          else showFrame()
        }}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false)
          setUnavailable(true)
        }}
        onLoadedData={() => setUnavailable(false)}
      />}
      {reel.poster && <img className="feed-media video-cover" data-frame-ready={nearby && firstFrame} src={reel.poster} alt="" loading={nearby ? 'eager' : 'lazy'} />}
      <div className="feed-scrim" aria-hidden="true" />
      {reel.videoUrl && <button
        className="feed-playback"
        type="button"
        onClick={handleVideoTap}
        disabled={unavailable}
        aria-label={playing ? 'Pause video' : 'Play video'}
        aria-describedby={likeGuide === 'double-tap' ? 'feed-walkthrough-instruction' : undefined}
      >
        {active && !playing && !unavailable && (userPaused || autoplayBlocked) && (
          <span className="feed-play-icon"><Play size={25} fill="currentColor" aria-hidden="true" /></span>
        )}
      </button>}
      {unavailable && <p className="feed-unavailable" role="status">Video unavailable</p>}

      {!reel.videoUrl && (
        active && !suspended && reel.embedUrl ? (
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
        ) : active ? (
          <div className="feed-live-preview">
            <span className="feed-details-meta">{sourceLabel}</span>
            {reel.caption && <p>{reel.caption}</p>}
            {reel.sourceUrl ? (
              <a className="feed-live-action" href={reel.sourceUrl} target="_blank" rel="noreferrer">
                View on {sourceLabel}
              </a>
            ) : null}
          </div>
        ) : null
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
            className={likeGuide === 'heart' ? 'feed-like feed-like--guided' : 'feed-like'}
            type="button"
            initial={false}
            animate={{ scale: liked && active && !reduceMotion ? [1, 1.17, 1] : 1 }}
            whileTap={reduceMotion ? undefined : { scale: 0.9 }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
            aria-label={`Cameo like for ${creator.handle}`}
            aria-describedby={likeGuide === 'heart' ? 'feed-walkthrough-instruction' : undefined}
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
              {details.mutualName && <p className="feed-details-meta">{details.mutualKind === 'shared_follower' ? 'Shared follower: ' : 'Connected through '}{details.mutualName}</p>}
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
  const location = useLocation()
  const memberId = useCameoStore((state) => state.session?.kind === 'live' ? state.session.memberId : undefined)
  const preview = useCameoStore(selectPublicPreview)
  const mode = publicFeed ? 'public' : memberId ? 'member' : preview ? 'preview' : 'demo'
  const feedKey = mode === 'member' ? `member:${memberId}` : `${mode}:${preview?.platform}:${preview?.username}`
  const test = animationTestBuild && location.state?.animationTest
  const matchFixture = Boolean(test?.match)
  const likeTutorial = test?.likeTutorial === true
  return <FeedContent key={test ? `${feedKey}:${location.key}` : feedKey} feedKey={feedKey}
    mode={mode} preview={mode === 'preview' ? preview : undefined} matchFixture={matchFixture} likeTutorial={likeTutorial} />
}

function FeedContent({ mode, preview, feedKey, matchFixture, likeTutorial }: {
  mode: FeedMode
  preview?: PublicProfilePreview
  feedKey: string
  matchFixture: boolean
  likeTutorial: boolean
}) {
  const [walkthrough, setWalkthrough] = useState<'swipe' | 'like' | 'done'>(() =>
    likeTutorial ? 'like' : shouldShowHint(feedKey, 'feed') ? 'swipe' : 'done')
  const [snapshot] = useState(() => {
    const recent = feedSnapshots.get(feedKey)
    return recent && Date.now() - recent.fetchedAt < 120_000 ? recent : undefined
  })
  const fetchedAt = useRef(snapshot?.fetchedAt ?? 0)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const initialIndex = useRef(matchFixture || likeTutorial
    ? animationTestEntries.findIndex(entry => entry.reel.id === 'city-dusk')
    : snapshot?.activeIndex ?? 0)
  const [activeIndex, setActiveIndex] = useState(initialIndex.current)
  const [suspended, setSuspended] = useState(document.hidden)
  const [details, setDetails] = useState<(ReelEntry & { view: 'creator' | 'source' }) | null>(null)
  const [matchReveal, setMatchReveal] = useState<{ creator: ReelEntry['creator']; tutorial: boolean } | null>(null)
  const matchedCreator = matchReveal?.creator
  const dismissMatchReveal = useCallback(() => setMatchReveal(null), [])
  const matchRevealTimer = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(matchRevealTimer.current), [])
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
  const [pendingLikes, setPendingLikes] = useState<string[]>([])
  const [playingReel, setPlayingReel] = useState<string>()
  const rerankTimer = useRef<number | undefined>(undefined)
  const retryPage = useRef<{ offset: number; excluded: string[]; refresh: boolean } | undefined>(undefined)
  const newestSeen = useRef(snapshot?.seen ?? 0)
  const pageRequest = useRef<AbortController | null>(null)
  const likesInFlight = useRef(new Set<string>())
  const mounted = useRef(false)
  const pullStartY = useRef<number | null>(null)
  const pullTriggered = useRef(false)
  const lastTopRefresh = useRef(0)
  const demoFeed = animationTestBuild ? animationTestEntries : demoEntries
  const entries: ReelEntry[] = mode === 'demo' ? demoFeed : page.entries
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
    retryPage.current = { offset, excluded, refresh }
    setLoading(true)
    setPage((current) => ({ ...current, notice: undefined }))

    try {
      const result = await loadLiveFeed(mode === 'preview' ? 'public' : mode, offset, request.signal, excluded, preview)
      if (request.signal.aborted) return
      if (refresh && !excluded.length) {
        newestSeen.current = 0
        setActiveIndex(0)
        scrollerRef.current?.scrollTo({ top: 0, behavior: 'instant' })
      }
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
    void fetchPage(0, [], true)
  }, [fetchPage, mode])

  useEffect(() => {
    const onRefreshEvent = () => refreshFromTop()
    window.addEventListener('cameo:refresh-feed', onRefreshEvent)
    return () => window.removeEventListener('cameo:refresh-feed', onRefreshEvent)
  }, [refreshFromTop])

  useLayoutEffect(() => {
    const scroller = scrollerRef.current
    const target = scroller?.children[initialIndex.current]
    if (target instanceof HTMLElement) scroller?.scrollTo({ top: target.offsetTop, behavior: 'instant' })
  }, [])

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
      window.clearTimeout(rerankTimer.current)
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
        if (next !== initialIndex.current) {
          setWalkthrough(current => current === 'swipe' ? 'like' : current)
        }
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


  function finishWalkthrough() {
    completeHint(feedKey, 'feed')
    setWalkthrough('done')
  }

  function revealMatch(creator: ReelEntry['creator'], tutorial: boolean) {
    if (!tutorial || reduceMotion) {
      setMatchReveal({ creator, tutorial })
      return
    }
    // Let the heart register the like before the match dialog takes over.
    window.clearTimeout(matchRevealTimer.current)
    matchRevealTimer.current = window.setTimeout(() => setMatchReveal({ creator, tutorial }), 240)
  }

  async function handleLike(entry: ReelEntry) {
    const tutorial = walkthrough !== 'done' || matchFixture
    if (mode === 'preview') {
      toggleLike(entry.creator.id)
      if (!likedIds.includes(entry.creator.id)) finishWalkthrough()
      setLikeNotice('Preview only — no like was sent. Matches and chat use fictional demo partners.')
      return
    }
    if (mode === 'demo') {
      const result = toggleLike(entry.creator.id)
      if (!likedIds.includes(entry.creator.id)) finishWalkthrough()
      if (result.matched) revealMatch(entry.creator, tutorial)
      return
    }

    const target = entry.memberId
    if (!target || entry.liked || likedIds.includes(target) || likesInFlight.current.has(target)) return
    likesInFlight.current.add(target)
    setPendingLikes(current => [...current, target])
    setLikeNotice('')
    try {
      const matched = await likeMember(target)
      if (!mounted.current) return
      finishWalkthrough()
      if (matched) revealMatch(entry.creator, tutorial)
      window.clearTimeout(rerankTimer.current)
      rerankTimer.current = window.setTimeout(() => {
        const latest = feedSnapshots.get(feedKey)?.page ?? page
        const excluded = latest.entries.slice(0, newestSeen.current + 1).slice(-100).map(item => item.postId)
        void fetchPage(0, excluded, true)
      }, 160)
    } catch {
      if (mounted.current) setLikeNotice('Could not send your like. Try again.')
    } finally {
      likesInFlight.current.delete(target)
      if (mounted.current) setPendingLikes(current => current.filter(id => id !== target))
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

  function canLikeEntry(entry: ReelEntry) {
    return mode === 'demo' || mode === 'preview' || (mode === 'member' && Boolean(entry.memberId))
  }

  const activeEntry = entries[activeIndex]
  const hasNext = activeIndex + 1 < entries.length
  const guideLike = activeEntry && canLikeEntry(activeEntry) &&
    !activeEntry.liked && !likedIds.includes(activeEntry.creator.id)
  const likeStyle = activeEntry?.reel.videoUrl ? 'double-tap' : 'heart'
  const walkthroughStep = walkthrough === 'done' || !activeEntry || details || matchedCreator ? undefined
    : hasNext && walkthrough === 'swipe' ? 'swipe'
    : guideLike ? likeStyle : undefined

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
            nearby={index === activeIndex || (!suspended && playingReel === activeEntry?.reel.id && index === activeIndex + 1)}
            warming={false}
            onPlaying={setPlayingReel}
            muted={muted}
            setMuted={setMuted}
            suspended={suspended || !!details || !!matchedCreator}
            liked={Boolean(entry.liked || likedIds.includes(entry.creator.id) || pendingLikes.includes(entry.creator.id))}
            likeEnabled={canLikeEntry(entry)}
            likeGuide={index === activeIndex && walkthroughStep === likeStyle ? likeStyle : undefined}
            likeDisabled={mode === 'member' && (pendingLikes.includes(entry.creator.id) || Boolean(entry.liked || likedIds.includes(entry.creator.id)))}
            onDetails={(view) => setDetails({ ...entry, view })}
            onSwipe={scrollToNeighbor}
            onLike={() => void handleLike(entry)}
          />
        ))}
      </div>

      {mode !== 'demo' && !entries.length && loading && !page.notice && !likeNotice && (
        <div className="feed-loader" role="status" aria-label={preview ? undefined : 'Loading feed'}>
          <span className="feed-loader-mark" aria-hidden={preview ? true : undefined}>cameo.</span>
          {preview && (
            <div className="preview-loading preview-loading--feed">
              <div className="preview-loading-track" aria-hidden="true" />
              <span>Building @{preview.username}’s feed…</span>
              <small>Looking for creators they could collaborate with.</small>
            </div>
          )}
        </div>
      )}
      {mode !== 'demo' && ((entries.length && (page.notice || likeNotice)) || (!entries.length && (!loading || page.notice || likeNotice))) && (
        <div className={entries.length ? 'feed-match-notice' : 'feed-live-preview'} role="status">
          <p>{likeNotice || page.notice || 'No posts to show yet.'}</p>
          {page.notice && (
            <button className="feed-live-action" type="button" onClick={() => {
              const retry = retryPage.current
              if (retry) void fetchPage(retry.offset, retry.excluded, retry.refresh)
            }}>
              Retry
            </button>
          )}
        </div>
      )}
      <AnimatePresence>
        {matchReveal && (
          <MatchRevealOverlay
            partnerHandle={matchReveal.creator.handle}
            partnerName={matchReveal.creator.name}
            partnerAvatar={matchReveal.creator.avatar}
            selfHandle={selfProfile?.handle}
            selfAvatar={selfProfile?.avatar}
            tutorial={matchReveal.tutorial}
            partnerId={matchReveal.creator.id}
            onDismiss={dismissMatchReveal}
          />
        )}
      </AnimatePresence>
      {walkthroughStep && (
        <FeedWalkthrough
          key={`${activeEntry.reel.id}:${walkthroughStep}`}
          step={walkthroughStep}
          onNext={() => scrollToNeighbor(1)}
          onDone={() => {
            finishWalkthrough()
            scrollerRef.current?.focus({ preventScroll: true })
          }}
        />
      )}
      <ReelDialog details={details} onClose={() => setDetails(null)} />
    </main>
  )
}

export default Feed
