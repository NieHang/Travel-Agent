import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterAll, afterEach, beforeAll } from 'vitest'
import { server } from './server'

beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  server.resetHandlers()
  cleanup()
  sessionStorage.clear()
})
afterAll(() => server.close())

if (!window.matchMedia) {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

class NoopObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}
if (!globalThis.IntersectionObserver) {
  globalThis.IntersectionObserver =
    NoopObserver as unknown as typeof IntersectionObserver
}
if (!globalThis.ResizeObserver) {
  globalThis.ResizeObserver = NoopObserver as unknown as typeof ResizeObserver
}
Element.prototype.scrollTo = () => {}
window.scrollTo = () => {}
// jsdom logs "Not implemented" on canvas.getContext(); returning null exercises Liquid Glass's CSS fallback cleanly.
HTMLCanvasElement.prototype.getContext = (() => null) as typeof HTMLCanvasElement.prototype.getContext
// jsdom lacks Web Animations and Popover APIs used by @ui-sdk/core top-layer dialogs and toasts.
if (!Element.prototype.getAnimations) {
  Element.prototype.getAnimations = () => []
}
if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function () {
    this.dataset.jsdomPopoverOpen = 'true'
    this.removeAttribute('popover')
  }
}
if (!HTMLElement.prototype.hidePopover) {
  HTMLElement.prototype.hidePopover = function () {
    if (this.dataset.jsdomPopoverOpen === 'true') {
      delete this.dataset.jsdomPopoverOpen
      this.setAttribute('popover', 'manual')
    }
  }
}
