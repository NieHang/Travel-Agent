'use client'

import { useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Tooltip } from '@heroui/react'
import { useFormatter, useTranslations } from 'next-intl'
import { ArrowUpRight, Building2, MapPin, Star } from 'lucide-react'
import type { LocalizedText, ResultItem } from '@autix/contracts'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { PillLink } from '@/components/ui/PillButton'
import { amenityIcon } from './amenity-icon'

const FACE_AMENITIES = 3

export function Banner({ item, className }: { item: ResultItem; className: string }) {
  const [failed, setFailed] = useState(false)
  const src = item.image?.startsWith('https:') && !failed ? item.image : null
  return (
    <div className={`relative overflow-hidden ${className}`}>
      {src ? (
        // oxlint-disable-next-line nextjs/no-img-element -- 酒店图片来自任意外部域名，next/image 需要逐个配置 remotePatterns
        <img
          src={src}
          alt={item.title.original}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="size-full object-cover"
        />
      ) : (
        <div data-testid="image-placeholder" className="flex size-full items-center justify-center bg-surface-tile text-text-secondary">
          <Building2 size={24} aria-hidden />
        </div>
      )}
    </div>
  )
}

function Text({ text, main, sub }: { text: LocalizedText; main: string; sub: string }) {
  const t = useTranslations('resultCard')
  return text.translation ? (
    <>
      <span className={main} title={t('aiTranslated')}>{text.translation}</span>
      <span className={sub}>{text.original}</span>
    </>
  ) : (
    <span className={main}>{text.original}</span>
  )
}

