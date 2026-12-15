'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useState, type ReactNode } from 'react'
import { BrandLoader } from '@/components/ui/BrandLoader'
import { PillButton } from '@/components/ui/PillButton'
import { StageGrid } from '@/components/ui/StageGrid'
import { useAuth } from './auth-store'
import { refreshSession } from './refresh'

// 本标签页主动退出时，登录态变为 guest 后回落地页而不是登录页；别的标签页触发的退出没有该标记
let signOutIntent = false

export function markSignOutIntent(): void {
  signOutIntent = true
}

/** 仅测试使用。 */
export function resetSignOutIntentForTests(): void {
  signOutIntent = false
}

export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth()
  const router = useRouter()
  const pathname = usePathname()
  const t = useTranslations('auth')
  const [retrying, setRetrying] = useState(false)
  const isGuest = auth.status === 'guest'

  useEffect(() => {
    if (auth.status === 'authed') signOutIntent = false
    if (!isGuest) return
    // 意图在回到 authed 时才清除：StrictMode 重跑 effect 也不会改道
    router.replace(signOutIntent ? '/' : '/login?next=' + encodeURIComponent(pathname))
  }, [auth.status, isGuest, pathname, router])

  if (auth.status === 'error') {
    const message =
      auth.reason === 'network' ? t('restoreNetworkError') : t('restoreServerError')
    const handleRetry = async () => {
      if (retrying) return
      setRetrying(true)
      try {
        await refreshSession()
      } finally {
        setRetrying(false)
      }
    }
    return (
      <div className="relative isolate flex min-h-dvh flex-col items-center justify-center gap-4 overflow-hidden bg-surface-canvas px-6 text-center text-text-primary">
        <StageGrid cols={17} rows={11} />
        <p role="alert" className="relative z-10 text-body font-medium text-text-primary">
          {message}
        </p>
        <div className="relative z-10">
          <PillButton variant="primary" size="md" disabled={retrying} onClick={() => void handleRetry()}>
            {t('restoreRetry')}
          </PillButton>
        </div>
      </div>
    )
  }

  if (auth.status !== 'authed') return <BrandLoader />
  return children
}
