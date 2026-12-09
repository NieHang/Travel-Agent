'use client'

import type { TripView } from '@autix/contracts'
import { ArrowDown, Clock, Leaf } from 'lucide-react'
import { motion, type MotionProps } from 'motion/react'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { GlassLens } from '@/components/liquid-glass/glass-lens'
import { Skeleton } from '@/components/ui/Skeleton'
import { enter } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import type { EntrancePart, StreamDraft } from '@/stores/ai-ui.store'
import { Checklist, ChecklistReminder } from './Checklist'
import { DayMap } from './DayMap'
import { dayDates, timeMark } from './plan-model'
import { StayCard } from './StayCard'

type Day = TripView['days'][number]
type Stop = Day['stops'][number]

/**
 * One day of the itinerary at a time. With `onOpenChecklist` (mobile) the checklist shrinks to
 * a reminder row that opens its own tab; without it the full checklist sits under the dates.
 */
export function PlanTab({ data, dayCount, day, onDay, conversationId, onOpenChecklist, draft, markPlayed }: {
  data: TripView
  /** Days in the picker; while the plan is written it also counts dates whose day has not arrived. */
  dayCount: number
  day: number
  onDay: (day: number) => void
  conversationId: string
  onOpenChecklist?: () => void
  draft: StreamDraft
  markPlayed: (part: EntrancePart) => void
}) {
  const selected = data.days.at(day)
  return (
    <div className="flex flex-col gap-5 lg:gap-7">
      <DayPicker data={data} count={dayCount} day={day} onDay={onDay} />
      {data.tip || data.todos.length ? (
        <Brief data={data} conversationId={conversationId} onOpenChecklist={onOpenChecklist} draft={draft} markPlayed={markPlayed} />
      ) : null}
      {selected ? (
        // Keyed so that selecting a day mounts it, which is when a day plays its entrance.
        <DayBody key={day} data={data} day={day} selected={selected} draft={draft} markPlayed={markPlayed} />
      ) : (
        <DaySkeleton day={day} />
      )}
    </div>
  )
}

/**
 * Motion props for the elements of `part`, by stagger index. The part enters on the mount where it first
 * shows while this stream drafts the plan, and is then recorded as played; a saved trip never enters.
 */
function useEntrance(part: EntrancePart, draft: StreamDraft, markPlayed: (part: EntrancePart) => void): (index: number) => MotionProps {
  const reduced = useReducedMotion()
  const [plays] = useState(() => draft.status !== 'none' && !draft.played.has(part))
  useEffect(() => {
    if (plays) markPlayed(part)
  }, [plays, part, markPlayed])
  return (index) => (plays ? enter(index, reduced) : {})
}

/** The tip and the checklist; they arrive with the first day. */
function Brief({ data, conversationId, onOpenChecklist, draft, markPlayed }: {
  data: TripView
  conversationId: string
  onOpenChecklist?: () => void
  draft: StreamDraft
  markPlayed: (part: EntrancePart) => void
}) {
  const entrance = useEntrance('brief', draft, markPlayed)
  return (
    <>
      {data.tip ? (
        <motion.p {...entrance(0)} className="flex items-center gap-2 text-label text-text-secondary lg:gap-2.5 lg:text-body">
          <Leaf size={18} aria-hidden className="shrink-0 text-text-secondary" />
          {data.tip}
        </motion.p>
      ) : null}
      {data.todos.length ? (
        <motion.div {...entrance(1)} className="flex flex-col">
          {onOpenChecklist ? (
            <ChecklistReminder todos={data.todos} conversationId={conversationId} onOpen={onOpenChecklist} />
          ) : (
            <Checklist todos={data.todos} conversationId={conversationId} />
          )}
        </motion.div>
      ) : null}
    </>
  )
}

function DayBody({ data, day, selected, draft, markPlayed }: {
  data: TripView
  day: number
  selected: Day
  draft: StreamDraft
  markPlayed: (part: EntrancePart) => void
}) {
  const t = useTranslations('panels.plan')
  const entrance = useEntrance(day, draft, markPlayed)
  const stops = selected.stops.length
  return (
    <>
      <motion.div {...entrance(0)} className="flex flex-col gap-0.5 lg:gap-1">
        <span className="text-label text-text-secondary tabular-nums">{t('kicker', { n: day + 1, pace: selected.pace ?? 'none' })}</span>
        <h2 className="text-heading font-bold tracking-[-0.2px]">{selected.heading}</h2>
      </motion.div>
      <div className="@container flex flex-wrap gap-5 lg:gap-8">
        <ol className="flex min-w-0 flex-[1_1_380px] flex-col">
          {selected.stops.map((stop, i) => (
            <StopRow key={i} stop={stop} index={i} last={i === stops - 1} entrance={entrance(i + 1)} />
          ))}
        </ol>
        <DayMap stops={selected.stops} day={day} destination={data.destination} entrance={entrance(stops + 1)} />
      </div>
      {selected.stay ? (
        <motion.div {...entrance(stops + 2)}>
          <StayCard data={data} day={day} stay={selected.stay} />
        </motion.div>
      ) : null}
    </>
  )
}

