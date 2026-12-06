import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { getAcquaintance, getCreator } from '../data/mock'
import LiveMatchAvatar from '../components/LiveMatchAvatar'
import { PlatformIcon } from '../components/PlatformIcon'
import { canUseLiveChat } from '../services/liveCameoApi'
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
  useLiveMatches()

  return (
    <div className="cameos-screen">
      <header className="cameos-brand"><span className="cameos-display">cameo.</span></header>
      <main className="cameos-main">
        <h1>Matches</h1>
        <section aria-label="Creator matches" className="cameos-list">
          {matches.map((match) => (
            <motion.article layout="position" className="cameos-row" key={match.id}>
              <div className="cameos-person">
                <LiveMatchAvatar match={match} from="/cameos" />
                <Link
                  viewTransition
                  to={`/cameos/${match.id}/messages`}
                  className="cameos-person-text cameos-message-link"
                  aria-label={`Open ${canUseLiveChat(match) ? 'messages' : 'match'} with ${match.partner.handle}`}
                >
                  <span className="cameos-display cameos-handle">{match.partner.handle}</span>
                  <span className="cameos-via">
                    {match.mutual && <span>via {match.mutual.handle}</span>}
                    <PlatformIcon platform="instagram" size={12} />
                  </span>
                </Link>
              </div>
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
        {(status === 'idle' || status === 'loading') && <p role="status" className="cameos-muted">Loading matches…</p>}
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
                    <span className="cameos-display cameos-handle">{creator.handle}</span>
                    <span className="cameos-via">
                      <span>via {mutual.handle}</span>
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
