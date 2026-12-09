'use client'

import Link from 'next/link'
import { motion } from 'motion/react'
import { useLocale, useTranslations } from 'next-intl'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { LocaleSwitch } from '@/components/ui/LocaleSwitch'
import { Logo } from '@/components/ui/Logo'
import { Skeleton } from '@/components/ui/Skeleton'
import { StageGrid } from '@/components/ui/StageGrid'
import { ThemeSwitch } from '@/components/ui/ThemeSwitch'
import { useAuth } from '@/features/auth/auth-store'
import { enter } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import { FloatingCards } from './floating-cards'
import { PromptForm } from './PromptForm'

export function LandingPage() {
  const t = useTranslations('landing')
  const auth = useAuth()
  const locale = useLocale()
  const reduced = Boolean(useReducedMotion())

  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-surface-canvas text-text-primary">
      <StageGrid cols={21} rows={13} />

      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <Link href="/" className="inline-flex h-10 items-center rounded-full">
          <Logo />
        </Link>
        <div className="flex items-center gap-2">
          <LocaleSwitch />
          <ThemeSwitch size="md" />
          {auth.status === 'loading' ? (
            <div data-testid="auth-entry-skeleton">
              <Skeleton className="h-10 w-24 rounded-full" />
            </div>
          ) : (
            <GlassButton
              asChild
              size="md"
              material="tinted"
              className="bg-accent-primary text-text-on-accent"
            >
              <Link href={auth.status === 'authed' ? '/chat' : '/login'}>
                {auth.status === 'authed' ? t('openChat') : t('signIn')}
              </Link>
            </GlassButton>
          )}
        </div>
      </header>

      <main className="relative z-10 m-auto flex w-full max-w-2xl flex-col items-center gap-6 px-5 py-14 text-center sm:px-8 sm:py-20">
        <motion.p
          {...enter(0, reduced)}
          className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-surface-muted/80 px-3.5 py-1 text-caption font-medium text-text-secondary"
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-accent-brand" />
          {t('badge')}
        </motion.p>
        <motion.h1
          {...enter(1, reduced)}
          className="text-[42px] leading-[1.04] font-semibold tracking-[-0.04em] text-text-primary sm:text-[64px]"
        >
          {t('title')}
        </motion.h1>
        <motion.p
          {...enter(2, reduced)}
          className="max-w-lg text-body text-text-secondary sm:text-[17px]"
        >
          {t('subtitle')}
        </motion.p>
        <motion.div {...enter(3, reduced)} className="mt-2 w-full">
          <PromptForm />
        </motion.div>
      </main>

      <FloatingCards locale={locale === 'en' ? 'en' : 'zh'} />
    </div>
  )
}
