'use client'

import type { Message, TraceVerification } from '@autix/contracts'
import { Button } from '@heroui/react'
import { ChevronRight } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import type { TraceStep } from '@/stores/ai-ui.store'

export type ReplyTraceData = {
  steps: TraceStep[]
  /** Absent while the reply is still streaming. */
  endedAt?: string
  verification?: TraceVerification
}

export type ReplyStatus = Message['status'] | 'running'

const ROPE_NODES = 30
const WAVE_ROWS = 9

// Collapsed pill geometry (36px tall pill, 76px horizontal pixel pocket on the left).
const PILL_LEFT_X = 12
const PILL_POCKET_W = 76
const PILL_RIGHT_X = PILL_LEFT_X + PILL_POCKET_W
const PILL_BASELINE_Y = 27

// Expanded vertical gutter geometry: spine rests at x=11 (aligned under pill inner text),
// leaving [0..11px] on the left for the Frame-2 tail whip without clipping.
const GUTTER_W = 44
const REST_X = 11
const REST_TOP_Y = 50

const EASE_OUT = [0.22, 1, 0.36, 1] as const

type WaveColumn = {
  height: number
  stepIndex: number
}

type RopeSim = {
  mode: 'collapsed' | 'expanding' | 'expanded' | 'collapsing'
  elapsed: number
  x: Float64Array
  y: Float64Array
  vx: Float64Array
  vy: Float64Array
}

function createRopeSim(expanded: boolean, expandedLen: number): RopeSim {
  const x = new Float64Array(ROPE_NODES)
  const y = new Float64Array(ROPE_NODES)
  for (let i = 0; i < ROPE_NODES; i++) {
    const u = i / (ROPE_NODES - 1)
    if (expanded) {
      x[i] = REST_X
      y[i] = REST_TOP_Y + u * expandedLen
    } else {
      // Node 0 sits beside the pill label on the right; node N-1 sits at the pill's left end.
      x[i] = PILL_RIGHT_X - u * PILL_POCKET_W
      y[i] = PILL_BASELINE_Y
    }
  }
  return {
    mode: expanded ? 'expanded' : 'collapsed',
    elapsed: 1,
    x,
    y,
    vx: new Float64Array(ROPE_NODES),
    vy: new Float64Array(ROPE_NODES),
  }
}

/**
 * Maps each recorded phase duration into a contiguous cluster of pixel-bar heights (2..9 squares).
 */
function buildWaveform(steps: TraceStep[], endedAt?: string): WaveColumn[] {
  const count = Math.max(steps.length, 1)
  const durations = steps.length
    ? steps.map((step, i) => {
        const end = steps[i + 1]?.at ?? endedAt
        return end ? secondsBetween(step.at, end) : 1
      })
    : [1]
  const maxDuration = Math.max(...durations, 0.5)

  const columns: WaveColumn[] = []
  for (let col = 0; col < ROPE_NODES; col++) {
    const stepIndex = Math.min(count - 1, Math.floor((col * count) / ROPE_NODES))
    const sliceStart = Math.floor((stepIndex * ROPE_NODES) / count)
    const sliceEnd = Math.max(sliceStart + 1, Math.floor(((stepIndex + 1) * ROPE_NODES) / count))
    const localPos = (col - sliceStart + 0.5) / (sliceEnd - sliceStart)

    const ratio = (durations[stepIndex] ?? 1) / maxDuration
    const peak = 3 + Math.round(6 * Math.pow(ratio, 0.5))
    const bell = Math.sin(localPos * Math.PI)
    const ripple = Math.sin((col * 1.85 + stepIndex * 1.3) * 1.05) * 0.7
    const height = Math.max(2, Math.min(WAVE_ROWS, Math.round(1.8 + bell * (peak - 1.8) + ripple)))
    columns.push({ height, stepIndex })
  }
  return columns
}

/**
 * Draws the 30-node Verlet pixel rope onto a crisp DPR-scaled integer pixel grid.
 * Every pixel is rendered as an upright axis-aligned square (never rotated or skewed).
 */
