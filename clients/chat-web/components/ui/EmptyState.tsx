import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export function EmptyState({
  icon: Icon,
  title,
  action,
}: {
  icon: LucideIcon
  title: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-trip-md border border-dashed border-border-strong px-6 py-8 text-center text-text-primary">
      <Icon size={24} aria-hidden className="text-text-secondary" />
      <p className="text-title font-semibold">{title}</p>
      {action}
    </div>
  )
}
