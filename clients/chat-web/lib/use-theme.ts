'use client'

import { useCallback, useEffect, useSyncExternalStore } from 'react'
import {
  type ResolvedTheme,
  type ThemePreference,
  applyThemeToDocument,
  isSystemDark,
  readThemeCookie,
  resolveTheme,
  setThemePreference,
  subscribeTheme,
} from './theme'

const SERVER_SNAPSHOT = 'system:light'

function readSnapshot(): string {
  const preference = readThemeCookie()
  const resolved = resolveTheme(preference, isSystemDark())
  return `${preference}:${resolved}`
}

export function useTheme(): {
  preference: ThemePreference
  resolved: ResolvedTheme
  setTheme: (next: ThemePreference) => void
} {
  const snapshot = useSyncExternalStore(
    subscribeTheme,
    readSnapshot,
    () => SERVER_SNAPSHOT,
  )
  const [preference, resolved] = snapshot.split(':') as [
    ThemePreference,
    ResolvedTheme,
  ]

  useEffect(() => {
    applyThemeToDocument(preference)
  }, [preference])

  const setTheme = useCallback((next: ThemePreference) => {
    setThemePreference(next)
  }, [])

  return { preference, resolved, setTheme }
}