function drawPixelRope(
  canvas: HTMLCanvasElement,
  sim: RopeSim,
  columns: WaveColumn[],
  expandedLen: number,
  opts: {
    activeStep: number | null
    sweepCol: number | null
    pillHoverTick: number | null
    stepHoverTick: number | null
  },
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
  const cssW = 160
  const cssH = Math.max(140, REST_TOP_Y + expandedLen + 48)
  const targetW = Math.round(cssW * dpr)
  const targetH = Math.round(cssH * dpr)
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW
    canvas.height = targetH
    canvas.style.width = `${cssW}px`
    canvas.style.height = `${cssH}px`
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cssW, cssH)

  const rootStyle = getComputedStyle(document.documentElement)
  const inkColor = rootStyle.getPropertyValue('--text-primary').trim() || '#0b0b0c'
  const accentColor = rootStyle.getPropertyValue('--accent-brand').trim() || '#007aff'

  const pillGlimmer =
    opts.pillHoverTick !== null ? ((opts.pillHoverTick * 2) % (columns.length + 6)) - 3 : null

  // Exact collapsed horizontal state: draw crisp 2x2 pixel columns rising upward inside the pill pocket.
  if (sim.mode === 'collapsed') {
    const colPitch = PILL_POCKET_W / ROPE_NODES
    const rowPitch = 2.35
    const cellW = Math.max(1.6, colPitch - 0.85)
    const cellH = 1.65
    for (let i = 0; i < ROPE_NODES; i++) {
      // Display left-to-right in step order while collapsed; node 0 is near right, so mirror index cleanly or map consistently.
      const col = columns[i]
      const isGlimmer = pillGlimmer !== null && Math.abs(i - pillGlimmer) <= 1.8
      const delta =
        opts.pillHoverTick !== null ? Math.round(Math.sin(i * 0.55 - opts.pillHoverTick * 0.55) * 0.85) : 0
      const h = Math.max(1, Math.min(WAVE_ROWS, col.height + delta))
      ctx.fillStyle = isGlimmer ? accentColor : inkColor
      const x = Math.round((sim.x[i] - cellW * 0.5) * 2) / 2
      for (let r = 0; r < h; r++) {
        const y = Math.round((sim.y[i] - (r + 1) * rowPitch) * 2) / 2
        ctx.fillRect(x, y, cellW, cellH)
      }
    }
    return
  }

  // Mid-flight (U-loop / whip / reel-in) & settled vertical state:
  // Rasterize upright square pixels onto a uniform 4px horizontal x segPitch vertical grid with cell deduplication.
  const morphProgress =
    sim.mode === 'expanded'
      ? 1
      : sim.mode === 'expanding'
        ? Math.min(1, sim.elapsed / 0.13)
        : Math.max(0, 1 - sim.elapsed / 0.24)

  const alpha = morphProgress * (Math.PI / 2)
  const dirX = Math.sin(alpha)
  const dirY = -Math.cos(alpha)

  const pitchX = 2.6 + 1.4 * morphProgress // 2.6px -> 4.0px
  const segExpanded = expandedLen / Math.max(1, ROPE_NODES - 1)
  const gridY = sim.mode === 'expanded' ? segExpanded : 3.8 + (segExpanded - 3.8) * morphProgress
  const cellW = Math.round((1.8 + 1.2 * morphProgress) * 2) / 2 // 1.8px -> 3.0px upright square
  const cellH = cellW

  // Deduplicate grid cells so curved U-loop bends pack cleanly on the integer lattice without overlapping or skipping rows.
  const occupied = new Map<string, boolean>()
  const stampNode = (sx: number, sy: number, h: number, highlighted: boolean, rowIdx?: number) => {
    for (let r = 0; r < h; r++) {
      const px = sx + r * pitchX * dirX
      const py = sy + r * pitchX * dirY
      const gx = Math.round(px / pitchX)
      const drawX = Math.round(gx * pitchX)
      const drawY =
        rowIdx !== undefined
          ? Math.round(REST_TOP_Y + rowIdx * segExpanded)
          : Math.round(REST_TOP_Y + Math.round((py - REST_TOP_Y) / gridY) * gridY)
      const key = `${drawX},${drawY}`
      const prev = occupied.get(key)
      if (prev === undefined || (!prev && highlighted)) {
        occupied.set(key, highlighted)
      }
    }
  }

  for (let i = 0; i < ROPE_NODES; i++) {
    const col = columns[i]
    const isHoveredSlice = opts.activeStep !== null && col.stepIndex === opts.activeStep
    const isSwept = opts.sweepCol !== null && Math.abs(i - opts.sweepCol) <= 2.6
    const highlighted = isHoveredSlice || isSwept

    const delta =
      isHoveredSlice && opts.stepHoverTick !== null
        ? Math.round(Math.sin(i * 0.85 - opts.stepHoverTick * 0.65))
        : 0
    const h = Math.max(1, Math.min(WAVE_ROWS, col.height + delta))

    stampNode(sim.x[i], sim.y[i], h, highlighted, sim.mode === 'expanded' ? i : undefined)

    // Sub-sample curving segments in flight so deep U-bends never skip a lattice cell.
    if (sim.mode !== 'expanded' && i < ROPE_NODES - 1) {
      const nextH = columns[i + 1].height
      const midH = Math.max(1, Math.round((h + nextH) * 0.5))
      stampNode((sim.x[i] + sim.x[i + 1]) * 0.5, (sim.y[i] + sim.y[i + 1]) * 0.5, midH, highlighted)
    }
  }

  for (const [key, highlighted] of occupied) {
    const comma = key.indexOf(',')
    const dx = Number(key.slice(0, comma))
    const dy = Number(key.slice(comma + 1))
    ctx.fillStyle = highlighted ? accentColor : inkColor
    ctx.fillRect(dx, dy, cellW, cellH)
  }
}

