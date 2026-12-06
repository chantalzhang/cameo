import { useRef, useState, type FormEvent } from 'react'
import { motion } from 'motion/react'
import { useLocation, useNavigate } from 'react-router-dom'
import { footerPreviewSearch } from '../components/footerPreview'
import { PlatformIcon } from '../components/PlatformIcon'
import { feedVideos } from '../data/mock'
import type { Platform, PublicProfilePreview } from '../data/types'
import { useCameoStore } from '../state/useCameoStore'
import { loadPublicProfile } from '../services/publicProfileApi'
import { memberApi, type CatalogItem } from '../services/memberApi'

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
  const [showProfileForm, setShowProfileForm] = useState(false)
  const [profile, setProfile] = useState('')
  const [platform, setPlatform] = useState<Platform>('instagram')
  const [loadingProfile, setLoadingProfile] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [pendingProfile, setPendingProfile] = useState<PublicProfilePreview | null>(null)
  const [roleChoices, setRoleChoices] = useState<CatalogItem[]>([])
  const [demoRole, setDemoRole] = useState('')

  async function previewProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pendingProfile) {
      useCameoStore.getState().startPublicPreview({ ...pendingProfile, roles: [demoRole] })
      navigate('/feed', { replace: true })
      return
    }
    if (entering.current) return
    entering.current = true
    setLoadingProfile(true)
    setProfileError('')
    try {
      const snapshot = await loadPublicProfile(profile, platform)
      if (!snapshot.roles.length) {
        const catalog = await memberApi.catalog(AbortSignal.timeout(10000))
        setRoleChoices(catalog.roles)
        setPendingProfile(snapshot)
        return
      }
      useCameoStore.getState().startPublicPreview(snapshot)
      navigate('/feed', { replace: true })
    } catch (error) {
      setProfileError(error instanceof Error ? error.message : 'The profile could not load.')
    } finally {
      entering.current = false
      setLoadingProfile(false)
    }
  }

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
          <div className="mt-2 flex flex-col gap-3">
            <button type="button" className="mx-auto text-sm underline underline-offset-4"
              aria-expanded={showProfileForm} onClick={() => setShowProfileForm(!showProfileForm)}>
              Paste public profile
            </button>
            {showProfileForm && (
              <form className="flex flex-col gap-3 rounded-xl bg-black/70 p-4 text-white" onSubmit={previewProfile}>
                <p className="text-sm">Preview any public profile. This does not verify ownership or contact anyone.</p>
                <label className="flex flex-col gap-1 text-sm">
                  Platform (for usernames)
                  <select className="rounded border border-white/40 bg-black p-2" value={platform}
                    onChange={event => setPlatform(event.target.value as Platform)} disabled={loadingProfile || Boolean(pendingProfile)}>
                    <option value="instagram">Instagram</option>
                    <option value="tiktok">TikTok</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  Public profile link or username
                  <input autoFocus required maxLength={256} autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    className="rounded border border-white/40 bg-transparent p-2" placeholder="@username or profile link"
                    value={profile} onChange={event => setProfile(event.target.value)} disabled={loadingProfile || Boolean(pendingProfile)} />
                </label>
                {pendingProfile && (
                  <label className="flex flex-col gap-1 text-sm">
                    {pendingProfile.name}: choose a creative role for this demo
                    <span>No creative tags were available from the public metadata. This choice stays in your preview.</span>
                    <select required className="rounded border border-white/40 bg-black p-2" value={demoRole}
                      onChange={event => setDemoRole(event.target.value)}>
                      <option value="">Choose a role</option>
                      {roleChoices.map(role => <option key={role.slug} value={role.slug}>{role.label}</option>)}
                    </select>
                  </label>
                )}
                <button className="rounded bg-white p-2 text-black disabled:opacity-50" disabled={loadingProfile}>
                  {loadingProfile ? 'Loading public profile…' : pendingProfile ? 'Open demo' : 'Try this profile'}
                </button>
                {pendingProfile && <button type="button" className="text-sm underline" onClick={() => setPendingProfile(null)}>Use another profile</button>}
                {loadingProfile && <p role="status" className="text-sm">This can take up to a minute.</p>}
                {profileError && <p role="alert" className="text-sm">{profileError}</p>}
              </form>
            )}
          </div>
        )}
      </main>
    </div>
  )
}
