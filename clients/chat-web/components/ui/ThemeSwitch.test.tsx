import { beforeEach, describe, expect, it } from 'vitest'
import { THEME_COOKIE } from '@/lib/theme'
import { renderWithProviders } from '@/test/render'
import { ThemeSwitch } from './ThemeSwitch'

describe('ThemeSwitch', () => {
  beforeEach(() => {
    document.cookie = `${THEME_COOKIE}=; path=/; max-age=0`
    document.documentElement.classList.remove('light', 'dark')
    delete document.documentElement.dataset.theme
    document.documentElement.style.colorScheme = ''
  })

  it('icon variant toggles between light and dark on documentElement', async () => {
    const { user, getByRole } = renderWithProviders(<ThemeSwitch />, {
      locale: 'zh',
    })
    const toDark = getByRole('button', { name: '切换到深色模式' })
    await user.click(toDark)
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.dataset.theme).toBe('dark')

    const toLight = getByRole('button', { name: '切换到浅色模式' })
    await user.click(toLight)
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.dataset.theme).toBe('light')
  })

  it('segmented variant switches between light, dark, and system', async () => {
    const { user, getByRole } = renderWithProviders(
      <ThemeSwitch variant="segmented" />,
      { locale: 'en' },
    )
    await user.click(getByRole('radio', { name: 'Dark' }))
    expect(document.documentElement.dataset.theme).toBe('dark')

    await user.click(getByRole('radio', { name: 'Light' }))
    expect(document.documentElement.dataset.theme).toBe('light')

    await user.click(getByRole('radio', { name: 'System' }))
    expect(document.cookie).toContain(`${THEME_COOKIE}=system`)
  })
})