export function ReplyTrace({
  trace,
  status,
  folded,
  expanded,
  onExpandedChange,
  onResume,
}: {
  trace: ReplyTraceData | null
  status: ReplyStatus
  folded: boolean
  expanded?: boolean
  onExpandedChange?: (expanded: boolean) => void
  onResume?: () => void
}) {
  const t = useTranslations('chat.trace')
  const reduced = useReducedMotion() ?? false
  const [internalExpanded, setInternalExpanded] = useState(false)
  const [hoveredStep, setHoveredStep] = useState<number | null>(null)
  const [pillHovered, setPillHovered] = useState(false)
  const [sweepCol, setSweepCol] = useState<number | null>(null)
  const [hoverTick, setHoverTick] = useState(0)
  const [themeVer, setThemeVer] = useState(0)
  const listRef = useRef<HTMLOListElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const simRef = useRef<RopeSim | null>(null)
  const liveDrawRef = useRef<{
    hoveredStep: number | null
    sweepCol: number | null
    pillHovered: boolean
    hoverTick: number
  }>({
    hoveredStep: null,
    sweepCol: null,
    pillHovered: false,
    hoverTick: 0,
  })
  useEffect(() => {
    liveDrawRef.current = { hoveredStep, sweepCol, pillHovered, hoverTick }
  }, [hoveredStep, sweepCol, pillHovered, hoverTick])
  const prevExpandedRef = useRef<boolean | null>(null)
  const wasLiveRef = useRef(!folded && status === 'running')
  const [fromLive, setFromLive] = useState(false)
  const panelId = useId()

  const steps = useMemo(() => trace?.steps ?? [], [trace?.steps])
  const last = steps.at(-1)
  const isLive = !folded && status === 'running'
  const isExpanded = expanded ?? internalExpanded
  const [listHeight, setListHeight] = useState(() => Math.max(steps.length * 46, 148))
  const expandedLen = Math.max(listHeight - 6, 140)

  const waveform = useMemo(() => buildWaveform(steps, trace?.endedAt), [steps, trace?.endedAt])

  useEffect(() => {
    if (isLive) {
      wasLiveRef.current = true
      return
    }
    if (wasLiveRef.current) {
      wasLiveRef.current = false
      setFromLive(true)
    }
  }, [isLive])

  // Repaint canvas immediately whenever <html> theme class/attribute changes.
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const mo = new MutationObserver(() => setThemeVer((v) => v + 1))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    return () => mo.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!isExpanded) return
    const el = listRef.current
    if (!el) return
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().height)
      if (next > 0) setListHeight(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [isExpanded, steps.length])

  // 2D Verlet U-loop -> whip -> vertical spine physics simulation.
  useEffect(() => {
    if (isLive) return
    const canvas = canvasRef.current
    if (!canvas) return

    if (!simRef.current) {
      simRef.current = createRopeSim(isExpanded, expandedLen)
      prevExpandedRef.current = isExpanded
    }
    const sim = simRef.current

    if (prevExpandedRef.current !== isExpanded) {
      prevExpandedRef.current = isExpanded
      sim.elapsed = 0
      sim.vx.fill(0)
      sim.vy.fill(0)
      sim.mode = reduced ? (isExpanded ? 'expanded' : 'collapsed') : isExpanded ? 'expanding' : 'collapsing'
    }

    const snapToRest = (exp: boolean) => {
      sim.mode = exp ? 'expanded' : 'collapsed'
      sim.vx.fill(0)
      sim.vy.fill(0)
      for (let i = 0; i < ROPE_NODES; i++) {
        const u = i / (ROPE_NODES - 1)
        if (exp) {
          sim.x[i] = REST_X
          sim.y[i] = REST_TOP_Y + u * expandedLen
        } else {
          sim.x[i] = PILL_RIGHT_X - u * PILL_POCKET_W
          sim.y[i] = PILL_BASELINE_Y
        }
      }
    }

    if (reduced || sim.mode === 'collapsed' || sim.mode === 'expanded') {
      snapToRest(isExpanded)
      const cur = liveDrawRef.current
      drawPixelRope(canvas, sim, waveform, expandedLen, {
        activeStep: isExpanded ? cur.hoveredStep : null,
        sweepCol: isExpanded && !reduced ? cur.sweepCol : null,
        pillHoverTick: !isExpanded && cur.pillHovered && !reduced ? cur.hoverTick : null,
        stepHoverTick: isExpanded && cur.hoveredStep !== null && !reduced ? cur.hoverTick : null,
      })
      return
    }

    let raf = 0
    let prevNow = 0
    const subDt = 1 / 240

    const stepPhysics = (dt: number) => {
      sim.elapsed += dt
      const t = sim.elapsed
      const segCollapse = PILL_POCKET_W / (ROPE_NODES - 1)
      const segExpanded = expandedLen / (ROPE_NODES - 1)

      if (sim.mode === 'expanding') {
        // Stage 1 (0..115ms): Right anchor holds beside pill text while left end guides down 32px -> deep U-shaped loop (Ref Frame 1).
        // Stage 2 (115..280ms): Left end releases while right anchor slides left with pill text -> whips straight down (Ref Frame 2).
        const p0 = Math.max(0, Math.min(1, (t - 0.11) / 0.165))
        const e0 = p0 * p0 * (3 - 2 * p0)
        const ax0 = PILL_RIGHT_X + (REST_X - PILL_RIGHT_X) * e0
        const ay0 = PILL_BASELINE_Y + (REST_TOP_Y - PILL_BASELINE_Y) * Math.max(0, Math.min(1, (t - 0.05) / 0.18))

        const holdLeft = t < 0.115
        const leftPinX = PILL_LEFT_X + 2
        const leftPinY = PILL_BASELINE_Y + Math.min(1, t / 0.085) * 34

        const lp = Math.min(1, t / 0.09)
        const segLen = segCollapse + (segExpanded - segCollapse) * (1 - Math.pow(1 - lp, 2))

        const prevX = Float64Array.from(sim.x)
        const prevY = Float64Array.from(sim.y)

        const gravity = 13200
        const drag = Math.exp(-10.5 * dt)
        const plumbK = t < 0.18 ? 0 : Math.min(1, (t - 0.18) / 0.18) * 190

        for (let i = 1; i < ROPE_NODES; i++) {
          const plumbAx = (REST_X - sim.x[i]) * plumbK
          sim.vx[i] = (sim.vx[i] + plumbAx * dt) * drag
          sim.vy[i] = (sim.vy[i] + gravity * dt) * drag
          sim.x[i] += sim.vx[i] * dt
          sim.y[i] += sim.vy[i] * dt
          if (sim.x[i] < 1) {
            sim.x[i] = 1 + (sim.x[i] - 1) * 0.2
            sim.vx[i] *= 0.25
          }
        }

        for (let iter = 0; iter < 22; iter++) {
          sim.x[0] = ax0
          sim.y[0] = ay0
          if (holdLeft) {
            sim.x[ROPE_NODES - 1] = leftPinX
            sim.y[ROPE_NODES - 1] = leftPinY
          }
          for (let i = 0; i < ROPE_NODES - 1; i++) {
            const dx = sim.x[i + 1] - sim.x[i]
            const dy = sim.y[i + 1] - sim.y[i]
            const dist = Math.hypot(dx, dy) || 1e-6
            const diff = (dist - segLen) / dist
            const w1 = i === 0 ? 0 : 0.46
            const w2 = holdLeft && i + 1 === ROPE_NODES - 1 ? 0 : 1 - w1
            const sum = w1 + w2 || 1
            sim.x[i] += dx * diff * (w1 / sum)
            sim.y[i] += dy * diff * (w1 / sum)
            sim.x[i + 1] -= dx * diff * (w2 / sum)
            sim.y[i + 1] -= dy * diff * (w2 / sum)
          }
        }

        for (let i = 1; i < ROPE_NODES; i++) {
          sim.vx[i] = (sim.x[i] - prevX[i]) / dt
          sim.vy[i] = (sim.y[i] - prevY[i]) / dt
        }
        sim.vx[0] = 0
        sim.vy[0] = 0

        if (t > 0.56) {
          snapToRest(true)
          return true
        }
        return false
      }

      // Collapsing: right anchor glides back right beside pill text while left tip lifts back into the pill pocket via reverse U-curve.
      const p = Math.min(1, t / 0.28)
      const e = p * p * (3 - 2 * p)
      const ax0 = REST_X + (PILL_RIGHT_X - REST_X) * e
      const ay0 = REST_TOP_Y + (PILL_BASELINE_Y - REST_TOP_Y) * e
      const axLast = REST_X + (PILL_LEFT_X - REST_X) * e
      const ayLast = REST_TOP_Y + expandedLen + (PILL_BASELINE_Y - (REST_TOP_Y + expandedLen)) * Math.pow(p, 0.8)
      const segLen = segExpanded + (segCollapse - segExpanded) * e

      const prevX = Float64Array.from(sim.x)
      const prevY = Float64Array.from(sim.y)
      const gravity = 4200 * (1 - e)
      const drag = Math.exp(-14 * dt)

      for (let i = 1; i < ROPE_NODES - 1; i++) {
        const u = i / (ROPE_NODES - 1)
        const targetX = ax0 + (axLast - ax0) * u
        const targetY = PILL_BASELINE_Y
        sim.vx[i] = (sim.vx[i] + (targetX - sim.x[i]) * 180 * e * dt) * drag
        sim.vy[i] = (sim.vy[i] + (gravity + (targetY - sim.y[i]) * 220 * e) * dt) * drag
        sim.x[i] += sim.vx[i] * dt
        sim.y[i] += sim.vy[i] * dt
      }

      for (let iter = 0; iter < 20; iter++) {
        sim.x[0] = ax0
        sim.y[0] = ay0
        sim.x[ROPE_NODES - 1] = axLast
        sim.y[ROPE_NODES - 1] = ayLast
        for (let i = 0; i < ROPE_NODES - 1; i++) {
          const dx = sim.x[i + 1] - sim.x[i]
          const dy = sim.y[i + 1] - sim.y[i]
          const dist = Math.hypot(dx, dy) || 1e-6
          const diff = (dist - segLen) / dist
          const w1 = i === 0 ? 0 : 0.5
          const w2 = i + 1 === ROPE_NODES - 1 ? 0 : 0.5
          const sum = w1 + w2 || 1
          sim.x[i] += dx * diff * (w1 / sum)
          sim.y[i] += dy * diff * (w1 / sum)
          sim.x[i + 1] -= dx * diff * (w2 / sum)
          sim.y[i + 1] -= dy * diff * (w2 / sum)
        }
      }

      for (let i = 1; i < ROPE_NODES - 1; i++) {
        sim.vx[i] = (sim.x[i] - prevX[i]) / dt
        sim.vy[i] = (sim.y[i] - prevY[i]) / dt
      }

      if (t >= 0.31) {
        snapToRest(false)
        return true
      }
      return false
    }

    const loop = (now: number) => {
      const rawDt = prevNow ? Math.min(0.05, (now - prevNow) / 1000) : 1 / 60
      prevNow = now
      const subCount = Math.max(1, Math.round(rawDt / subDt))
      const dt = rawDt / subCount
      let done = false
      for (let s = 0; s < subCount; s++) {
        if (stepPhysics(dt)) {
          done = true
          break
        }
      }
      drawPixelRope(canvas, sim, waveform, expandedLen, {
        activeStep: isExpanded ? liveDrawRef.current.hoveredStep : null,
        sweepCol: isExpanded && !reduced ? liveDrawRef.current.sweepCol : null,
        pillHoverTick: null,
        stepHoverTick: null,
      })
      if (!done) raf = window.requestAnimationFrame(loop)
    }

    raf = window.requestAnimationFrame(loop)
    return () => window.cancelAnimationFrame(raf)
  }, [isExpanded, expandedLen, reduced, isLive, waveform])

  // Repaint resting canvas when hover/sweep/theme state changes without restarting physics.
  useEffect(() => {
    const canvas = canvasRef.current
    const sim = simRef.current
    if (!canvas || !sim || isLive) return
    if (sim.mode === 'expanding' || sim.mode === 'collapsing') return
    drawPixelRope(canvas, sim, waveform, expandedLen, {
      activeStep: isExpanded ? hoveredStep : null,
      sweepCol: isExpanded && !reduced ? sweepCol : null,
      pillHoverTick: !isExpanded && pillHovered && !reduced ? hoverTick : null,
      stepHoverTick: isExpanded && hoveredStep !== null && !reduced ? hoverTick : null,
    })
  }, [hoveredStep, sweepCol, hoverTick, pillHovered, isExpanded, expandedLen, waveform, reduced, isLive, themeVer])

  // Stage 3 (Ref Frame 3): Once the U-loop uncurls into the vertical gutter (~310ms), sweep accent color down from the top!
  useEffect(() => {
    if (!isExpanded || reduced) return
    let raf = 0
    let startAt = 0
    const delayMs = 310
    const durationMs = 460
    const stepFrame = (now: number) => {
      if (!startAt) startAt = now
      const elapsed = now - startAt
      if (elapsed < delayMs) {
        raf = window.requestAnimationFrame(stepFrame)
        return
      }
      const progress = (elapsed - delayMs) / durationMs
      if (progress >= 1) {
        setSweepCol(null)
        return
      }
      setSweepCol(-2 + progress * (ROPE_NODES + 4))
      raf = window.requestAnimationFrame(stepFrame)
    }
    raf = window.requestAnimationFrame(stepFrame)
    return () => window.cancelAnimationFrame(raf)
  }, [isExpanded, reduced])

  const activeRipple = !reduced && ((!isExpanded && pillHovered) || (isExpanded && hoveredStep !== null))
  useEffect(() => {
    if (!activeRipple) return
    const timer = window.setInterval(() => setHoverTick((prev) => prev + 1), 95)
    return () => window.clearInterval(timer)
  }, [activeRipple])

  if (isLive) {
    return <LiveThinkingTrace steps={steps} reduced={reduced} />
  }

  const toggle = () => {
    const next = !isExpanded
    if (!next) {
      setHoveredStep(null)
      setSweepCol(null)
    }
    if (expanded === undefined) setInternalExpanded(next)
    onExpandedChange?.(next)
  }

  const summary = summarize()
  const detail = steps.length > 1 || Boolean(trace?.verification)

  if (!detail) {
    return (
      <div className="flex items-center gap-2">
        <span className="inline-flex h-9 w-fit items-center rounded-[14px] border border-border-subtle bg-surface-muted/80 px-3 text-label font-medium text-text-secondary">
          <Summary text={summary} status={status} />
        </span>
        {onResume ? <ResumeButton status={status} onResume={onResume} /> : null}
      </div>
    )
  }

  const pillEnter =
    fromLive && !reduced
      ? {
          initial: { opacity: 0.72, scaleX: 1.18, x: 6 },
          animate: { opacity: 1, scaleX: 1, x: 0 },
          transition: { duration: 0.42, ease: EASE_OUT },
        }
      : { initial: false as const }

  return (
    <motion.div
      {...pillEnter}
      style={{ transformOrigin: 'left center' }}
      className="relative flex w-full flex-col items-start"
    >
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={panelId}
          onClick={toggle}
          onPointerEnter={(e) => {
            if (e.pointerType === 'mouse') setPillHovered(true)
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === 'mouse') setPillHovered(false)
          }}
          className="inline-flex h-9 cursor-pointer items-center rounded-[14px] border border-border-subtle bg-surface-muted/85 px-3 text-label font-medium text-text-primary transition-colors duration-150 select-none hover:border-border-strong hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-brand"
        >
          {/* Holds wide briefly (~110ms) on expand while U-loop drops below pill, then contracts smoothly in lockstep with node 0! */}
          <motion.span
            aria-hidden
            initial={false}
            animate={{ width: isExpanded ? 0 : PILL_POCKET_W + 10 }}
            transition={
              reduced
                ? { duration: 0 }
                : isExpanded
                  ? { duration: 0.22, delay: 0.1, ease: EASE_OUT }
                  : { duration: 0.28, ease: EASE_OUT }
            }
            className="block h-5 shrink-0"
          />
          <Summary text={summary} status={status} />
          <motion.span
            aria-hidden
            initial={false}
            animate={{ rotate: isExpanded ? 90 : 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.24, ease: EASE_OUT }}
            className="ml-1.5 inline-flex shrink-0 text-text-secondary"
          >
            <ChevronRight size={14} />
          </motion.span>
        </button>
        {onResume ? <ResumeButton status={status} onResume={onResume} /> : null}
      </div>

      {/* Crisp DPR integer pixel-grid canvas rendering upright squares across pill, U-loop drop, and vertical timeline. */}
      <canvas
        ref={canvasRef}
        aria-hidden
        data-testid="trace-waveform"
        className="pointer-events-none absolute top-0 left-0 z-10 block"
      />

      <AnimatePresence initial={false}>
        {isExpanded ? (
          <motion.div
            id={panelId}
            key="trace-panel"
            initial={reduced ? { opacity: 0.01 } : { height: 0 }}
            animate={reduced ? { opacity: 1 } : { height: 'auto' }}
            exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={
              reduced
                ? { duration: 0.14 }
                : {
                    height: { duration: 0.34, ease: EASE_OUT },
                    opacity: { duration: 0.12 },
                  }
            }
            className="w-full overflow-hidden"
          >
            <div className="pt-3">
              <div className="grid grid-cols-[44px_minmax(0,1fr)] items-stretch gap-x-3">
                <div aria-hidden style={{ width: GUTTER_W }} />
                <ol ref={listRef} className="flex min-w-0 flex-col divide-y divide-border-subtle">
                  {steps.map((step, i) => {
                    const end = steps[i + 1]?.at ?? trace?.endedAt
                    const interrupted = i === steps.length - 1 && status !== 'complete' && status !== 'running'
                    const duration = end && !interrupted ? secondsBetween(step.at, end) : null
                    const isHovered = hoveredStep === i
                    return (
                      <motion.li
                        key={step.phase + step.at}
                        // Stays visually blank (0.004 > 0 keeps synchronous Vitest toBeVisible() valid) during the
                        // U-loop & whip stages (0..290ms), then fades in smoothly as the chain settles vertical (Ref Frame 3).
                        initial={reduced ? false : { opacity: 0.004, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.1 } }}
                        transition={
                          reduced
                            ? { duration: 0 }
                            : { duration: 0.26, delay: 0.29 + i * 0.045, ease: EASE_OUT }
                        }
                        onPointerEnter={(e) => {
                          if (e.pointerType === 'mouse') setHoveredStep(i)
                        }}
                        onPointerLeave={(e) => {
                          if (e.pointerType === 'mouse') setHoveredStep((prev) => (prev === i ? null : prev))
                        }}
                        className="flex flex-col gap-0.5 py-2 first:pt-0.5 last:pb-0.5"
                      >
                        <span
                          className={`text-label leading-snug font-semibold transition-colors duration-150 ${
                            isHovered ? 'text-accent-brand' : 'text-text-primary'
                          }`}
                        >
                          {t(`phase.${step.phase}`)}
                        </span>
                        {duration !== null ? (
                          <span className="text-caption leading-snug text-text-secondary tabular-nums">
                            {t('seconds', { n: duration })}
                          </span>
                        ) : interrupted ? (
                          <span className="text-caption leading-snug text-accent-danger">
                            {status === 'error' ? t('failedPlain') : t('stoppedPlain')}
                          </span>
                        ) : null}
                      </motion.li>
                    )
                  })}
                </ol>
              </div>
              {trace?.verification ? (
                <motion.div
                  initial={reduced ? false : { opacity: 0.004, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.1 } }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { duration: 0.26, delay: 0.3 + steps.length * 0.045, ease: EASE_OUT }
                  }
                >
                  <Verification data={trace.verification} />
                </motion.div>
              ) : null}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </motion.div>
  )

  function summarize(): string {
    const phase = last ? t(`phase.${last.phase}`) : null
    switch (status) {
      case 'running':
        return phase ?? ''
      case 'partial':
        return phase ? t('stopped', { phase }) : t('stoppedPlain')
      case 'error':
        return phase ? t('failed', { phase }) : t('failedPlain')
      case 'complete':
        return trace?.endedAt && steps[0] ? t('took', { duration: t('seconds', { n: secondsBetween(steps[0].at, trace.endedAt) }) }) : ''
    }
  }
}