export function ResultCard({
  item,
  variant = 'bubble',
  selected = false,
}: {
  item: ResultItem
  variant?: 'bubble' | 'compact'
  selected?: boolean
}) {
  const t = useTranslations('resultCard')
  const format = useFormatter()
  const [open, setOpen] = useState(false)
  const [span, setSpan] = useState({ crossOffset: 0, width: 0 })
  const cardRef = useRef<HTMLElement>(null)
  // The list hangs off the chips but spans the whole card, so measure both as it opens. The chips
  // are found through the card: a ref on Tooltip.Trigger would replace the one React Aria needs.
  const setOpenSpanningCard = (next: boolean) => {
    const card = cardRef.current?.getBoundingClientRect()
    const chips = cardRef.current?.querySelector('[data-slot="tooltip-trigger"]')?.getBoundingClientRect()
    if (next && card && chips) setSpan({ crossOffset: card.left - chips.left, width: card.width })
    setOpen(next)
  }
  const hasAmenities = item.amenities.length > 0
  const price = item.price
    ? format.number(item.price.amount, { style: 'currency', currency: item.price.currency, maximumFractionDigits: 0 })
    : null

  // Only the amenity chips open the full list; the rest of the card stays quiet. React Aria opens
  // it on mouse hover and keyboard focus; touch has no hover, so a tap toggles it.
  const chips: ReactNode = hasAmenities ? (
    <Tooltip delay={0} closeDelay={0} isOpen={open} onOpenChange={setOpenSpanningCard} shouldCloseOnPress={false}>
      <Tooltip.Trigger
        role="group"
        aria-label={t('amenities', { count: item.amenities.length })}
        tabIndex={0}
        onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
          if (e.pointerType === 'touch') setOpenSpanningCard(!open)
        }}
        className="flex w-fit flex-wrap gap-1.5 rounded-trip-xs outline-none focus-visible:ring-2 focus-visible:ring-text-primary"
      >
        {item.amenities.slice(0, FACE_AMENITIES).map((a) => {
          const Icon = amenityIcon(a.original)
          return (
            <span key={a.original} className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-1 text-caption font-semibold text-text-primary">
              <Icon size={16} aria-hidden />
              {a.translation ?? a.original}
            </span>
          )
        })}
        {item.amenities.length > FACE_AMENITIES ? (
          <span className="rounded-full bg-surface-muted px-2.5 py-1 text-caption font-semibold text-text-primary tabular-nums">
            {t('more', { count: item.amenities.length - FACE_AMENITIES })}
          </span>
        ) : null}
      </Tooltip.Trigger>
      <Tooltip.Content
        placement="top start"
        offset={8}
        crossOffset={span.crossOffset}
        style={{ width: span.width }}
        className="max-w-none break-normal rounded-trip-xs border border-border-subtle bg-accent-primary p-3 font-trip text-text-on-accent shadow-elev-card"
      >
        <p className="mb-1 text-caption font-semibold">{t('amenities', { count: item.amenities.length })}</p>
        <ul className="grid gap-1">
          {item.amenities.map((a) => {
            const Icon = amenityIcon(a.original)
            return (
              <li key={a.original} className="grid grid-cols-[20px_1fr] gap-x-2 text-sm font-semibold">
                <Icon size={16} className="mt-0.5" aria-hidden />
                <span>{a.translation ?? a.original}</span>
                {a.translation ? <span className="col-start-2 text-caption font-medium opacity-75">{a.original}</span> : null}
              </li>
            )
          })}
        </ul>
      </Tooltip.Content>
    </Tooltip>
  ) : null

  const title = <Text text={item.title} main="block font-bold leading-tight" sub="block text-caption font-medium text-text-secondary" />
  const hasPhoto = Boolean(item.image?.startsWith('https:'))

  if (variant === 'compact')
    return (
      <article
        ref={cardRef}
        className={`relative grid grid-cols-[96px_minmax(0,1fr)] items-center gap-3 rounded-trip-md border bg-surface-card p-3 text-text-primary shadow-elev-card outline-none transition-colors ${selected ? 'border-accent-primary ring-2 ring-accent-primary' : 'border-border-subtle ring-2 ring-transparent hover:border-border-strong'}`}
      >
        <Banner item={item} className="aspect-[4/3] rounded-[calc(var(--radius-trip-md)-12px)]" />
        <div className="min-w-0 text-sm">
          {title}
          {chips ? <div className="mt-2">{chips}</div> : null}
        </div>
      </article>
    )

  return (
    <article ref={cardRef} className="relative rounded-trip-md border border-border-subtle bg-surface-card p-3 text-text-primary shadow-elev-card outline-none">
      <div className="relative">
        <Banner item={item} className="aspect-video rounded-[calc(var(--radius-trip-md)-12px)]" />
        {item.rating !== null ? (
          hasPhoto ? (
            <GlassCard
              blur={8}
              tint={0.65}
              className="absolute top-2 left-2 z-10 isolate inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-caption font-semibold tabular-nums"
            >
              <Star size={14} aria-hidden className="fill-current text-accent-brand" />
              {item.rating}
            </GlassCard>
          ) : (
            <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface-card px-2.5 py-1 text-caption font-semibold text-text-primary tabular-nums shadow-elev-label">
              <Star size={14} aria-hidden className="fill-current text-accent-brand" />
              {item.rating}
            </span>
          )
        ) : null}
      </div>
      <div className="mt-2.5 text-title">{title}</div>
      {item.address ? (
        <p className="mt-1.5 text-caption font-medium text-text-primary">
          <MapPin size={16} className="mr-1 inline text-text-secondary" aria-hidden />
          <Text text={item.address} main="" sub="ml-1 text-text-secondary" />
        </p>
      ) : null}
      {item.summary ? <p className="mt-1.5 text-caption text-text-secondary" title={t('aiNote')}>{item.summary}</p> : null}
      {chips ? <div className="my-2.5">{chips}</div> : null}
      <div className="mt-2 flex items-center justify-between gap-2">
        {price ? (
          <p><span className="text-heading font-bold tabular-nums">{price}</span><span className="text-caption text-text-secondary"> {t('fromPerNight')}</span></p>
        ) : <span />}
        {item.url ? (
          <PillLink href={item.url} variant="secondary" size="sm">
            {t('book')}<ArrowUpRight size={16} aria-hidden />
          </PillLink>
        ) : null}
      </div>
    </article>
  )
}
