import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'

const poster = readFileSync(new URL('../public/media/terminal.jpg', import.meta.url)).toString('base64')

const coder = { slug: 'creative_coder', label: 'Creative coder' }
const musician = { slug: 'musician', label: 'Musician / vocalist' }

for (const scenario of [
  { name: 'complementary niche takes priority over other roles and styles',
    signals: { complementary_roles: [coder, musician], liked_roles: [musician],
      profile_styles: [{ slug: 'minimal', label: 'Minimal' }] }, expected: coder.label },
  { name: 'liked role is used when no complementary role exists',
    signals: { complementary_roles: [], liked_roles: [musician] }, expected: musician.label },
  { name: 'generic categories and styles are not presented as a matched niche',
    signals: { profile_styles: [{ slug: 'minimal', label: 'Minimal' }] }, expected: undefined },
  { name: 'long matched niche stays inside the creator column',
    signals: { complementary_roles: [{ slug: 'fashion_creator_stylist', label: 'Fashion creator / stylist / creative direction' }] },
    expected: 'Fashion creator / stylist / creative direction' },
]) {
  test(scenario.name, async ({ page }, testInfo) => {
    await page.route('https://**', route => route.abort())
    // Use the bundled stock image instead of loading a real Instagram embed.
    await page.route('https://www.instagram.com/**', route => route.fulfill({
      contentType: 'text/html', body: `<!doctype html><style>html,body{margin:0;height:100%;background:#0e0e0e}img{width:100%;height:100%;object-fit:cover}</style><img src="data:image/jpeg;base64,${poster}">`,
    }))
    await page.route('**/fastapi/**', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/fastapi/me') return route.fulfill({ json: { id: 'viewer-fixture' } })
      if (path === '/fastapi/me/feed') return route.fulfill({ json: [{
        id: 'coding-fixture', platform: 'instagram', caption: 'Small tools. Big ideas.',
        url: 'https://www.instagram.com/reel/coding_fixture/', inline_playable: true,
        poster_url: '/media/terminal.jpg',
        creator: { username: 'mikhai.demo', name: 'Mikhai (demo)', member_id: 'creator-fixture',
          category: 'Filmmaker / musician', bio: 'Demo creator with several creative interests.' },
        recommendation: scenario.signals,
      }] })
      return route.fulfill({ status: 404, json: {} })
    })
    await page.goto('/feed')
    const badge = page.locator('.feed-match-niche')
    if (!scenario.expected) {
      await expect(page.getByRole('button', { name: 'About @mikhai.demo' })).toBeVisible()
      await expect(badge).toHaveCount(0)
      return
    }
    await expect(badge).toHaveCount(1)
    await expect(badge).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(badge).toHaveCSS('border-top-width', '0px')
    await expect(badge).toHaveAccessibleName(`Suggested collaboration niche: ${scenario.expected}`)
    await expect(badge.locator('.feed-match-niche-value')).toHaveText(scenario.expected)
    const bounds = await badge.boundingBox()
    const actions = await page.getByRole('link', { name: 'Open @mikhai.demo on Instagram' }).boundingBox()
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(actions!.x)
    if (scenario.expected === coder.label) {
      await expect(badge).not.toContainText(musician.label)
      await expect(badge).not.toContainText('Minimal')
      await expect(page.getByRole('status')).toHaveCount(0)
      await page.frameLocator('iframe').locator('img').evaluate((image: HTMLImageElement) => image.decode())
      await page.screenshot({ path: testInfo.outputPath('feed-match-niche.png') })
    }
  })
}