const LIVE_COLS = 34
const LIVE_ROWS = 7

function LiveThinkingTrace({ steps, reduced }: { steps: TraceStep[]; reduced: boolean }) {
  const t = useTranslations('chat.trace')
  const [tick, setTick] = useState(0)
  const [elapsed, setElapsed] = useState(() => {
    const start = steps[0]?.at ? Date.parse(steps[0].at) : Date.now()
    return Math.max(0, Math.floor((Date.now() - start) / 1000))
  })

  useEffect(() => {
    if (reduced) return
    const timer = window.setInterval(() => setTick((prev) => prev + 1), 110)
    return () => window.clearInterval(timer)
  }, [reduced])

  useEffect(() => {
    const start = steps[0]?.at ? Date.parse(steps[0].at) : Date.now()
    const sync = () => setElapsed(Math.max(0, Math.floor((Date.now() - start) / 1000)))
    sync()
    const timer = window.setInterval(sync, 1000)
    return () => window.clearInterval(timer)
  }, [steps])

  const active = steps.at(-1)
  const completed = steps.slice(0, -1)

  return (
    <div role="status" aria-live="polite" className="flex flex-col items-start gap-2">
      <div className="flex items-center gap-3">
        <LiveMatrixSvg tick={tick} />
        <span className="text-label font-medium text-text-secondary tabular-nums">
          {t('thinking', { duration: t('seconds', { n: elapsed }) })}
        </span>
      </div>
      {completed.length ? (
        <ol className="sr-only">
          {completed.map((step, i) => {
            const end = steps[i + 1]?.at
            const duration = end ? secondsBetween(step.at, end) : null
            return (
              <li key={step.phase + step.at}>
                {t(`phase.${step.phase}`)}
                {duration !== null ? t('seconds', { n: duration }) : null}
              </li>
            )
          })}
        </ol>
      ) : null}
      {active ? (
        <span className="trace-shimmer text-label text-text-secondary">
          {t(`phase.${active.phase}`)}
        </span>
      ) : null}
    </div>
  )
}

