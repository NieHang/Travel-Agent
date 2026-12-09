'use client'

import type { Todo } from '@autix/contracts'
import { ToggleButton } from '@heroui/react'
import {
  Check, ChevronRight, Clock, CreditCard, ImageIcon, MapPin, SquareCheckBig, Ticket, type LucideIcon,
} from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useId } from 'react'
import { IconSwap } from '@/components/ui/IconSwap'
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

function TodoRow({ todo, done, onToggle }: { todo: Todo; done: boolean; onToggle: () => void }) {
  const t = useTranslations('panels.plan')
  const Icon = KIND_ICONS[todo.kind]
  const tag = t(`todoKind.${todo.kind}`)
  const actionNeeded = !done && (todo.kind === 'reserve' || todo.kind === 'tickets')
  return (
    <ToggleButton
      isSelected={done}
      onChange={onToggle}
      className="h-auto min-h-[64px] w-full justify-start gap-3 rounded-[16px] border border-border-subtle bg-surface-card px-3.5 py-3 text-left whitespace-normal text-text-primary transition-colors duration-150 hover:bg-surface-muted/60"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-muted text-text-primary">
        <Icon aria-hidden className="m-0 size-[18px]" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className={`text-body font-semibold ${done ? 'text-text-secondary line-through' : 'text-text-primary'}`}>{todo.title}</span>
        <span className="text-caption font-normal text-text-secondary">
          <span className={actionNeeded ? 'font-medium text-accent-brand' : 'font-medium text-text-secondary'}>{tag}</span>
          {todo.note ? ` · ${todo.note}` : null}
        </span>
      </span>
      <span
        aria-hidden
        className={`grid size-6 shrink-0 place-items-center rounded-full border-2 transition-colors duration-150 ${done ? 'border-accent-primary bg-accent-primary text-text-on-accent' : 'border-border-strong bg-surface-card'}`}
      >
        <IconSwap swapKey={done ? 'done' : 'todo'}>{done ? <Check className="m-0 size-3.5" /> : null}</IconSwap>
      </span>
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
      className="flex min-h-[60px] cursor-pointer items-center gap-3 rounded-[16px] border border-border-subtle bg-surface-card px-3.5 py-2.5 text-left text-text-primary transition-colors duration-150 hover:bg-surface-muted/60"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-full bg-surface-muted text-text-primary">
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
