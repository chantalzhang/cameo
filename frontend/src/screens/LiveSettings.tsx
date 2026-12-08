import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { PlatformIcon } from '../components/PlatformIcon'
import './feed.css'
import type { Platform } from '../data/types'
import { memberApi, type MemberCatalog, type MemberProfile, type ProfileUpdate } from '../services/memberApi'
import { useCameoStore } from '../state/useCameoStore'

function createDraft(profile: MemberProfile): ProfileUpdate {
  return {
    name: profile.name ?? profile.username,
    bio: profile.bio ?? '',
    primary_role_slug: profile.primary_role_slug ?? null,
    roles: profile.roles,
    styles: profile.styles,
  }
}

let cachedProfile: MemberProfile | null = null
let cachedCatalog: MemberCatalog | null = null

export default function LiveSettings() {
  const navigate = useNavigate()
  const clearLiveSession = useCameoStore(state => state.clearLiveSession)
  const [profile, setProfile] = useState<MemberProfile | null>(() => cachedProfile)
  const [catalog, setCatalog] = useState<MemberCatalog | null>(() => cachedCatalog)
  const [draft, setDraft] = useState<ProfileUpdate | null>(() => (cachedProfile ? createDraft(cachedProfile) : null))
  const [editingNiches, setEditingNiches] = useState(false)
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void memberApi.profile(controller.signal)
      .then((saved) => {
        if (controller.signal.aborted) return
        cachedProfile = saved
        setProfile(saved)
        setDraft(createDraft(saved))
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice('Could not load your profile.')
      })
    void memberApi.catalog(controller.signal)
      .then((options) => {
        if (!controller.signal.aborted) cachedCatalog = options
        setCatalog(options)
      })
      .catch(() => {
        if (!controller.signal.aborted) setNotice('Could not load the niche catalog.')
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
      cachedProfile = saved
      setProfile(saved)
      setDraft(createDraft(saved))
      setEditingNiches(false)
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
      cachedProfile = null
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
      const next = list.includes(slug) ? list.filter(item => item !== slug) : [...list, slug].slice(0, 20)
      const primary = field === 'roles' && current.primary_role_slug && !next.includes(current.primary_role_slug)
        ? null
        : current.primary_role_slug
      return { ...current, [field]: next, primary_role_slug: primary }
    })
  }

  const connected: Platform[] = profile?.connected_platforms ?? []

  const allNicheOptions = catalog
    ? [
        ...catalog.roles.map((item) => ({ ...item, field: 'roles' as const })),
        ...catalog.styles.map((item) => ({ ...item, field: 'styles' as const })),
      ]
    : []

  const selectedNiches = draft
    ? allNicheOptions.filter((opt) => draft[opt.field].includes(opt.slug))
    : []

  return (
    <div className="cameos-screen">
      <header className="cameos-brand"><span className="cameos-display">cameo.</span></header>
      <main className="cameos-main">
        <h1>Settings</h1>
        <section aria-labelledby="platform-settings-title">
          <h2 id="platform-settings-title" className="settings-section-title">Connected platforms</h2>
          {!profile && !notice ? (
            <div className="flex items-center gap-3 py-2 animate-pulse" role="status" aria-label="Loading account">
              <span className="h-5 w-5 rounded-full bg-white/15" />
              <span className="h-4 w-28 rounded bg-white/15" />
              <span className="h-4 w-16 rounded bg-white/10" />
            </div>
          ) : (
          <div className="grid gap-3">
            <div className="settings-platform">
              <span className="inline-flex items-center gap-1.5">
                {connected.map((platform) => (
                  <PlatformIcon key={platform} platform={platform} size={20} />
                ))}
              </span>
              <span>{profile ? `@${profile.username}` : 'Account'}</span>
              <button type="button" className="underline underline-offset-4" disabled={pending} onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
            {profile && !connected.includes('instagram') && (
              <div className="settings-platform">
                <PlatformIcon platform="instagram" size={20} />
                <a href="/fastapi/auth/instagram/start" className="underline underline-offset-4">
                  Connect Instagram
                </a>
              </div>
            )}
            {profile && !connected.includes('tiktok') && (
              <div className="settings-platform">
                <PlatformIcon platform="tiktok" size={20} />
                <a href="/fastapi/auth/tiktok/start" className="underline underline-offset-4">
                  Connect TikTok
                </a>
              </div>
            )}
          </div>
          )}
        </section>
        {!(draft && catalog) && !notice && (
          <section className="grid gap-3 py-6" aria-label="Loading niches" role="status">
            <h2 className="settings-section-title">Your niches</h2>
            <div className="flex flex-wrap gap-2 animate-pulse">
              <span className="h-8 w-28 rounded border border-white/15 bg-white/10" />
              <span className="h-8 w-36 rounded border border-white/15 bg-white/10" />
              <span className="h-8 w-24 rounded border border-white/15 bg-white/10" />
            </div>
          </section>
        )}
        {draft && catalog && (
          <form className="grid gap-4 py-6" onSubmit={(event) => void save(event)}>
            <section className="grid gap-2.5" aria-labelledby="niches-heading">
              <div className="flex items-center justify-between gap-2">
                <h2 id="niches-heading" className="settings-section-title">Your niches</h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="rounded border border-white/25 px-2.5 py-1 text-xs"
                    onClick={() => {
                      if (editingNiches && profile) setDraft(createDraft(profile))
                      setEditingNiches((v) => !v)
                    }}
                  >
                    {editingNiches ? 'Cancel' : 'Edit'}
                  </button>
                </div>
              </div>

              {!editingNiches ? (
                <div className="flex flex-wrap gap-2">
                  {selectedNiches.length === 0 ? (
                    <p className="text-sm text-white/50">
                      No niches selected yet — tap &ldquo;Edit&rdquo;.
                    </p>
                  ) : (
                    selectedNiches.map((opt) => (
                      <span
                        key={`${opt.field}:${opt.slug}`}
                        className="rounded border border-white/25 px-2.5 py-1 text-sm"
                      >
                        {opt.label}{opt.field === 'roles' && opt.slug === draft?.primary_role_slug ? ' · Primary' : ''}
                      </span>
                    ))
                  )}
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {allNicheOptions.map((opt) => {
                    const active = draft[opt.field].includes(opt.slug)
                    return (
                      <button
                        key={`${opt.field}:${opt.slug}`}
                        type="button"
                        onClick={() => toggle(opt.field, opt.slug)}
                        className={`rounded border px-2.5 py-1 text-sm ${
                          active
                            ? 'border-white bg-white text-black'
                            : 'border-white/20 text-white/75'
                        }`}
                      >
                        {opt.label}{opt.field === 'roles' && opt.slug === draft?.primary_role_slug ? ' · Primary' : ''}
                      </button>
                    )
                  })}
                </div>
              )}
            </section>

            {editingNiches && draft && draft.roles.length > 0 && catalog && (
              <label className="grid gap-2 text-sm">
                Primary role
                <select className="rounded border border-white/25 bg-black px-2 py-2 text-base"
                  value={draft.primary_role_slug ?? ''}
                  onChange={event => setDraft({ ...draft, primary_role_slug: event.target.value || null })}>
                  <option value="">Use default ranking</option>
                  {catalog.roles.filter(role => draft.roles.includes(role.slug)).map(role => (
                    <option key={role.slug} value={role.slug}>{role.label}</option>
                  ))}
                </select>
              </label>
            )}
            {editingNiches && (
              <button type="submit" className="justify-self-start rounded border border-white/30 px-3 py-2" disabled={pending}>
                Save niches
              </button>
            )}
          </form>
        )}
        {notice && <p role="status">{notice}</p>}
      </main>
    </div>
  )
}
