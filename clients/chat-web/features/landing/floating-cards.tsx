'use client'

import Image from 'next/image'
import { motion } from 'motion/react'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { springs } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'

type PreviewCard = {
  readonly image: string
  readonly title: string
  readonly meta: string
  readonly note: string
  readonly position: string
}

const CARDS: Record<'zh' | 'en', readonly PreviewCard[]> = {
  zh: [
    {
      image: '/places/kyoto.webp',
      title: '京都',
      meta: '3 天',
      note: '古寺晨雾与町家茶席',
      position: 'left-[3%] top-[15%]',
    },
    {
      image: '/places/tokyo.webp',
      title: '东京',
      meta: '5 天',
      note: '浅草步行路线与咖啡馆',
      position: 'right-[3%] top-[17%]',
    },
    {
      image: '/places/osaka.webp',
      title: '大阪',
      meta: '¥1,180',
      note: '难波小酒馆与河岸夜景',
      position: 'left-[4.5%] bottom-[9%]',
    },
    {
      image: '/places/nara.webp',
      title: '奈良',
      meta: '1 日',
      note: '春日大社与鹿园慢步',
      position: 'right-[4.5%] bottom-[8%]',
    },
  ],
  en: [
    {
      image: '/places/kyoto.webp',
      title: 'Kyoto',
      meta: '3 days',
      note: 'Morning temples & tea houses',
      position: 'left-[3%] top-[15%]',
    },
    {
      image: '/places/tokyo.webp',
      title: 'Tokyo',
      meta: '5 days',
      note: 'Asakusa walks & coffee bars',
      position: 'right-[3%] top-[17%]',
    },
    {
      image: '/places/osaka.webp',
      title: 'Osaka',
      meta: '$165',
      note: 'Namba izakayas & canal dusk',
      position: 'left-[4.5%] bottom-[9%]',
    },
    {
      image: '/places/nara.webp',
      title: 'Nara',
      meta: '1 day',
      note: 'Kasuga path & park stroll',
      position: 'right-[4.5%] bottom-[8%]',
    },
  ],
}

export function FloatingCards({ locale }: { locale: 'zh' | 'en' }) {
  const reduced = Boolean(useReducedMotion())
  const cards = CARDS[locale]

  return (
    <div
      aria-hidden="true"
      inert
      data-testid="floating-cards"
      className="pointer-events-none absolute inset-0 hidden xl:block"
    >
      {cards.map((card, i) => (
        <motion.div
          key={card.image}
          aria-hidden="true"
          inert
          className={`absolute w-44 ${card.position}`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={
            reduced
              ? { duration: 0.01 }
              : { ...springs.gentle, delay: 0.2 + i * 0.07 }
          }
        >
          <GlassCard className="rounded-[22px] border border-border-subtle p-2">
            <div className="relative mb-2 h-[88px] w-full overflow-hidden rounded-[14px] bg-surface-tile">
              <Image
                src={card.image}
                alt=""
                fill
                sizes="160px"
                className="object-cover"
              />
            </div>
            <div className="flex items-baseline justify-between gap-2 px-1">
              <p className="truncate text-label font-semibold text-text-primary">
                {card.title}
              </p>
              <span className="shrink-0 text-caption font-medium tabular-nums text-text-secondary">
                {card.meta}
              </span>
            </div>
            <p className="truncate px-1 pb-0.5 text-caption text-text-secondary">
              {card.note}
            </p>
          </GlassCard>
        </motion.div>
      ))}
    </div>
  )
}
