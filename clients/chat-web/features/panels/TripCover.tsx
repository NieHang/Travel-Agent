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
  draft: 'bg-accent-success',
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

  return (
    <div ref={sheetCover} className={`relative shrink-0 ${cover ? 'h-[330px] text-white lg:h-[340px]' : 'h-[232px] bg-surface-tile text-text-primary lg:h-[240px]'}`}>
      {cover ? (
        <>
          <Image
            src={cover}
            alt=""
            fill
            sizes="(min-width: 1024px) 60vw, 100vw"
            className="object-cover"
          />
          <span aria-hidden className="absolute inset-x-0 bottom-0 h-[62%] bg-linear-to-b from-transparent to-surface-scrim" />
        </>
      ) : null}
      {data ? (
        cover ? (
          <GlassCard
            blur={8}
            tint={0.55}
            className="absolute top-sheet-strip left-4 z-10 isolate flex items-center gap-1.5 rounded-full px-3 py-1.5 text-label font-semibold lg:top-5 lg:left-6 lg:gap-[7px] lg:px-3.5 lg:py-2"
          >
            <span aria-hidden className={`size-2 rounded-full ${STATUS_DOT[data.status]}`} />
            {t(`live.${data.status}`)}
          </GlassCard>
        ) : (
          <span className="absolute top-sheet-strip left-4 flex items-center gap-1.5 rounded-full border border-border-subtle bg-surface-card px-3 py-1.5 text-label font-semibold text-text-primary lg:top-5 lg:left-6 lg:gap-[7px] lg:px-3.5 lg:py-2">
            <span aria-hidden className={`size-2 rounded-full ${STATUS_DOT[data.status]}`} />
            {t(`live.${data.status}`)}
          </span>
        )
      ) : null}
      <div className={`absolute inset-x-5 bottom-[52px] flex flex-col gap-1.5 lg:inset-x-8 lg:bottom-16 lg:gap-2 ${cover ? 'text-shadow-trip-cover' : ''}`}>
        <h2 className="text-[34px] leading-[1.15] font-bold tracking-[-0.4px] lg:text-[44px] lg:leading-[1.1] lg:tracking-[-0.5px]">{title}</h2>
        {subtitle ? <p className="text-label font-medium tabular-nums lg:text-body">{subtitle}</p> : null}
      </div>
    </div>
  )
}
