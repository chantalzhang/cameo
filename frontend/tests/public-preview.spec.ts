import { expect, test } from '@playwright/test'

for (const platform of ['instagram', 'tiktok'] as const) {
  test(`${platform} public preview is personalized, persists, and never sends real social actions`, async ({ page }) => {
    const requests: string[] = []
    const profile = { platform, username: 'demo_artist', name: 'Test Artist', bio: 'I make music.',
      profile_url: platform === 'instagram' ? 'https://www.instagram.com/demo_artist/' : 'https://www.tiktok.com/@demo_artist',
      roles: ['musician'], styles: [] }
    await page.route('https://**', route => route.abort())
    await page.route('**/fastapi/**', async route => {
      const request = route.request()
      const url = new URL(request.url())
      requests.push(`${request.method()} ${url.pathname}`)
      if (url.pathname === '/fastapi/me') return route.fulfill({ status: 401, json: { detail: 'Not signed in' } })
      if (url.pathname === '/fastapi/demo/profile') {
        expect(request.postDataJSON()).toEqual({ platform, profile: platform === 'tiktok' ? profile.profile_url : '@demo_artist' })
        return route.fulfill({ json: profile })
      }
      if (url.pathname === '/fastapi/demo/feed') {
        expect(url.searchParams.get('username')).toBe('demo_artist')
        expect(url.searchParams.get('platform')).toBe(platform)
        return route.fulfill({ json: [{
          id: 'fixture', platform: 'instagram', url: 'https://www.instagram.com/reel/fixture/',
          caption: 'A public creator', inline_playable: false,
          creator: { username: 'public_creator', name: 'Public Creator', member_id: null },
        }] })
      }
      return route.fulfill({ status: 500, json: { detail: 'Unexpected live endpoint' } })
    })
    await page.goto('/login')
    await page.getByRole('button', { name: 'Paste a public profile to test' }).click()
    await page.getByLabel('Platform (for usernames)').selectOption(platform)
    await page.getByLabel('Public profile link or username').fill(platform === 'tiktok' ? profile.profile_url : '@demo_artist')
    await page.getByRole('button', { name: 'Try this profile' }).click()
    await expect(page).toHaveURL(/\/feed$/)
    await expect(page.getByText('Previewing @demo_artist')).toBeVisible()
    await expect(page.getByText('Matches are fake for testing purposes.')).toBeVisible()
    await page.getByRole('button', { name: 'Skip' }).click()
    await page.getByRole('button', { name: 'Cameo like for @public_creator' }).click()
    await expect(page.getByText(/Preview only — no like was sent/)).toBeVisible()
    await page.getByRole('link', { name: 'Settings', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Test Artist' })).toBeVisible()
    await expect(page.getByText('I make music.', { exact: true })).toBeVisible()
    requests.length = 0
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Test Artist' })).toBeVisible()
    await page.getByRole('link', { name: 'Matches', exact: true }).click()
    await page.getByRole('link', { name: 'Open messages with @jules.k', exact: true }).click()
    await page.getByPlaceholder('Message @jules.k…').fill('This is only a demo message.')
    await page.getByRole('button', { name: 'Send message' }).click()
    await expect(page.getByText('This is only a demo message.', { exact: true })).toBeVisible()
    expect(requests.every(request => request.startsWith('GET /fastapi/demo/'))).toBe(true)
    await page.getByRole('link', { name: 'Exit preview' }).click()
    await expect(page).toHaveURL(/\/login$/)
  })
}

test('public metadata without tags asks for a local demo role', async ({ page }) => {
  await page.route('**/fastapi/me', route => route.fulfill({ status: 401, json: {} }))
  await page.route('**/fastapi/demo/profile', route => route.fulfill({ json: {
    platform: 'tiktok', username: 'artist', name: 'Public Artist', bio: '',
    profile_url: 'https://www.tiktok.com/@artist', roles: [], styles: [],
  } }))
  await page.route('**/fastapi/catalog', route => route.fulfill({ json: {
    roles: [{ slug: 'dancer', label: 'Dancer' }], styles: [],
  } }))
  await page.route('**/fastapi/demo/feed**', route => {
    expect(new URL(route.request().url()).searchParams.getAll('roles')).toEqual(['dancer'])
    return route.fulfill({ json: [] })
  })
  await page.goto('/login')
  await page.getByRole('button', { name: 'Paste a public profile to test' }).click()
  await page.getByLabel('Public profile link or username').fill('https://www.tiktok.com/@artist')
  await page.getByRole('button', { name: 'Try this profile' }).click()
  await page.getByRole('combobox', { name: /choose a creative role/ }).selectOption('dancer')
  await page.getByRole('button', { name: 'Open demo' }).click()
  await expect(page).toHaveURL(/feed$/)
  await expect(page.getByText('Previewing @artist')).toBeVisible()
})

test('an unavailable public profile shows an error without starting a session', async ({ page }) => {
  await page.route('**/fastapi/me', route => route.fulfill({ status: 401, json: {} }))
  await page.route('**/fastapi/demo/profile', route => route.fulfill({ status: 404, json: { detail: 'Private accounts cannot be previewed.' } }))
  await page.goto('/login')
  await page.getByRole('button', { name: 'Paste a public profile to test' }).click()
  await page.getByLabel('Public profile link or username').fill('@private_account')
  await page.getByRole('button', { name: 'Try this profile' }).click()
  await expect(page.getByRole('alert')).toHaveText('Private accounts cannot be previewed.')
  await expect(page).toHaveURL(/\/login$/)
})
