import { ArrowRight, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState, type FocusEvent, type FormEvent, type PointerEvent } from 'react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useLocation, useNavigate } from 'react-router-dom'
import { PlatformIcon } from '../components/PlatformIcon'
import { feedVideos } from '../data/mock'
import type { Platform, PublicProfilePreview } from '../data/types'
import { useCameoStore } from '../state/useCameoStore'
import { loadPublicProfile } from '../services/publicProfileApi'
import { memberApi, type CatalogItem } from '../services/memberApi'

type AuthPanel = 'none' | 'signup' | 'login' | 'reset' | 'update_password' | 'preview'

export default function Login({ demoSignIn = false }: { demoSignIn?: boolean }) {
  const connect = useCameoStore(state => state.connectPlatform)
  const location = useLocation()
  const navigate = useNavigate()
  const entering = useRef(false)
  const authInFlight = useRef(false)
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
  const [lookupPhase, setLookupPhase] = useState<'profile' | 'roles'>('profile')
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
    setLookupPhase('profile')
    setLoadingProfile(true)
    setProfileError('')
    try {
      const snapshot = await loadPublicProfile(profile, platform)
      if (!snapshot.roles.length) {
        setLookupPhase('roles')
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
    navigate(destination, { replace: true, viewTransition: true })
  }

  const cinemaEase = [0.22, 1, 0.36, 1] as const
  const authSheetOpen = panel === 'signup' || panel === 'login' || panel === 'reset' || panel === 'update_password'
  const previewOpen = panel === 'preview'
  const sheetRef = useRef<HTMLDialogElement>(null)
  const usernameOnly = profile.trim() && !/^(?:https?:\/\/|(?:www\.)?(?:instagram|tiktok)\.com\/)/i.test(profile.trim())

  useEffect(() => {
    const sheet = sheetRef.current
    if (!sheet) return
    if (authSheetOpen && !sheet.open) sheet.showModal()
    if (!authSheetOpen && sheet.open) sheet.close()
  }, [authSheetOpen])

  function markPointerFocus(event: PointerEvent) {
    const target = event.target
    if (target instanceof HTMLInputElement && target.type !== 'radio') target.dataset.pointerFocus = ''
  }

  function clearPointerFocus(event: FocusEvent) {
    if (event.target instanceof HTMLElement) delete event.target.dataset.pointerFocus
  }

  return (
    <div className={`loft relative isolate flex size-full flex-col justify-between [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${previewOpen ? 'overflow-y-auto' : 'overflow-hidden'}`}>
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
        initial={reduceMotion ? false : { opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.55, delay: 0.38, ease: cinemaEase }}
      >
        {demoSignIn ? (
          <>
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

            <div className="guest-entry">
              <button
                type="button"
                className="guest-entry-button"
                aria-expanded={previewOpen}
                aria-controls="guest-preview-fields"
                disabled={authPending || loadingProfile}
                onClick={() => openPanel('preview')}
              >
                <span>
                  Preview a creator’s feed
                  <small>No account needed</small>
                </span>
                <ChevronDown size={16} aria-hidden="true" />
              </button>
              <AnimatePresence initial={false}>
                {previewOpen && (
                  <motion.div
                    id="guest-preview-fields"
                    className="overflow-hidden"
                    initial={reduceMotion ? false : { height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={reduceMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                    transition={{ duration: reduceMotion ? 0 : 0.26, ease: cinemaEase }}
                  >
                    <form className="guest-form" onSubmit={previewProfile} onPointerDown={markPointerFocus} onBlur={clearPointerFocus}>
                      <label className="guest-field">
                        <span className="sr-only">Public profile link or username</span>
                        <input
                          required
                          maxLength={256}
                          autoCapitalize="none"
                          autoCorrect="off"
                          spellCheck={false}
                          placeholder="Profile link or @username"
                          value={profile}
                          onChange={event => setProfile(event.target.value)}
                          disabled={loadingProfile || Boolean(pendingProfile)}
                        />
                      </label>
                      {usernameOnly && !pendingProfile && (
                        <fieldset className="guest-platforms" disabled={loadingProfile}>
                          <legend className="sr-only">Platform for username</legend>
                          {(['instagram', 'tiktok'] as const).map(item => (
                            <label key={item}>
                              <input type="radio" name="guest-platform" value={item} checked={platform === item} onChange={() => setPlatform(item)} />
                              <PlatformIcon platform={item} />
                              {item === 'instagram' ? 'Instagram' : 'TikTok'}
                            </label>
                          ))}
                        </fieldset>
                      )}
                      {pendingProfile && (
                        <label className="guest-field">
                          Choose a creative role for {pendingProfile.name}
                          <select required value={demoRole} onChange={event => setDemoRole(event.target.value)}>
                            <option value="">Choose a role</option>
                            {roleChoices.map(role => <option key={role.slug} value={role.slug}>{role.label}</option>)}
                          </select>
                        </label>
                      )}
                      {loadingProfile ? (
                        <div className="preview-loading" role="status">
                          <div className="preview-loading-track" aria-hidden="true" />
                          <span>{lookupPhase === 'roles' ? 'Loading creative roles…' : 'Finding the public profile…'}</span>
                          <small>{lookupPhase === 'roles' ? 'Choose a role next to personalize the preview.' : 'Checking the profile link or username you entered.'}</small>
                        </div>
                      ) : (
                        <button className="guest-submit">
                          View feed <ArrowRight size={16} aria-hidden="true" />
                        </button>
                      )}
                      {pendingProfile && <button type="button" className="underline" onClick={() => setPendingProfile(null)}>Use another profile</button>}
                      {profileError && <p role="alert" className="text-sm text-amber-200">{profileError}</p>}
                    </form>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </>
        )}
      </motion.main>
      <dialog
        ref={sheetRef}
        className="auth-sheet"
        aria-labelledby="auth-sheet-title"
        onCancel={event => { event.preventDefault(); if (!authPending) setPanel('none') }}
        onClick={event => { if (event.target === event.currentTarget && !authPending) setPanel('none') }}
      >
        {authSheetOpen && (
          <form className="guest-form auth-sheet-form" onSubmit={submitEmailAuth} onPointerDown={markPointerFocus} onBlur={clearPointerFocus}>
            <div className="auth-sheet-header flex items-center justify-between gap-3">
              <h2 id="auth-sheet-title" className="text-sm font-medium">
                {panel === 'signup' ? 'Create an account' : panel === 'login' ? 'Sign in with email' : panel === 'update_password' ? 'Set a new password' : 'Reset your password'}
              </h2>
              <button type="button" className="text-xs text-white/60 underline disabled:opacity-40" disabled={authPending} onClick={() => setPanel('none')}>Close</button>
            </div>
            {panel !== 'update_password' && (
              <label className="guest-field">
                Email
                <input required type="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={event => setEmail(event.target.value)} disabled={authPending} />
              </label>
            )}
            {panel !== 'reset' && (
              <label className="guest-field">
                {panel === 'update_password' ? 'New password' : 'Password'}
                <input
                  required
                  minLength={panel === 'signup' || panel === 'update_password' ? 8 : 1}
                  type="password"
                  autoComplete={panel === 'login' ? 'current-password' : 'new-password'}
                  placeholder={panel === 'login' ? 'Your password' : 'At least 8 characters'}
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  disabled={authPending}
                />
              </label>
            )}
            {panel === 'signup' && (
              <>
                <fieldset className="guest-platforms" disabled={authPending}>
                  <legend className="sr-only">Social platform</legend>
                  {(['instagram', 'tiktok'] as const).map(item => (
                    <label key={item}>
                      <input type="radio" name="signup-platform" value={item} checked={handlePlatform === item} onChange={() => setHandlePlatform(item)} />
                      <PlatformIcon platform={item} />
                      {item === 'instagram' ? 'Instagram' : 'TikTok'}
                    </label>
                  ))}
                </fieldset>
                <label className="guest-field">
                  Your public {handlePlatform === 'instagram' ? 'Instagram' : 'TikTok'} username or link
                  <input
                    required
                    maxLength={256}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder={handlePlatform === 'instagram' ? '@username or instagram.com/username' : '@username or tiktok.com/@username'}
                    value={handleInput}
                    onChange={event => setHandleInput(event.target.value)}
                    disabled={authPending}
                  />
                </label>
              </>
            )}
            <button type="submit" className="guest-submit" disabled={authPending}>
              {authPending
                ? (panel === 'signup' ? 'Setting up your profile…' : panel === 'login' ? 'Signing in…' : panel === 'update_password' ? 'Updating password…' : 'Sending reset link…')
                : (panel === 'signup' ? 'Create account' : panel === 'login' ? 'Sign in' : panel === 'update_password' ? 'Update password' : 'Send reset link')}
              {!authPending && <ArrowRight size={16} aria-hidden="true" />}
            </button>
            {panel === 'login' && (
              <button type="button" className="mx-auto text-xs text-white/60 underline underline-offset-4 disabled:opacity-40" disabled={authPending} onClick={() => setPanel('reset')}>
                Forgot password?
              </button>
            )}
            {(panel === 'reset' || panel === 'update_password') && (
              <button type="button" className="mx-auto text-xs text-white/60 underline underline-offset-4 disabled:opacity-40" disabled={authPending} onClick={() => setPanel('login')}>
                Back to sign in
              </button>
            )}
            {authNotice && <p role="status" className="text-xs text-emerald-200">{authNotice}</p>}
            {authError && <p role="alert" className="text-xs text-amber-200">{authError}</p>}
          </form>
        )}
      </dialog>
    </div>
  )
}
