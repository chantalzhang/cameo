import AnimationTestMenu, { animationTestBuild } from './components/AnimationTestMenu'
import { hasAnyMatchBadge, subscribeMatchReadState } from './state/matchReadState'
import { Settings as SettingsIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FeedTabIcon, MatchesTabIcon } from './components/TabIcons'
import { MotionConfig } from 'motion/react'
import { createBrowserRouter, createRoutesFromElements, Navigate, NavLink, Outlet, redirect, Route, RouterProvider, useLocation, useViewTransitionState } from 'react-router-dom'
import Cameos from './screens/Cameos'
import Conversation from './screens/Conversation'
import Feed from './screens/Feed'
import Login from './screens/Login'
import Settings from './screens/Settings'
import Trailer from './screens/Trailer'
import { memberApi } from './services/memberApi'
import { selectNextDemoUpdateAt, selectPublicPreview, useCameoStore } from './state/useCameoStore'

function SessionGate() {
  const session = useCameoStore(state => state.session)
  const location = useLocation()
  if (!session) {
    return <Navigate to="/login" state={{ next: location.pathname }} replace />
  }
  return <Outlet />
}

function Tabs({ publicFeed = false }: { publicFeed?: boolean }) {
  const location = useLocation()
  const isFeed = publicFeed || location.pathname === '/feed'
  const liveMatches = useCameoStore((state) => state.liveMatches)
  const selfMemberId = useCameoStore((state) => (state.session?.kind === 'live' ? state.session.memberId : undefined))
  const [, setBadgeTick] = useState(0)
  useEffect(() => subscribeMatchReadState(() => setBadgeTick((t) => t + 1)), [])
  const hasUnread = !publicFeed && Boolean(selfMemberId) && hasAnyMatchBadge(liveMatches, selfMemberId)

  return (
    <div className="absolute inset-0">
      <div className={isFeed ? 'absolute inset-0' : 'absolute inset-x-0 top-0 bottom-[var(--cameo-nav-height)]'}>
        <Outlet />
      </div>
      <nav aria-label="Primary" className="cameo-nav absolute inset-x-0 bottom-0 z-20 grid grid-cols-3">
        <NavLink
          to={publicFeed ? '/discover' : '/feed'}
          className="cameo-nav__tab active:opacity-70"
          end
          onClick={() => {
            if (isFeed) window.dispatchEvent(new CustomEvent('cameo:refresh-feed'))
          }}
        >
          <span className="cameo-nav__icon"><FeedTabIcon /></span>
          <span className="sr-only">Feed</span>
        </NavLink>
        <NavLink to={publicFeed ? '/login' : '/cameos'} className="cameo-nav__tab active:opacity-70" end>
          <span className="cameo-nav__icon relative"><MatchesTabIcon />{hasUnread && <span className="absolute -top-0.5 -right-1 h-2 w-2 rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.85)]" aria-label="New activity" />}</span>
          <span className="sr-only">Matches</span>
        </NavLink>
        <NavLink to={publicFeed ? '/login' : '/settings'} className="cameo-nav__tab active:opacity-70" end>
          <span className="cameo-nav__icon"><SettingsIcon className="tab-settings-icon" size={20} strokeWidth={1.7} aria-hidden="true" /></span>
          <span className="sr-only">Settings</span>
        </NavLink>
      </nav>
    </div>
  )
}

