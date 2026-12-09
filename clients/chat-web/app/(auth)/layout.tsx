'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, type ReactNode } from 'react'
import { BrandLoader } from '@/components/ui/BrandLoader'
import { LocaleSwitch } from '@/components/ui/LocaleSwitch'
import { Logo } from '@/components/ui/Logo'
import { ThemeSwitch } from '@/components/ui/ThemeSwitch'
import { useAuth } from '@/features/auth/auth-store'
import { safeNext } from '@/features/auth/safe-next'

function AuthShell({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const router = useRouter()
  const next = useSearchParams().get('next')
  const authed = auth.status === 'authed'

  useEffect(() => {
    if (authed) router.replace(safeNext(next))
  }, [authed, next, router])

  if (auth.status !== 'guest') return <BrandLoader />
  return (
    <div className="relative flex min-h-dvh flex-col overflow-hidden bg-surface-canvas">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0">
        <Image
          src="/places/tokyo.webp"
          alt=""
          fill
          priority
          sizes="100vw"
          className="object-cover"
        />
        <div className="absolute inset-0 bg-linear-to-b from-surface-canvas/80 via-surface-canvas/55 to-surface-canvas/75 dark:from-surface-canvas/82 dark:via-surface-canvas/64 dark:to-surface-canvas/80 contrast-more:bg-surface-canvas/90" />
      </div>
      <header className="relative z-10 flex items-center justify-between px-4 py-4 sm:px-8">
        <Link href="/" className="inline-flex min-h-10 items-center">
          <Logo />
        </Link>
        <div className="flex items-center gap-2">
          <LocaleSwitch />
          <ThemeSwitch size="md" />
        </div>
      </header>
      <main className="relative z-10 flex flex-1 items-center justify-center px-4 pb-12">
        {children}
      </main>
    </div>
  )
}

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<BrandLoader />}>
      <AuthShell>{children}</AuthShell>
    </Suspense>
  )
}
