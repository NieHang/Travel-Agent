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
const PILL_H = 36
const PILL_PAD_X = 12
const COLLAPSED_W = 64
const COLLAPSED_H = 18
const GUTTER_W = 28
const EXPANDED_GAP_Y = 12
const WAVE_THICKNESS = 26
const EASE_OUT = [0.23, 1, 0.32, 1] as const
const WAVE_SPRING = { type: 'spring' as const, stiffness: 280, damping: 27, mass: 0.9 }

type WaveColumn = {
  height: number
  stepIndex: number
}

/**
 * Maps each recorded phase duration into a contiguous cluster of pixel-bar heights.
 * Longer phases produce taller peaks so the horizontal and rotated vertical waveforms reflect real timing.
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
 * While running with no text yet it displays a live rippling pixel matrix; once folded it
 * becomes a compact pill whose pixel waveform detaches and rotates 90° into the left timeline gutter.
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
  const listRef = useRef<HTMLOListElement>(null)
  const panelId = useId()

  const steps = useMemo(() => trace?.steps ?? [], [trace?.steps])
  const last = steps.at(-1)
  const isExpanded = expanded ?? internalExpanded
  const [listHeight, setListHeight] = useState(() => Math.max(steps.length * 46, 44))

  const waveform = useMemo(() => buildWaveform(steps, trace?.endedAt), [steps, trace?.endedAt])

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

  if (!folded && status === 'running') {
    return <LiveThinkingTrace steps={steps} reduced={reduced} />
  }

  const toggle = () => {
    const next = !isExpanded
    if (!next) setHoveredStep(null)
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

  const baseW = Math.max(listHeight, 44)
  const baseH = WAVE_THICKNESS
  const cxCollapsed = PILL_PAD_X + COLLAPSED_W / 2
  const cyCollapsed = PILL_H / 2
  const cxExpanded = baseH / 2
  const cyExpanded = PILL_H + EXPANDED_GAP_Y + baseW / 2

  const waveTarget = isExpanded
    ? {
        x: cxExpanded - baseW / 2,
        y: cyExpanded - baseH / 2,
        rotate: 90,
        scaleX: 1,
        scaleY: 1,
      }
    : {
        x: cxCollapsed - baseW / 2,
        y: cyCollapsed - baseH / 2,
        rotate: 0,
        scaleX: COLLAPSED_W / baseW,
        scaleY: COLLAPSED_H / baseH,
      }

  return (
    <div className="relative flex w-full flex-col items-start">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-expanded={isExpanded}
          aria-controls={panelId}
          onClick={toggle}
          className="inline-flex h-9 cursor-pointer items-center rounded-[14px] border border-border-subtle bg-surface-muted/85 px-3 text-label font-medium text-text-primary transition-colors duration-150 select-none hover:border-border-strong hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-brand"
        >
          <motion.span
            aria-hidden
            initial={false}
            animate={{ width: isExpanded ? 0 : COLLAPSED_W + 10 }}
            transition={reduced ? { duration: 0 } : { duration: 0.28, ease: EASE_OUT }}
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

      {/* Single pixel waveform that physically rotates +90° out of the pill into the left gutter. */}
      <motion.div
        aria-hidden
        data-testid="trace-waveform"
        initial={false}
        animate={waveTarget}
        transition={reduced ? { duration: 0 } : WAVE_SPRING}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: baseW,
          height: baseH,
          transformOrigin: 'center center',
          pointerEvents: 'none',
          zIndex: 10,
        }}
      >
        <WaveformSvg
          columns={waveform}
          width={baseW}
          height={baseH}
          activeStep={isExpanded ? hoveredStep : null}
        />
      </motion.div>

      <AnimatePresence initial={false}>
        {isExpanded ? (
          <motion.div
            id={panelId}
            key="trace-panel"
            initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
            animate={reduced ? { opacity: 1 } : { height: 'auto', opacity: 1 }}
            exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
            transition={reduced ? { duration: 0.14 } : { duration: 0.28, ease: EASE_OUT }}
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
                      <li
                        key={step.phase + step.at}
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
                      </li>
                    )
                  })}
                </ol>
              </div>
              {trace?.verification ? <Verification data={trace.verification} /> : null}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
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

function WaveformSvg({
  columns,
  width,
  height,
  activeStep,
}: {
  columns: WaveColumn[]
  width: number
  height: number
  activeStep: number | null
}) {
  const dx = width / columns.length
  const dy = height / WAVE_ROWS
  const cellW = Math.max(1.8, dx * 0.68)
  const cellH = Math.max(1.8, dy * 0.68)
  const padX = (dx - cellW) / 2
  const padY = (dy - cellH) / 2

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="block overflow-visible"
    >
      {columns.map((col, ci) => {
        const highlighted = activeStep !== null && col.stepIndex === activeStep
        const x = ci * dx + padX
        return (
          <g
            key={ci}
            className={`transition-colors duration-150 ${
              highlighted ? 'fill-accent-brand' : 'fill-text-primary'
            }`}
          >
            {Array.from({ length: col.height }, (_, ri) => {
              const y = height - (ri + 1) * dy + padY
              return <rect key={ri} x={x} y={y} width={cellW} height={cellH} rx={0.55} />
            })}
          </g>
        )
      })}
    </svg>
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