function AppRoutes() {
  const live = useCameoStore(state => state.session?.kind === 'live')
  const preview = useCameoStore(selectPublicPreview)
  const reconcile = useCameoStore(state => state.reconcileDemo)
  const nextUpdate = useCameoStore(selectNextDemoUpdateAt)
  const shell = useRef<HTMLDivElement>(null)
  const loginTransition = useViewTransitionState('/login')
  const previewLoginTransition = useViewTransitionState('/login-preview')
  const signingIn = loginTransition || (animationTestBuild && previewLoginTransition)
  const location = useLocation()
  const isConversation = /^\/cameos\/[^/]+\/messages\/?$/.test(location.pathname)

  useEffect(() => {
    const viewport = window.visualViewport
    const element = shell.current
    if (!isConversation || !viewport || !element) return

    const resizeForKeyboard = () => {
      const isEditing = document.activeElement instanceof HTMLInputElement
      const shrank = window.innerHeight - viewport.height > 100
      if (isEditing && shrank && viewport.scale === 1) {
        element.style.setProperty('--conversation-height', `${viewport.height}px`)
      } else {
        element.style.removeProperty('--conversation-height')
      }
    }

    viewport.addEventListener('resize', resizeForKeyboard)
    resizeForKeyboard()
    return () => {
      viewport.removeEventListener('resize', resizeForKeyboard)
      element.style.removeProperty('--conversation-height')
    }
  }, [isConversation])

  useEffect(() => {
    if (!live) reconcile()
  }, [live, reconcile])

  useEffect(() => {
    if (live || nextUpdate === null) return
    const timer = window.setTimeout(reconcile, Math.max(nextUpdate - Date.now(), 0) + 10)
    return () => window.clearTimeout(timer)
  }, [live, nextUpdate, reconcile])

  return (
    <div ref={shell} className={`cameo-shell relative isolate mx-auto w-full overflow-hidden${signingIn ? " cameo-shell--signing-in" : ""}`}>
      {animationTestBuild && <AnimationTestMenu />}
      {preview && (
        <aside className="absolute inset-x-0 top-0 z-50 flex h-14 items-center justify-between gap-2 bg-amber-100 px-4 text-xs text-black">
          <span><strong>Previewing @{preview.username}</strong><br />
            Matches are fake for testing purposes.</span>
          <NavLink to="/login" className="shrink-0 underline" onClick={() => useCameoStore.getState().endPublicPreview()}>Exit preview</NavLink>
        </aside>
      )}
      <div className="absolute inset-x-0 bottom-0" style={{ top: preview ? 56 : 0 }}>
        <Outlet />
      </div>
    </div>
  )
}

const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
const reloadedDemo = navigation?.type === 'reload'
  && useCameoStore.getState().session?.kind !== 'live'
  && !selectPublicPreview(useCameoStore.getState())
  && Boolean(useCameoStore.getState().session)

if (reloadedDemo) {
  useCameoStore.setState({ session: null })
}

const sessionReady = animationTestBuild || selectPublicPreview(useCameoStore.getState()) ? Promise.resolve(true) : memberApi.currentMember(AbortSignal.timeout(5000))
  .then((member) => {
    if (member?.id) useCameoStore.getState().setLiveSession(member.id)
    else if (useCameoStore.getState().session?.kind === 'live') useCameoStore.getState().clearLiveSession()
  })
  .then(() => true, () => false)

async function checkSession() {
  if (!await sessionReady) throw new Error('Could not check your connection.')
}

function LaunchScreen({ failed = false }: { failed?: boolean }) {
  return (
    <main className="cameo-shell mx-auto grid place-content-center gap-4 text-center">
      <span className="cameo-wordmark">cameo.</span>
      {failed && <>
        <p role="alert">Could not connect to CAMEO.</p>
        <button type="button" className="underline" onClick={() => window.location.reload()}>Try again</button>
      </>}
    </main>
  )
}

async function loginDestination() {
  await checkSession()
  return useCameoStore.getState().session ? redirect('/feed') : null
}

async function requireSession() {
  await checkSession()
  if (reloadedDemo && !useCameoStore.getState().session) {
    return redirect('/login')
  }
  return null
}

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<AppRoutes />} hydrateFallbackElement={<LaunchScreen />} errorElement={<LaunchScreen failed />}>
    <Route index loader={async () => animationTestBuild ? redirect('/login-preview') : (await loginDestination()) ?? redirect('/login')} />
    <Route path="footer-preview" loader={() => redirect("/")} />
    <Route path="login-preview" element={<Login demoSignIn />} />
    <Route path="login" loader={loginDestination} element={<Login />} />
    <Route element={<Tabs publicFeed />}>
      <Route path="discover" loader={async () => { await sessionReady; return null }} element={<Feed publicFeed />} />
    </Route>
    <Route loader={requireSession} element={<SessionGate />}>
      <Route element={<Tabs />}>
        <Route path="feed" element={<Feed />} />
        <Route path="cameos" element={<Cameos />} />
        <Route path="settings" element={<Settings />} />
      </Route>
      <Route path="cameos/:cameoId/messages" element={<Conversation />} />
      <Route path="cameos/:cameoId/trailer" element={<Trailer />} />
    </Route>
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route>,
))

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <RouterProvider router={router} />
    </MotionConfig>
  )
}
