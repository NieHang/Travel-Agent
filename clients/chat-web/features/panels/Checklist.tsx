'use client'

import type { Todo } from '@autix/contracts'
import { ToggleButton } from '@heroui/react'
import {
  ChevronRight, Clock, CreditCard, ImageIcon, MapPin, SquareCheckBig, Ticket, type LucideIcon,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId, useRef } from 'react'
import { useGlassCap } from '@/components/liquid-glass/controls/Checkbox'
import { useChecklistDone } from './checklist-done'

/** Icon per checklist item kind; its tag text is `panels.plan.todoKind.<kind>`. */
const KIND_ICONS: Record<Todo['kind'], LucideIcon> = {
  reserve: Ticket,
  tickets: ImageIcon,
  on_arrival: CreditCard,
  reminder: Clock,
  optional: MapPin,
}

export function Checklist({ todos, conversationId }: { todos: Todo[]; conversationId: string }) {
  const t = useTranslations('panels.plan')
  const headingId = useId()
  const { done, toggle } = useChecklistDone(conversationId)
  const doneCount = todos.filter((todo) => done.has(todo.title)).length
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3.5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id={headingId} className="text-2xl font-bold lg:text-lg">{t('checklist')}</h2>
        <span className="shrink-0 text-label text-text-secondary tabular-nums">{t('progress', { done: doneCount, total: todos.length })}</span>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-2.5">
        {todos.map((todo, i) => (
          <li key={`${i}:${todo.title}`} className="flex">
            <TodoRow todo={todo} done={done.has(todo.title)} onToggle={() => toggle(todo.title)} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function GlassCheckVisual({ checked, pressedRef }: { checked: boolean; pressedRef: { current: boolean } }) {
  const box = 22
  const canvas = useGlassCap({
    box,
    radius: 50,
    on: checked,
    pressed: () => pressedRef.current,
    swell: 1.18,
    drawMark(ctx, progress, cx, cy, b) {
      if (progress <= 0.02) return
      const pts = [
        [-0.27, 0.02],
        [-0.08, 0.2],
        [0.29, -0.2],
      ].map(([px, py]) => [cx + px * b, cy + py * b])
      const l1 = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1])
      const l2 = Math.hypot(pts[2][0] - pts[1][0], pts[2][1] - pts[1][1])
      ctx.save()
      ctx.strokeStyle = '#ffffff'
      ctx.lineWidth = b * 0.13
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.setLineDash([l1 + l2, l1 + l2])
      ctx.lineDashOffset = (l1 + l2) * (1 - progress)
      ctx.beginPath()
      ctx.moveTo(pts[0][0], pts[0][1])
      ctx.lineTo(pts[1][0], pts[1][1])
      ctx.lineTo(pts[2][0], pts[2][1])
      ctx.stroke()
      ctx.restore()
    },
  })

  return (
    <span
      aria-hidden
      className="relative shrink-0 rounded-full"
      style={{ width: box, height: box }}
    >
      {canvas}
    </span>
  )
}

function TodoRow({ todo, done, onToggle }: { todo: Todo; done: boolean; onToggle: () => void }) {
  const t = useTranslations('panels.plan')
  const Icon = KIND_ICONS[todo.kind]
  const tag = t(`todoKind.${todo.kind}`)
  const pressedRef = useRef(false)
  return (
    <ToggleButton
      isSelected={done}
      onChange={onToggle}
      onPointerDown={() => { pressedRef.current = true }}
      onPointerUp={() => { pressedRef.current = false }}
      onPointerLeave={() => { pressedRef.current = false }}
      onPointerCancel={() => { pressedRef.current = false }}
      className="h-auto min-h-[64px] w-full justify-start gap-3 overflow-visible rounded-[16px] border border-border-subtle bg-surface-muted/65 px-3.5 py-3 text-left whitespace-normal text-text-primary transition-colors duration-150 hover:bg-surface-muted"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-card text-accent-brand shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        <Icon aria-hidden className="m-0 size-[18px]" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={`text-body font-semibold ${done ? 'text-text-secondary line-through' : 'text-text-primary'}`}>{todo.title}</span>
        <span className="text-caption font-normal text-text-secondary">
          <span className="font-medium text-text-secondary">{tag}</span>
          {todo.note ? ` · ${todo.note}` : null}
        </span>
      </span>
      <GlassCheckVisual checked={done} pressedRef={pressedRef} />
    </ToggleButton>
  )
}

/** The mobile plan's one-row stand-in for the checklist; it opens the checklist tab. */
export function ChecklistReminder({ todos, conversationId, onOpen }: {
  todos: Todo[]
  conversationId: string
  onOpen: () => void
}) {
  const t = useTranslations('panels.plan')
  const { done } = useChecklistDone(conversationId)
  const left = todos.filter((todo) => !done.has(todo.title)).length
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-[60px] cursor-pointer items-center gap-3 rounded-[16px] border border-border-subtle bg-surface-muted/65 px-3.5 py-2.5 text-left text-text-primary transition-colors duration-150 hover:bg-surface-muted"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-card text-accent-brand shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        <SquareCheckBig size={18} aria-hidden />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-body font-semibold">{t('checklist')}</span>
        <span className="text-label text-text-secondary tabular-nums">{left ? t('left', { left }) : t('allDone')}</span>
      </span>
      <ChevronRight size={18} aria-hidden className="shrink-0 text-text-secondary" />
    </button>
  )
}
