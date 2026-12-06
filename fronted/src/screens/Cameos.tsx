import { motion } from 'motion/react'
import { Link } from 'react-router-dom'
import { getAcquaintance, getCreator } from '../data/mock'
import { PlatformIcon } from '../components/PlatformIcon'
import { hasUnwatchedTrailer, useCameoStore } from '../state/useCameoStore'
import './cameos.css'

export default function Cameos() {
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
