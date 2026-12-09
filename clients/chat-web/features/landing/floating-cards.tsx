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
  readonly rotate: number
  readonly position: string
}

const CARDS: Record<'zh' | 'en', readonly PreviewCard[]> = {
  zh: [
    {
      image: '/places/kyoto.webp',
      title: '京都',
      meta: '3 天',
      note: '古寺晨雾与町家茶席',
      rotate: -4,
      position: 'left-[2.5%] top-[16%] xl:left-[3.5%]',
    },
    {
      image: '/places/tokyo.webp',
      title: '东京',
      meta: '5 天',
      note: '浅草步行路线与咖啡馆',
      rotate: 4,
      position: 'right-[2.5%] top-[19%] xl:right-[3.5%]',
    },
    {
      image: '/places/osaka.webp',
      title: '大阪',
      meta: '¥1,180',
      note: '难波小酒馆与河岸夜景',
      rotate: 3,
      position: 'left-[4%] bottom-[10%] xl:left-[6%]',
    },
    {
      image: '/places/nara.webp',
      title: '奈良',
      meta: '1 日',
      note: '春日大社与鹿园慢步',
      rotate: -4,
      position: 'right-[4%] bottom-[8%] xl:right-[5.5%]',
    },
  ],
  en: [
    {
      image: '/places/kyoto.webp',
      title: 'Kyoto',
      meta: '3 days',
      note: 'Morning temples & quiet tea houses',
      rotate: -4,
      position: 'left-[2.5%] top-[16%] xl:left-[3.5%]',
    },
    {
      image: '/places/tokyo.webp',
      title: 'Tokyo',
      meta: '5 days',
      note: 'Asakusa walks & local coffee bars',
      rotate: 4,
      position: 'right-[2.5%] top-[19%] xl:right-[3.5%]',
    },
    {
      image: '/places/osaka.webp',
      title: 'Osaka',
      meta: '$165',
      note: 'Namba izakayas & canal dusk',
      rotate: 3,
      position: 'left-[4%] bottom-[10%] xl:left-[6%]',
    },
    {
      image: '/places/nara.webp',
      title: 'Nara',
      meta: '1 day',
      note: 'Kasuga cedar path & park stroll',
      rotate: -4,
      position: 'right-[4%] bottom-[8%] xl:right-[5.5%]',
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
      className="pointer-events-none absolute inset-0 hidden lg:block"
    >
      {cards.map((card, i) => (
        <motion.div
          key={card.image}
          aria-hidden="true"
          inert
          className={`absolute w-48 xl:w-52 ${card.position}`}
          initial={reduced ? { opacity: 0 } : { opacity: 0, rotate: card.rotate }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, rotate: card.rotate }}
          transition={{ ...springs.gentle, delay: 0.25 + i * 0.08 }}
        >
          <GlassCard className="rounded-[24px] p-2">
            <div className="relative mb-2 h-24 w-full overflow-hidden rounded-[16px] bg-surface-tile">
              <Image
                src={card.image}
                alt=""
                fill
                sizes="208px"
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