/** A day the draft has not reached yet, shaped like the day it becomes. */
function DaySkeleton({ day }: { day: number }) {
  const t = useTranslations('panels.plan')
  return (
    <div aria-busy className="flex flex-col gap-5 lg:gap-7">
      <div className="flex flex-col gap-0.5 lg:gap-1">
        <span className="text-label text-text-secondary tabular-nums">{t('kicker', { n: day + 1, pace: 'none' })}</span>
        <Skeleton className="h-8 w-3/5" />
      </div>
      <div className="@container flex flex-wrap gap-5 lg:gap-8">
        <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 lg:gap-4">
              <Skeleton className="h-12 w-14 shrink-0 rounded-full! lg:h-14 lg:w-16" />
              <Skeleton className="h-16 flex-1 rounded-[20px]!" />
            </div>
          ))}
        </div>
        <Skeleton className="h-64 w-full shrink-0 rounded-[24px]! @3xl:w-90" />
      </div>
    </div>
  )
}

function DayPicker({ data, count, day, onDay }: { data: TripView; count: number; day: number; onDay: (day: number) => void }) {
  const t = useTranslations('panels.plan')
  const format = useFormatter()
  const dates = dayDates(data, count)
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  function onKeyDown(e: KeyboardEvent, index: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
    e.preventDefault()
    const step = e.key === 'ArrowRight' ? 1 : -1
    const next = (index + step + dates.length) % dates.length
    refs.current[next]?.focus()
    onDay(next)
  }

  const scrollable = dates.length > 7
  const group = (
    <div
      role="radiogroup"
      aria-label={t('pickDay')}
      data-glass-host=""
      className={`pointer-events-auto relative isolate grid grid-flow-col gap-1 rounded-full bg-surface-muted p-1 ${
        scrollable ? 'w-fit min-w-full auto-cols-[minmax(64px,1fr)]' : 'w-full auto-cols-[minmax(0,1fr)]'
      }`}
    >
      <GlassLens value={String(day)} />
      {dates.map((date, i) => {
        const selected = i === day
        const ariaLabel = date
          ? `${t('day', { n: i + 1 })} · ${format.dateTime(date, { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC' })}`
          : t('day', { n: i + 1 })
        return (
          <button
            key={i}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={ariaLabel}
            tabIndex={selected ? 0 : -1}
            onClick={() => {
              if (!selected) onDay(i)
            }}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={`relative flex min-h-[52px] cursor-pointer flex-col items-center justify-center gap-px rounded-full px-3 select-none lg:min-h-[58px] lg:gap-0.5 ${
              selected
                ? 'text-text-primary [[data-glass-traveling]_&]:text-text-secondary'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            {selected ? (
              <span
                aria-hidden
                data-glass-highlight=""
                data-testid="day-picker-indicator"
                className="absolute inset-0 rounded-full bg-surface-elevated shadow-sm [[data-glass-moving]_&]:opacity-0"
              />
            ) : null}
            {date ? (
              <span className="relative z-20 text-caption font-medium">
                {format.dateTime(date, { weekday: 'short', timeZone: 'UTC' })}
              </span>
            ) : null}
            <span className="relative z-20 text-body leading-[1.1] font-bold tabular-nums lg:text-title">
              {date ? date.getUTCDate() : i + 1}
            </span>
          </button>
        )
      })}
    </div>
  )

  if (!scrollable) return group
  return (
    <div className="pointer-events-none -mx-4 -my-8 overflow-x-auto overflow-y-hidden px-4 py-8 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {group}
    </div>
  )
}

function StopRow({ stop, index, last, entrance }: { stop: Stop; index: number; last: boolean; entrance: MotionProps }) {
  const t = useTranslations('panels.plan')
  const mark = timeMark(stop.time, index)
  const small = mark.kind === 'text' && mark.text.length > 3
  return (
    <motion.li {...entrance} className="flex items-stretch gap-3 lg:gap-4">
      <div className="flex w-14 shrink-0 flex-col items-center lg:w-16">
        <span className="flex min-h-12 w-full shrink-0 flex-col items-center justify-center rounded-full border border-border-subtle bg-surface-muted px-1.5 py-1.5 text-caption leading-[1.15] font-semibold text-text-primary tabular-nums lg:min-h-14">
          {mark.kind === 'clock' ? (
            <span className="text-[10px] font-medium text-text-secondary">{t(`period.${mark.period}`)}</span>
          ) : null}
          <span className={`font-semibold tabular-nums ${small ? 'line-clamp-2 text-center text-caption break-all' : 'text-caption lg:text-label'}`}>
            {mark.kind === 'ordinal' ? mark.n : mark.text}
          </span>
        </span>
        {last ? null : <span aria-hidden className="min-h-4 w-px flex-1 bg-border-strong" />}
      </div>
      <div className={`flex min-w-0 flex-1 flex-col gap-2 ${last ? '' : 'pb-3.5'}`}>
        <div className="flex min-h-14 flex-col justify-center gap-1 rounded-[20px] border border-border-subtle bg-surface-card p-4 lg:min-h-16">
          <span className="text-body leading-[1.3] font-semibold text-text-primary lg:text-title">{stop.name}</span>
          {stop.note ? <span className="text-label leading-normal text-text-secondary">{stop.note}</span> : null}
          {stop.hours ? (
            <span className={`flex items-center gap-1.5 pt-0.5 text-caption font-medium tabular-nums ${stop.hours.late ? 'text-accent-danger' : 'text-text-secondary'}`}>
              <Clock size={14} aria-hidden className="shrink-0" />
              {stop.hours.late ? `${stop.hours.text} · ${t('late')}` : stop.hours.text}
            </span>
          ) : null}
        </div>
        {stop.transit ? (
          <span className="flex items-center gap-1.5 pl-4 text-caption text-text-secondary">
            <ArrowDown size={14} aria-hidden className="shrink-0" />
            {stop.transit}
          </span>
        ) : null}
      </div>
    </motion.li>
  )
}
