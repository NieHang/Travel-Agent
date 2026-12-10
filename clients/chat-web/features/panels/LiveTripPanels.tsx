'use client'
import { memo, useState, type ReactNode } from 'react'
import type { Command, ResultItem, TripView } from '@autix/contracts'
import { MapIcon, NotebookPen, SearchX, SquareCheckBig } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { ResultCard } from '@/components/ai-ui/ResultCard'
import { EmptyState } from '@/components/ui/EmptyState'
import { Markdown } from '@/components/ui/Markdown'
import { PillLink } from '@/components/ui/PillButton'
import { Skeleton } from '@/components/ui/Skeleton'
import type { EntrancePart, StreamDraft } from '@/stores/ai-ui.store'
import { Checklist } from './Checklist'
import { tripDays } from './plan-model'
import { PlanBlueprint } from './PlanBlueprint'
import { PlanTab } from './PlanTab'
import { useNightsLabel } from './StayCard'
import { TripCover } from './TripCover'
import type { SheetTab } from './tabs'

const NO_DRAFT: StreamDraft = { status: 'none' }
const ignore = () => {}

export type LiveTripPanelsProps = {
  tab: SheetTab
  /** While the draft is `writing`, its trip: the days written so far. */
  data: TripView | null
  /** Which parts of the plan still play their entrance; a saved trip shown on its own never does. */
  draft?: StreamDraft
  markPlayed?: (part: EntrancePart) => void
  busy?: boolean
  onCommand?: (command: Command) => void
  /** Keys this viewer's checklist ticks. */
  conversationId: string | null
  /** Shown at the top of the sheet: the mobile tabs. */
  tabs?: ReactNode
  /** Shown at the bottom of the sheet: the mobile save button. */
  footer?: ReactNode
  /** Mobile: the plan shows a checklist reminder that calls this instead of the full checklist. */
  onOpenChecklist?: () => void
}

/**
 * The trip as a cover with a sheet over its lower edge. The desktop aside renders this only at
 * lg and up and the mobile sheet only below lg, so `lg:` variants switch between the two designs.
 */
export const LiveTripPanels = memo(function LiveTripPanels({
  tab, data, draft = NO_DRAFT, markPlayed = ignore, busy = false, onCommand, conversationId, tabs, footer, onOpenChecklist,
}: LiveTripPanelsProps) {
  const [day, setDay] = useState(0)
  const writing = draft.status === 'writing'
  const [wasWriting, setWasWriting] = useState(writing)
  // A new draft opens on day 1, the first day to arrive, whichever day of the old plan was selected.
  if (writing !== wasWriting) {
    setWasWriting(writing)
    if (writing) setDay(0)
  }
  // While writing, every date gets a day, written or not, so the picker does not grow as days arrive.
  const dayCount = data ? Math.max(data.days.length, writing ? (tripDays(data) ?? 0) : 0) : 0
  const hasCover = Boolean(data?.coverImage)
  return (
    <div data-testid="live-trip-panel" className="flex flex-col bg-surface-panel text-text-primary">
      <TripCover data={data} />
      <div
        className={`relative flex flex-col gap-6 bg-surface-panel px-6 pb-8 lg:gap-7 lg:px-8 lg:pb-9 ${
          hasCover ? '-mt-8 rounded-t-[28px] pt-6 lg:pt-7' : 'pt-5 lg:pt-6'
        }`}
      >
        {tabs}
        <TabBody
          tab={tab}
          data={data}
          draft={draft}
          markPlayed={markPlayed}
          busy={busy}
          onCommand={onCommand}
          conversationId={conversationId}
          dayCount={dayCount}
          day={Math.min(day, Math.max(dayCount - 1, 0))}
          onDay={setDay}
          onOpenChecklist={onOpenChecklist}
        />
        {footer}
      </div>
    </div>
  )
})

