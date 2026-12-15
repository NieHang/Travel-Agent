'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, type ReactNode } from 'react'
import { BrandLoader } from '@/components/ui/BrandLoader'
import { LocaleSwitch } from '@/components/ui/LocaleSwitch'
import { Logo } from '@/components/ui/Logo'
import { StageGrid } from '@/components/ui/StageGrid'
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

  if (auth.status === 'loading' || auth.status === 'authed') return <BrandLoader />
  return (
    <div className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-surface-canvas text-text-primary">
      <StageGrid cols={17} rows={11} />
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <Link href="/" className="inline-flex h-10 items-center rounded-full">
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
