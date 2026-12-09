import { chromium } from '@playwright/test'
import { writeFileSync } from 'node:fs'

export interface RoutePerfResult {
  jsTransferKb: number
  jsFiles: number
  lcpMs: number
  cls: number
  p95FrameMs: number
  webglContexts: number
  htmlAttr: {
    className: string
    dataTheme: string | null
    colorScheme: string
  }
  consoleErrors: string[]
}

const baseUrl = process.env.PERF_BASE_URL ?? 'http://127.0.0.1:3109'
const outPath = process.env.PERF_OUT ?? 'perf-result.json'
const routes = (process.env.PERF_ROUTES ?? '/,/login,/register').split(',')
const themeCookie = process.env.PERF_THEME ?? ''

async function run(): Promise<void> {
  const browser = await chromium.launch({
    channel: process.env.PERF_CHANNEL ?? 'chrome',
    args: ['--enable-webgl'],
  })

  try {
    const results: Record<string, RoutePerfResult> = {}

    for (const route of routes) {
      const context = await browser.newContext({
        viewport: { width: 1440, height: 1000 },
        locale: 'zh-CN',
      })
      if (themeCookie) {
        const parsed = new URL(baseUrl)
        await context.addCookies([
          {
            name: 'hilda_theme',
            value: themeCookie,
            domain: parsed.hostname,
            path: '/',
          },
        ])
      }

      const page = await context.newPage()
      await page.route('**/api/auth/refresh', (r) =>
        r.fulfill({ status: 401, contentType: 'application/json', body: '{}' }),
      )

      const jsBytes = { encoded: 0, files: 0 }
      const consoleErrors: string[] = []
      page.on('console', (msg) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text())
      })
      page.on('pageerror', (err) => consoleErrors.push(String(err)))

      await page.addInitScript(() => {
        const w = window as unknown as {
          __perf: { lcp: number; cls: number; webglContexts: number }
        }
        w.__perf = { lcp: 0, cls: 0, webglContexts: 0 }
        const origGetContext = Reflect.get(
          HTMLCanvasElement.prototype,
          'getContext',
        ) as (...a: unknown[]) => RenderingContext | null
        HTMLCanvasElement.prototype.getContext = function (
          this: HTMLCanvasElement,
          type: string,
          ...args: unknown[]
        ) {
          if (type === 'webgl2') w.__perf.webglContexts += 1
          return origGetContext.call(this, type, ...args)
        } as typeof HTMLCanvasElement.prototype.getContext

        new PerformanceObserver((list) => {
          const entries = list.getEntries()
          const last = entries[entries.length - 1]
          if (last) w.__perf.lcp = last.startTime
        }).observe({ type: 'largest-contentful-paint', buffered: true })

        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const shift = entry as PerformanceEntry & {
              hadRecentInput?: boolean
              value?: number
            }
            if (!shift.hadRecentInput && typeof shift.value === 'number') {
              w.__perf.cls += shift.value
            }
          }
        }).observe({ type: 'layout-shift', buffered: true })
      })

      const client = await context.newCDPSession(page)
      await client.send('Network.enable')
      const reqTypes = new Map<string, string>()
      client.on('Network.responseReceived', (e) => {
        reqTypes.set(e.requestId, e.type)
      })
      client.on('Network.loadingFinished', (e) => {
        if (reqTypes.get(e.requestId) === 'Script') {
          jsBytes.encoded += e.encodedDataLength ?? 0
          jsBytes.files += 1
        }
      })

      await page.goto(`${baseUrl}${route}`, { waitUntil: 'networkidle' })
      await page.waitForTimeout(1200)

      const metrics = await page.evaluate(async () => {
        const w = window as unknown as {
          __perf: { lcp: number; cls: number; webglContexts: number }
        }
        const frames: number[] = []
        await new Promise<void>((resolve) => {
          let prev = performance.now()
          const end = prev + 1000
          const step = (now: number) => {
            frames.push(now - prev)
            prev = now
            if (now < end) requestAnimationFrame(step)
            else resolve()
          }
          requestAnimationFrame(step)
        })
        frames.sort((a, b) => a - b)
        const p95 = frames[Math.floor(frames.length * 0.95)] ?? 0
        return {
          lcpMs: Math.round(w.__perf.lcp),
          cls: Number(w.__perf.cls.toFixed(4)),
          p95FrameMs: Number(p95.toFixed(2)),
          webglContexts: w.__perf.webglContexts,
          htmlAttr: {
            className: document.documentElement.className,
            dataTheme: document.documentElement.getAttribute('data-theme'),
            colorScheme: document.documentElement.style.colorScheme,
          },
        }
      })

      results[route] = {
        jsTransferKb: Number((jsBytes.encoded / 1024).toFixed(2)),
        jsFiles: jsBytes.files,
        ...metrics,
        consoleErrors,
      }
      await context.close()
    }

    writeFileSync(outPath, JSON.stringify(results, null, 2))
    console.log(JSON.stringify(results, null, 2))
  } finally {
    await browser.close()
  }
}

void run()
