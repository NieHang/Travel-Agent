'use client'

import { useTranslations } from 'next-intl'

export function LogoDot({
  className = 'size-2.5 bg-accent-brand',
}: {
  className?: string
}) {
  return (
    <span aria-hidden className={`block shrink-0 rounded-full ${className}`} />
  )
}

const LOOK = {
  ink: {
    text: 'gap-2 text-lg font-semibold tracking-[-0.03em] text-text-primary',
    dot: 'size-2.5 bg-accent-brand',
  },
  trip: {
    text: 'gap-2 text-lg font-semibold tracking-[-0.03em] text-text-primary',
    dot: 'size-2.5 bg-accent-brand',
  },
}

export function Logo({ variant = 'trip' }: { variant?: keyof typeof LOOK }) {
  const t = useTranslations('common')
  return (
    <span className={`inline-flex items-center ${LOOK[variant].text}`}>
      <LogoDot className={LOOK[variant].dot} />
      {t('brand')}
    </span>
  )
}
