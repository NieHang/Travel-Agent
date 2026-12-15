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

import {
  canRunThemeSweep,
  preloadThemeSweep,
  runThemeSweep,
} from './theme-sweep'

const SERVER_SNAPSHOT = 'system:light'

export { preloadThemeSweep }

function finishCssTransitions(): void {
  if (typeof document === 'undefined' || !document.getAnimations) return
  const observer = new ResizeObserver(() => {
    observer.disconnect()
    for (const anim of document.getAnimations()) {
      if (typeof CSSTransition !== 'undefined' && anim instanceof CSSTransition) {
        anim.finish()
      }
    }
  })
  observer.observe(document.documentElement)
}

function readSnapshot(): string {
  const preference = readThemeCookie()
  const resolved = resolveTheme(preference, isSystemDark())
  return `${preference}:${resolved}`
}

export function useTheme(): {
  preference: ThemePreference
  resolved: ResolvedTheme
  setTheme: (next: ThemePreference, origin?: HTMLElement | null) => void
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

  const setTheme = useCallback(
    (next: ThemePreference, origin?: HTMLElement | null) => {
      const nextResolved = resolveTheme(next, isSystemDark())
      const applyNow = () => {
        setThemePreference(next)
        finishCssTransitions()
      }
      if (!origin || nextResolved === resolved || !canRunThemeSweep()) {
        applyNow()
        return
      }
      void runThemeSweep({
        origin,
        theme: nextResolved,
        change: applyNow,
      }).then((started) => {
        if (!started) applyNow()
      })
    },
    [resolved],
  )

  return { preference, resolved, setTheme }
}
