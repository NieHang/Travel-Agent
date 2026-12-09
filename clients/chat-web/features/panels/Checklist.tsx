'use client'

import type { Todo } from '@autix/contracts'
import { ToggleButton } from '@heroui/react'
import {
  ChevronRight, Clock, CreditCard, ImageIcon, MapPin, SquareCheckBig, Ticket, type LucideIcon,
} from 'lucide-react'
import { motion } from 'motion/react'
import { useTranslations } from 'next-intl'
import { useId, useState } from 'react'
import { springs } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'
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

function CheckIndicator({ checked, pressed }: { checked: boolean; pressed: boolean }) {
  const reduced = useReducedMotion()
  return (
    <motion.span
      aria-hidden
      animate={reduced ? undefined : { scale: pressed ? 0.9 : 1 }}
      transition={springs.snappy}
      className={`grid size-[22px] shrink-0 place-items-center rounded-full border-[1.5px] transition-colors duration-150 ${
        checked
          ? 'border-accent-brand bg-accent-brand text-text-on-brand shadow-check-active'
          : 'border-border-strong bg-check-surface shadow-check group-hover:border-accent-brand/60'
      }`}
    >
      <svg viewBox="0 0 16 16" fill="none" className="size-3.5">
        <motion.path
          d="M3.5 8.2 6.6 11.3 12.6 5.1"
          stroke="currentColor"
          strokeWidth={2.2}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={false}
          animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }}
          transition={reduced ? { duration: 0 } : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        />
      </svg>
    </motion.span>
  )
}

function TodoRow({ todo, done, onToggle }: { todo: Todo; done: boolean; onToggle: () => void }) {
  const t = useTranslations('panels.plan')
  const Icon = KIND_ICONS[todo.kind]
  const tag = t(`todoKind.${todo.kind}`)
  const [pressed, setPressed] = useState(false)
  return (
    <ToggleButton
      isSelected={done}
      onChange={onToggle}
      onPointerDown={() => setPressed(true)}
      onPointerUp={() => setPressed(false)}
      onPointerLeave={() => setPressed(false)}
      onPointerCancel={() => setPressed(false)}
      className="group h-auto min-h-[64px] w-full justify-start gap-3 overflow-visible rounded-[16px] border border-border-subtle bg-surface-muted/65 px-3.5 py-3 text-left whitespace-normal text-text-primary transition-colors duration-150 hover:bg-surface-muted"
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
      <CheckIndicator checked={done} pressed={pressed} />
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
