import { Clapperboard, X } from 'lucide-react'
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom'
import { getCreator } from '../data/mock'
import { useCameoStore } from '../state/useCameoStore'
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
  const creator = cameo && getCreator(cameo.creatorId)

  const messagesPath = `/cameos/${cameoId}/messages`
  const closePath = location.state?.from === messagesPath ? messagesPath : '/cameos'

  const dismiss = useCallback(async () => {
    if (closing.current) return
    closing.current = true
    video.current?.pause()
    if (reducedMotion) {
      await animate(opacity, 0, { duration: 0.12 })
    } else {
      await Promise.all([
        animate(y, screen.current?.clientHeight ?? window.innerHeight, { duration: 0.24, ease: 'easeIn' }),
        animate(opacity, 0, { duration: 0.24 }),
      ])
    }
    if (screen.current) void navigate(closePath, { replace: true })
  }, [closePath, navigate, opacity, reducedMotion, y])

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
  const videoUrl = trailer?.status === 'completed' ? concept?.videoUrl : undefined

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

  if (!cameo || !creator || !concept || !trailer) return <Navigate to="/cameos" replace />
  const canPlay = Boolean(videoUrl)
  const mediaDuration = duration || concept.durationSeconds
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
      {canPlay ? (
        <video
          ref={video}
          className="trailer-media" style={{ viewTransitionName: `cameo-creator-${creator.id}` }}
          src={videoUrl}
          poster={concept.poster}
          preload="metadata"
          playsInline
          aria-label={concept.title}
          onLoadedMetadata={(event) => {
            const value = event.currentTarget.duration
            if (Number.isFinite(value)) setDuration(value)
          }}
          onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPlaying={() => markTrailerWatched(cameo.id)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setPlaybackError(true)}
        />
      ) : (
        <img className="trailer-media" style={{ viewTransitionName: `cameo-creator-${creator.id}` }} src={concept.poster} alt="" />
      )}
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
            <button type="button" aria-label={`View ${concept.title} storyboard and concept`} onClick={() => {
              video.current?.pause()
              details.current?.showModal()
            }}>
              {creator.handle} &amp; You
            </button>
          </h1>

        </div>
      </header>

      <footer className="trailer-footer">
        {playbackError && <p role="alert">The trailer could not play. Tap to try again.</p>}
        {!canPlay && (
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

      <dialog ref={details} className="cameos-dialog trailer-details" aria-labelledby="trailer-details-title">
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
      </dialog>
    </motion.div>
  )
}
