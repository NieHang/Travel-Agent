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

const ROPE_NODES = 32
const WAVE_ROWS = 9

// Collapsed pill geometry (36px tall pill, 74px horizontal pixel pocket on the left).
const PILL_LEFT_X = 12
const PILL_POCKET_W = 74
const PILL_RIGHT_X = PILL_LEFT_X + PILL_POCKET_W
const PILL_BASELINE_Y = 26.5

// Expanded vertical gutter geometry: spine rests at x=18 (aligned under pill inner text),
// leaving [1..18px] on the left for Stage 1's leftward whip without clipping.
const GUTTER_W = 50
const REST_X = 18
const REST_TOP_Y = 50
const EXPAND_DURATION = 0.45
const COLLAPSE_DURATION = 0.28

const EASE_OUT = [0.22, 1, 0.36, 1] as const

type WaveColumn = {
  height: number
  stepIndex: number
}

type RopeSim = {
  mode: 'collapsed' | 'expanding' | 'expanded' | 'collapsing'
  elapsed: number
  alpha: number
  fromAlpha: number
  whip: number
  revealFront: number
  x: Float64Array
  y: Float64Array
  fill: Float64Array
  fromX: Float64Array
  fromY: Float64Array
  fromFill: Float64Array
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)
const easeOutCubic = (t: number) => 1 - Math.pow(1 - clamp01(t), 3)
const smoothstep = (t: number) => {
  const c = clamp01(t)
  return c * c * (3 - 2 * c)
}

/**
 * Single non-negative leftward whip pulse:
 * Stage 1 (85ms -> 215ms): whips out to the left (0 -> 1.0).
 * Stage 2 (215ms -> 450ms): straightens smoothly back to vertical center (1.0 -> 0.0) with zero rightward bounce.
 */
function singleLeftWhipPulse(t: number): number {
  if (t <= 0.085 || t >= EXPAND_DURATION) return 0
  if (t < 0.215) return smoothstep((t - 0.085) / 0.13)
  const back = clamp01((t - 0.215) / (EXPAND_DURATION - 0.215))
  const c = 1 - back
  return c * c * (3 - 2 * c)
}

function createRopeSim(expanded: boolean, expandedLen: number): RopeSim {
  const x = new Float64Array(ROPE_NODES)
  const y = new Float64Array(ROPE_NODES)
  const fill = new Float64Array(ROPE_NODES)
  fill.fill(1)
  for (let i = 0; i < ROPE_NODES; i++) {
    const u = i / (ROPE_NODES - 1)
    if (expanded) {
      x[i] = REST_X
      y[i] = REST_TOP_Y + u * expandedLen
    } else {
      x[i] = PILL_RIGHT_X - u * PILL_POCKET_W
      y[i] = PILL_BASELINE_Y
    }
  }
  const alpha = expanded ? 1 : 0
  return {
    mode: expanded ? 'expanded' : 'collapsed',
    elapsed: 1,
    alpha,
    fromAlpha: alpha,
    whip: 0,
    revealFront: 1,
    x,
    y,
    fill,
    fromX: Float64Array.from(x),
    fromY: Float64Array.from(y),
    fromFill: Float64Array.from(fill),
  }
}

