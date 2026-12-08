import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { completeHint, demoTutorialScope, resetHint } from '../state/tutorialProgress'
import { useCameoStore } from '../state/useCameoStore'

export const animationTestBuild = import.meta.env.VITE_CAMEO_ANIMATION_TEST === 'true'

export default function AnimationTestMenu() {
  const [open, setOpen] = useState(false)
  const navigate = useNavigate()
  const { pathname } = useLocation()

  function visit(path: string, options: { tutorial?: boolean; match?: boolean; reset?: boolean; likeTutorial?: boolean } = {}) {
    const store = useCameoStore.getState()
    if (options.reset) {
      useCameoStore.setState({ session: null, cameos: [], likedCreatorIds: [], muted: true, connectedPlatforms: [] })
    }
    if (options.tutorial || options.likeTutorial || path === '/login-preview') resetHint(demoTutorialScope, 'feed')
    else completeHint(demoTutorialScope, 'feed')
    if (path === '/cameos') resetHint(demoTutorialScope, 'remix')
    if (path.endsWith('/trailer')) resetHint(demoTutorialScope, 'trailer-swipe')
    if (path !== '/login-preview' && !useCameoStore.getState().session) store.connectPlatform('tiktok')
    setOpen(false)
    void navigate(path, { viewTransition: pathname !== path, state: { animationTest: options } })
  }

  return (
    <div className="absolute right-3 top-[calc(env(safe-area-inset-top)+8px)] z-50 text-xs text-white">
      <button type="button" className="ml-auto block rounded-full border border-white/40 bg-black px-3 py-2"
        aria-expanded={open} aria-controls="animation-test-options" onClick={() => setOpen(value => !value)}>
        {open ? 'Close test menu' : 'Test menu'}
      </button>
      {open && (
        <nav id="animation-test-options" aria-label="Animation tests"
          className="mt-2 grid max-h-[70dvh] w-52 gap-1 overflow-auto rounded-xl border border-white/20 bg-zinc-950 p-2 shadow-xl">
          {([
            ['Login → Feed transition', '/login-preview', { reset: true }],
            ['Replay tutorial', '/feed', { tutorial: true, reset: true }],
            ['Like tutorial · Double-tap', '/feed', { likeTutorial: true, reset: true }],
            ['Feed & tab icons', '/feed', {}],
            ['Heart & match reveal', '/feed', { match: true, reset: true }],
            ['Matches & unwatched rings', '/cameos', { reset: true }],
            ['Conversation transition', '/cameos/jules/messages', {}],
            ['Trailer & swipe to close', '/cameos/jules/trailer', { reset: true }],
            ['Settings & switches', '/settings', {}],
          ] as const).map(([label, path, options]) => (
            <button key={label} type="button" className="rounded px-2 py-2.5 text-left hover:bg-white/10"
              onClick={() => visit(path, options)}>{label}</button>
          ))}
          <p className="px-2 py-1 text-white/65">For match reveal, tap Alex’s heart. For the login transition, tap Link TikTok.</p>
        </nav>
      )}
    </div>
  )
}