function LiveMatrixSvg({ tick }: { tick: number }) {
  const cell = 2.6
  const gap = 1.4
  const step = cell + gap
  const width = LIVE_COLS * step - gap
  const height = LIVE_ROWS * step - gap

  return (
    <svg
      aria-hidden
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="block shrink-0"
    >
      {Array.from({ length: LIVE_COLS }, (_, c) =>
        Array.from({ length: LIVE_ROWS }, (_, r) => {
          const isEdge = c >= LIVE_COLS - 2
          const wave =
            Math.sin(c * 0.42 - tick * 0.48 + r * 0.72) +
            Math.cos(c * 0.23 + r * 1.15 - tick * 0.31) * 0.75
          const density = isEdge ? 0.15 : 0.38 - (c / LIVE_COLS) * 0.55
          const lit = wave > density
          return (
            <rect
              key={`${c}-${r}`}
              x={c * step}
              y={r * step}
              width={cell}
              height={cell}
              rx={0.5}
              className={
                lit
                  ? isEdge
                    ? 'fill-accent-brand'
                    : 'fill-text-primary'
                  : 'fill-border-subtle'
              }
            />
          )
        }),
      )}
    </svg>
  )
}

function ResumeButton({ status, onResume }: { status: ReplyStatus; onResume: () => void }) {
  const t = useTranslations('chat.trace')
  return (
    <Button
      size="sm"
      variant="ghost"
      onPress={onResume}
      className="shrink-0 rounded-full text-label font-medium text-text-primary hover:bg-surface-muted"
    >
      {status === 'error' ? t('retry') : t('resume')}
    </Button>
  )
}

