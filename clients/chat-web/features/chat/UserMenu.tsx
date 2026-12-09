'use client'

import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useState } from 'react'
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverTrigger,
} from '@/components/liquid-glass/glass-popover'
import { Avatar } from '@/components/ui/Avatar'
import { LocaleSwitch } from '@/components/ui/LocaleSwitch'
import { PillButton } from '@/components/ui/PillButton'
import { ThemeSwitch } from '@/components/ui/ThemeSwitch'
import { markSignOutIntent } from '@/features/auth/AuthGate'
import { useAuth } from '@/features/auth/auth-store'
import { logout } from '@/features/auth/session'

export function UserMenu() {
  const t = useTranslations('chat')
  const tc = useTranslations('common')
  const auth = useAuth()
  const queryClient = useQueryClient()
  const [signingOut, setSigningOut] = useState(false)
  const user = auth.status === 'authed' ? auth.user : null

  const signOut = async () => {
    if (signingOut) return
    setSigningOut(true)
    // 跳转由 AuthGate 统一负责：guest 后回落地页
    markSignOutIntent()
    await logout(queryClient)
  }

  return (
    <GlassPopover from="top">
      <GlassPopoverTrigger
        aria-label={t('accountMenu')}
        className="!h-10 !w-10 !p-0"
      >
        <Avatar name={user?.nickname ?? ''} size={32} />
      </GlassPopoverTrigger>
      <GlassPopoverContent over="edge" side="bottom" align="end" className="w-72">
        <div className="flex items-start justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="truncate text-body font-semibold text-text-primary">{user?.nickname}</p>
            <p className="truncate text-label text-text-secondary">{user?.email}</p>
          </div>
          <GlassPopoverClose aria-label={tc('close')} className="!h-8 !w-8 !px-0">
            <X size={16} aria-hidden />
          </GlassPopoverClose>
        </div>
        <div className="flex flex-col gap-2 border-t border-border-subtle pt-2.5">
          <LocaleSwitch />
          <ThemeSwitch variant="segmented" />
        </div>
        <PillButton
          variant="secondary"
          size="sm"
          block
          loading={signingOut}
          onClick={signOut}
        >
          {t('signOut')}
        </PillButton>
      </GlassPopoverContent>
    </GlassPopover>
  )
}
