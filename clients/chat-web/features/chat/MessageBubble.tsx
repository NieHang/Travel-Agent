'use client'
import { memo, useState } from 'react'
import type { Message } from '@autix/contracts'
import { motion, type MotionProps } from 'motion/react'
import { ComponentRenderer, type ComponentMode } from '@/components/ai-ui/ComponentRenderer'
import { Markdown } from '@/components/ui/Markdown'
import { enter } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import { ReplyTrace, type ReplyStatus, type ReplyTraceData } from './ReplyTrace'

const LOCKED: ComponentMode = { kind: 'locked' }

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
  const [traceExpanded, setTraceExpanded] = useState(false)

  if (role === 'USER') {
    return (
      <motion.div {...(enter(0, reduced) as MotionProps)} className="flex flex-col items-end gap-2">
        {content ? (
          <div
            data-bubble
            style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
            className="max-w-[82%] rounded-[20px] rounded-br-[6px] border border-border-subtle bg-surface-muted px-4 py-2.5 text-body text-text-primary"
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
        // One bubble per reply: how it was produced, the text, then its components.
        // empty:hidden covers a reply whose only components have been answered and step aside.
        <div
          data-bubble
          className={`flex flex-col gap-3 bg-transparent px-1 py-1 text-body text-text-primary empty:hidden ${
            components.length ? 'w-full' : 'w-full max-w-[92%]'
          }`}
        >
          {showTrace ? (
            <ReplyTrace
              trace={trace}
              status={status}
              folded={status !== 'running' || content !== ''}
              expanded={traceExpanded}
              onExpandedChange={setTraceExpanded}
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
