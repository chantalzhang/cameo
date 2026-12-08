import { ChevronDown, Clapperboard, X } from 'lucide-react'
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { getCreator } from '../data/mock'
import { useCameoStore, useLiveMatches } from '../state/useCameoStore'
import { completeHint, shouldShowHint, useMemberTutorialScope } from '../state/tutorialProgress'
import './cameos.css'

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  return `${minutes}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
}

export default function Trailer() {
  const { cameoId } = useParams()
  const location = useLocation()
  const navigate = useNavigate()
  const screen = useRef<HTMLDivElement>(null)
  const swipeAllowed = useRef(false)
  const swiped = useRef(false)
  const closing = useRef(false)
  const y = useMotionValue(0)
  const opacity = useMotionValue(1)
  const live = useCameoStore((state) => state.session?.kind === 'live')
  const match = useCameoStore((state) => state.liveMatches.find((item) => item.id === cameoId))
  const matchesStatus = useCameoStore((state) => state.liveMatchesStatus)
  const refreshMatches = useCameoStore((state) => state.loadLiveMatches)
  const markLiveTrailerWatched = useCameoStore((state) => state.markLiveTrailerWatched)
  useLiveMatches()
  const cameo = useCameoStore((state) => state.cameos.find((item) => item.id === cameoId))
  const markTrailerWatched = useCameoStore((state) => state.markTrailerWatched)
  const generateTrailer = useCameoStore((state) => state.generateTrailer)
  const video = useRef<HTMLVideoElement>(null)
  const details = useRef<HTMLDialogElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [playbackError, setPlaybackError] = useState(false)
  const reducedMotion = useReducedMotion()
  const tutorialScope = useMemberTutorialScope()
  const [showSwipeHint, setShowSwipeHint] = useState(false)
  const creator = cameo && getCreator(cameo.creatorId)

  const messagesPath = `/cameos/${cameoId}/messages`
  const closePath = location.state?.from === messagesPath ? messagesPath : '/cameos'

  const dismiss = useCallback(async () => {
    if (closing.current) return
    closing.current = true
    video.current?.pause()
    completeHint(tutorialScope, 'trailer-swipe')
    if (reducedMotion) {
      await animate(opacity, 0, { duration: 0.12 })
    } else {
      await Promise.all([
        animate(y, screen.current?.clientHeight ?? window.innerHeight, { duration: 0.24, ease: 'easeIn' }),
        animate(opacity, 0, { duration: 0.24 }),
      ])
    }
    if (screen.current) void navigate(closePath, { replace: true })
  }, [closePath, navigate, opacity, reducedMotion, tutorialScope, y])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !details.current?.open) {
        void dismiss()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [dismiss])

  const trailer = cameo?.trailer
  const concept = trailer?.status === 'completed' ? trailer.result ?? cameo?.concept : cameo?.concept
  const liveTrailer = match?.trailer
  const videoUrl = live
    ? liveTrailer?.status === 'ready' ? liveTrailer.videoUrl : undefined
    : trailer?.status === 'completed' ? concept?.videoUrl : undefined
  const creatorId = live ? match?.partner.memberId : creator?.id
  const handle = live ? match?.partner.handle : creator?.handle
  const title = live ? 'CAMEO Remix' : concept?.title
  const poster = live ? liveTrailer?.posterUrl ?? match?.partner.avatarUrl : concept?.poster ?? creator?.avatar
  const [frameSource, setFrameSource] = useState<string>()

  useEffect(() => {
    const player = video.current
    if (!videoUrl || !player) return
    let cancelled = false

    void player.play().catch((error: unknown) => {
      if (cancelled || !(error instanceof DOMException) || error.name !== 'NotAllowedError') return
      player.muted = true
      return player.play().catch(() => {})
    })
    return () => {
      cancelled = true
      player.pause()
    }
  }, [videoUrl])

  const hasTrailerScreen = live ? Boolean(match) : Boolean(cameo && creator && concept && trailer)
  useEffect(() => {
    if (videoUrl) completeHint(tutorialScope, 'remix')
  }, [tutorialScope, videoUrl])

  useEffect(() => {
    if (!hasTrailerScreen || !shouldShowHint(tutorialScope, 'trailer-swipe')) return
    setShowSwipeHint(true)
    const timer = window.setTimeout(() => {
      setShowSwipeHint(false)
      completeHint(tutorialScope, 'trailer-swipe')
    }, 5200)
    return () => window.clearTimeout(timer)
  }, [hasTrailerScreen, location.key, tutorialScope])

  if (live && !match && matchesStatus !== 'ready') {
    return (
      <div className="conversation-screen">
        <main className="conversation-introduction">
          {matchesStatus === 'error' ? (
            <>
              <p role="alert">Could not load this trailer.</p>
              <button type="button" className="cameos-pill" onClick={() => void refreshMatches()}>Try again</button>
            </>
          ) : <p role="status">Loading trailer…</p>}
          <Link to="/cameos" className="cameos-pill">Back to Matches</Link>
        </main>
      </div>
    )
  }
  if (live ? !match : !cameo || !creator || !concept || !trailer) return <Navigate to="/cameos" replace />
  const canPlay = Boolean(videoUrl)
  const mediaDuration = duration || (live ? 0 : concept?.durationSeconds ?? 0)
  const progress = mediaDuration > 0 ? Math.min((time / mediaDuration) * 100, 100) : 0

  function togglePlayback() {
    const player = video.current
    if (!player) return
    if (!player.paused) {
      player.pause()
      return
    }
    setPlaybackError(false)
    player.muted = false
    void player.play().catch((error: unknown) => {
      if (!(error instanceof DOMException) || error.name !== 'AbortError') setPlaybackError(true)
    })
  }

  return (
    <motion.div
      ref={screen}
      className="trailer-screen"
      style={{ y, opacity }}
      onPointerDownCapture={(event) => {
        swiped.current = false
        const control = (event.target as HTMLElement).closest('input, button, dialog')
        swipeAllowed.current = !closing.current && event.isPrimary &&
          (!control || control.classList.contains('trailer-play'))
      }}
      onPan={(_, { offset }) => {
        if (!swipeAllowed.current) return
        if (Math.abs(offset.x) > Math.abs(offset.y) || offset.y < 0) return
        swiped.current = true
        if (!reducedMotion) y.set(offset.y)
      }}
      onPanEnd={(event, { offset, velocity }) => {
        if (!swipeAllowed.current || closing.current) return
        if (event.type !== 'pointercancel' && offset.y > Math.abs(offset.x) &&
            (offset.y >= 100 || (offset.y > 36 && velocity.y > 650))) {
          void dismiss()
        } else {
          void animate(y, 0, { type: 'spring', stiffness: 450, damping: 38 })
        }
      }}
      onClickCapture={(event) => {
        if (swiped.current || closing.current) {
          event.preventDefault()
          event.stopPropagation()
          swiped.current = false
        }
      }}
    >
      <div className="trailer-media" style={{ viewTransitionName: `cameo-creator-${creatorId}` }}>
        {canPlay && (
          <video
            ref={video}
            className="trailer-video"
            src={videoUrl}
            poster={poster}
            preload="metadata"
            playsInline
            aria-label={title}
            onLoadedMetadata={(event) => {
              const value = event.currentTarget.duration
              if (Number.isFinite(value)) setDuration(value)
            }}
            onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
            onPlay={() => setPlaying(true)}
            onPlaying={(event) => {
              const player = event.currentTarget
              const showFrame = () => {
                if (player.isConnected) setFrameSource(videoUrl)
              }
              if (player.requestVideoFrameCallback) player.requestVideoFrameCallback(showFrame)
              else showFrame()
              if (!cameoId) return
              if (live) markLiveTrailerWatched(cameoId)
              else markTrailerWatched(cameoId)
            }}
            onPause={() => setPlaying(false)}
            onEnded={() => setPlaying(false)}
            onError={() => setPlaybackError(true)}
          />
        )}
        {poster && <img className="trailer-video video-cover"
          data-frame-ready={Boolean(videoUrl && frameSource === videoUrl)} src={poster} alt="" />}
      </div>
      <div className="trailer-gradient" aria-hidden="true" />

      {canPlay && (
        <button
          type="button"
          className="trailer-play"
          aria-label={playing ? 'Pause trailer' : 'Play trailer'}
          onClick={togglePlayback}
        />
      )}

      <header className="trailer-header">
        {canPlay ? (
          <div className="trailer-scrubber">
            <div aria-hidden="true" className="trailer-progress">
              <span style={{ width: `${progress}%` }} />
            </div>
            <input
              type="range"
              min={0}
              max={mediaDuration}
              step={0.1}
              value={time}
              aria-label="Seek trailer"
              aria-valuetext={`${formatTime(time)} of ${formatTime(mediaDuration)}`}
              onChange={(event) => {
                if (!video.current || !duration) return
                const value = Number(event.currentTarget.value)
                video.current.currentTime = value
                setTime(value)
              }}
            />
          </div>
        ) : (
          <div className="trailer-progress" aria-hidden="true"><span /></div>
        )}
        <div className="trailer-heading">
          <h1 className="cameos-display">
            {live ? <>{handle} &amp; You</> : (
              <button type="button" aria-label={`View ${title} storyboard and concept`} onClick={() => {
                video.current?.pause()
                details.current?.showModal()
              }}>
                {handle} &amp; You
              </button>
            )}
          </h1>

        </div>
      </header>

      {showSwipeHint && (
        <motion.p className="trailer-swipe-hint" role="status"
          initial={{ opacity: 0, y: reducedMotion ? 0 : -5 }} animate={{ opacity: 1, y: 0 }}>
          <ChevronDown size={16} aria-hidden="true" />
          Swipe down to close
        </motion.p>
      )}

      <footer className="trailer-footer">
        {playbackError && <p role="alert">The trailer could not play. Tap to try again.</p>}
        {live && !canPlay && (
          <div className="trailer-status">
            <h2>{title}</h2>
            {liveTrailer?.status === 'processing' ? (
              <p role="status">Making your trailer…</p>
            ) : liveTrailer?.status === 'failed' ? (
              <p role="status">Could not finish this trailer.</p>
            ) : (
              <p role="status">Your trailer isn’t available yet.</p>
            )}
          </div>
        )}
        {!live && !canPlay && trailer && cameo && concept && (
          <motion.div
            key={trailer.status}
            className="trailer-status"
            initial={reducedMotion ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, ease: [0.2, 0, 0, 1] }}
          >
            <h2>{concept.title}</h2>
            {trailer.status === 'generating' || trailer.status === 'idle' ? (
              <p role="status">Generating demo trailer…</p>
            ) : trailer.status === 'completed' ? (
              <button type="button" className="cameos-pill" onClick={() => details.current?.showModal()}>View storyboard</button>
            ) : (
              <>
                <p role="alert">{trailer.message}</p>
                <button className="cameos-pill cameos-pill--primary" type="button" onClick={() => generateTrailer(cameo.id)}>
                  <Clapperboard size={15} aria-hidden="true" />
                  Retry generation
                </button>
              </>
            )}
          </motion.div>
        )}
      </footer>

      {!live && concept && <dialog ref={details} className="cameos-dialog trailer-details" aria-labelledby="trailer-details-title">
        <button type="button" className="cameos-circle cameos-dialog-close" aria-label="Close concept" onClick={() => details.current?.close()}>
          <X size={16} />
        </button>
        <h2 id="trailer-details-title">{concept.title}</h2>
        <p className="cameos-muted">Demo concept · {formatTime(concept.durationSeconds)}</p>
        <p>{concept.synopsis}</p>
        {concept.roles.length > 0 && <p className="cameos-muted">{concept.roles.join(' · ')}</p>}
        <div className="trailer-storyboard">
          {concept.storyboard.map((frame, index) => (
            <figure key={`${frame.image}-${index}`}>
              <img src={frame.image} alt="" loading="lazy" />
              <figcaption>{frame.caption}</figcaption>
            </figure>
          ))}
        </div>
      </dialog>}
    </motion.div>
  )
}
