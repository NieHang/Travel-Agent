'use client'

import type { TripView } from '@autix/contracts'
import Image from 'next/image'
import { useFormatter, useTranslations } from 'next-intl'
import { useContext } from 'react'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { SheetCover } from './MobileSheet'
import { coverFacts } from './plan-model'

const STATUS_DOT: Record<TripView['status'], string> = {
  collecting: 'bg-text-secondary',
  draft: 'bg-accent-brand',
  confirmed: 'bg-accent-success',
}

export function TripCover({ data }: { data: TripView | null }) {
  const t = useTranslations('panels')
  const format = useFormatter()
  const sheetCover = useContext(SheetCover)
  const cover = data?.coverImage ?? null
  const facts = data ? coverFacts(data) : null
  const date = (value: Date, withMonth: boolean) =>
    format.dateTime(value, withMonth ? { month: 'long', day: 'numeric', timeZone: 'UTC' } : { day: 'numeric', timeZone: 'UTC' })
  const subtitle = facts
    ? [
        facts.dates && `${date(facts.dates.start, true)} – ${date(facts.dates.end, !facts.dates.sameMonth)}`,
        facts.travelers !== null && t('live.travelers', { count: facts.travelers }),
        facts.nights && t('cover.nights', { count: facts.nights.count, oneStay: String(facts.nights.oneStay) }),
      ].filter(Boolean).join(' · ')
    : ''
  const title = data ? (data.destination ?? t('live.untitled')) : t('live.title')

  if (!cover) {
    return (
      <div
        ref={sheetCover}
        className={`flex shrink-0 flex-col gap-2 border-b border-border-subtle bg-surface-panel px-6 pb-5 text-text-primary lg:px-8 ${
          sheetCover ? 'pt-sheet-strip lg:pt-6' : 'pt-6'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-heading font-bold tracking-[-0.03em] lg:text-display">{title}</h2>
          {data ? (
            <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-border-subtle bg-surface-muted px-3 py-1 text-caption font-semibold text-text-primary">
              <span aria-hidden className={`size-2 rounded-full ${STATUS_DOT[data.status]}`} />
              {t(`live.${data.status}`)}
            </span>
          ) : null}
        </div>
        {subtitle ? <p className="text-label font-medium text-text-secondary tabular-nums lg:text-body">{subtitle}</p> : null}
      </div>
    )
  }

  return (
    <div ref={sheetCover} className="relative h-[320px] shrink-0 text-white lg:h-[340px]">
      <Image
        src={cover}
        alt=""
        fill
        sizes="(min-width: 1024px) 60vw, 100vw"
        className="object-cover"
      />
      <span aria-hidden className="absolute inset-x-0 bottom-0 h-[62%] bg-linear-to-b from-transparent to-surface-scrim" />
      {data ? (
        <GlassCard
          blur={8}
          tint={0.6}
          className="absolute top-sheet-strip left-4 z-10 isolate flex items-center gap-1.5 rounded-full px-3 py-1.5 text-label font-semibold lg:top-5 lg:left-6 lg:gap-[7px] lg:px-3.5 lg:py-2"
        >
          <span aria-hidden className={`size-2 rounded-full ${STATUS_DOT[data.status]}`} />
          {t(`live.${data.status}`)}
        </GlassCard>
      ) : null}
      <div className="absolute inset-x-6 bottom-[52px] flex flex-col gap-1.5 text-shadow-trip-cover lg:inset-x-8 lg:bottom-16 lg:gap-2">
        <h2 className="text-[34px] leading-[1.15] font-bold tracking-[-0.4px] lg:text-[44px] lg:leading-[1.1] lg:tracking-[-0.5px]">{title}</h2>
        {subtitle ? <p className="text-label font-medium tabular-nums lg:text-body">{subtitle}</p> : null}
      </div>
    </div>
  )
}
