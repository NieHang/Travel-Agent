'use client'

import { Monitor, Moon, Sun } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRef } from 'react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassTabs } from '@/components/liquid-glass/glass-tabs'
import { IconSwap } from '@/components/ui/IconSwap'
import { type ThemePreference } from '@/lib/theme'
import { preloadThemeSweep, useTheme } from '@/lib/use-theme'

export interface ThemeSwitchProps {
  variant?: 'icon' | 'segmented'
  size?: 'sm' | 'md' | 'lg'
  className?: string
}

export function ThemeSwitch({
  variant = 'icon',
  size = 'md',
  className,
}: ThemeSwitchProps) {
  const t = useTranslations('theme')
  const { preference, resolved, setTheme } = useTheme()
  const hostRef = useRef<HTMLDivElement>(null)

  if (variant === 'segmented') {
    return (
      <div ref={hostRef} onPointerEnter={preloadThemeSweep} className={className}>
        <GlassTabs
          size="sm"
          aria-label={t('label')}
          value={preference}
          onValueChange={(next) => {
            if (next === 'light' || next === 'dark' || next === 'system') {
              setTheme(next as ThemePreference, hostRef.current)
            }
          }}
          options={[
            {
              value: 'light',
              label: t('light'),
              icon: <Sun className="size-3.5" aria-hidden="true" />,
            },
            {
              value: 'dark',
              label: t('dark'),
              icon: <Moon className="size-3.5" aria-hidden="true" />,
            },
            {
              value: 'system',
              label: t('system'),
              icon: <Monitor className="size-3.5" aria-hidden="true" />,
            },
          ]}
        />
      </div>
    )
  }

  const nextTheme: ThemePreference = resolved === 'dark' ? 'light' : 'dark'
  const label = resolved === 'dark' ? t('switchToLight') : t('switchToDark')
  const iconSizeClass =
    size === 'sm' ? 'w-8 !px-0' : size === 'lg' ? 'w-12 !px-0' : 'w-10 !px-0'

  return (
    <GlassButton
      size={size}
      material="clear"
      tint={0.85}
      aria-label={label}
      onPointerEnter={preloadThemeSweep}
      onClick={(event) => setTheme(nextTheme, event.currentTarget)}
      className={className ? `${iconSizeClass} ${className}` : iconSizeClass}
      icon={
        <IconSwap swapKey={resolved}>
          {resolved === 'dark' ? (
            <Sun aria-hidden="true" />
          ) : (
            <Moon aria-hidden="true" />
          )}
        </IconSwap>
      }
    />
  )
}
