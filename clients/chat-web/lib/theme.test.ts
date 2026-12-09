import { describe, expect, it, beforeEach } from 'vitest'
import {
  THEME_COOKIE,
  applyThemeToDocument,
  parseThemePreference,
  readThemeCookie,
  resolveTheme,
  setThemePreference,
} from './theme'

describe('theme', () => {
  beforeEach(() => {
    document.cookie = `${THEME_COOKIE}=; path=/; max-age=0`
    document.documentElement.classList.remove('light', 'dark')
    delete document.documentElement.dataset.theme
    document.documentElement.style.colorScheme = ''
  })

  it('parses valid cookie values and falls back to system', () => {
    expect(parseThemePreference('light')).toBe('light')
    expect(parseThemePreference('dark')).toBe('dark')
    expect(parseThemePreference('system')).toBe('system')
    expect(parseThemePreference(undefined)).toBe('system')
    expect(parseThemePreference('invalid')).toBe('system')
  })

  it('resolves preference against system dark flag', () => {
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('dark', false)).toBe('dark')
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })

  it('syncs html class, data-theme, and color-scheme on documentElement', () => {
    expect(applyThemeToDocument('dark')).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('light')).toBe(false)
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.style.colorScheme).toBe('dark')

    expect(applyThemeToDocument('light')).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.style.colorScheme).toBe('light')
  })

  it('persists preference to cookie and updates document', () => {
    setThemePreference('dark')
    expect(readThemeCookie()).toBe('dark')
    expect(document.documentElement.dataset.theme).toBe('dark')

    setThemePreference('light')
    expect(readThemeCookie()).toBe('light')
    expect(document.documentElement.dataset.theme).toBe('light')
  })
})
