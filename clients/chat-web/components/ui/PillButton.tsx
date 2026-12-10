'use client'

import type { ReactNode, Ref } from 'react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import type { GlassMaterial } from '@/components/liquid-glass/glass-layer'

type Variant =
  | 'primary'
  | 'secondary'
  | 'clear'
  | 'danger'
  | 'ink'
  | 'lime'
  | 'trip-ink'
  | 'trip-soft'
  | 'trip-white'
  | 'trip-quiet'
  | 'trip-outline'
type Size = 'sm' | 'md' | 'lg'

const STYLE: Record<
  Variant,
  { material: GlassMaterial; tint?: number; className: string }
> = {
  primary: {
    material: 'tinted',
    className: 'bg-accent-primary text-text-on-accent',
  },
  secondary: {
    material: 'clear',
    tint: 0.85,
    className: '',
  },
  clear: {
    material: 'clear',
    tint: 0.85,
    className: '',
  },
  danger: {
    material: 'tinted',
    className: 'bg-accent-danger text-white',
  },
  ink: {
    material: 'tinted',
    className: 'bg-accent-primary text-text-on-accent',
  },
  lime: {
    material: 'tinted',
    className: 'bg-accent-brand text-white',
  },
  'trip-ink': {
    material: 'tinted',
    className: 'bg-accent-primary text-text-on-accent',
  },
  'trip-soft': {
    material: 'clear',
    tint: 0.85,
    className: '',
  },
  'trip-white': {
    material: 'clear',
    tint: 0.85,
    className: '',
  },
  'trip-quiet': {
    material: 'clear',
    tint: 0.85,
    className: '',
  },
  'trip-outline': {
    material: 'clear',
    tint: 0.85,
    className: '',
  },
}

const ICON_WIDTH: Record<Size, string> = {
  sm: 'w-8 !px-0',
  md: 'w-10 !px-0',
  lg: 'w-12 !px-0',
}

export type PillButtonProps = {
  variant?: Variant
  size?: Size
  loading?: boolean
  disabled?: boolean
  iconOnly?: boolean
  /** Fill the container's width. */
  block?: boolean
  'aria-label'?: string
  type?: 'button' | 'submit'
  onClick?: () => void
  autoFocus?: boolean
  ref?: Ref<HTMLButtonElement>
  children: ReactNode
}

export function PillButton({
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  iconOnly = false,
  block = false,
  type = 'button',
  onClick,
  autoFocus,
  ref,
  children,
  ...aria
}: PillButtonProps) {
  const inert = disabled || loading
  const { material, tint, className } = STYLE[variant]
  return (
    <GlassButton
      ref={ref}
      material={material}
      tint={tint}
      size={size}
      type={loading ? 'button' : type}
      disabled={disabled}
      autoFocus={autoFocus}
      aria-label={aria['aria-label']}
      aria-busy={loading || undefined}
      aria-disabled={loading || undefined}
      onClick={inert ? undefined : onClick}
      className={`relative ${className} ${iconOnly ? ICON_WIDTH[size] : ''} ${block ? 'w-full' : ''} ${loading ? 'cursor-progress' : ''}`}
    >
      <span
        className={`inline-flex items-center gap-2 ${loading ? 'invisible' : ''}`}
      >
        {children}
      </span>
      {loading ? (
        <span
          aria-hidden
          className="absolute size-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
        />
      ) : null}
    </GlassButton>
  )
}

export function PillLink({
  href,
  variant = 'primary',
  size = 'md',
  children,
}: {
  href: string
  variant?: Variant
  size?: Size
  children: ReactNode
}) {
  const { material, tint, className } = STYLE[variant]
  return (
    <GlassButton
      asChild
      material={material}
      tint={tint}
      size={size}
      className={className}
    >
      <a href={href} target="_blank" rel="noreferrer noopener">
        {children}
      </a>
    </GlassButton>
  )
}
