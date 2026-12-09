'use client'

import { motion } from 'motion/react'
import { useTranslations } from 'next-intl'
import { loops } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import { LogoDot } from './Logo'

export function BrandLoader() {
  const t = useTranslations('common')
  const reduced = useReducedMotion()
  return (
    <div
      role="status"
      aria-label={t('brand')}
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-canvas"
    >
      <motion.span
        aria-hidden
        className="block"
        animate={reduced ? { opacity: [1, 0.5, 1] } : { scale: [1, 1.5, 1] }}
        transition={loops.pulse}
      >
        <LogoDot className="size-6 bg-accent-brand" />
      </motion.span>
    </div>
  )
}
