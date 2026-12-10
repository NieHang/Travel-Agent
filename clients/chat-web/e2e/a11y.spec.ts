import { test, expect } from '@playwright/test'
import { expectNoSeriousViolations, registerViaUi } from './helpers'

for (const theme of ['light', 'dark'] as const) {
  test(`落地页、登录、注册、对话和抽屉无严重无障碍问题（${theme}）`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({
      baseURL,
      colorScheme: theme,
      locale: 'zh-CN',
      viewport: { width: 1440, height: 1000 },
    })
    await context.addCookies([
      { name: 'hilda_theme', value: theme, domain: 'localhost', path: '/' },
    ])
    const page = await context.newPage()
    const hydrationErrors: string[] = []
    page.on('console', (message) => {
      if (message.type() === 'error' && /hydration|hydrated/i.test(message.text())) {
        hydrationErrors.push(message.text())
      }
    })

    for (const path of ['/', '/login', '/register']) {
      await page.goto(path)
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
      await expectNoSeriousViolations(page)
    }
    await registerViaUi(page)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)
    await expectNoSeriousViolations(page)

    await page.getByRole('button', { name: '历史对话' }).click()
    await expect(page.getByRole('dialog', { name: '历史对话' })).toBeVisible()
    await expectNoSeriousViolations(page)

    expect(hydrationErrors).toEqual([])
    await context.close()
  })
}

test('减少动态效果时标题无位移', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    reducedMotion: 'reduce',
    locale: 'zh-CN',
    viewport: { width: 1440, height: 1000 },
  })
  const page = await context.newPage()
  const hydrationErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /hydration|hydrated/i.test(message.text())) {
      hydrationErrors.push(message.text())
    }
  })
  await page.goto('/')
  const heading = page.getByRole('heading', { name: '下一站，去哪？' })
  const top = (await heading.boundingBox())!.y
  for (let i = 0; i < 4; i++) {
    await page.waitForTimeout(100)
    expect((await heading.boundingBox())!.y).toBeCloseTo(top, 0)
  }
  expect(hydrationErrors).toEqual([])
  await context.close()
})

test('减少透明度时浅色与深色模式均降级为实底表面且无严重无障碍问题', async ({ browser, baseURL }) => {
  for (const theme of ['light', 'dark'] as const) {
    const context = await browser.newContext({
      baseURL,
      colorScheme: theme,
      locale: 'zh-CN',
      viewport: { width: 1440, height: 1000 },
    })
    await context.addCookies([
      { name: 'hilda_theme', value: theme, domain: 'localhost', path: '/' },
    ])
    const page = await context.newPage()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    })

    await page.goto('/')
    const panelBg = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--surface-panel').trim().toLowerCase(),
    )
    expect(panelBg).toMatch(theme === 'dark' ? /^#12141a$/ : /^#fff(fff)?$/)
    await expectNoSeriousViolations(page)
    await context.close()
  }
})
