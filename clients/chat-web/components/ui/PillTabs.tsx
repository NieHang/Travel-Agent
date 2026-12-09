'use client'

import type { LucideIcon } from 'lucide-react'
import { useRef, type KeyboardEvent } from 'react'
import { GlassLens } from '@/components/liquid-glass/glass-lens'

type Variant = 'pill' | 'tile'

const LOOK: Record<
  Variant,
  {
    list: string
    tab: string
    on: string
    off: string
    highlight: string
    badge: string
  }
> = {
  pill: {
    list: 'relative isolate inline-flex max-w-full items-center gap-1 rounded-full bg-surface-muted p-1',
    tab: 'relative h-8 min-w-11 shrink-0 gap-2 rounded-full px-4 text-label whitespace-nowrap',
    on: 'font-semibold text-text-primary [[data-glass-traveling]_&]:text-text-secondary',
    off: 'font-medium text-text-secondary hover:text-text-primary',
    highlight: 'rounded-full bg-surface-elevated shadow-sm',
    badge: 'bg-accent-primary text-text-on-accent',
  },
  tile: {
    list: 'relative isolate grid w-full auto-cols-fr grid-flow-col gap-2 rounded-trip-md bg-surface-tile p-1.5',
    tab: 'relative h-16 min-w-0 flex-col gap-1.5 rounded-trip-xs px-2 text-label font-semibold',
    on: 'text-text-on-accent [[data-glass-traveling]_&]:text-text-primary',
    off: 'text-text-primary',
    highlight: 'rounded-trip-xs bg-accent-primary',
    badge: 'bg-accent-brand text-white',
  },
}

export function PillTabs<T extends string>({
  items,
  value,
  onChange,
  variant = 'pill',
  'aria-label': ariaLabel,
}: {
  items: { value: T; label: string; badge?: string; icon?: LucideIcon }[]
  value: T
  onChange: (value: T) => void
  'aria-label': string
  layoutId?: string
  variant?: Variant
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const look = LOOK[variant]

  function select(next: T) {
    if (next !== value) onChange(next)
  }

  function onKeyDown(e: KeyboardEvent, index: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const step = e.key === 'ArrowRight' ? 1 : -1
    const next = (index + step + items.length) % items.length
    refs.current[next]?.focus()
    select(items[next].value)
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-glass-host=""
      className={look.list}
    >
      <GlassLens value={value} />
      {items.map((item, i) => {
        const selected = item.value === value
        const Icon = item.icon
        return (
          <button
            key={item.value}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => select(item.value)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`inline-flex cursor-pointer items-center justify-center select-none ${look.tab} ${selected ? look.on : look.off}`}
          >
            {selected ? (
              <span
                aria-hidden
                data-glass-highlight=""
                className={`absolute inset-0 ${look.highlight} [[data-glass-moving]_&]:opacity-0`}
              />
            ) : null}
            {Icon ? <Icon size={18} aria-hidden className="relative z-20" /> : null}
            <span className="relative z-20 max-w-full truncate">
              {item.label}
            </span>
            {item.badge ? (
              <span
                className={`relative z-20 rounded-full px-1.5 text-caption tabular-nums ${look.badge}`}
              >
                {item.badge}
              </span>
            ) : null}
          </button>
        )
      })}
    </div>
  )
}
