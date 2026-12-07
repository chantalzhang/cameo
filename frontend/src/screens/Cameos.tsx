import { motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getAcquaintance, getCreator } from '../data/mock'
import LiveMatchAvatar from '../components/LiveMatchAvatar'
import { PlatformIcon } from '../components/PlatformIcon'
import { canUseLiveChat } from '../services/liveCameoApi'
import { getMatchBadge, subscribeMatchReadState } from '../state/matchReadState'
import { hasUnwatchedTrailer, useCameoStore, useLiveMatches } from '../state/useCameoStore'
import './cameos.css'

export default function Cameos() {
  const isLive = useCameoStore((state) => state.session?.kind === 'live')
  return isLive ? <LiveCameos /> : <DemoCameos />
}

function LiveCameos() {
  const matches = useCameoStore((state) => state.liveMatches)
  const status = useCameoStore((state) => state.liveMatchesStatus)
  const loadMatches = useCameoStore((state) => state.loadLiveMatches)
  const selfMemberId = useCameoStore((state) => (state.session?.kind === 'live' ? state.session.memberId : undefined))
  const [, setReadTick] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const scrollerRef = useRef<HTMLDivElement>(null)
  const pullStartY = useRef<number | null>(null)
  const pullTriggered = useRef(false)
  const lastRefreshAt = useRef(0)

  useEffect(() => subscribeMatchReadState(() => setReadTick((t) => t + 1)), [])
  useLiveMatches()

  const refreshFromTop = useCallback(() => {
    const now = Date.now()
    if (now - lastRefreshAt.current < 800) return
    lastRefreshAt.current = now
    setRefreshing(true)
    void Promise.resolve(loadMatches()).finally(() => {
      window.setTimeout(() => setRefreshing(false), 350)
    })
  }, [loadMatches])

  return (
    <div
      ref={scrollerRef}
      className="cameos-screen"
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
        if (delta >= 56 && (scrollerRef.current?.scrollTop ?? 0) <= 2) {
          pullTriggered.current = true
          refreshFromTop()
        }
      }}
      onTouchEnd={() => {
        pullStartY.current = null
        pullTriggered.current = false
      }}
      onWheel={(event) => {
        if ((scrollerRef.current?.scrollTop ?? 0) <= 2 && event.deltaY < -35) {
          refreshFromTop()
        }
      }}
    >
      <header className="cameos-brand"><span className="cameos-display">cameo.</span></header>
      <main className="cameos-main">
        <div className="flex items-baseline justify-between">
          <h1>Matches</h1>
          {refreshing && (
            <span className="text-xs text-white/45 animate-pulse" role="status">
              Refreshing…
            </span>
          )}
        </div>
        <section aria-label="Creator matches" className="cameos-list">
          {matches.map((match) => (
            <motion.article
              layout="position"
              className="cameos-row"
              key={match.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, ease: 'easeOut' }}
            >
              {(() => {
                const badge = getMatchBadge(match, selfMemberId)
                const preview = match.latestMessage?.text
                return (
                  <div className="cameos-person w-full justify-between">
                    <div className="flex min-w-0 items-center gap-3.5">
                      <LiveMatchAvatar match={match} from="/cameos" />
                      <Link
                        viewTransition
                        to={`/cameos/${match.id}/messages`}
                        className="cameos-person-text cameos-message-link min-w-0"
                        aria-label={`Open ${canUseLiveChat(match) ? 'messages' : 'match'} with ${match.partner.handle}`}
                      >
                        <span className="flex items-center gap-2">
                          <span className={`cameos-handle ${badge ? 'font-semibold text-white' : 'font-medium'}`}>
                            {match.partner.handle}
                          </span>
                          {badge === 'new_match' && (
                            <span className="rounded-full border border-white/25 bg-white/10 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white/90">
                              New
                            </span>
                          )}
                        </span>
                        {preview ? (
                          <span className={`truncate text-xs ${badge === 'unread_message' ? 'font-semibold text-white' : 'text-white/55'}`}>
                            {match.latestMessage?.senderMemberId === selfMemberId ? `You: ${preview}` : preview}
                          </span>
                        ) : (
                          <span className="cameos-via">
                            {match.mutual && <span>you both know {match.mutual.handle}</span>}
                            {(match.partner.platforms?.length ? match.partner.platforms : ['tiktok' as const]).map((p) => (
                              <PlatformIcon key={p} platform={p} size={12} />
                            ))}
                          </span>
                        )}
                      </Link>
                    </div>
                    {badge && (
                      <span
                        className="ml-3 h-2.5 w-2.5 shrink-0 rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.75)]"
                        aria-label={badge === 'unread_message' ? 'Unread message' : 'New match'}
                      />
                    )}
                  </div>
                )
              })()}
            </motion.article>
          ))}
        </section>
        {status === 'error' && (
          <div>
            <p role="alert" className="cameos-muted">Could not refresh your matches.</p>
            <button type="button" className="cameos-pill" onClick={() => void loadMatches()}>Try again</button>
          </div>
        )}
        {status === 'ready' && matches.length === 0 && <p className="cameos-muted">Mutual Cameo likes will appear here.</p>}
        {(status === 'idle' || status === 'loading') && matches.length === 0 && (
          <div className="grid gap-4 py-2 animate-pulse" role="status" aria-label="Loading matches">
            {[0, 1, 2].map((item) => (
              <div key={item} className="flex items-center gap-3.5">
                <span className="h-12 w-12 shrink-0 rounded-full border border-white/15 bg-white/10" />
                <div className="grid gap-2">
                  <span className="h-4 w-32 rounded bg-white/15" />
                  <span className="h-3 w-40 rounded bg-white/10" />
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

function DemoCameos() {
  const cameos = useCameoStore((state) => state.cameos)

  return (
    <div className="cameos-screen">
      <header className="cameos-brand"><span className="cameos-display">cameo.</span></header>
      <main className="cameos-main">
        <h1>Matches</h1>
        <section aria-label="Creator matches" className="cameos-list">
          {cameos.map((cameo) => {
            const creator = getCreator(cameo.creatorId)
            const mutual = getAcquaintance(cameo.mutualId)
            if (!creator || !mutual) return null

            const unwatchedTrailer = hasUnwatchedTrailer(cameo)

            return (
              <motion.article layout="position" className="cameos-row" key={cameo.id}>
                <div className="cameos-person">
                  <Link viewTransition
                    to={`/cameos/${cameo.id}/trailer`}
                    state={{ from: '/cameos' }}
                    className={`cameos-avatar-link${unwatchedTrailer ? ' cameos-avatar-montage' : ''}`}
                    aria-label={`Open ${unwatchedTrailer ? "unwatched " : ""}trailer for ${creator.handle}`}
                  >
                    <img className="cameos-avatar" style={{ viewTransitionName: `cameo-creator-${creator.id}` }} src={creator.avatar} alt="" />
                  </Link>
                  <Link
                    viewTransition
                    to={`/cameos/${cameo.id}/messages`}
                    className="cameos-person-text cameos-message-link"
                    aria-label={`Open messages with ${creator.handle}`}
                  >
                    <span className="cameos-handle font-medium">{creator.handle}</span>
                    <span className="cameos-via">
                      <span>you both know {mutual.handle}</span>
                      {creator.platforms[0] && <PlatformIcon platform={creator.platforms[0]} size={12} />}
                    </span>
                  </Link>
                </div>
              </motion.article>
            )
          })}
        </section>
        {cameos.length === 0 && <p className="cameos-muted">Mutual Cameo likes will appear here.</p>}
      </main>
    </div>
  )
}