function TabBody({ tab, data, draft, markPlayed, busy, onCommand, conversationId, dayCount, day, onDay, onOpenChecklist }: {
  tab: SheetTab
  data: TripView | null
  draft: StreamDraft
  markPlayed: (part: EntrancePart) => void
  busy: boolean
  onCommand?: (command: Command) => void
  conversationId: string | null
  dayCount: number
  day: number
  onDay: (day: number) => void
  onOpenChecklist?: () => void
}) {
  const t = useTranslations('panels')
  if (!data || conversationId === null) {
    return tab === 'plan'
      ? <PlanBlueprint icon={MapIcon} status={t('live.empty')} />
      : <EmptyState icon={MapIcon} title={t('live.empty')} />
  }
  const writing = draft.status === 'writing'
  switch (tab) {
    case 'plan':
      if (data.days.length || writing)
        return (
          <PlanTab
            data={data}
            dayCount={dayCount}
            day={day}
            onDay={onDay}
            conversationId={conversationId}
            onOpenChecklist={onOpenChecklist}
            draft={draft}
            markPlayed={markPlayed}
          />
        )
      return data.itineraryMarkdown
        ? <MarkdownCard content={data.itineraryMarkdown} />
        : <PlanBlueprint icon={NotebookPen} status={t('live.waiting')} />
    case 'checklist':
      if (data.todos.length) return <Checklist todos={data.todos} conversationId={conversationId} />
      // The checklist arrives with the first day.
      if (writing && !data.days.length)
        return (
          <div aria-busy className="flex flex-col gap-4">
            <Skeleton className="h-8 w-1/2" />
            <div className="grid gap-3">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-[64px] rounded-[16px]!" />)}
            </div>
          </div>
        )
      return <EmptyState icon={SquareCheckBig} title={t('live.noTodos')} />
    case 'hotels':
      if (onCommand && data.stayPlan.some((segment) => segment.options.length))
        return (
          <div className="flex flex-col gap-8">
            {data.stayPlan.filter((segment) => segment.options.length > 0).map((segment) => (
              <StayChoice key={`${segment.nights.from}-${segment.nights.to}`} segment={segment} busy={busy} onCommand={onCommand} />
            ))}
          </div>
        )
      return <ResultList items={data.hotels} label={t('tabs.hotels')} />
    case 'routes':
      return <ResultList items={data.routes} label={t('tabs.routes')} />
    case 'hotspots':
      return <ResultList items={data.hotspots} label={t('tabs.hotspots')} />
  }
}

function MarkdownCard({ content }: { content: string }) {
  return (
    <div className="rounded-[20px] border border-border-subtle bg-surface-card p-5 text-body">
      <Markdown content={content} />
    </div>
  )
}

function ResultList({ items, label }: { items: ResultItem[]; label: string }) {
  const t = useTranslations('panels.live')
  const [index, setIndex] = useState(0)
  if (!items.length) return <EmptyState icon={SearchX} title={t('noResults')} />
  const selected = items[Math.min(index, items.length - 1)]
  return (
    <div className="flex flex-col gap-4">
      <div role="radiogroup" aria-label={label} className="grid gap-3">
        {items.map((item, i) => (
          <button key={item.ref} type="button" role="radio" aria-checked={i === index} onClick={() => setIndex(i)} className="cursor-pointer rounded-trip-md text-left">
            <ResultCard item={item} variant="compact" selected={i === index} />
          </button>
        ))}
      </div>
      <Offer item={selected} />
    </div>
  )
}

type StaySegment = TripView['stayPlan'][number]

/** One run of nights on the same hotel; choosing another option changes the plan on the server. */
function StayChoice({ segment, busy, onCommand }: { segment: StaySegment; busy: boolean; onCommand: (command: Command) => void }) {
  const label = useNightsLabel()(segment.nights)
  const selected = segment.stay
  return (
    <section className="flex flex-col gap-3.5">
      <h3 className="text-lg font-bold">{label}</h3>
      <div role="radiogroup" aria-label={label} className="grid gap-3">
        {segment.options.map((item) => {
          const checked = item.ref === selected?.ref
          return (
            <button
              key={item.ref}
              type="button"
              role="radio"
              aria-checked={checked}
              disabled={busy || checked}
              onClick={() => onCommand({ type: 'choose_stay', ref: item.ref, nights: segment.nights })}
              className="cursor-pointer rounded-trip-md text-left disabled:cursor-default"
            >
              <ResultCard item={item} variant="compact" selected={checked} />
            </button>
          )
        })}
      </div>
      {selected ? <Offer item={selected} /> : null}
    </section>
  )
}

/** The chosen result's nightly price and booking link. */
function Offer({ item }: { item: ResultItem }) {
  const t = useTranslations('panels')
  const format = useFormatter()
  if (!item.price && !item.url) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {item.price ? (
        <p>
          <span className="text-heading font-bold tabular-nums">
            {format.number(item.price.amount, { style: 'currency', currency: item.price.currency, maximumFractionDigits: 0 })}
          </span>
          <span className="ml-1.5 text-label text-text-secondary">{t('perNight')}</span>
        </p>
      ) : null}
      {item.url ? (
        <PillLink href={item.url} variant="secondary" size="sm">
          {t('book', { hotel: item.title.translation ?? item.title.original })}
        </PillLink>
      ) : null}
    </div>
  )
}
