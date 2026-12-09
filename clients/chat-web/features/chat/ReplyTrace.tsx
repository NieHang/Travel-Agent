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

const WAVE_COLS = 30
const WAVE_ROWS = 8
const HALF_PI = Math.PI / 2

// Collapsed horizontal anchor inside the 36px pill (baseline at y=27, 18px peaks pointing up to y=9).
const PILL_ANCHOR_X = 12
const PILL_ANCHOR_Y = 27
const COLLAPSED_W = 64
const COLLAPSED_THICK = 18

// Expanded vertical gutter anchor below the 36px pill + 12px gap (baseline at x=1, 25px peaks pointing right).
const GUTTER_W = 28
const GUTTER_ANCHOR_X = 1
const GUTTER_ANCHOR_Y = 48
const EXPANDED_THICK = 25

const EASE_OUT = [0.22, 1, 0.36, 1] as const

type WaveColumn = {
  height: number
  stepIndex: number
}

type ChainPhysics = {
  initialized: boolean
  ax: number
  vax: number
  ay: number
  vay: number
  len: number
  vlen: number
  thick: number
  vthick: number
  theta: Float64Array
  omega: Float64Array
}

function createChainPhysics(expanded: boolean, expandedLen: number): ChainPhysics {
  const theta = new Float64Array(WAVE_COLS)
  if (expanded) theta.fill(HALF_PI)
  return {
    initialized: true,
    ax: expanded ? GUTTER_ANCHOR_X : PILL_ANCHOR_X,
    vax: 0,
    ay: expanded ? GUTTER_ANCHOR_Y : PILL_ANCHOR_Y,
    vay: 0,
    len: expanded ? expandedLen : COLLAPSED_W,
    vlen: 0,
    thick: expanded ? EXPANDED_THICK : COLLAPSED_THICK,
    vthick: 0,
    theta,
    omega: new Float64Array(WAVE_COLS),
  }
}

function restingColumnTransform(colIndex: number, expanded: boolean, expandedLen: number): string {
  if (!expanded) {
    const seg = COLLAPSED_W / WAVE_COLS
    const mx = PILL_ANCHOR_X + (colIndex + 0.5) * seg
    const my = PILL_ANCHOR_Y
    return `translate(${mx.toFixed(2)} ${my.toFixed(2)}) rotate(0) scale(${seg.toFixed(3)} ${COLLAPSED_THICK})`
  }
  const seg = expandedLen / WAVE_COLS
  const mx = GUTTER_ANCHOR_X
  const my = GUTTER_ANCHOR_Y + (colIndex + 0.5) * seg
  return `translate(${mx.toFixed(2)} ${my.toFixed(2)}) rotate(90) scale(${seg.toFixed(3)} ${EXPANDED_THICK})`
}

