'use client'

import { useTranslations } from 'next-intl'
import {
  GlassToaster,
  toast as glassToast,
} from '@/components/liquid-glass/glass-toast'

export function toast(
  message: string,
  opts: { tone?: 'default' | 'danger' } = {},
): void {
  if (opts.tone === 'danger') {
    glassToast.error(message)
    return
  }
  glassToast(message)
}

export function Toaster() {
  const t = useTranslations('common')
  return (
    <GlassToaster
      side="bottom"
      align="end"
      gather={false}
      labels={{ less: t('showLess'), clear: t('clearAll') }}
    />
  )
}
