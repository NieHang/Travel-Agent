'use client'

import { AlertCircle } from 'lucide-react'
import {
  motion,
  useAnimate,
  type MotionProps,
} from 'motion/react'
import { useTranslations } from 'next-intl'
import { useEffect, type ReactNode } from 'react'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { enter, springs } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import { truncatePrompt, type PendingPrompt } from './pending-prompt'

const SHAKE_OFFSET = 10

/** 居中磨砂液态玻璃面板：420px，窄屏占满；gentle 入场；shakeKey 变化时水平晃动一次（减弱动效时跳过）。 */
export function AuthPanel({
  shakeKey = 0,
  children,
}: {
  shakeKey?: number
  children: ReactNode
}) {
  const reduced = useReducedMotion()
  const [scope, animate] = useAnimate<HTMLDivElement>()

  useEffect(() => {
    if (shakeKey === 0 || reduced) return
    let cancelled = false
    void (async () => {
      const el = scope.current
      if (!el) return
      await animate(el, { x: -SHAKE_OFFSET }, springs.snappy)
      if (cancelled) return
      await animate(el, { x: SHAKE_OFFSET }, springs.snappy)
      if (cancelled) return
      await animate(el, { x: 0 }, springs.snappy)
    })()
    return () => {
      cancelled = true
    }
  }, [shakeKey, reduced, animate, scope])

  return (
    <motion.div
      {...(enter(0, Boolean(reduced)) as MotionProps)}
      className="w-full max-w-[420px]"
    >
      <div ref={scope}>
        <GlassCard
          tint={0.72}
          blur={10}
          className="relative w-full max-w-[420px] rounded-[34px] border border-border-subtle p-7 text-text-primary shadow-elev-card sm:p-8"
        >
          {children}
        </GlassCard>
      </div>
    </motion.div>
  )
}

/** A6：表单级错误。 */
export function FormError({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="flex items-center gap-2 rounded-2xl border border-accent-danger/30 bg-accent-danger/10 px-3.5 py-2.5 text-label font-medium text-text-primary"
    >
      <AlertCircle aria-hidden className="size-4 shrink-0 text-accent-danger" />
      <span>{children}</span>
    </p>
  )
}

/** 标题下方的提示：因 REFRESH_REUSED 登出，或暂存的落地页输入。 */
export function PanelNotices({
  pending,
  sessionEnded,
}: {
  pending: PendingPrompt | null
  sessionEnded: boolean
}) {
  const t = useTranslations()
  return (
    <>
      {sessionEnded ? (
        <p className="rounded-2xl border border-border-subtle bg-surface-muted/80 px-3.5 py-2.5 text-label text-text-primary">
          {t('errors.sessionEnded')}
        </p>
      ) : null}
      {pending ? (
        <p className="rounded-2xl border border-border-subtle bg-surface-muted/80 px-3.5 py-2.5 text-label text-text-secondary">
          {t('auth.pendingHint', { prompt: truncatePrompt(pending.prompt) })}
        </p>
      ) : null}
    </>
  )
}