/**
 * Maps each recorded phase duration into a contiguous cluster of pixel-bar heights.
 * Longer phases produce taller peaks so the horizontal and hanging vertical chains reflect real timing.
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
  for (let col = 0; col < WAVE_COLS; col++) {
    const stepIndex = Math.min(count - 1, Math.floor((col * count) / WAVE_COLS))
    const sliceStart = Math.floor((stepIndex * WAVE_COLS) / count)
    const sliceEnd = Math.max(sliceStart + 1, Math.floor(((stepIndex + 1) * WAVE_COLS) / count))
    const localPos = (col - sliceStart + 0.5) / (sliceEnd - sliceStart)

    const ratio = (durations[stepIndex] ?? 1) / maxDuration
    const peak = 3 + Math.round(5 * Math.pow(ratio, 0.5))
    const bell = Math.sin(localPos * Math.PI)
    const ripple = Math.sin((col * 1.9 + stepIndex * 1.3) * 1.1) * 0.65
    const height = Math.max(2, Math.min(WAVE_ROWS, Math.round(1.5 + bell * (peak - 1.5) + ripple)))
    columns.push({ height, stepIndex })
  }
  return columns
}

/**
 * Thinking-state visualizer and expandable reasoning trace inside an assistant message.
 * When expanded, the 30-column pixel waveform unfastens on the right and drops like a flexible
 * chain under gravity around its left anchor until it hangs vertically beside the step timeline.
 */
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
  const listRef = useRef<HTMLOListElement>(null)
  const colRefs = useRef<(SVGGElement | null)[]>([])
  const simRef = useRef<ChainPhysics | null>(null)
  const wasLiveRef = useRef(!folded && status === 'running')
  const [fromLive, setFromLive] = useState(false)
  const panelId = useId()

  const steps = useMemo(() => trace?.steps ?? [], [trace?.steps])
  const last = steps.at(-1)
  const isLive = !folded && status === 'running'
  const isExpanded = expanded ?? internalExpanded
  const [listHeight, setListHeight] = useState(() => Math.max(steps.length * 46, 44))
  const expandedLen = Math.max(listHeight, 44)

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

  // Flexible 30-link hanging-chain physics loop: updates the 30 SVG <g> transforms directly at 60-120fps.
  useEffect(() => {
    if (isLive) return
    if (!simRef.current) {
      simRef.current = createChainPhysics(isExpanded, expandedLen)
    }
    const sim = simRef.current

    const writeDom = () => {
      const seg = sim.len / WAVE_COLS
      let cx = sim.ax
      let cy = sim.ay
      for (let i = 0; i < WAVE_COLS; i++) {
        const angle = sim.theta[i]
        const nx = cx + seg * Math.cos(angle)
        const ny = cy + seg * Math.sin(angle)
        const mx = (cx + nx) * 0.5
        const my = (cy + ny) * 0.5
        const deg = (angle * 180) / Math.PI
        const el = colRefs.current[i]
        if (el) {
          el.setAttribute(
            'transform',
            `translate(${mx.toFixed(2)} ${my.toFixed(2)}) rotate(${deg.toFixed(2)}) scale(${seg.toFixed(3)} ${sim.thick.toFixed(2)})`,
          )
        }
        cx = nx
        cy = ny
      }
    }

    const targetAx = isExpanded ? GUTTER_ANCHOR_X : PILL_ANCHOR_X
    const targetAy = isExpanded ? GUTTER_ANCHOR_Y : PILL_ANCHOR_Y
    const targetLen = isExpanded ? expandedLen : COLLAPSED_W
    const targetThick = isExpanded ? EXPANDED_THICK : COLLAPSED_THICK
    const targetAngle = isExpanded ? HALF_PI : 0

    if (reduced) {
      sim.ax = targetAx
      sim.ay = targetAy
      sim.len = targetLen
      sim.thick = targetThick
      sim.vax = sim.vay = sim.vlen = sim.vthick = 0
      sim.theta.fill(targetAngle)
      sim.omega.fill(0)
      writeDom()
      return
    }

    let raf = 0
    let prevTime = 0
    const subDt = 1 / 240

    const stepScalar = (x: number, v: number, target: number, wn: number, zeta: number, dt: number): [number, number] => {
      const a = wn * wn * (target - x) - 2 * zeta * wn * v
      const nv = v + a * dt
      return [x + nv * dt, nv]
    }

    const frame = (now: number) => {
      const rawDt = prevTime ? Math.min(0.05, (now - prevTime) / 1000) : 1 / 60
      prevTime = now
      const stepsCount = Math.max(1, Math.round(rawDt / subDt))
      const dt = rawDt / stepsCount

      for (let s = 0; s < stepsCount; s++) {
        ;[sim.ax, sim.vax] = stepScalar(sim.ax, sim.vax, targetAx, 22, 0.95, dt)
        ;[sim.ay, sim.vay] = stepScalar(sim.ay, sim.vay, targetAy, 22, 0.95, dt)
        ;[sim.len, sim.vlen] = stepScalar(sim.len, sim.vlen, targetLen, isExpanded ? 15 : 20, 0.92, dt)
        ;[sim.thick, sim.vthick] = stepScalar(sim.thick, sim.vthick, targetThick, 18, 0.95, dt)

        for (let i = 0; i < WAVE_COLS; i++) {
          const u = i / (WAVE_COLS - 1)
          // Expanding: upper links drop into vertical fast while lower links drape in a catenary arc and sway gently at the tip.
          // Collapsing: chain reels smoothly up onto the horizontal pill shelf without overshooting above the pill.
          const wn = isExpanded ? 17.5 - u * 9 : 21 - u * 7.5
          const zeta = isExpanded ? 0.78 - u * 0.23 : 0.92
          const accel = wn * wn * (targetAngle - sim.theta[i]) - 2 * zeta * wn * sim.omega[i]
          sim.omega[i] += accel * dt
          sim.theta[i] += sim.omega[i] * dt
        }
      }

      writeDom()

      let settled =
        Math.abs(sim.ax - targetAx) < 0.05 &&
        Math.abs(sim.ay - targetAy) < 0.05 &&
        Math.abs(sim.len - targetLen) < 0.1 &&
        Math.abs(sim.thick - targetThick) < 0.05
      if (settled) {
        for (let i = 0; i < WAVE_COLS; i++) {
          if (Math.abs(sim.theta[i] - targetAngle) > 0.0025 || Math.abs(sim.omega[i]) > 0.02) {
            settled = false
            break
          }
        }
      }

      if (settled) {
        sim.ax = targetAx
        sim.ay = targetAy
        sim.len = targetLen
        sim.thick = targetThick
        sim.vax = sim.vay = sim.vlen = sim.vthick = 0
        sim.theta.fill(targetAngle)
        sim.omega.fill(0)
        writeDom()
        return
      }
      raf = window.requestAnimationFrame(frame)
    }

    raf = window.requestAnimationFrame(frame)
    return () => window.cancelAnimationFrame(raf)
  }, [isExpanded, expandedLen, reduced, isLive])

  // Top-to-bottom accent wave sweeping down the chain as it drapes into place.
  useEffect(() => {
    if (!isExpanded || reduced) return
    let raf = 0
    let startAt = 0
    const delayMs = 90
    const durationMs = 520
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
      setSweepCol(-3 + progress * (WAVE_COLS + 6))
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

  const pillEnter = fromLive && !reduced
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
            animate={{ width: isExpanded ? 0 : COLLAPSED_W + 10 }}
            transition={reduced ? { duration: 0 } : { duration: 0.38, ease: EASE_OUT }}
            className="block h-5 shrink-0"
          />
          <Summary text={summary} status={status} />
          <motion.span
            aria-hidden
            initial={false}
            animate={{ rotate: isExpanded ? 90 : 0 }}
            transition={reduced ? { duration: 0 } : { duration: 0.32, ease: EASE_OUT }}
            className="ml-1.5 inline-flex shrink-0 text-text-secondary"
          >
            <ChevronRight size={14} />
          </motion.span>
        </button>
        {onResume ? <ResumeButton status={status} onResume={onResume} /> : null}
      </div>

      {/* Flexible 30-link pixel chain overlay: each column <g> follows its own joint along the falling rope. */}
      <svg
        aria-hidden
        data-testid="trace-waveform"
        width={GUTTER_W}
        height={GUTTER_ANCHOR_Y + expandedLen}
        className="pointer-events-none absolute top-0 left-0 z-10 block overflow-visible"
      >
        <ChainColumns
          columns={waveform}
          colRefs={colRefs}
          isExpanded={isExpanded}
          expandedLen={expandedLen}
          activeStep={isExpanded ? hoveredStep : null}
          sweepCol={isExpanded && !reduced ? sweepCol : null}
          pillHoverTick={!isExpanded && pillHovered && !reduced ? hoverTick : null}
          stepHoverTick={isExpanded && hoveredStep !== null && !reduced ? hoverTick : null}
        />
      </svg>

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
                : { height: { duration: 0.42, ease: EASE_OUT }, opacity: { duration: 0.16 } }
            }
            className="w-full overflow-hidden"
          >
            <div className="pt-3">
              <div className="grid grid-cols-[28px_minmax(0,1fr)] items-stretch gap-x-3.5">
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
                        // Starts visually transparent (0.004 > 0 keeps synchronous DOM visibility checks valid)
                        // and drops downward in sync as the falling chain passes each row.
                        initial={reduced ? false : { opacity: 0.004, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={
                          reduced
                            ? { duration: 0 }
                            : { duration: 0.28, delay: 0.11 + i * 0.06, ease: EASE_OUT }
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
                  initial={reduced ? false : { opacity: 0.004, y: -5 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { duration: 0.28, delay: 0.12 + steps.length * 0.06, ease: EASE_OUT }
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

function ChainColumns({
  columns,
  colRefs,
  isExpanded,
  expandedLen,
  activeStep,
  sweepCol,
  pillHoverTick,
  stepHoverTick,
}: {
  columns: WaveColumn[]
  colRefs: { current: (SVGGElement | null)[] }
  isExpanded: boolean
  expandedLen: number
  activeStep: number | null
  sweepCol: number | null
  pillHoverTick: number | null
  stepHoverTick: number | null
}) {
  // Unit-space cell dimensions: each <g> is scaled by (segLen, thick) along the chain tangent & normal.
  const unitW = 0.68
  const rowStep = 1 / WAVE_ROWS
  const unitH = rowStep * 0.68
  const padY = (rowStep - unitH) / 2
  const pillGlimmerCol = pillHoverTick !== null ? ((pillHoverTick * 2) % (columns.length + 6)) - 3 : null

  return (
    <>
      {columns.map((col, ci) => {
        const isHoveredSlice = activeStep !== null && col.stepIndex === activeStep
        const isSwept = sweepCol !== null && Math.abs(ci - sweepCol) <= 2.6
        const isPillGlimmer = pillGlimmerCol !== null && Math.abs(ci - pillGlimmerCol) <= 1.8
        const highlighted = isHoveredSlice || isSwept || isPillGlimmer

        const delta =
          isHoveredSlice && stepHoverTick !== null
            ? Math.round(Math.sin(ci * 0.85 - stepHoverTick * 0.65))
            : pillHoverTick !== null
              ? Math.round(Math.sin(ci * 0.55 - pillHoverTick * 0.55) * 0.85)
              : 0
        const barHeight = Math.max(1, Math.min(WAVE_ROWS, col.height + delta))

        return (
          <g
            key={ci}
            ref={(el) => {
              colRefs.current[ci] = el
              if (el && !el.hasAttribute('transform')) {
                el.setAttribute('transform', restingColumnTransform(ci, isExpanded, expandedLen))
              }
            }}
            className={`transition-colors duration-150 ${
              highlighted ? 'fill-accent-brand' : 'fill-text-primary'
            }`}
          >
            {Array.from({ length: barHeight }, (_, ri) => {
              // Grow along -Y in local space: points UP when deg=0° (horizontal pill) and RIGHT when deg=90° (vertical chain).
              const y = -(ri + 1) * rowStep + padY
              return <rect key={ri} x={-unitW / 2} y={y} width={unitW} height={unitH} rx={0.08} />
            })}
          </g>
        )
      })}
    </>
  )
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
