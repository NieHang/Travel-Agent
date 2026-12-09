'use client'
import { memo, useLayoutEffect, useRef, useState } from 'react'
import { ComponentRenderer, type ComponentMode } from '@/components/ai-ui/ComponentRenderer'
import { Markdown } from '@/components/ui/Markdown'

import { useReducedMotion } from '@/lib/use-reduced-motion'

import type { Message } from '@autix/contracts'
import { animate, motion, type MotionProps } from 'motion/react'
import { enter } from '@/lib/motion'
import { ReplyTrace, type ReplyStatus, type ReplyTraceData } from './ReplyTrace'

const LOCKED: ComponentMode = { kind: 'locked' }
const BUBBLE_WIDTH_EASE = [0.23, 1, 0.32, 1] as const

export const MessageBubble = memo(function MessageBubble({
  role,
  content,
  status = 'complete',
  trace = null,
  components = [],
  mode = LOCKED,
  onResume,
}: {
  components?: unknown[]
  /** How this message's components behave; locked unless the list says otherwise. */
  mode?: ComponentMode
  role: Message['role']
  content: string
  /** `running` for the reply still streaming. */
  status?: ReplyStatus
  trace?: ReplyTraceData | null
  /** Retry a failed reply or continue a stopped one. */
  onResume?: () => void
}) {
  const reduced = useReducedMotion() ?? false
  const bubbleRef = useRef<HTMLDivElement>(null)
  const widthAnimRef = useRef<ReturnType<typeof animate> | null>(null)
  const pendingFromWidthRef = useRef<number | null>(null)
  const collapsedWidthRef = useRef<number | null>(null)
  const contentAtExpandRef = useRef<string | null>(null)
  const [traceExpanded, setTraceExpanded] = useState(false)

  const handleTraceExpandedChange = (next: boolean) => {
    const bubble = bubbleRef.current
    if (!reduced && bubble) {
      widthAnimRef.current?.stop()
      const currentWidth = bubble.getBoundingClientRect().width
      pendingFromWidthRef.current = currentWidth
      if (next) {
        if (!traceExpanded) {
          collapsedWidthRef.current = currentWidth
          contentAtExpandRef.current = content
        }
        // Let the bubble expand naturally before Disclosure measures its panel height.
        bubble.style.width = ''
      }
    }
    setTraceExpanded(next)
  }

  useLayoutEffect(() => {
    const fromWidth = pendingFromWidthRef.current
    pendingFromWidthRef.current = null
    const bubble = bubbleRef.current
    if (reduced || fromWidth === null || !bubble) return

    const panel = bubble.querySelector<HTMLElement>('[data-slot="disclosure-content"]')
    const body = bubble.querySelector<HTMLElement>('[data-slot="disclosure-body"]')
    if (!panel) return

    let toWidth: number
    let lockedBodyWidth = 0
    if (traceExpanded) {
      bubble.style.width = ''
      if (body) body.style.minWidth = ''
      toWidth = bubble.getBoundingClientRect().width
      lockedBodyWidth = body?.getBoundingClientRect().width ?? 0
    } else {
      const savedCollapsed =
        contentAtExpandRef.current === content ? collapsedWidthRef.current : null
      if (savedCollapsed === null) return
      lockedBodyWidth = body?.getBoundingClientRect().width ?? 0
      toWidth = Math.min(savedCollapsed, fromWidth)
    }

    if (Math.abs(toWidth - fromWidth) <= 1) return

    // Hold the disclosure body at its expanded width while the bubble animates
    // so multi-line verification copy reveals smoothly instead of re-wrapping each frame.
    if (body && lockedBodyWidth > 0) body.style.minWidth = `${lockedBodyWidth}px`
    bubble.style.overflow = 'hidden'
    bubble.style.width = `${fromWidth}px`

    const controls = animate(
      bubble,
      { width: `${toWidth}px` },
      { duration: traceExpanded ? 0.25 : 0.2, ease: BUBBLE_WIDTH_EASE },
    )
    widthAnimRef.current = controls

    let cancelled = false
    const panelFinished =
      typeof panel.getAnimations === 'function'
        ? panel.getAnimations().map((a) => a.finished)
        : []

    void Promise.allSettled([controls.finished, ...panelFinished]).then(() => {
      if (cancelled || widthAnimRef.current !== controls) return
      widthAnimRef.current = null
      bubble.style.width = ''
      bubble.style.overflow = ''
      if (body) body.style.minWidth = ''
    })

    return () => {
      cancelled = true
      controls.stop()
    }
  }, [traceExpanded, reduced, content])

  if (role === 'USER') {
    return (
      <motion.div {...(enter(0, reduced) as MotionProps)} className="flex flex-col items-end gap-2">
        {content ? (
          <div
            data-bubble
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
            className="max-w-[80%] rounded-trip-sm rounded-br-trip-tail bg-surface-muted px-4 py-[11px] text-body text-text-primary"
          >
            {content}
          </div>
        ) : null}
      </motion.div>
    )
  }

  // Completed replies without a trace (older messages, button turns) show no trace row.
  const showTrace = status !== 'complete' || (trace !== null && trace.steps.length > 1)
  return (
    <motion.div {...(enter(0, reduced) as MotionProps)} className="flex flex-col items-start gap-2">
      {showTrace || content || components.length ? (
        // One bubble per reply: how it was produced, the text, then its components. It hugs its
        // content; components may widen it a little past a text-only reply. empty:hidden covers
        // a reply whose only components have been answered and step aside.
        <div
          ref={bubbleRef}
          data-bubble
          className={`flex flex-col gap-3 rounded-trip-sm rounded-bl-trip-tail border border-border-subtle bg-surface-card px-4 py-[11px] text-body text-text-primary empty:hidden ${
            components.length ? 'max-w-[88%]' : 'max-w-[80%]'
          }`}
        >
          {showTrace ? (
            <ReplyTrace
              trace={trace}
              status={status}
              folded={status !== 'running' || content !== ''}
              expanded={traceExpanded}
              onExpandedChange={handleTraceExpandedChange}
              onResume={onResume}
            />
          ) : null}
          {content ? (
            <div style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
              <Markdown content={content} />
            </div>
          ) : null}
          {components.map((c, i) => (
            <ComponentRenderer key={i} component={c} mode={mode} />
          ))}
        </div>
      ) : null}
    </motion.div>
  )
})
