import { ChevronUp, Clapperboard, Heart } from 'lucide-react'
import { motion, useReducedMotion } from 'motion/react'
import { useLayoutEffect, useRef, useState } from 'react'
import './feedTutorial.css'

const steps = [
  { title: 'Swipe to discover', text: 'Swipe up to see the next creator. Tap their name to see why they’re in your feed.', Icon: ChevronUp },
  { title: 'Show interest', text: 'Tap the heart to like a creator. If they like you back, you’ll make a Cameo.', Icon: Heart },
  { title: 'Open a match', text: 'Visit Matches to find your connections. Tap a creator’s portrait to watch the remix when it’s ready.', Icon: Clapperboard },
]

const tutorialKey = 'cameo-feed-tutorial-v1'
let completedThisVisit = false

export function shouldShowFeedTutorial() {
  try {
    return !completedThisVisit && localStorage.getItem(tutorialKey) !== 'done'
  } catch {
    return !completedThisVisit
  }
}

export function completeFeedTutorial() {
  completedThisVisit = true
  try {
    localStorage.setItem(tutorialKey, 'done')
  } catch {
    // Keep dismissal for the current visit when browser storage is unavailable.
  }
}

export default function FeedTutorial({ canLike, onDone }: { canLike: boolean; onDone: () => void }) {
  const [index, setIndex] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const reduceMotion = useReducedMotion()
  const { title, text, Icon } = steps[index]
  const last = index === steps.length - 1

  useLayoutEffect(() => {
    const current = dialog.current
    current?.showModal()
    return () => current?.close()
  }, [])

  return (
    <dialog ref={dialog} className="feed-tutorial" aria-labelledby="feed-tutorial-title"
      onCancel={(event) => { event.preventDefault(); onDone() }}>
      <button className="feed-tutorial-skip" type="button" onClick={onDone}>Skip tutorial</button>
      <div className="feed-tutorial-content" aria-live="polite">
        <motion.div key={title} className="feed-tutorial-illustration" aria-hidden="true"
          initial={reduceMotion ? false : { opacity: 0, scale: 0.9 }}
          animate={reduceMotion ? { opacity: 1 } : { opacity: 1, scale: [0.9, 1.07, 1], y: index === 0 ? [14, -12, 0] : 0, rotate: index === 2 ? [-12, 5, 0] : 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.65 }}>
          <Icon size={56} strokeWidth={1.4} />
        </motion.div>
        <h2 id="feed-tutorial-title">{title}</h2>
        <p>{index === 1 && !canLike ? 'Sign in to send likes and make matches with other creators.' : text}</p>
      </div>
      <div className="feed-tutorial-actions">
        <span aria-label={`Step ${index + 1} of ${steps.length}`}>{index + 1} / {steps.length}</span>
        <button type="button" onClick={() => last ? onDone() : setIndex(index + 1)}>{last ? 'Start exploring' : 'Next'}</button>
      </div>
    </dialog>
  )
}
