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

const WAVE_COLS = 32
const WAVE_ROWS = 9

// Collapsed pill geometry: 36px pill height, 84px pixel pocket on the left.
const PILL_LEFT_X = 12
const PILL_POCKET_W = 84
const PILL_BASELINE_Y = 25.5
const PILL_ROW_PITCH = 2.2
const COLLAPSED_CELL = 1.75

// Expanded vertical gutter geometry: left spine aligns with the pill label's left edge (border 1px + px-3 12px = 13px).
const REST_LEFT_X = 13
const WAVE_GUTTER_W = 36
const REST_TOP_Y = 48
const EXPANDED_ROW_GAP = 0.8
const EXPANDED_CELL_MAX = 3.0
const EXPANDED_CELL_MIN = 1.5
const EXPANDED_INSET_Y = 2
const MIN_LIST_HEIGHT = 68

// Sub-stepping keeps the stiff underdamped springs numerically identical across 60Hz/120Hz/240Hz displays.
const SUBSTEP_DT = 1 / 240
const MAX_FRAME_DT = 0.05
const SWEEP_BAND_ROWS = 11
const SWEEP_DELAY_MS = 690
const SWEEP_DURATION_MS = 460

const EASE_OUT = [0.22, 1, 0.36, 1] as const

type WaveColumn = {
  height: number
  stepIndex: number
}

type ExpandedGeom = {
  topY: number
  len: number
  cell: number
  rowPitch: number
}

/** Fits all 32 vertical rows inside the measured step list while keeping crisp gaps between squares. */
function computeExpandedGeom(listHeight: number, listTop: number = REST_TOP_Y): ExpandedGeom {
  const usableSpan = Math.max(listHeight - EXPANDED_INSET_Y * 2, MIN_LIST_HEIGHT - EXPANDED_INSET_Y * 2)
  // Keep cell/pitch <= ~0.72 so adjacent vertical rows never fuse on shorter 2-step lists.
  const rawCell = Math.floor((usableSpan / ((WAVE_COLS - 1) / 0.72 + 1)) * 2) / 2
  const cell = Math.max(EXPANDED_CELL_MIN, Math.min(EXPANDED_CELL_MAX, rawCell))
  const len = Math.max(usableSpan - cell, 1)
  return {
    topY: listTop + EXPANDED_INSET_Y + cell * 0.5,
    len,
    cell,
    rowPitch: cell + EXPANDED_ROW_GAP,
  }
}

type PixelParticle = {
  col: number
  row: number
  stepIndex: number
  x: number
  y: number
  vx: number
  vy: number
  cx: number
  cy: number
  ex: number
  ey: number
  size: number
}

type SimMode = 'collapsed' | 'coalescing' | 'expanding' | 'expanded' | 'collapsing'

