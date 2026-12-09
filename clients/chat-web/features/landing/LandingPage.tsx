'use client'

import Image from 'next/image'
import Link from 'next/link'
import { motion } from 'motion/react'
import { useLocale, useTranslations } from 'next-intl'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { LocaleSwitch } from '@/components/ui/LocaleSwitch'
import { Logo } from '@/components/ui/Logo'
import { Skeleton } from '@/components/ui/Skeleton'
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
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-surface-canvas text-text-primary">
      {/* Real photography backdrop + adaptive light/dark luminance veil so clear glass refracts real imagery while hero copy stays >= 4.5:1 WCAG AA */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 select-none">
        <Image
          src="/places/kyoto.webp"
          alt=""
          fill
          priority
          sizes="100vw"
          className="object-cover object-center"
        />
        <div className="absolute inset-0 bg-linear-to-b from-surface-canvas/80 via-surface-canvas/72 to-surface-canvas/88 dark:from-surface-canvas/74 dark:via-surface-canvas/66 dark:to-surface-canvas/88" />
        <div
          className="absolute inset-0"
          style={{
            background:
              'radial-gradient(62% 52% at 50% 46%, color-mix(in srgb, var(--surface-canvas) 68%, transparent) 0%, transparent 100%)',
          }}
        />
      </div>

      <header className="relative z-10 flex items-center justify-between gap-2 p-4 sm:px-8 sm:py-6">
        <Link href="/" className="inline-flex h-10 items-center rounded-full">
          <Logo />
        </Link>
        <div className="flex items-center gap-2">
          <LocaleSwitch />
          <ThemeSwitch size="md" />
          {auth.status === 'loading' ? (
            <div data-testid="auth-entry-skeleton">
              <Skeleton className="h-10 w-24" />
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

      <main className="relative z-10 m-auto flex w-full max-w-2xl flex-col items-center gap-6 px-4 py-12 text-center sm:py-16 lg:max-w-[54%] xl:max-w-2xl">
        <motion.p
          {...enter(0, reduced)}
          className="inline-flex items-center gap-2 rounded-full border border-border-subtle bg-surface-card/75 px-4 py-1.5 text-label font-semibold text-text-primary shadow-elev-label backdrop-blur-md"
        >
          <span aria-hidden="true" className="size-2 rounded-full bg-accent-brand" />
          {t('badge')}
        </motion.p>
        <motion.h1
          {...enter(1, reduced)}
          className="text-hero font-bold text-text-primary sm:text-[56px] sm:leading-[1.05]"
        >
          {t('title')}
        </motion.h1>
        <motion.p
          {...enter(2, reduced)}
          className="max-w-xl text-body text-text-secondary sm:text-title sm:font-normal"
        >
          {t('subtitle')}
        </motion.p>
        <motion.div {...enter(3, reduced)} className="w-full">
          <PromptForm />
        </motion.div>
      </main>

      <FloatingCards locale={locale === 'en' ? 'en' : 'zh'} />
    </div>
  )
}