function stepRopeTrajectory(sim: RopeSim, dt: number, expandedLen: number): boolean {
  sim.elapsed += dt
  const t = sim.elapsed

  if (sim.mode === 'expanding') {
    const pAlpha = smoothstep(t / 0.135)
    sim.alpha = sim.fromAlpha + (1 - sim.fromAlpha) * pAlpha
    const whipPulse = singleLeftWhipPulse(t)
    sim.whip = whipPulse

    // Stage 1: only a partial front unspools initially (~62% -> 95% during the whip), completing 100% during Stage 2 return.
    sim.revealFront = Math.min(1, 0.62 + 0.38 * easeOutCubic(t / 0.26))

    for (let i = 0; i < ROPE_NODES; i++) {
      const u = i / (ROPE_NODES - 1)
      const yEnd = REST_TOP_Y + u * expandedLen

      // Middle drops first to form the U-hook (~90ms) while left tip lags 65ms behind, then uncurls monotonically downward.
      const delayY = 0.065 * Math.pow(u, 2.5)
      const durY = 0.18 + 0.04 * u - 0.065 * Math.sin(u * Math.PI)
      const py = easeOutCubic((t - delayY) / durY)
      sim.y[i] = sim.fromY[i] + (yEnd - sim.fromY[i]) * py

      const slideP = smoothstep((t - 0.065) / 0.16)
      const xBase = sim.fromX[i] + (REST_X - sim.fromX[i]) * slideP
      const whip = -17 * Math.pow(u, 1.25) * whipPulse
      sim.x[i] = xBase + whip

      // Stage 1 -> Stage 2 bar loading:
      // While whipping out (t < 215ms), bars are only partially loaded (tapering to 1 pixel at the whipping tip!).
      // As the chain straightens back to center (200ms -> 445ms), all progress bar segments grow out to 100%.
      const earlyPartial = Math.max(0.08, (1 - u / Math.max(0.05, sim.revealFront)) * 0.56)
      const returnGrow = smoothstep((t - (0.195 + u * 0.115)) / 0.135)
      sim.fill[i] = earlyPartial + (1 - earlyPartial) * returnGrow
    }

    if (t >= EXPAND_DURATION) {
      sim.mode = 'expanded'
      sim.alpha = 1
      sim.whip = 0
      sim.revealFront = 1
      sim.fill.fill(1)
      for (let i = 0; i < ROPE_NODES; i++) {
        const u = i / (ROPE_NODES - 1)
        sim.x[i] = REST_X
        sim.y[i] = REST_TOP_Y + u * expandedLen
      }
      return true
    }
    return false
  }

  // Collapsing: smoothly reels the vertical column back into the horizontal pill pocket.
  const p = clamp01(t / COLLAPSE_DURATION)
  const eX = smoothstep(p)
  sim.alpha = sim.fromAlpha * (1 - smoothstep(clamp01((p - 0.25) / 0.75)))
  sim.whip = 0
  sim.revealFront = 1

  for (let i = 0; i < ROPE_NODES; i++) {
    const u = i / (ROPE_NODES - 1)
    const xEnd = PILL_RIGHT_X - u * PILL_POCKET_W
    const eY = easeOutCubic(clamp01((t - u * 0.045) / (COLLAPSE_DURATION - 0.045)))
    sim.x[i] = sim.fromX[i] + (xEnd - sim.fromX[i]) * eX
    sim.y[i] = sim.fromY[i] + (PILL_BASELINE_Y - sim.fromY[i]) * eY
    sim.fill[i] = sim.fromFill[i] + (1 - sim.fromFill[i]) * eX
  }

  if (t >= COLLAPSE_DURATION) {
    sim.mode = 'collapsed'
    sim.alpha = 0
    sim.whip = 0
    sim.revealFront = 1
    sim.fill.fill(1)
    for (let i = 0; i < ROPE_NODES; i++) {
      const u = i / (ROPE_NODES - 1)
      sim.x[i] = PILL_RIGHT_X - u * PILL_POCKET_W
      sim.y[i] = PILL_BASELINE_Y
    }
    return true
  }
  return false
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
 * Renders every pixel as a crisp upright axis-aligned square on a DPR-scaled canvas.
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
  const cssW = 150
  const cssH = Math.max(140, REST_TOP_Y + expandedLen + 40)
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

  if (sim.mode === 'collapsed') {
    const colPitch = PILL_POCKET_W / ROPE_NODES
    const rowPitch = 2.25
    const cellW = Math.max(1.5, colPitch - 0.8)
    const cellH = 1.6
    for (let i = 0; i < ROPE_NODES; i++) {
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

  const a = sim.alpha
  const theta = a * (Math.PI / 2)
  const dirX = Math.sin(theta)
  const dirY = -Math.cos(theta)

  const barPitch = 2.35 + 1.65 * a
  const cellSize = Math.round((1.7 + 1.3 * a) * 2) / 2

  for (let i = 0; i < ROPE_NODES; i++) {
    const u = i / (ROPE_NODES - 1)
    if (sim.mode === 'expanding' && u > sim.revealFront) continue

    const col = columns[i]
    const isHoveredSlice = opts.activeStep !== null && col.stepIndex === opts.activeStep
    // Stage 3 top-down color flash uses a generous ~8-row luminous band matching Reference Image 3.
    const isSwept = opts.sweepCol !== null && i <= opts.sweepCol && i >= opts.sweepCol - 8.5
    const highlighted = isHoveredSlice || isSwept

    const delta =
      isHoveredSlice && opts.stepHoverTick !== null
        ? Math.round(Math.sin(i * 0.85 - opts.stepHoverTick * 0.65))
        : 0
    const fullH = Math.max(1, Math.min(WAVE_ROWS, col.height + delta))
    const curH =
      sim.mode === 'expanded'
        ? fullH
        : Math.max(1, Math.min(fullH, Math.round(1 + (fullH - 1) * sim.fill[i])))

    ctx.fillStyle = highlighted ? accentColor : inkColor
    const baseX = Math.round(sim.x[i] * 2) / 2
    const baseY = Math.round(sim.y[i] * 2) / 2
    // During the leftward whip, the leading spine pixel (r=0) pulls ~3px ahead of the trailing bar body (Ref Image 2),
    // then closes flush as the chain straightens in Stage 2.
    const spineLeadGap = sim.whip * 3.0 * smoothstep((u - 0.15) / 0.3)

    for (let r = 0; r < curH; r++) {
      const extraLag = r > 0 ? spineLeadGap : 0
      const dx = Math.round((baseX + (r * barPitch + extraLag) * dirX) * 2) / 2
      const dy = Math.round((baseY + (r * barPitch + extraLag) * dirY) * 2) / 2
      ctx.fillRect(dx, dy, cellSize, cellSize)
    }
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
  const prevExpandedRef = useRef<boolean | null>(null)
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
      sim.fromX.set(sim.x)
      sim.fromY.set(sim.y)
      sim.fromFill.set(sim.fill)
      sim.fromAlpha = sim.alpha
      sim.elapsed = 0
      sim.mode = reduced ? (isExpanded ? 'expanded' : 'collapsed') : isExpanded ? 'expanding' : 'collapsing'
    }

    const snapToRest = (exp: boolean) => {
      sim.mode = exp ? 'expanded' : 'collapsed'
      sim.alpha = exp ? 1 : 0
      sim.fromAlpha = sim.alpha
      sim.whip = 0
      sim.revealFront = 1
      sim.fill.fill(1)
      sim.fromFill.fill(1)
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
      sim.fromX.set(sim.x)
      sim.fromY.set(sim.y)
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

    const loop = (now: number) => {
      const dt = prevNow ? Math.min(0.05, (now - prevNow) / 1000) : 1 / 60
      prevNow = now
      const done = stepRopeTrajectory(sim, dt, expandedLen)
      const cur = liveDrawRef.current
      drawPixelRope(canvas, sim, waveform, expandedLen, {
        activeStep: isExpanded ? cur.hoveredStep : null,
        sweepCol: isExpanded && !reduced ? cur.sweepCol : null,
        pillHoverTick: null,
        stepHoverTick: null,
      })
      if (!done) raf = window.requestAnimationFrame(loop)
    }

    raf = window.requestAnimationFrame(loop)
    return () => window.cancelAnimationFrame(raf)
  }, [isExpanded, expandedLen, reduced, isLive, waveform])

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

  // Stage 3 ("最后颜色从高到低闪出来"):
  // Starts strictly AFTER Stage 2 straightening & bar-fill finish (~455ms), flashing from row 0 down to row 31!
  useEffect(() => {
    if (!isExpanded || reduced) return
    let raf = 0
    let startAt = 0
    const delayMs = Math.round(EXPAND_DURATION * 1000) + 10 // 460ms: chain is 100% straight and all bars are 100% loaded!
    const durationMs = 380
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
      setSweepCol(progress * (ROPE_NODES + 8.5))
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
          <motion.span
            aria-hidden
            initial={false}
            animate={{ width: isExpanded ? 0 : PILL_POCKET_W + 10 }}
            transition={
              reduced
                ? { duration: 0 }
                : isExpanded
                  ? { duration: 0.17, delay: 0.065, ease: EASE_OUT }
                  : { duration: 0.26, ease: EASE_OUT }
            }
            className="block h-5 shrink-0"
          />
          <Summary text={summary} status={status} />
          <motion.span
            aria-hidden
            initial={false}
            animate={{ rotate: isExpanded ? 90 : 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.22, ease: EASE_OUT }}
            className="ml-1.5 inline-flex shrink-0 text-text-secondary"
          >
            <ChevronRight size={14} />
          </motion.span>
        </button>
        {onResume ? <ResumeButton status={status} onResume={onResume} /> : null}
      </div>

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
                    height: { duration: 0.32, ease: EASE_OUT },
                    opacity: { duration: 0.12 },
                  }
            }
            className="w-full overflow-hidden"
          >
            <div className="pt-3">
              <div className="grid grid-cols-[50px_minmax(0,1fr)] items-stretch gap-x-3">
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
                        // Appears during Stage 2 return (235ms -> 445ms) right alongside the progress bars filling in!
                        initial={reduced ? false : { opacity: 0.004, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.1 } }}
                        transition={
                          reduced
                            ? { duration: 0 }
                            : { duration: 0.22, delay: 0.24 + i * 0.04, ease: EASE_OUT }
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
                      : { duration: 0.22, delay: 0.25 + steps.length * 0.04, ease: EASE_OUT }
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
