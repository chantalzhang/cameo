import { PlatformIcon } from '../components/PlatformIcon'
import type { Platform } from '../data/types'
import { useCameoStore } from '../state/useCameoStore'
import LiveSettings from './LiveSettings'
import './cameos.css'
import './settings.css'

const platforms: { id: Platform; name: string }[] = [
  { id: 'tiktok', name: 'TikTok' },
  { id: 'instagram', name: 'Instagram' },
]

export default function Settings() {
  const live = useCameoStore(state => state.session?.kind === 'live')
  const connectedPlatforms = useCameoStore((state) => state.connectedPlatforms)
  const setPlatformConnected = useCameoStore((state) => state.setPlatformConnected)

  if (live) return <LiveSettings />

  return (
    <div className="cameos-screen">
      <header className="cameos-brand"><span className="cameos-display">cameo.</span></header>
      <main className="cameos-main">
        <h1>Settings</h1>
        <section aria-labelledby="platform-settings-title">
          <h2 id="platform-settings-title" className="settings-section-title">Connected platforms</h2>
          {platforms.map(({ id, name }) => {
            const connected = connectedPlatforms.includes(id)
            return (
              <label className="settings-platform" key={id}>
                <PlatformIcon platform={id} size={20} />
                <span>{name}</span>
                <input
                  type="checkbox"
                  role="switch"
                  checked={connected}
                  aria-label={name}
                  onChange={(event) => setPlatformConnected(id, event.target.checked)}
                />
              </label>
            )
          })}
        </section>
      </main>
    </div>
  )
}
