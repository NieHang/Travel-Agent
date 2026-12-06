'use client'

import type { TripView } from '@autix/contracts'
import { ToggleButton, ToggleButtonGroup } from '@heroui/react'
import { ArrowDown, Clock, Leaf } from 'lucide-react'
import { motion, type MotionProps } from 'motion/react'
import { useFormatter, useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { Skeleton } from '@/components/ui/Skeleton'
import { enter, springs } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import type { EntrancePart, StreamDraft } from '@/stores/ai-ui.store'
import { Checklist, ChecklistReminder } from './Checklist'
import { DayMap } from './DayMap'
import { dayDates, stopHue, timeMark } from './plan-model'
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
        <motion.p {...entrance(0)} className="flex items-center gap-2 text-[13px] lg:gap-2.5 lg:text-[15px]">
          <Leaf size={20} aria-hidden className="shrink-0 text-trip-accent" />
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
        <span className="text-[13px] text-trip-muted">{t('kicker', { n: day + 1, pace: selected.pace ?? 'none' })}</span>
        <h2 className="text-2xl font-bold tracking-[-0.2px]">{selected.heading}</h2>
      </motion.div>
      <div className="@container flex flex-wrap gap-5 lg:gap-8">
        <ol className="flex min-w-0 flex-[1_1_380px] flex-col">
          {selected.stops.map((stop, i) => (
            <StopRow key={i} stop={stop} index={i} last={i === stops - 1} entrance={entrance(i + 1)} />
          ))}
        </ol>
        <DayMap stops={selected.stops} day={day} entrance={entrance(stops + 1)} />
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
        <span className="text-[13px] text-trip-muted">{t('kicker', { n: day + 1, pace: 'none' })}</span>
        <Skeleton className="h-8 w-3/5" />
      </div>
      <div className="@container flex flex-wrap gap-5 lg:gap-8">
        <div className="flex min-w-0 flex-[1_1_380px] flex-col gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center gap-3 lg:gap-4">
              <Skeleton className="size-14 shrink-0 lg:size-16" />
              <Skeleton className="h-14 flex-1 rounded-trip-md! lg:h-16" />
            </div>
          ))}
        </div>
        <Skeleton className="h-64 w-full shrink-0 rounded-trip-lg! @3xl:w-90" />
      </div>
    </div>
  )
}

function DayPicker({ data, count, day, onDay }: { data: TripView; count: number; day: number; onDay: (day: number) => void }) {
  const t = useTranslations('panels.plan')
  const format = useFormatter()
  const reduced = useReducedMotion()
  return (
    <ToggleButtonGroup
      aria-label={t('pickDay')}
      selectionMode="single"
      disallowEmptySelection
      isDetached
      selectedKeys={[String(day)]}
      onSelectionChange={(keys) => {
        const [key] = keys
        if (key !== undefined) onDay(Number(key))
      }}
      className="grid w-full auto-cols-[minmax(56px,1fr)] grid-flow-col gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden lg:gap-2.5"
    >
      {dayDates(data, count).map((date, i) => (
        <ToggleButton
          key={i}
          id={String(i)}
          aria-label={date ? `${t('day', { n: i + 1 })} · ${format.dateTime(date, { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC' })}` : t('day', { n: i + 1 })}
          className="group h-auto min-h-[60px] w-full flex-col gap-px rounded-trip-sm bg-trip-tile px-1 text-trip-ink lg:min-h-[72px] lg:gap-0.5"
        >
          {i === day ? (
            <motion.span
              aria-hidden
              layoutId="day-picker"
              transition={reduced ? { duration: 0 } : springs.smooth}
              className="absolute inset-0 rounded-trip-sm border-2 border-trip-ink bg-white lg:border-0 lg:bg-trip-ink"
            />
          ) : null}
          {date ? (
            <span className="relative text-[13px] font-normal text-trip-muted transition-colors duration-150 lg:group-data-[selected=true]:text-white">
              {format.dateTime(date, { weekday: 'short', timeZone: 'UTC' })}
            </span>
          ) : null}
          <span className="relative text-lg leading-[1.1] font-bold transition-colors duration-150 lg:text-2xl lg:group-data-[selected=true]:text-white">{date ? date.getUTCDate() : i + 1}</span>
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  )
}

function StopRow({ stop, index, last, entrance }: { stop: Stop; index: number; last: boolean; entrance: MotionProps }) {
  const t = useTranslations('panels.plan')
  const mark = timeMark(stop.time, index)
  const hue = stopHue(index)
  const small = mark.kind === 'text' && mark.text.length > 3
  return (
    <motion.li {...entrance} className="flex items-stretch gap-3 lg:gap-4">
      <div className="flex w-14 shrink-0 flex-col items-center lg:w-16">
        <span className={`flex size-14 shrink-0 flex-col items-center justify-center rounded-full border-[3px] border-white leading-[1.15] shadow-trip-pin lg:size-16 ${hue.tint}`}>
          {mark.kind === 'clock' ? <span className={`text-[13px] font-medium ${hue.tone}`}>{t(`period.${mark.period}`)}</span> : null}
          <span className={`font-bold ${small ? 'line-clamp-2 px-1 text-center text-xs break-all' : 'text-[15px]'}`}>
            {mark.kind === 'ordinal' ? mark.n : mark.text}
          </span>
        </span>
        {last ? null : <span aria-hidden className="min-h-3.5 w-0.5 flex-1 bg-trip-line" />}
      </div>
      <div className={`flex min-w-0 flex-1 flex-col gap-2 ${last ? '' : 'pb-3.5'}`}>
        <div className="flex min-h-14 flex-col justify-center gap-[3px] rounded-trip-md bg-white py-2.5 pr-2.5 pl-4 shadow-trip-card lg:min-h-16">
          <span className="text-[15px] leading-[1.3] font-bold lg:text-lg">{stop.name}</span>
          {stop.note ? <span className="text-[13px] leading-normal text-trip-muted">{stop.note}</span> : null}
          {stop.hours ? (
            <span className={`flex items-center gap-[5px] pt-0.5 text-[13px] font-medium ${stop.hours.late ? 'text-trip-accent' : 'text-trip-muted'}`}>
              <Clock size={16} aria-hidden className="shrink-0" />
              {stop.hours.late ? `${stop.hours.text} · ${t('late')}` : stop.hours.text}
            </span>
          ) : null}
        </div>
        {stop.transit ? (
          <span className="flex items-center gap-1.5 pl-4 text-[13px] text-trip-muted">
            <ArrowDown size={16} aria-hidden className="shrink-0" />
            {stop.transit}
          </span>
        ) : null}
      </div>
    </motion.li>
  )
}