/** One decimal under ten seconds, whole seconds above. */
function secondsBetween(from: string, to: string): number {
  const s = (Date.parse(to) - Date.parse(from)) / 1000
  return s < 10 ? Math.max(0.1, Math.round(s * 10) / 10) : Math.round(s)
}

function Summary({ text, status }: { text: string; status: ReplyStatus }) {
  return (
    <span className={status === 'running' ? 'trace-shimmer' : status === 'error' ? 'text-accent-danger' : 'tabular-nums'}>
      {text}
    </span>
  )
}

/** One city's usual read (its directory page, a few areas, a few sights) fits in about two lines. */
const READING_SHOWN = 8

function Verification({ data }: { data: TraceVerification }) {
  const t = useTranslations('chat.trace')
  const format = useFormatter()
  if (!data.lookups.length && !data.reading.length && !data.grounding) return null
  const titles = data.reading.slice(0, READING_SHOWN).map((page) => page.title)
  const hidden = data.reading.length - titles.length
  return (
    <div className="mt-3 flex flex-col gap-1 border-t border-border-subtle pt-3 text-label">
      <span className="text-caption font-semibold text-text-secondary">{t('verification')}</span>
      <ul className="flex flex-col gap-1 text-text-secondary">
        {titles.length ? (
          <li>{t('reading', { pages: format.list(hidden ? [...titles, t('readingMore', { n: hidden })] : titles) })}</li>
        ) : null}
        {data.lookups.map((lookup, i) => (
          <li key={i} className={lookup.ok ? undefined : 'text-accent-danger'}>
            {t('lookup', {
              subject: lookup.subject ?? lookup.tool,
              time: format.dateTime(new Date(lookup.at), { hour: '2-digit', minute: '2-digit' }),
            })}
            {lookup.ok ? (lookup.count !== null ? ` · ${t('lookupCount', { n: lookup.count })}` : '') : ` · ${t('lookupFailed')}`}
          </li>
        ))}
        {data.grounding ? <li>{t('grounding', data.grounding)}</li> : null}
      </ul>
    </div>
  )
}
