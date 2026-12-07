import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'

interface MatchRevealProps {
  partnerHandle: string
  partnerName: string
  partnerAvatar?: string
  selfHandle?: string
  selfAvatar?: string
  onDismiss: () => void
}

function Portrait({
  src,
  fallbackLabel,
  side,
  reduceMotion,
}: {
  src?: string
  fallbackLabel: string
  side: 'left' | 'right'
  reduceMotion: boolean | null
}) {
  const [failed, setFailed] = useState(false)
  const initial = fallbackLabel.replace(/^@/, '').slice(0, 1).toUpperCase() || 'C'
  const startX = reduceMotion ? 0 : side === 'left' ? -44 : 44

  return (
    <motion.div
      className={`match-reveal-portrait match-reveal-portrait--${side}`}
      initial={{ opacity: 0, x: startX, scale: reduceMotion ? 1 : 0.86 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={{ type: 'spring', stiffness: 250, damping: 24, delay: 0.08 }}
    >
      {src && !failed ? (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span className="match-reveal-monogram" aria-hidden="true">{initial}</span>
      )}
    </motion.div>
  )
}

export default function MatchRevealOverlay({
  partnerHandle,
  partnerName,
  partnerAvatar,
  selfHandle,
  selfAvatar,
  onDismiss,
}: MatchRevealProps) {
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    const timer = window.setTimeout(onDismiss, 2200)
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onDismiss()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onDismiss])

  return (
    <motion.div
      className="match-reveal-backdrop"
      role="status"
      aria-live="polite"
      aria-labelledby="match-reveal-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
      onClick={onDismiss}
    >
      <div className="match-reveal-spotlight" aria-hidden="true" />

      <div className="match-reveal-content">
        <div className="match-reveal-portraits">
          {!reduceMotion && (
            <>
              <motion.span
                className="match-reveal-ring"
                aria-hidden="true"
                initial={{ scale: 0.65, opacity: 0.55 }}
                animate={{ scale: 1.95, opacity: 0 }}
                transition={{ duration: 1.15, ease: [0.16, 1, 0.3, 1], delay: 0.16 }}
              />
              <motion.span
                className="match-reveal-ring"
                aria-hidden="true"
                initial={{ scale: 0.65, opacity: 0.35 }}
                animate={{ scale: 2.35, opacity: 0 }}
                transition={{ duration: 1.45, ease: [0.16, 1, 0.3, 1], delay: 0.32 }}
              />
            </>
          )}
          <Portrait
            src={selfAvatar}
            fallbackLabel={selfHandle || 'You'}
            side="left"
            reduceMotion={reduceMotion}
          />
          <Portrait
            src={partnerAvatar}
            fallbackLabel={partnerName || partnerHandle}
            side="right"
            reduceMotion={reduceMotion}
          />
        </div>

        <div className="match-reveal-title-mask">
          <motion.h2
            id="match-reveal-title"
            className="match-reveal-title"
            initial={{ y: reduceMotion ? 0 : '105%', opacity: reduceMotion ? 0 : 1 }}
            animate={{ y: 0, opacity: 1 }}
            transition={{ duration: 0.46, ease: [0.22, 1, 0.36, 1], delay: 0.22 }}
          >
            It&rsquo;s a cameo.
          </motion.h2>
        </div>

        <motion.p
          className="match-reveal-pair"
          initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.36, delay: 0.32 }}
        >
          {selfHandle ? `${selfHandle} × ${partnerHandle}` : partnerHandle}
        </motion.p>
      </div>
    </motion.div>
  )
}
