import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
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

type AuthPanel = 'none' | 'signup' | 'login' | 'reset' | 'update_password' | 'preview'

export default function Login({ compareButtons = false }: { compareButtons?: boolean }) {
  const connect = useCameoStore(state => state.connectPlatform)
  const location = useLocation()
  const navigate = useNavigate()
  const entering = useRef(false)
  const authInFlight = useRef(false)
  const [buttonStyle, setButtonStyle] = useState('rules')
  const [panel, setPanel] = useState<AuthPanel>('none')

  // Email + password + pasted handle state
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [recoveryToken, setRecoveryToken] = useState('')
  const [handlePlatform, setHandlePlatform] = useState<Platform>('instagram')
  const [handleInput, setHandleInput] = useState('')
  const [authPending, setAuthPending] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authNotice, setAuthNotice] = useState('')

  // Public preview state
  const [profile, setProfile] = useState('')
  const [platform, setPlatform] = useState<Platform>('instagram')
  const [loadingProfile, setLoadingProfile] = useState(false)
  const [profileError, setProfileError] = useState('')
  const [pendingProfile, setPendingProfile] = useState<PublicProfilePreview | null>(null)
  const [roleChoices, setRoleChoices] = useState<CatalogItem[]>([])
  const [demoRole, setDemoRole] = useState('')

  const [headlineIndex, setHeadlineIndex] = useState(0)
  const reduceMotion = useReducedMotion()

  const partnerRoles = [
    'creative partner.',
    'filmmaker.',
    'model.',
    'music producer.',
    'collaborator.',
  ]

  useEffect(() => {
    if (reduceMotion) return
    const timer = window.setInterval(() => {
      setHeadlineIndex((i) => (i + 1) % partnerRoles.length)
    }, 3200)
    return () => window.clearInterval(timer)
  }, [reduceMotion, partnerRoles.length])

  // Handle Supabase password recovery / email confirmation redirect hash
  useEffect(() => {
    const hash = window.location.hash.replace(/^#/, '')
    if (!hash) return
    const params = new URLSearchParams(hash)
    const token = params.get('access_token')
    const type = params.get('type')
    if (token && type === 'recovery') {
      setRecoveryToken(token)
      setPanel('update_password')
      setAuthNotice('')
      setAuthError('')
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    } else if (type === 'signup') {
      setPanel('login')
      setAuthNotice('Email confirmed. Sign in with your email and password.')
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  }, [])

  function openPanel(next: AuthPanel) {
    if (authInFlight.current || authPending) return
    setPanel(current => (current === next ? 'none' : next))
    setAuthError('')
    setAuthNotice('')
    setProfileError('')
  }

  function postAuthDestination() {
    const next: unknown = location.state?.next
    return typeof next === 'string' && /^\/(feed|cameos|settings)(\/|$)/.test(next) ? next : '/feed'
  }

  async function submitEmailAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (authInFlight.current) return
    authInFlight.current = true
    setAuthPending(true)
    setAuthError('')
    setAuthNotice('')
    try {
      if (panel === 'update_password') {
        const res = await memberApi.updatePassword({ access_token: recoveryToken, password })
        setRecoveryToken('')
        setPassword('')
        setPanel('login')
        setAuthNotice(res.message)
        return
      }
      if (panel === 'reset') {
        const res = await memberApi.resetPassword(email)
        setAuthNotice(res.message)
        return
      }
      if (panel === 'signup') {
        const res = await memberApi.emailSignup({
          email,
          password,
          platform: handlePlatform,
          profile: handleInput,
        })
        if (res.status === 'confirm_email') {
          setAuthNotice(res.message || 'Check your email to confirm your account, then sign in.')
          setPanel('login')
          setPassword('')
          return
        }
        useCameoStore.getState().setLiveSession(res.id)
        navigate(postAuthDestination(), { replace: true })
        return
      }
      const res = await memberApi.emailLogin({ email, password })
      useCameoStore.getState().setLiveSession(res.id)
      navigate(postAuthDestination(), { replace: true })
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Authentication failed. Please try again.')
    } finally {
      authInFlight.current = false
      setAuthPending(false)
    }
  }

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

  function enterPreview(targetPlatform: Platform) {
    if (entering.current) return
    entering.current = true
    const next: unknown = location.state?.next
    connect(targetPlatform)
    const destination = typeof next === 'string' && /^\/(feed|cameos|settings)(\/|$)/.test(next) ? next : '/feed'
    navigate(`${destination}${footerPreviewSearch}`, { replace: true, viewTransition: true })
  }

  const cinemaEase = [0.22, 1, 0.36, 1] as const
  const isFormOpen = panel !== 'none'

  return (
    <div className={`loft relative isolate flex size-full flex-col justify-between [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${isFormOpen ? 'overflow-y-auto' : 'overflow-hidden'}`}>
      <link rel="preload" as="image" href={feedVideos[0]?.poster} />
      <div className="pointer-events-none absolute inset-0 -z-20 overflow-hidden" aria-hidden="true">
        <motion.img
          className="loft__image size-full object-cover"
          src="/design/loft.jpg"
          alt=""
          fetchPriority="high"
          initial={{ scale: 1 }}
          animate={reduceMotion ? undefined : { scale: 1.05, y: '-1.5%' }}
          transition={{ duration: 20, ease: 'easeInOut', repeat: Infinity, repeatType: 'reverse' }}
        />
      </div>
      <div className="loft__shade pointer-events-none absolute inset-0 -z-10" />
      <header className="loft__header flex flex-col gap-6">
        <motion.span
          className="cameo-wordmark"
          initial={reduceMotion ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.55, ease: 'easeOut' }}
        >
          cameo.
        </motion.span>
        <h1 className="loft__headline">
          <span className="block overflow-hidden">
            <motion.span
              className="block"
              initial={reduceMotion ? false : { y: '105%' }}
              animate={{ y: '0%' }}
              transition={{ duration: 0.65, delay: 0.12, ease: cinemaEase }}
            >
              Meet your next
            </motion.span>
          </span>
          <span className="block overflow-hidden">
            <AnimatePresence mode="wait">
              <motion.span
                key={partnerRoles[headlineIndex]}
                className="block"
                initial={reduceMotion ? false : { y: '105%', opacity: 0 }}
                animate={{ y: '0%', opacity: 1 }}
                exit={reduceMotion ? undefined : { y: '-105%', opacity: 0 }}
                transition={{ duration: 0.55, delay: headlineIndex === 0 ? 0.24 : 0, ease: cinemaEase }}
              >
                {partnerRoles[headlineIndex]}
              </motion.span>
            </AnimatePresence>
          </span>
        </h1>
      </header>
      <motion.main
        className="loft__dock flex flex-col gap-2"
        aria-label="Sign in"
        data-button-style={compareButtons ? buttonStyle : 'rules'}
        initial={reduceMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, delay: 0.38, ease: cinemaEase }}
      >
        {compareButtons ? (
          <>
            <label className="loft__style-picker">
              <span>Button style</span>
              <select value={buttonStyle} onChange={(event) => setButtonStyle(event.target.value)}>
                {buttonStyles.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <span id="preview-signin" className="sr-only">Opens a local demo session without connecting a social account.</span>
            <div className="loft__button-pair">
              <motion.button whileTap={{ scale: 0.98 }} className="loft__button loft__button--tiktok" type="button" aria-describedby="preview-signin" onClick={() => enterPreview('tiktok')}>
                <PlatformIcon platform="tiktok" />
                Link TikTok
              </motion.button>
              <motion.button whileTap={{ scale: 0.98 }} className="loft__button loft__button--instagram" type="button" aria-describedby="preview-signin" onClick={() => enterPreview('instagram')}>
                <PlatformIcon platform="instagram" />
                Link Instagram
              </motion.button>
            </div>
          </>
        ) : (
          <>
            <div className="loft__button-pair">
              <motion.button
                whileTap={{ scale: 0.98 }}
                type="button"
                className="loft__button loft__button--instagram"
                aria-expanded={panel === 'signup'}
                disabled={authPending}
                onClick={() => openPanel('signup')}
              >
                Create account
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.98 }}
                type="button"
                className="loft__button loft__button--tiktok"
                aria-expanded={panel === 'login'}
                disabled={authPending}
                onClick={() => openPanel('login')}
              >
                Sign in
              </motion.button>
            </div>

            {(panel === 'signup' || panel === 'login' || panel === 'reset' || panel === 'update_password') && (
              <form className="mt-2 flex flex-col gap-3 rounded-xl border border-white/15 bg-black/80 p-4 text-white backdrop-blur-md" onSubmit={submitEmailAuth}>
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">
                    {panel === 'signup'
                      ? 'Create your CAMEO account'
                      : panel === 'login'
                        ? 'Sign in with email'
                        : panel === 'update_password'
                          ? 'Set a new password'
                          : 'Reset your password'}
                  </p>
                  <button type="button" className="text-xs text-white/60 underline disabled:opacity-40" disabled={authPending} onClick={() => openPanel('none')}>Close</button>
                </div>

                {panel !== 'update_password' && (
                  <label className="flex flex-col gap-1 text-xs text-white/80">
                    Email
                    <input
                      autoFocus
                      required
                      type="email"
                      autoComplete="email"
                      className="rounded-lg border border-white/25 bg-black/50 p-2.5 text-sm text-white"
                      placeholder="you@example.com"
                      value={email}
                      onChange={event => setEmail(event.target.value)}
                      disabled={authPending}
                    />
                  </label>
                )}

                {panel !== 'reset' && (
                  <label className="flex flex-col gap-1 text-xs text-white/80">
                    {panel === 'update_password' ? 'New password' : 'Password'}
                    <input
                      autoFocus={panel === 'update_password'}
                      required
                      minLength={panel === 'signup' || panel === 'update_password' ? 8 : 1}
                      type="password"
                      autoComplete={panel === 'login' ? 'current-password' : 'new-password'}
                      className="rounded-lg border border-white/25 bg-black/50 p-2.5 text-sm text-white"
                      placeholder={panel === 'login' ? 'Your password' : 'At least 8 characters'}
                      value={password}
                      onChange={event => setPassword(event.target.value)}
                      disabled={authPending}
                    />
                  </label>
                )}

                {panel === 'signup' && (
                  <>
                    <div className="flex gap-2">
                      {(['instagram', 'tiktok'] as const).map(p => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setHandlePlatform(p)}
                          disabled={authPending}
                          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium capitalize transition ${
                            handlePlatform === p
                              ? 'border-white bg-white text-black'
                              : 'border-white/25 bg-transparent text-white/80'
                          }`}
                        >
                          <PlatformIcon platform={p} size={14} />
                          {p}
                        </button>
                      ))}
                    </div>
                    <label className="flex flex-col gap-1 text-xs text-white/80">
                      Your public {handlePlatform === 'instagram' ? 'Instagram' : 'TikTok'} username or link
                      <input
                        required
                        maxLength={256}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        className="rounded-lg border border-white/25 bg-black/50 p-2.5 text-sm text-white"
                        placeholder={handlePlatform === 'instagram' ? '@username or instagram.com/username' : '@username or tiktok.com/@username'}
                        value={handleInput}
                        onChange={event => setHandleInput(event.target.value)}
                        disabled={authPending}
                      />
                    </label>
                  </>
                )}

                <button
                  type="submit"
                  className="mt-1 rounded-full bg-white py-2.5 text-sm font-semibold text-black disabled:opacity-50"
                  disabled={authPending}
                >
                  {authPending
                    ? (panel === 'signup' ? 'Setting up your profile…' : panel === 'login' ? 'Signing in…' : panel === 'update_password' ? 'Updating password…' : 'Sending reset link…')
                    : (panel === 'signup' ? 'Create account' : panel === 'login' ? 'Sign in' : panel === 'update_password' ? 'Update password' : 'Send reset link')}
                </button>

                {panel === 'login' && (
                  <button
                    type="button"
                    className="mx-auto text-xs text-white/60 underline underline-offset-4 disabled:opacity-40"
                    disabled={authPending}
                    onClick={() => openPanel('reset')}
                  >
                    Forgot password?
                  </button>
                )}
                {(panel === 'reset' || panel === 'update_password') && (
                  <button
                    type="button"
                    className="mx-auto text-xs text-white/60 underline underline-offset-4 disabled:opacity-40"
                    disabled={authPending}
                    onClick={() => openPanel('login')}
                  >
                    Back to sign in
                  </button>
                )}
                {authNotice && <p role="status" className="text-xs text-emerald-200">{authNotice}</p>}
                {authError && <p role="alert" className="text-xs text-amber-200">{authError}</p>}
              </form>
            )}

            <div className="mt-2 flex flex-col gap-3">
              <button
                type="button"
                className="mx-auto text-xs text-white/70 underline underline-offset-4 disabled:opacity-40"
                aria-expanded={panel === 'preview'}
                disabled={authPending}
                onClick={() => openPanel('preview')}
              >
                Paste a public profile to test
              </button>
              {panel === 'preview' && (
                <form className="flex flex-col gap-3 rounded-xl border border-white/15 bg-black/80 p-4 text-white backdrop-blur-md" onSubmit={previewProfile}>
                  <p className="text-sm">Preview the feed of any public profile.</p>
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
                    {loadingProfile ? 'Loading profile…' : pendingProfile ? 'Open demo' : 'Try this profile'}
                  </button>
                  {pendingProfile && <button type="button" className="text-sm underline" onClick={() => setPendingProfile(null)}>Use another profile</button>}
                  {profileError && <p role="alert" className="text-sm text-amber-200">{profileError}</p>}
                </form>
              )}
            </div>
          </>
        )}
      </motion.main>
    </div>
  )
}
