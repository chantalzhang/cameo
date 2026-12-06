import { Settings as SettingsIcon } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { footerOptions, footerPreviewSearch } from './components/footerPreview'
import { FeedTabIcon, MatchesTabIcon } from './components/TabIcons'
import { MotionConfig } from 'motion/react'
import { createBrowserRouter, createRoutesFromElements, Navigate, NavLink, Outlet, redirect, Route, RouterProvider, useLocation, useViewTransitionState } from 'react-router-dom'
import Cameos from './screens/Cameos'
import Conversation from './screens/Conversation'
import Feed from './screens/Feed'
import Login from './screens/Login'
import Settings from './screens/Settings'
import Trailer from './screens/Trailer'
import { selectNextDemoUpdateAt, useCameoStore } from './state/useCameoStore'

function SessionGate() {
  const session = useCameoStore(state => state.session)
  const location = useLocation()
  if (!session) {
    return <Navigate to={`/login${footerPreviewSearch}`} state={{ next: location.pathname }} replace />
  }
  return <Outlet />
}

let lastPreviewFooter = 'inline'

function Tabs() {
  const location = useLocation()
  const isFeed = location.pathname === '/feed'
  const [footer, setFooter] = useState(lastPreviewFooter)

  return (
    <div className="absolute inset-0" data-footer={footerPreviewSearch ? footer : 'inline'}>
      {footerPreviewSearch && (
        <label className="footer-style-picker">
          <span>Footer style</span>
          <select
            value={footer}
            onChange={(event) => {
              lastPreviewFooter = event.target.value
              setFooter(lastPreviewFooter)
            }}
          >
            {footerOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      )}
      <div className={isFeed ? 'absolute inset-0' : 'absolute inset-x-0 top-0 bottom-[var(--cameo-nav-height)]'}>
        <Outlet />
      </div>
      <nav aria-label="Primary" className="cameo-nav absolute inset-x-0 bottom-0 z-20 grid grid-cols-3">
        <NavLink viewTransition to={`/feed${footerPreviewSearch}`} className="cameo-nav__tab" end>
          <span className="cameo-nav__icon" key={footer}><FeedTabIcon /></span>
          <span className="cameo-nav__label">Feed</span>
        </NavLink>
        <NavLink viewTransition to={`/cameos${footerPreviewSearch}`} className="cameo-nav__tab" end>
          <span className="cameo-nav__icon" key={footer}><MatchesTabIcon /></span>
          <span className="cameo-nav__label">Matches</span>
        </NavLink>
        <NavLink viewTransition to={`/settings${footerPreviewSearch}`} className="cameo-nav__tab" end>
          <span className="cameo-nav__icon" key={footer}><SettingsIcon className="tab-settings-icon" size={20} strokeWidth={1.7} aria-hidden="true" /></span>
          <span className="cameo-nav__label">Settings</span>
        </NavLink>
      </nav>
    </div>
  )
}

function AppRoutes() {
  const reconcile = useCameoStore(state => state.reconcileDemo)
  const nextUpdate = useCameoStore(selectNextDemoUpdateAt)
  const shell = useRef<HTMLDivElement>(null)
  const signingIn = useViewTransitionState('/login')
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
    reconcile()
  }, [reconcile])

  useEffect(() => {
    if (nextUpdate === null) return
    const timer = window.setTimeout(reconcile, Math.max(nextUpdate - Date.now(), 0) + 10)
    return () => window.clearTimeout(timer)
  }, [nextUpdate, reconcile])

  return (
    <div ref={shell} className={`cameo-shell relative isolate mx-auto w-full overflow-hidden${signingIn ? " cameo-shell--signing-in" : ""}`}>
      <Outlet />
    </div>
  )
}

const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined
if (navigation?.type === 'reload') {
  useCameoStore.setState({ session: null })
  if (!/^\/login-preview\/?$/.test(window.location.pathname)) {
    window.history.replaceState(window.history.state, '', `/${footerPreviewSearch}`)
  }
}

const router = createBrowserRouter(createRoutesFromElements(
  <Route element={<AppRoutes />}>
    <Route index loader={() => redirect(`${useCameoStore.getState().session ? '/feed' : '/login'}${footerPreviewSearch}`)} />
    <Route path="footer-preview" loader={() => redirect("/?footer=preview")} />
    <Route path="login-preview" element={<Login compareButtons />} />
    <Route path="login" loader={() => useCameoStore.getState().session ? redirect(`/feed${footerPreviewSearch}`) : null} element={<Login />} />
    <Route element={<SessionGate />}>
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
