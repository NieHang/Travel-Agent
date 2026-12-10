import { test, expect } from '@playwright/test'
import { registerViaUi } from './helpers'

test('主题切换、刷新保持与跨路由生效', async ({ page }) => {
  const hydrationErrors: string[] = []
  page.on('console', (message) => {
    if (message.type() === 'error' && /hydration|hydrated/i.test(message.text())) {
      hydrationErrors.push(message.text())
    }
  })

  await page.goto('/')
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'light')

  await page.getByRole('button', { name: '切换到深色模式' }).click()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(html).toHaveClass(/\bdark\b/)
  await expect(page.getByRole('button', { name: '切换到浅色模式' })).toBeVisible()

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(html).toHaveClass(/\bdark\b/)

  await page.goto('/login')
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('button', { name: '切换到浅色模式' }).click()
  await expect(html).toHaveAttribute('data-theme', 'light')

  await registerViaUi(page)
  await expect(html).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: '切换到深色模式' }).click()
  await expect(html).toHaveAttribute('data-theme', 'dark')

  await page.reload()
  await expect(html).toHaveAttribute('data-theme', 'dark')
  expect(hydrationErrors).toEqual([])
})

test('首次访问遵循系统深色偏好且无水合报错', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    colorScheme: 'dark',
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
  const html = page.locator('html')
  await expect(html).toHaveAttribute('data-theme', 'dark')
  await expect(html).toHaveClass(/\bdark\b/)
  await expect(page.getByRole('button', { name: '切换到浅色模式' })).toBeVisible()
  expect(hydrationErrors).toEqual([])
  await context.close()
})
