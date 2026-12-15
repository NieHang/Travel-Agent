import { act, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderWithProviders } from '@/test/render'
import { ReplyTrace } from './ReplyTrace'

type DrawnRect = { x: number; y: number; w: number; h: number }

function mockCanvas2D() {
  let rects: DrawnRect[] = []
  const ctx = {
    setTransform: vi.fn(),
    clearRect: vi.fn(() => {
      rects = []
    }),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      rects.push({ x, y, w, h })
    }),
    fillStyle: '',
  }
  const spy = vi
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => ctx as unknown as CanvasRenderingContext2D)
  return {
    getRects: () => rects,
    restore: () => spy.mockRestore(),
  }
}

const twoStepTrace = {
  steps: [
    { phase: 'understanding' as const, at: '2026-12-10T06:00:00.000Z' },
    { phase: 'writing' as const, at: '2026-12-10T06:00:01.300Z' },
  ],
  endedAt: '2026-12-10T06:00:01.700Z',
}

describe('ReplyTrace expanded waveform bounds', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('2 个阶段展开时波形严格落在列表高度内，不向下覆盖回复正文，且像素行之间留有间隙', () => {
    const canvasMock = mockCanvas2D()
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    )

    const listTop = 48
    const listHeight = 94
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.tagName === 'OL') {
        return {
          x: 70,
          y: 100 + listTop,
          top: 100 + listTop,
          bottom: 100 + listTop + listHeight,
          left: 70,
          right: 320,
          width: 250,
          height: listHeight,
          toJSON: () => ({}),
        }
      }
      return {
        x: 0,
        y: 100,
        top: 100,
        bottom: 100 + listTop + listHeight,
        left: 0,
        right: 320,
        width: 320,
        height: listTop + listHeight,
        toJSON: () => ({}),
      }
    })

    renderWithProviders(<ReplyTrace trace={twoStepTrace} status="complete" folded expanded />)

    const canvas = screen.getByTestId('trace-waveform')
    const rects = canvasMock.getRects()
    expect(rects.length).toBeGreaterThan(0)

    const minX = Math.min(...rects.map((r) => r.x))
    const maxRight = Math.max(...rects.map((r) => r.x + r.w))
    expect(minX).toBe(13)
    expect(maxRight).toBeLessThanOrEqual(49)

    const minY = Math.min(...rects.map((r) => r.y))
    const maxBottom = Math.max(...rects.map((r) => r.y + r.h))
    expect(minY).toBeGreaterThanOrEqual(listTop)
    expect(maxBottom).toBeLessThanOrEqual(listTop + listHeight)
    expect(Number.parseFloat(canvas.style.height)).toBeLessThanOrEqual(listTop + listHeight)

    const distinctYs = [...new Set(rects.map((r) => r.y))].sort((a, b) => a - b)
    expect(distinctYs).toHaveLength(32)
    for (let i = 1; i < distinctYs.length; i++) {
      const cellH = rects.find((r) => r.y === distinctYs[i - 1])!.h
      expect(distinctYs[i] - distinctYs[i - 1]).toBeGreaterThan(cellH)
    }
  })

  it('3 个阶段展开时恢复最大像素尺寸且同样不超出列表底部', () => {
    const canvasMock = mockCanvas2D()
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: query.includes('prefers-reduced-motion'),
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    )

    const threeStepTrace = {
      steps: [
        { phase: 'understanding' as const, at: '2026-12-10T06:00:00.000Z' },
        { phase: 'searching' as const, at: '2026-12-10T06:00:01.300Z' },
        { phase: 'writing' as const, at: '2026-12-10T06:00:05.000Z' },
      ],
      endedAt: '2026-12-10T06:00:06.200Z',
    }

    const listTop = 48
    const listHeight = 148
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.tagName === 'OL') {
        return {
          x: 70,
          y: 100 + listTop,
          top: 100 + listTop,
          bottom: 100 + listTop + listHeight,
          left: 70,
          right: 320,
          width: 250,
          height: listHeight,
          toJSON: () => ({}),
        }
      }
      return {
        x: 0,
        y: 100,
        top: 100,
        bottom: 100 + listTop + listHeight,
        left: 0,
        right: 320,
        width: 320,
        height: listTop + listHeight,
        toJSON: () => ({}),
      }
    })

    renderWithProviders(<ReplyTrace trace={threeStepTrace} status="complete" folded expanded />)

    const rects = canvasMock.getRects()
    expect(rects.length).toBeGreaterThan(0)
    expect(rects[0]?.h).toBe(3)
    const minX = Math.min(...rects.map((r) => r.x))
    const maxRight = Math.max(...rects.map((r) => r.x + r.w))
    expect(minX).toBe(13)
    expect(maxRight).toBeLessThanOrEqual(49)
    const maxBottom = Math.max(...rects.map((r) => r.y + r.h))
    expect(maxBottom).toBeLessThanOrEqual(listTop + listHeight)
  })

  it('展开动画甩尾不裁出画布左边界，静止后左缘对齐按钮内文字', async () => {
    const canvasMock = mockCanvas2D()
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          matches: false,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList,
    )

    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      frames.push(cb)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {})

    const { rerender } = renderWithProviders(<ReplyTrace trace={twoStepTrace} status="complete" folded expanded={false} />)
    rerender(<ReplyTrace trace={twoStepTrace} status="complete" folded expanded />)

    let minAnimatedX = Infinity
    act(() => {
      for (let step = 0; step < 80 && frames.length > 0; step++) {
        const batch = frames.splice(0, frames.length)
        for (const cb of batch) cb(step * 16)
        for (const rect of canvasMock.getRects()) {
          if (rect.x < minAnimatedX) minAnimatedX = rect.x
        }
      }
    })

    expect(minAnimatedX).toBeGreaterThanOrEqual(0)
    const finalRects = canvasMock.getRects()
    expect(Math.min(...finalRects.map((r) => r.x))).toBe(13)
  })
})
