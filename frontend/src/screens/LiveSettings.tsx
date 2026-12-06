import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { PlatformIcon } from '../components/PlatformIcon'
import { memberApi, type MemberCatalog, type MemberProfile, type ProfileUpdate } from '../services/memberApi'
import { useCameoStore } from '../state/useCameoStore'

function createDraft(profile: MemberProfile): ProfileUpdate {
  return {
    name: profile.name ?? profile.username,
    bio: profile.bio ?? '',
    roles: profile.roles,
    styles: profile.styles,
  }
}

export default function LiveSettings() {
  const navigate = useNavigate()
  const clearLiveSession = useCameoStore(state => state.clearLiveSession)
  const [profile, setProfile] = useState<MemberProfile | null>(null)
  const [catalog, setCatalog] = useState<MemberCatalog | null>(null)
  const [draft, setDraft] = useState<ProfileUpdate | null>(null)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([memberApi.profile(controller.signal), memberApi.catalog(controller.signal)])
      .then(([saved, options]) => {
        if (controller.signal.aborted) return
        setProfile(saved)
        setDraft(createDraft(saved))
        setCatalog(options)
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice('Could not load your profile.')
      })
    return () => controller.abort()
  }, [])

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!draft || pending) return
    setPending(true)
    setNotice('')
    try {
      const saved = await memberApi.updateProfile(draft)
      setProfile(saved)
      setDraft(createDraft(saved))
      setNotice('Profile saved.')
    } catch {
      setNotice('Could not save your profile. Try again.')
    } finally {
      setPending(false)
    }
  }

  async function signOut() {
    setPending(true)
    setNotice('')
    try {
      await memberApi.logout()
      clearLiveSession()
      await navigate('/login', { replace: true })
    } catch {
      setNotice('Could not sign out. Try again.')
      setPending(false)
    }
  }

  function toggle(field: 'roles' | 'styles', slug: string) {
    setDraft(current => {
      if (!current) return current
      const list = current[field]
      return {
        ...current,
        [field]: list.includes(slug) ? list.filter(item => item !== slug) : [...list, slug].slice(0, 20),
      }
    })
  }

  return (
    <div className="cameos-screen">
      <header className="cameos-brand"><span className="cameos-display">cameo.</span></header>
      <main className="cameos-main">
        <h1>Settings</h1>
        <section aria-labelledby="platform-settings-title">
          <h2 id="platform-settings-title" className="settings-section-title">Connected platforms</h2>
          <div className="settings-platform">
            <PlatformIcon platform="instagram" size={20} />
            <span>{profile ? `@${profile.username}` : 'Instagram'}</span>
            <button type="button" className="underline underline-offset-4" disabled={pending} onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </section>
        {draft && catalog && (
          <form className="grid gap-4 py-6" onSubmit={(event) => void save(event)}>
            <h2 className="settings-section-title">Creative profile</h2>
            <label className="grid gap-1">
              Name
              <input className="rounded border border-white/20 px-3 py-2" required maxLength={200} value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })} />
            </label>
            <label className="grid gap-1">
              Bio
              <textarea className="rounded border border-white/20 px-3 py-2" maxLength={2000} value={draft.bio}
                onChange={(event) => setDraft({ ...draft, bio: event.currentTarget.value })} />
            </label>
            {([
              ['roles', 'Creative roles'],
              ['styles', 'Styles'],
            ] as const).map(([field, label]) => (
              <fieldset key={field} className="grid gap-2">
                <legend className="settings-section-title">{label}</legend>
                <div className="flex flex-wrap gap-2">
                  {catalog[field].map(({ slug, label }) => (
                    <label key={slug} className="flex items-center gap-1.5 rounded border border-white/20 px-2 py-1 text-sm">
                      <input type="checkbox" checked={draft[field].includes(slug)} onChange={() => toggle(field, slug)} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <button type="submit" className="justify-self-start rounded border border-white/30 px-3 py-2" disabled={pending}>
              Save profile
            </button>
          </form>
        )}
        {notice && <p role="status">{notice}</p>}
      </main>
    </div>
  )
}
