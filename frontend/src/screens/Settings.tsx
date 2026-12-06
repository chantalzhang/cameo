import { PlatformIcon } from '../components/PlatformIcon'
import type { Platform } from '../data/types'
import { selectPublicPreview, useCameoStore } from '../state/useCameoStore'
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

  const preview = useCameoStore(selectPublicPreview)
  if (live) return <LiveSettings />
  if (preview) return (
    <div className="cameos-screen">
      <header className="cameos-brand"><span className="cameos-display">cameo.</span></header>
      <main className="cameos-main">
        <h1>{preview.name}</h1>
        <p>@{preview.username} · {preview.platform} · unverified preview</p>
        <p className="mt-4 whitespace-pre-wrap">{preview.bio}</p>
        <h2 className="settings-section-title">Demo profile</h2>
        <p>{[...preview.roles, ...preview.styles].map(tag => tag.replaceAll('_', ' ')).join(' · ') || 'No creative tags inferred. Showing a general feed.'}</p>
        <p className="mt-4 text-sm">This public snapshot is not connected to a real CAMEO account. Matches, messages and trailers are local demo examples.</p>
        <a className="mt-4 inline-block underline" href={preview.profile_url} target="_blank" rel="noreferrer">View public profile</a>
      </main>
    </div>
  )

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
