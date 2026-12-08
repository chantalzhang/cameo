import { UserRound } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import type { LiveMatch } from '../data/types'
import { useCameoStore } from '../state/useCameoStore'

interface LiveMatchAvatarProps {
  match: LiveMatch
  from: string
  inConversation?: boolean
  tutorialTarget?: boolean
  revealRing?: boolean
}

export default function LiveMatchAvatar({ match, from, inConversation, tutorialTarget, revealRing }: LiveMatchAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string>()
  const { avatarUrl } = match.partner
  const watched = useCameoStore((state) => state.liveWatchedTrailers.includes(match.id))
  const ready = match.trailer?.status === 'ready' && Boolean(match.trailer.videoUrl)
  const unwatched = ready && !watched

  return (
    <Link viewTransition
      to={`/cameos/${match.id}/trailer`}
      state={{ from }}
      className={`cameos-avatar-link${unwatched ? ' cameos-avatar-montage' : ''}${unwatched && revealRing ? ' cameos-avatar-montage--new' : ''}`}
      aria-describedby={tutorialTarget ? 'remix-tutorial-action' : undefined}
      aria-label={`Open ${unwatched ? 'unwatched ' : ''}trailer for ${match.partner.handle}`}
    >
      <div className={`cameos-avatar place-content-center ${inConversation ? 'conversation-avatar' : ''}`}
        style={{ display: 'grid', placeContent: avatarUrl && avatarUrl !== failedUrl ? 'stretch' : undefined, viewTransitionName: `cameo-creator-${match.partner.memberId}` }}
        aria-hidden="true"
      >
        {avatarUrl && avatarUrl !== failedUrl ? (
          <img src={avatarUrl} alt="" referrerPolicy="no-referrer" className="size-full rounded-full object-cover"
            onError={() => setFailedUrl(avatarUrl)} />
        ) : <UserRound size={inConversation ? 17 : 22} strokeWidth={1.4} />}
      </div>
    </Link>
  )
}
