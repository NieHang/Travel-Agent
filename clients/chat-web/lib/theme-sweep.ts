'use client'

import type { ResolvedTheme } from './theme'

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

export function canRunThemeSweep(): boolean {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false
  if (typeof document.startViewTransition !== 'function') return false
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return false
  return true
}

export async function runThemeSweep({
  origin,
  theme,
  work = Promise.resolve(),
  change,
}: {
  origin?: HTMLElement | null
  theme: ResolvedTheme
  work?: Promise<unknown>
  change: () => unknown
}): Promise<boolean> {
  if (!canRunThemeSweep()) return false
  try {
    const { sweepFrom, sweepPage } = await loadSweep()
    const target = origin
      ? sweepFrom(origin, 'center')
      : { at: { x: window.innerWidth / 2, y: 0 }, keep: undefined, above: 0 }
    return sweepPage({
      at: target.at,
      keep: target.keep,
      above: target.above,
      from: 'top',
      colors: null,
      tune: {
        ...THEME_SWEEP_TUNE,
        palette: THEME_SWEEP_PALETTE[theme],
      },
      work,
      change,
    })
  } catch {
    return false
  }
}
