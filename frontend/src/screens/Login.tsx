import { useRef, useState } from 'react'
import { motion } from 'motion/react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { footerPreviewSearch } from '../components/footerPreview'
import { PlatformIcon } from '../components/PlatformIcon'
import { feedVideos } from '../data/mock'
import type { Platform } from '../data/types'
import { useCameoStore } from '../state/useCameoStore'

const buttonStyles = [
  { value: 'liquid-glass', label: 'Liquid glass rows' },
  { value: 'cards', label: 'Soft corners' },
  { value: 'glass', label: 'Smoked glass' },
  { value: 'rules', label: 'Editorial rows' },
  { value: 'tiles', label: 'Side-by-side tiles' },
  { value: 'outline', label: 'Outline pills' },
]

export default function Login({ compareButtons = false }: { compareButtons?: boolean }) {
  const connect = useCameoStore(state => state.connectPlatform)
  const location = useLocation()
  const navigate = useNavigate()
  const entering = useRef(false)
  const [buttonStyle, setButtonStyle] = useState('rules')

  function enterPreview(platform: Platform) {
    if (entering.current) return
    entering.current = true
    const next: unknown = location.state?.next
    connect(platform)
    const destination = typeof next === 'string' && /^\/(feed|cameos|settings)(\/|$)/.test(next) ? next : '/feed'
    navigate(`${destination}${footerPreviewSearch}`, { replace: true, viewTransition: true })
  }

  return (
    <div className="loft relative isolate flex size-full flex-col justify-between overflow-y-auto">
      <link rel="preload" as="image" href={feedVideos[0]?.poster} />
      <img
        className="loft__image absolute inset-0 -z-20 size-full object-cover"
        src="/design/loft.jpg"
        alt=""
        fetchPriority="high"
      />
      <div className="loft__shade pointer-events-none absolute inset-0 -z-10" />
      <header className="loft__header flex flex-col gap-6">
        <span className="cameo-wordmark">cameo.</span>
        <h1 className="loft__headline">Meet your next<br />creative partner.</h1>
      </header>
      <main
        className="loft__dock flex flex-col gap-2"
        aria-label="Sign in"
        data-button-style={compareButtons ? buttonStyle : 'rules'}
      >
        {compareButtons && (
          <label className="loft__style-picker">
            <span>Button style</span>
            <select value={buttonStyle} onChange={(event) => setButtonStyle(event.target.value)}>
              {buttonStyles.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        )}
        <span id="preview-signin" className="sr-only">Opens a local demo session without connecting a social account.</span>
        <div className="loft__button-pair">
          {compareButtons ? (
            <motion.button whileTap={{ scale: 0.98 }} className="loft__button loft__button--tiktok" type="button" aria-describedby="preview-signin" onClick={() => enterPreview('tiktok')}>
              <PlatformIcon platform="tiktok" />
              Link TikTok
            </motion.button>
          ) : (
            <motion.a whileTap={{ scale: 0.98 }} className="loft__button loft__button--tiktok" href="/auth/tiktok/start">
              <PlatformIcon platform="tiktok" />
              Link TikTok
            </motion.a>
          )}
          {compareButtons ? (
            <motion.button whileTap={{ scale: 0.98 }} className="loft__button loft__button--instagram" type="button" aria-describedby="preview-signin" onClick={() => enterPreview('instagram')}>
              <PlatformIcon platform="instagram" />
              Link Instagram
            </motion.button>
          ) : (
            <motion.a whileTap={{ scale: 0.98 }} className="loft__button loft__button--instagram" href="/auth/instagram/start">
              <PlatformIcon platform="instagram" />
              Link Instagram
            </motion.a>
          )}
        </div>
        {!compareButtons && (
          <Link to="/discover" className="mx-auto mt-2 text-sm underline underline-offset-4">Browse live feed</Link>
        )}
      </main>
    </div>
  )
}
