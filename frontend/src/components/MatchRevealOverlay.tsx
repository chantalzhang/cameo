import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'

interface MatchRevealProps {
  partnerHandle: string
  partnerName: string
  partnerAvatar?: string
  selfHandle?: string
  selfAvatar?: string
  tutorial: boolean
  partnerId: string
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
  tutorial,
  partnerId,
  onDismiss,
}: MatchRevealProps) {
  const reduceMotion = useReducedMotion()

  const dialogRef = useRef<HTMLDialogElement>(null)
  const matchesLink = useRef<HTMLAnchorElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    dialog.showModal()
    matchesLink.current?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])

  useEffect(() => {
    if (tutorial) return
    const timer = window.setTimeout(onDismiss, 2200)
    return () => window.clearTimeout(timer)
  }, [onDismiss, tutorial])

  return (
    <motion.dialog
      ref={dialogRef}
      className="match-reveal-backdrop"
      aria-labelledby="match-reveal-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.28, ease: 'easeOut' }}
      onClick={tutorial ? undefined : onDismiss}
      onCancel={(event) => {
        event.preventDefault()
        onDismiss()
      }}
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
            <span className="match-reveal-title-lead">It&rsquo;s a</span>{' '}cameo.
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
        {tutorial && (
          <motion.div
            initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, delay: 0.46 }}
          >
            <Link ref={matchesLink} className="match-reveal-primary" to="/cameos"
              state={{ remixTutorialPartnerId: partnerId }}>
              Go to Matches
            </Link>
          </motion.div>
        )}
      </div>
    </motion.dialog>
  )
}
