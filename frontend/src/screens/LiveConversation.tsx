import { ArrowLeft, ArrowUp } from 'lucide-react'
import { Fragment, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import LiveMatchAvatar from '../components/LiveMatchAvatar'
import type { LiveMatch } from '../data/types'
import { canUseLiveChat } from '../services/liveCameoApi'
import { maxMessageLength, validateMessage } from '../services/messageRules'
import { markMatchSeen } from '../state/matchReadState'
import { useCameoStore, useLiveMatches } from '../state/useCameoStore'

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })

function messageDay(timestamp: string) {
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toDateString() === new Date().toDateString() ? 'Today' : dateFormat.format(date)
}

export default function LiveConversation() {
  const { cameoId } = useParams()
  const match = useCameoStore((state) => state.liveMatches.find((item) => item.id === cameoId))
  const status = useCameoStore((state) => state.liveMatchesStatus)
  const refresh = useCameoStore((state) => state.loadLiveMatches)
  useLiveMatches()

  if (match) return <LiveThread key={match.id} match={match} />
  if (status === 'ready') return <Navigate to="/cameos" replace />

  return (
    <div className="conversation-screen">
      <header className="conversation-header"><BackToMatches /></header>
      <main className="conversation-introduction">
        {status === 'error' ? (
          <>
            <p role="alert">Could not load this match.</p>
            <button type="button" className="cameos-pill" onClick={() => void refresh()}>Try again</button>
          </>
        ) : <p role="status">Loading match…</p>}
      </main>
    </div>
  )
}

function BackToMatches() {
  return (
    <Link viewTransition to="/cameos" aria-label="Back to Matches" className="cameos-back">
      <ArrowLeft size={20} />
    </Link>
  )
}

const threadDrafts = new Map<string, string>()

function LiveThread({ match }: { match: LiveMatch }) {
  const memberId = useCameoStore((state) => state.session?.kind === 'live' ? state.session.memberId : null)
  const contents = useCameoStore((state) => state.liveThreads[match.id])
  const loadMessages = useCameoStore((state) => state.loadLiveMessages)
  const sendMessage = useCameoStore((state) => state.sendLiveMessage)
  const draftKey = JSON.stringify([memberId, match.id])
  const [sentMessageId, setSentMessageId] = useState<number>()
  const [draft, setDraft] = useState(() => threadDrafts.get(draftKey) ?? '')
  const followLatest = useRef(true)

  function updateDraft(value: string) {
    if (value) threadDrafts.set(draftKey, value)
    else threadDrafts.delete(draftKey)
    setDraft(value)
  }
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const scroll = useRef<HTMLElement>(null)
  const sendingRef = useRef(false)
  const chatAvailable = canUseLiveChat(match)
  const latestThreadMsgId = contents?.messages.at(-1)?.id ?? match.latestMessage?.id ?? 0
  useEffect(() => {
    markMatchSeen(match.id, latestThreadMsgId)
  }, [match.id, latestThreadMsgId])
  const chatMessages = contents?.messages ?? []
  const standaloneIdea = match.idea && !chatMessages.some((message) => message.id === match.idea?.id) ? match.idea : null
  const messageCount = chatMessages.length

  useEffect(() => {
    if (!chatAvailable) return
    const refresh = () => {
      if (!document.hidden) void loadMessages(match.id)
    }
    refresh()
    const timer = window.setInterval(refresh, 3_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [chatAvailable, loadMessages, match.id])

  useEffect(() => {
    const container = scroll.current
    if (container && followLatest.current) container.scrollTop = container.scrollHeight
  }, [messageCount])

  async function sendDraft() {
    if (sendingRef.current) return
    const rejected = validateMessage(draft)
    if (rejected) {
      setError(rejected)
      return
    }
    sendingRef.current = true
    setSending(true)
    setError('')
    try {
      setSentMessageId(await sendMessage(match.id, draft))
      updateDraft('')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not send your message.')
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void sendDraft()
  }

  const label = `Messages with ${match.partner.handle}`
  return (
    <div className="conversation-screen">
      <header className="conversation-header">
        <div className="cameos-person">
          <BackToMatches />
          <div className="conversation-person">
            <LiveMatchAvatar match={match} from={`/cameos/${match.id}/messages`} inConversation />
            <div className="cameos-person-text">
              <h1 className="cameos-display cameos-handle">{match.partner.handle}</h1>
              {match.mutual && <span className="conversation-via">you both know {match.mutual.handle}</span>}
            </div>
          </div>
        </div>
      </header>

      <main className="conversation-scroll" ref={scroll} aria-label={label}
        onScroll={event => {
          const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
          followLatest.current = scrollHeight - scrollTop - clientHeight < 72
        }}>
        <div role="log" className="conversation-thread" aria-label="Messages">
          {!chatAvailable && <p className="cameos-muted">Messaging is unavailable for this match.</p>}
          {chatAvailable && !contents?.ready && !contents?.error && <p role="status">Loading messages…</p>}
          {chatAvailable && contents?.error && <p role="status" className="conversation-error">{contents.error}</p>}
          {standaloneIdea && (
            <div className="conversation-bubble">
              <span className="conversation-sender">CAMEO idea</span>
              <p>{standaloneIdea.text}</p>
            </div>
          )}
          {chatAvailable && chatMessages.map((message, index) => {
            const day = messageDay(message.timestamp)
            const previous = chatMessages[index - 1]
            const isMine = message.senderMemberId === memberId
            const isIdea = message.kind === 'collaboration_idea'
            const sender = isIdea ? 'CAMEO idea' : isMine ? 'You' : match.partner.handle
            return (
              <Fragment key={message.id}>
                {day && (!previous || messageDay(previous.timestamp) !== day) && <div className="conversation-date">{day}</div>}
                <div className={`conversation-bubble${isMine ? ' conversation-bubble--you' : ''}${message.id === sentMessageId ? ' conversation-bubble--sent' : ''}`}>
                  <span className={isIdea ? 'conversation-sender' : 'sr-only'}>{sender}</span>
                  <p>{message.text}</p>
                </div>
              </Fragment>
            )
          })}
        </div>
      </main>

      {chatAvailable && (
        <footer className="conversation-footer">
          {error && <p className="conversation-error" id="conversation-error" role="alert">{error}</p>}
          <form className="conversation-form" onSubmit={submit}>
            <input
              type="text"
              enterKeyHint="send"
              aria-label={label}
              aria-describedby={error ? 'conversation-error' : undefined}
              value={draft}
              maxLength={maxMessageLength}
              onChange={(event) => {
                updateDraft(event.target.value)
                setError('')
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  void sendDraft()
                }
              }}
              placeholder={`Message ${match.partner.handle}…`}
              autoComplete="off"
              readOnly={sending}
            />
            <button type="submit" className="conversation-send" aria-label="Send message" disabled={sending || !draft.trim()}>
              <ArrowUp size={16} />
            </button>
          </form>
        </footer>
      )}
    </div>
  )
}
