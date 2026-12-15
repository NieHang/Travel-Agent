import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { canRunThemeSweep, runThemeSweep } from './theme-sweep'

const sweepMock = vi.hoisted(() => ({
  sweepFrom: vi.fn((origin: Element) => ({
    at: { x: 40, y: 24 },
    keep: origin,
    above: 0,
  })),
  sweepPage: vi.fn(() => true),
}))

vi.mock('@/components/liquid-glass/glass-sweep', () => ({
  sweepFrom: sweepMock.sweepFrom,
  sweepPage: sweepMock.sweepPage,
}))

function stubMatchMedia(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(prefers-reduced-motion: reduce)' ? reduced : false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }))
}

describe('theme-sweep', () => {
  const originalStartVT = (document as { startViewTransition?: unknown }).startViewTransition

  beforeEach(() => {
    sweepMock.sweepFrom.mockClear()
    sweepMock.sweepPage.mockReset()
    sweepMock.sweepPage.mockReturnValue(true)
    stubMatchMedia(false)
    Object.defineProperty(document, 'startViewTransition', {
      configurable: true,
      writable: true,
      value: vi.fn(),
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    if (originalStartVT === undefined) {
      delete (document as { startViewTransition?: unknown }).startViewTransition
    } else {
      Object.defineProperty(document, 'startViewTransition', {
        configurable: true,
        writable: true,
        value: originalStartVT,
      })
    }
  })

  it('disables sweep when View Transitions API is unavailable or reduced motion is enabled', () => {
    expect(canRunThemeSweep()).toBe(true)

    stubMatchMedia(true)
    expect(canRunThemeSweep()).toBe(false)

    stubMatchMedia(false)
    delete (document as { startViewTransition?: unknown }).startViewTransition
    expect(canRunThemeSweep()).toBe(false)
  })

  it('invokes sweepPage with the theme band configuration and origin', async () => {
    const button = document.createElement('button')
    const change = vi.fn()
    const work = Promise.resolve()

    const started = await runThemeSweep({
      origin: button,
      theme: 'dark',
      work,
      change,
    })

    expect(started).toBe(true)
    expect(sweepMock.sweepFrom).toHaveBeenCalledWith(button, 'center')
    expect(sweepMock.sweepPage).toHaveBeenCalledWith(
      expect.objectContaining({
        at: { x: 40, y: 24 },
        keep: button,
        above: 0,
        from: 'top',
        colors: null,
        work,
        change,
        tune: expect.objectContaining({
          look: 'band',
          gather: 620,
          run: 2700,
          palette: {
            a: [0.6845, 0.4668, 0.5485],
            b: [0.3523, 0.3275, 0.4449],
            c: [0.5, 0.5, 0.5],
            d: [0.8777, 0.2144, 0.525],
          },
        }),
      }),
    )
  })

  it('returns false without loading sweep when reduced motion is enabled', async () => {
    stubMatchMedia(true)
    const started = await runThemeSweep({
      theme: 'light',
      change: vi.fn(),
    })
    expect(started).toBe(false)
    expect(sweepMock.sweepPage).not.toHaveBeenCalled()
  })
})
