import { ArrowLeft, ArrowUp, X } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { PlatformIcon } from '../components/PlatformIcon'
import { feedVideos, getAcquaintance, getCreator } from '../data/mock'
import type { Platform } from '../data/types'
import { maxMessageLength, validateMessage } from '../services/messageRules'
import { hasUnwatchedTrailer, useCameoStore } from '../state/useCameoStore'
import LiveConversation from './LiveConversation'
import './cameos.css'

const platformNames: Record<Platform, string> = { tiktok: 'TikTok', instagram: 'Instagram' }
const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

function messageDay(timestamp: string) {
  const date = new Date(timestamp)
  return date.toDateString() === new Date().toDateString() ? 'Today' : dateFormat.format(date)
}

export default function Conversation() {
  const isLive = useCameoStore((state) => state.session?.kind === 'live')
  return isLive ? <LiveConversation /> : <DemoConversation />
}

function DemoConversation() {
  const { cameoId } = useParams()
  const cameo = useCameoStore((state) => state.cameos.find((item) => item.id === cameoId))
  const sendMessage = useCameoStore((state) => state.sendMessage)
  const requestIntroduction = useCameoStore((state) => state.requestIntroduction)
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [platform, setPlatform] = useState<Platform>()
  const thread = useRef<HTMLElement>(null)
  const profile = useRef<HTMLDialogElement>(null)
  const reducedMotion = useReducedMotion()
  const previousThread = useRef<string | undefined>(undefined)
  const messageCount = cameo?.messages.length
  const needsIntroduction = cameo && cameo.introductionStatus !== 'introduced' && !cameo.introductionReadyAt

  useEffect(() => {
    if (cameoId && needsIntroduction) requestIntroduction(cameoId)
  }, [cameoId, needsIntroduction, requestIntroduction])

  useEffect(() => {
    const isSameThread = previousThread.current === cameoId
    previousThread.current = cameoId
    const element = thread.current
    if (element) {
      element.scrollTo({
        top: element.scrollHeight,
        behavior: isSameThread && !reducedMotion ? 'smooth' : 'instant',
      })
    }
  }, [cameoId, messageCount, reducedMotion])

  useEffect(() => {
    setDraft('')
    setError('')
  }, [cameoId])

  const creator = cameo && getCreator(cameo.creatorId)
  const mutual = cameo && getAcquaintance(cameo.mutualId)
  if (!cameo || !creator || !mutual) return <Navigate to="/cameos" replace />

  const unwatchedTrailer = hasUnwatchedTrailer(cameo)
  const isIntroduced = cameo.introductionStatus === 'introduced'
  const currentId = cameo.id
  const portfolio = platform
    ? feedVideos.filter((reel) => reel.creatorId === creator.id && reel.platform === platform)
    : []
  const groupLabel = `Collaboration group with ${creator.handle} and ${mutual.handle}`

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const validation = validateMessage(draft)
    if (validation) {
      setError(validation)
      return
    }
    if (!sendMessage(currentId, draft)) {
      setError('Your message could not be sent.')
      return
    }
    setDraft('')
    setError('')
  }

  return (
    <div className="conversation-screen">
      <header className="conversation-header">
        <div className="cameos-person">
          <Link viewTransition to="/cameos" aria-label="Back to Matches" className="cameos-back">
            <ArrowLeft size={20} />
          </Link>
          <div className="conversation-person">
            <Link viewTransition
              to={`/cameos/${cameo.id}/trailer`}
              state={{ from: `/cameos/${cameo.id}/messages` }}
              className={`cameos-avatar-link${unwatchedTrailer ? ' cameos-avatar-montage' : ''}`}
              aria-label={`Open ${unwatchedTrailer ? "unwatched " : ""}trailer for ${creator.handle}`}
            >
              <img className="cameos-avatar conversation-avatar" style={{ viewTransitionName: `cameo-creator-${creator.id}` }} src={creator.avatar} alt="" />
            </Link>
            <div className="cameos-person-text">
              <h1 className="cameos-display cameos-handle">{creator.handle}</h1>
              <span className="conversation-via">you both know {mutual.handle}</span>
            </div>
          </div>
        </div>
        <div className="conversation-platforms">
          {creator.platforms.map((item) => (
            <button
              key={item}
              type="button"
              className="conversation-platform-button"
              aria-label={`${creator.handle}'s ${platformNames[item]} portfolio`}
              onClick={() => {
                setPlatform(item)
                profile.current?.showModal()
              }}
            >
              <PlatformIcon platform={item} size={16} />
            </button>
          ))}
        </div>
      </header>

      {isIntroduced ? (
        <>
          <main className="conversation-scroll" ref={thread} aria-label={groupLabel}>
            <div role="log" className="conversation-thread" aria-label="Messages">
              <AnimatePresence initial={false}>
                {cameo.messages.map((message, index) => {
                  const day = messageDay(message.timestamp)
                  const previous = cameo.messages[index - 1]
                  const startsDay = !previous || messageDay(previous.timestamp) !== day
                  return (
                    <Fragment key={message.id}>
                      {startsDay && <div className="conversation-date">{day}</div>}
                      <motion.div
                        initial={message.sender === 'you' && !reducedMotion ? { opacity: 0, y: 3 } : false}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18 }}
                        className={`conversation-bubble conversation-bubble--${message.sender}`}
                      >
                        {message.sender === 'mutual' ? (
                          <span className="conversation-sender">{mutual.handle}</span>
                        ) : (
                          <span className="sr-only">{message.sender === 'you' ? 'You' : creator.handle}</span>
                        )}
                        <p>{message.text}</p>
                      </motion.div>
                    </Fragment>
                  )
                })}
              </AnimatePresence>
            </div>
          </main>

          <footer className="conversation-footer">
            {error && <p className="conversation-error" id="conversation-error" role="alert">{error}</p>}
            <form className="conversation-form" onSubmit={submit}>
              <input
                type="text"
                enterKeyHint="send"
                aria-label={groupLabel}
                aria-describedby={error ? 'conversation-error' : undefined}
                value={draft}
                maxLength={maxMessageLength}
                onChange={(event) => {
                  setDraft(event.target.value)
                  if (error) setError('')
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    event.currentTarget.form?.requestSubmit()
                  }
                }}
                placeholder={`Message ${creator.handle}…`}
                autoComplete="off"
              />
              <button type="submit" className="conversation-send" aria-label="Send message" disabled={!draft.trim()}>
                <ArrowUp size={16} />
              </button>
            </form>
          </footer>
        </>
      ) : (
        <main className="conversation-introduction">
          <h2>Introduction pending</h2>
          <p role="status">{mutual.handle} is opening a collaboration group for you and {creator.handle}.</p>
        </main>
      )}

      <dialog
        ref={profile}
        className="cameos-dialog"
        aria-label={`About ${creator.handle}`}
        onClose={() => setPlatform(undefined)}
      >
        <button type="button" className="cameos-circle cameos-dialog-close" aria-label="Close profile" onClick={() => profile.current?.close()}>
          <X size={16} />
        </button>
        <h2>{creator.name}</h2>
        <p className="cameos-muted">{creator.handle}{platform ? ` · ${platformNames[platform]}` : ''}</p>
        <p>{creator.bio}</p>
        <p className="cameos-muted">{creator.disciplines.join(' · ')}</p>
        <p>Interested in {creator.interests.join(', ')}.</p>
        {portfolio.length > 0 && (
          <div className="conversation-portfolio">
            {portfolio.map((reel) => (
              <video
                key={reel.id}
                controls
                playsInline
                preload="none"
                src={reel.videoUrl}
                poster={reel.poster}
                aria-label={reel.caption}
              />
            ))}
          </div>
        )}
      </dialog>
    </div>
  )
}