type ParticleSim = {
  mode: SimMode
  elapsed: number
  particles: PixelParticle[]
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

function createParticleSim(
  columns: WaveColumn[],
  expanded: boolean,
  geom: ExpandedGeom,
  coalesceFromLive: boolean,
): ParticleSim {
  const colPitchC = PILL_POCKET_W / WAVE_COLS
  const colPitchE = geom.len / (WAVE_COLS - 1)
  const particles: PixelParticle[] = []

  for (let col = 0; col < WAVE_COLS; col++) {
    const { height, stepIndex } = columns[col]
    for (let row = 0; row < height; row++) {
      const cx = PILL_LEFT_X + (col + 0.5) * colPitchC
      const cy = PILL_BASELINE_Y - (row + 0.5) * PILL_ROW_PITCH
      const ex = REST_LEFT_X + geom.cell * 0.5 + row * geom.rowPitch
      const ey = geom.topY + col * colPitchE

      if (coalesceFromLive && !expanded) {
        // Seed particles across the wide live-thinking matrix footprint so they stream leftward into the pill.
        const liveX = 10 + (col / (WAVE_COLS - 1)) * 144 + ((row * 7 + col * 3) % 11)
        const liveY = 7 + ((row * 2 + col) % 7) * 3.1
        particles.push({
          col,
          row,
          stepIndex,
          x: liveX,
          y: liveY,
          vx: 0,
          vy: 0,
          cx,
          cy,
          ex,
          ey,
          size: 2.3,
        })
      } else {
        particles.push({
          col,
          row,
          stepIndex,
          x: expanded ? ex : cx,
          y: expanded ? ey : cy,
          vx: 0,
          vy: 0,
          cx,
          cy,
          ex,
          ey,
          size: expanded ? geom.cell : COLLAPSED_CELL,
        })
      }
    }
  }

  const mode: SimMode = expanded ? 'expanded' : coalesceFromLive ? 'coalescing' : 'collapsed'
  return { mode, elapsed: 0, particles }
}

function updateExpandedTargets(sim: ParticleSim, geom: ExpandedGeom) {
  const colPitchE = geom.len / (WAVE_COLS - 1)
  for (const p of sim.particles) {
    p.ex = REST_LEFT_X + geom.cell * 0.5 + p.row * geom.rowPitch
    p.ey = geom.topY + p.col * colPitchE
    if (sim.mode === 'expanded') {
      p.x = p.ex
      p.y = p.ey
      p.size = geom.cell
    }
  }
}

function snapSimToRest(sim: ParticleSim, expanded: boolean, expandedCell: number) {
  sim.mode = expanded ? 'expanded' : 'collapsed'
  sim.elapsed = 0
  const targetSize = expanded ? expandedCell : COLLAPSED_CELL
  for (const p of sim.particles) {
    p.x = expanded ? p.ex : p.cx
    p.y = expanded ? p.ey : p.cy
    p.vx = 0
    p.vy = 0
    p.size = targetSize
  }
}

function stepParticleSim(sim: ParticleSim, frameDt: number, expandedCell: number): boolean {
  const steps = Math.max(1, Math.ceil(frameDt / SUBSTEP_DT))
  const dt = frameDt / steps

  for (let s = 0; s < steps; s++) {
    sim.elapsed += dt
    const t = sim.elapsed

    if (sim.mode === 'expanding') {
      // Staggered left-to-right launch where Y leads X by ~135ms:
      // forms an open-top U-loop (~220ms), J-hook (~380ms), and ~12px leftward whip to the pill's left edge (~560ms)
      // without clipping x<0, while asymmetric return damping settles the spine straight under the pill label (~780ms).
      const omegaY = 15.5
      const zetaY = 0.86
      const omegaXOut = 12.2
      const zetaXOut = 0.52
      const omegaXReturn = 17.5
      const zetaXReturn = 0.96

      for (const p of sim.particles) {
        const u = p.col / (WAVE_COLS - 1)
        const delayY = u * 0.21 + p.row * 0.002
        const delayX = delayY + 0.135 + p.row * 0.011

        if (t >= delayY) {
          const dy = p.ey - p.y
          const ay = omegaY * omegaY * dy - 2 * zetaY * omegaY * p.vy
          p.vy += ay * dt
          p.y += p.vy * dt
        }

        if (t >= delayX) {
          const dx = p.ex - p.x
          const rebounding = dx > 0 && p.vx >= 0
          const w = rebounding ? omegaXReturn : omegaXOut
          const z = rebounding ? zetaXReturn : zetaXOut
          const ax = w * w * dx - 2 * z * w * p.vx
          p.vx += ax * dt
          p.x += p.vx * dt
        }

        const sizeP = clamp01((t - delayY) / 0.24)
        p.size = COLLAPSED_CELL + (expandedCell - COLLAPSED_CELL) * sizeP
      }
    } else if (sim.mode === 'collapsing') {
      // Nearly simultaneous critically-damped return produces a clear ~320ms 45° diagonal streaming ribbon back into the pill.
      const omega = 16.5
      const zeta = 0.88
      for (const p of sim.particles) {
        const u = p.col / (WAVE_COLS - 1)
        const delay = u * 0.055 + p.row * 0.003
        if (t >= delay) {
          const dx = p.cx - p.x
          const dy = p.cy - p.y
          const ax = omega * omega * dx - 2 * zeta * omega * p.vx
          const ay = omega * omega * dy - 2 * zeta * omega * p.vy
          p.vx += ax * dt
          p.vy += ay * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
        }
        const sizeP = clamp01((t - delay) / 0.22)
        p.size = expandedCell + (COLLAPSED_CELL - expandedCell) * sizeP
      }
    } else if (sim.mode === 'coalescing') {
      // Live thinking matrix coalesces leftward into the compact pill waveform.
      const omega = 16
      const zeta = 0.88
      for (const p of sim.particles) {
        const u = p.col / (WAVE_COLS - 1)
        const delay = u * 0.12 + p.row * 0.006
        if (t >= delay) {
          const dx = p.cx - p.x
          const dy = p.cy - p.y
          const ax = omega * omega * dx - 2 * zeta * omega * p.vx
          const ay = omega * omega * dy - 2 * zeta * omega * p.vy
          p.vx += ax * dt
          p.vy += ay * dt
          p.x += p.vx * dt
          p.y += p.vy * dt
        }
        const sizeP = clamp01((t - delay) / 0.26)
        p.size = 2.3 + (COLLAPSED_CELL - 2.3) * sizeP
      }
    }
  }

  const minWait = sim.mode === 'expanding' ? 0.68 : sim.mode === 'coalescing' ? 0.44 : 0.3
  if (sim.elapsed < minWait) return false

  let maxErr = 0
  let maxVel = 0
  const toExpanded = sim.mode === 'expanding'
  for (const p of sim.particles) {
    const tx = toExpanded ? p.ex : p.cx
    const ty = toExpanded ? p.ey : p.cy
    const err = Math.abs(tx - p.x) + Math.abs(ty - p.y)
    const vel = Math.abs(p.vx) + Math.abs(p.vy)
    if (err > maxErr) maxErr = err
    if (vel > maxVel) maxVel = vel
  }

  const maxTime = sim.mode === 'expanding' ? 1.15 : 0.75
  if ((maxErr < 0.25 && maxVel < 2.5) || sim.elapsed >= maxTime) {
    snapSimToRest(sim, toExpanded, expandedCell)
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
  for (let col = 0; col < WAVE_COLS; col++) {
    const stepIndex = Math.min(count - 1, Math.floor((col * count) / WAVE_COLS))
    const sliceStart = Math.floor((stepIndex * WAVE_COLS) / count)
    const sliceEnd = Math.max(sliceStart + 1, Math.floor(((stepIndex + 1) * WAVE_COLS) / count))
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
function drawParticleWave(
  canvas: HTMLCanvasElement,
  sim: ParticleSim,
  columns: WaveColumn[],
  geom: ExpandedGeom,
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
  const cssW = 180
  const expandedBottom = Math.ceil(geom.topY + geom.len + geom.cell * 0.5)
  const cssH =
    sim.mode === 'collapsed' || sim.mode === 'coalescing'
      ? 44
      : Math.max(44, expandedBottom + (sim.mode === 'expanded' ? EXPANDED_INSET_Y : 8))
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

  // Hover ripple in collapsed rest state adds a subtle live shimmer across columns.
  if (sim.mode === 'collapsed' && opts.pillHoverTick !== null) {
    const colPitchC = PILL_POCKET_W / WAVE_COLS
    const glimmer = ((opts.pillHoverTick * 2) % (columns.length + 6)) - 3
    for (let c = 0; c < WAVE_COLS; c++) {
      const col = columns[c]
      const delta = Math.round(Math.sin(c * 0.55 - opts.pillHoverTick * 0.55) * 0.85)
      const h = Math.max(1, Math.min(WAVE_ROWS, col.height + delta))
      ctx.fillStyle = Math.abs(c - glimmer) <= 1.8 ? accentColor : inkColor
      const cx = PILL_LEFT_X + (c + 0.5) * colPitchC
      const drawX = Math.round((cx - COLLAPSED_CELL * 0.5) * 2) / 2
      for (let r = 0; r < h; r++) {
        const cy = PILL_BASELINE_Y - (r + 0.5) * PILL_ROW_PITCH
        const drawY = Math.round((cy - COLLAPSED_CELL * 0.5) * 2) / 2
        ctx.fillRect(drawX, drawY, COLLAPSED_CELL, COLLAPSED_CELL)
      }
    }
    return
  }

  // Hover ripple on a specific expanded step subtly breathes that step's bars in accent blue.
  if (sim.mode === 'expanded' && opts.activeStep !== null && opts.stepHoverTick !== null) {
    const colPitchE = geom.len / (WAVE_COLS - 1)
    for (let c = 0; c < WAVE_COLS; c++) {
      const col = columns[c]
      const isHovered = col.stepIndex === opts.activeStep
      const isSwept = opts.sweepCol !== null && c <= opts.sweepCol && c >= opts.sweepCol - SWEEP_BAND_ROWS
      const delta = isHovered ? Math.round(Math.sin(c * 0.85 - opts.stepHoverTick * 0.65)) : 0
      const h = Math.max(1, Math.min(WAVE_ROWS, col.height + delta))
      ctx.fillStyle = isHovered || isSwept ? accentColor : inkColor
      const drawY = Math.round((geom.topY + c * colPitchE - geom.cell * 0.5) * 2) / 2
      for (let r = 0; r < h; r++) {
        const drawX = Math.round((REST_LEFT_X + r * geom.rowPitch) * 2) / 2
        ctx.fillRect(drawX, drawY, geom.cell, geom.cell)
      }
    }
    return
  }

  // General per-pixel draw used for coalescing, expanding, collapsing, and crisp static rest frames.
  for (const p of sim.particles) {
    const isHovered = opts.activeStep !== null && p.stepIndex === opts.activeStep
    const isSwept =
      opts.sweepCol !== null && p.col <= opts.sweepCol && p.col >= opts.sweepCol - SWEEP_BAND_ROWS
    ctx.fillStyle = isHovered || isSwept ? accentColor : inkColor
    const sz = Math.round(p.size * 2) / 2
    const drawX = Math.round((p.x - sz * 0.5) * 2) / 2
    const drawY = Math.round((p.y - sz * 0.5) * 2) / 2
    ctx.fillRect(drawX, drawY, sz, sz)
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
  const containerRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const simRef = useRef<ParticleSim | null>(null)
  const prevExpandedRef = useRef<boolean | null>(null)
  const prevWaveRef = useRef<WaveColumn[] | null>(null)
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
  const [measuredBox, setMeasuredBox] = useState<{ height: number; top: number } | null>(null)
  const listHeight = measuredBox?.height ?? Math.max(steps.length * 46, MIN_LIST_HEIGHT)
  const listTop = measuredBox?.top ?? REST_TOP_Y
  const geom = useMemo(() => computeExpandedGeom(listHeight, listTop), [listHeight, listTop])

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
      const rect = el.getBoundingClientRect()
      const height = Math.round(rect.height)
      if (height <= 0) return
      const container = containerRef.current
      const top = container ? Math.round(rect.top - container.getBoundingClientRect().top) : REST_TOP_Y
      setMeasuredBox((prev) => (prev && prev.height === height && prev.top === top ? prev : { height, top }))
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

    if (!simRef.current || prevWaveRef.current !== waveform) {
      simRef.current = createParticleSim(waveform, isExpanded, geom, fromLive && !reduced)
      prevExpandedRef.current = isExpanded
      prevWaveRef.current = waveform
    }
    const sim = simRef.current
    updateExpandedTargets(sim, geom)

    if (prevExpandedRef.current !== isExpanded) {
      prevExpandedRef.current = isExpanded
      sim.elapsed = 0
      sim.mode = reduced ? (isExpanded ? 'expanded' : 'collapsed') : isExpanded ? 'expanding' : 'collapsing'
    }

    if (reduced || sim.mode === 'collapsed' || sim.mode === 'expanded') {
      snapSimToRest(sim, isExpanded, geom.cell)
      const cur = liveDrawRef.current
      drawParticleWave(canvas, sim, waveform, geom, {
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
      const dt = prevNow ? Math.min(MAX_FRAME_DT, (now - prevNow) / 1000) : 1 / 60
      prevNow = now
      const done = stepParticleSim(sim, dt, geom.cell)
      const cur = liveDrawRef.current
      drawParticleWave(canvas, sim, waveform, geom, {
        activeStep: isExpanded ? cur.hoveredStep : null,
        sweepCol: isExpanded && !reduced ? cur.sweepCol : null,
        pillHoverTick: null,
        stepHoverTick: null,
      })
      if (!done) raf = window.requestAnimationFrame(loop)
    }

    raf = window.requestAnimationFrame(loop)
    return () => window.cancelAnimationFrame(raf)
  }, [isExpanded, geom, reduced, isLive, waveform, fromLive])

  useEffect(() => {
    const canvas = canvasRef.current
    const sim = simRef.current
    if (!canvas || !sim || isLive) return
    if (sim.mode === 'expanding' || sim.mode === 'collapsing' || sim.mode === 'coalescing') return
    drawParticleWave(canvas, sim, waveform, geom, {
      activeStep: isExpanded ? hoveredStep : null,
      sweepCol: isExpanded && !reduced ? sweepCol : null,
      pillHoverTick: !isExpanded && pillHovered && !reduced ? hoverTick : null,
      stepHoverTick: isExpanded && hoveredStep !== null && !reduced ? hoverTick : null,
    })
  }, [hoveredStep, sweepCol, hoverTick, pillHovered, isExpanded, geom, waveform, reduced, isLive, themeVer])

  // Top-down accent color band sweeps cleanly from row 0 to row 31 right as the waveform straightens (~465ms).
  useEffect(() => {
    if (!isExpanded || reduced) return
    let raf = 0
    let startAt = 0
    const stepFrame = (now: number) => {
      if (!startAt) startAt = now
      const elapsed = now - startAt
      if (elapsed < SWEEP_DELAY_MS) {
        raf = window.requestAnimationFrame(stepFrame)
        return
      }
      const progress = (elapsed - SWEEP_DELAY_MS) / SWEEP_DURATION_MS
      if (progress >= 1) {
        setSweepCol(null)
        return
      }
      setSweepCol(progress * (WAVE_COLS + SWEEP_BAND_ROWS))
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
          initial: { opacity: 0.25 },
          animate: { opacity: 1 },
          transition: { duration: 0.3, ease: EASE_OUT },
        }
      : { initial: false as const }

  return (
    <motion.div
      ref={containerRef}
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
                  ? { duration: 0.26, delay: 0.22, ease: EASE_OUT }
                  : { duration: 0.3, ease: EASE_OUT }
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
                    height: { duration: 0.48, ease: EASE_OUT },
                    opacity: { duration: 0.1 },
                  }
            }
            className="w-full overflow-hidden"
          >
            <div className="pt-3 pl-[13px]">
              <div className="grid grid-cols-[36px_minmax(0,1fr)] items-stretch gap-x-3">
                <div aria-hidden style={{ width: WAVE_GUTTER_W }} />
                <ol ref={listRef} className="flex min-h-[68px] min-w-0 flex-col divide-y divide-border-subtle">
                  {steps.map((step, i) => {
                    const end = steps[i + 1]?.at ?? trace?.endedAt
                    const interrupted = i === steps.length - 1 && status !== 'complete' && status !== 'running'
                    const duration = end && !interrupted ? secondsBetween(step.at, end) : null
                    const isHovered = hoveredStep === i
                    return (
                      <motion.li
                        key={step.phase + step.at}
                        // Stays visually blank (0.004 satisfies jsdom visibility) during the drop & whip,
                        // then fades in softly right as the waveform straightens (~690ms).
                        initial={reduced ? false : { opacity: 0.004 }}
                        animate={{ opacity: 1 }}
                        exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.09 } }}
                        transition={
                          reduced
                            ? { duration: 0 }
                            : { duration: 0.28, delay: 0.69 + i * 0.03, ease: EASE_OUT }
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
                  initial={reduced ? false : { opacity: 0.004 }}
                  animate={{ opacity: 1 }}
                  exit={reduced ? undefined : { opacity: 0, transition: { duration: 0.08 } }}
                  transition={
                    reduced
                      ? { duration: 0 }
                      : { duration: 0.28, delay: 0.69 + steps.length * 0.03, ease: EASE_OUT }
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
