'use client'

import { useLocale, useTranslations } from 'next-intl'
import type { Locale } from '@autix/contracts'
import {
  GlassButtonGroup,
  GlassButtonGroupItem,
} from '@/components/liquid-glass/glass-button-group'
import { useSetLocale } from '@/features/auth/use-set-locale'

export function LocaleSwitch() {
  const t = useTranslations('common')
  const current = useLocale()
  const setLocale = useSetLocale()
  const segments: { locale: Locale; label: string }[] = [
    { locale: 'zh', label: t('localeZh') },
    { locale: 'en', label: t('localeEn') },
  ]
  return (
    <GlassButtonGroup
      size="sm"
      material="clear"
      tint={0.85}
      aria-label={t('language')}
    >
      {segments.map(({ locale, label }) => {
        const selected = locale === current
        return (
          <GlassButtonGroupItem
            key={locale}
            aria-pressed={selected}
            onClick={() => {
              if (!selected) setLocale(locale)
            }}
            className={
              selected
                ? 'font-semibold opacity-100'
                : 'font-medium opacity-60 hover:opacity-100'
            }
          >
            {label}
          </GlassButtonGroupItem>
        )
      })}
    </GlassButtonGroup>
  )
}
