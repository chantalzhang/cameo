import { ChevronUp } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'

export type LikeWalkthroughStyle = 'heart' | 'double-tap'

type FeedWalkthroughProps = {
  step: 'swipe' | LikeWalkthroughStyle
  onNext: () => void
  onDone: () => void
}

export default function FeedWalkthrough({ step, onNext, onDone }: FeedWalkthroughProps) {
  const reduceMotion = useReducedMotion()
  const centered = step !== 'heart'

  return (
    <motion.aside
      className={`feed-walkthrough feed-walkthrough--${step}${centered ? ' feed-walkthrough--centered' : ''}`}
      aria-label="Feed walkthrough"
      initial={step === 'double-tap' || reduceMotion ? false : { opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, ease: 'easeOut' }}
    >
      {step === 'swipe' && (
        <div className="feed-walkthrough-copy">
          <button className="feed-walkthrough-next" type="button" onClick={onNext} aria-label="Next video">
            <ChevronUp size={19} aria-hidden="true" />
          </button>
          <p className="feed-walkthrough-title">Swipe up for the next video</p>
        </div>
      )}
      {step === 'heart' && (
        <div aria-live="polite">
          <p className="feed-walkthrough-step">2 of 3</p>
          <p className="feed-walkthrough-title">Send a like</p>
          <p id="feed-walkthrough-instruction">Tap the heart if you’d like to work with this creator.</p>
        </div>
      )}
      {step === 'double-tap' && (
        <div id="feed-walkthrough-instruction" className="feed-walkthrough-copy" aria-live="polite">
          <p className="feed-walkthrough-title">Want to collaborate?</p>
          <p>Double-tap to send a like.</p>
        </div>
      )}
      <button type="button" className="feed-walkthrough-done" onClick={onDone}>Skip</button>
    </motion.aside>
  )
}
