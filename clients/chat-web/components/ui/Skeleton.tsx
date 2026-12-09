'use client'

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`block animate-pulse rounded-full bg-surface-muted motion-reduce:animate-none ${className}`}
    />
  )
}
