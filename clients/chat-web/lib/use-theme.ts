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

/** Matches liquidglass.onemorethink.dev official theme wave sweep tuning. */
const THEME_SWEEP_TUNE = {
  look: 'band' as const,
  gather: 620,
  hold: 1,
  strike: 1,
  snap: 440,
  release: 220,
  run: 2700,
  tight: 28,
  curve: 0.12,
  alpha: 1.1,
  brightness: 1.15,
  dim: 1.15,
  swell: 0.15,
  tones: 0,
  soft: 1.2,
  dusk: 0.09,
}

const THEME_SWEEP_PALETTE: Record<
  ResolvedTheme,
  {
    a: [number, number, number]
    b: [number, number, number]
    c: [number, number, number]
    d: [number, number, number]
  }
> = {
  dark: {
    a: [0.6845, 0.4668, 0.5485],
    b: [0.3523, 0.3275, 0.4449],
    c: [0.5, 0.5, 0.5],
    d: [0.8777, 0.2144, 0.525],
  },
  light: {
    a: [0.2145, 0.5587, 0.8347],
    b: [0.258, 0.2285, 0.173],
    c: [0.5, 0.5, 0.5],
    d: [0.3511, 0.9302, 0.6401],
  },
}

const loadSweep = () => import('@/components/liquid-glass/glass-sweep')

export function preloadThemeSweep(): void {
  void loadSweep().catch(() => {})
}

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

function canRunSweep(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false
  if (typeof document.startViewTransition !== 'function') return false
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
  return true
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
      if (!origin || nextResolved === resolved || !canRunSweep()) {
        applyNow()
        return
      }
      void loadSweep().then(
        ({ sweepFrom, sweepPage }) => {
          const { at, keep, above } = sweepFrom(origin, 'center')
          const started = sweepPage({
            at,
            keep,
            above,
            from: 'top',
            colors: null,
            tune: {
              ...THEME_SWEEP_TUNE,
              palette: THEME_SWEEP_PALETTE[nextResolved],
            },
            work: Promise.resolve(),
            change: applyNow,
          })
          if (!started) applyNow()
        },
        () => applyNow(),
      )
    },
    [resolved],
  )

  return { preference, resolved, setTheme }
}
