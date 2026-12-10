'use client'

import { ArrowDown, BedDouble, type LucideIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { Town } from './DayMap'

const DAY_SLOTS = [1, 2, 3, 4] as const

const STOP_SLOTS = [
  { period: 'morning', titleWidth: 'w-3/5', noteWidth: 'w-2/5', transitWidth: 'w-20' },
  { period: 'afternoon', titleWidth: 'w-1/2', noteWidth: 'w-3/5', transitWidth: 'w-24' },
  { period: 'night', titleWidth: 'w-2/3', noteWidth: 'w-1/3', transitWidth: null },
] as const

const ROUTE_PINS = [
  { x: 26, y: 26 },
  { x: 66, y: 50 },
  { x: 34, y: 74 },
] as const

/**
 * Static wireframe mirroring PlanTab's layout (day strip, day timeline, town map, stay slot)
 * so an empty trip panel communicates its purpose without fake data or loading shimmer.
 */
export function PlanBlueprint({ icon: Icon, status }: { icon: LucideIcon; status: string }) {
  const t = useTranslations('panels.plan')
  return (
    <div data-testid="plan-blueprint" className="flex flex-col gap-6 lg:gap-8">
      <div className="flex items-center gap-2 text-text-primary">
        <Icon size={18} aria-hidden className="shrink-0 text-text-secondary" />
        <p className="text-title font-semibold">{status}</p>
      </div>

      {/* Purely structural preview; hidden from assistive tech so empty slots are not read as controls. */}
      <div aria-hidden className="flex flex-col gap-6 select-none lg:gap-8">
        <div className="grid grid-cols-4 gap-1 rounded-full border border-dashed border-border-strong bg-surface-muted p-1">
          {DAY_SLOTS.map((day, index) => (
            <div
              key={day}
              className={`flex min-h-[52px] flex-col items-center justify-center gap-1.5 rounded-full px-3 lg:min-h-[58px] ${
                index === 0 ? 'bg-surface-elevated shadow-sm' : ''
              }`}
            >
              <span className={`h-2 w-7 rounded-full ${index === 0 ? 'bg-surface-muted' : 'bg-border-subtle'}`} />
              <span className="text-body leading-[1.1] font-bold text-text-secondary tabular-nums lg:text-title">
                {day}
              </span>
            </div>
          ))}
        </div>

        <div className="@container flex flex-wrap gap-5 lg:gap-8">
          <div className="flex min-w-0 flex-[1_1_380px] flex-col">
            {STOP_SLOTS.map((slot, index) => {
              const last = index === STOP_SLOTS.length - 1
              return (
                <div key={slot.period} className="flex items-stretch gap-3 lg:gap-4">
                  <div className="flex w-14 shrink-0 flex-col items-center lg:w-16">
                    <span className="flex min-h-12 w-full shrink-0 items-center justify-center rounded-full border border-dashed border-border-strong bg-surface-muted px-1.5 text-caption font-medium text-text-secondary lg:min-h-14">
                      {t(`period.${slot.period}`)}
                    </span>
                    {last ? null : <span className="min-h-4 w-px flex-1 bg-border-strong" />}
                  </div>
                  <div className={`flex min-w-0 flex-1 flex-col gap-2 ${last ? '' : 'pb-4'}`}>
                    <div className="flex min-h-14 flex-col justify-center gap-2 rounded-[20px] border border-dashed border-border-strong bg-surface-card p-4 lg:min-h-16">
                      <span className={`h-3 rounded-full bg-surface-muted ${slot.titleWidth}`} />
                      <span className={`h-2 rounded-full bg-border-subtle ${slot.noteWidth}`} />
                    </div>
                    {slot.transitWidth ? (
                      <span className="flex items-center gap-2 pl-4 text-text-secondary">
                        <ArrowDown size={14} className="shrink-0" />
                        <span className={`h-2 rounded-full bg-surface-muted ${slot.transitWidth}`} />
                      </span>
                    ) : null}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="relative min-h-[224px] w-full shrink-0 overflow-hidden rounded-[24px] border border-dashed border-border-strong bg-theme-map-ground @3xl:w-90">
            <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
              <Town />
            </svg>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
              <path
                d="M 26 26 Q 58 32 66 50 T 34 74"
                fill="none"
                strokeWidth={3}
                strokeDasharray="2 10"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="stroke-text-secondary"
              />
            </svg>
            {ROUTE_PINS.map((pin, index) => (
              <span
                key={index}
                className="absolute flex size-8 -translate-1/2 items-center justify-center rounded-full border border-border-subtle bg-surface-card text-caption font-semibold text-text-secondary shadow-elev-pin tabular-nums"
                style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
              >
                {index + 1}
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2 text-text-secondary">
            <BedDouble size={18} className="shrink-0" />
            <span className="text-label font-medium">{t('stay')}</span>
          </div>
          <div className="flex flex-col gap-4 rounded-[22px] border border-dashed border-border-strong bg-surface-card p-3 lg:flex-row lg:items-center lg:gap-5">
            <div className="flex aspect-[16/10] w-full shrink-0 items-center justify-center rounded-[10px] bg-surface-tile lg:max-w-[200px]">
              <BedDouble size={24} className="text-text-secondary" />
            </div>
            <div className="flex min-w-0 flex-1 flex-col gap-3 px-1 pb-1 lg:py-2 lg:pr-3 lg:pl-0">
              <span className="h-3 w-2/5 rounded-full bg-surface-muted" />
              <span className="h-2 w-1/4 rounded-full bg-border-subtle" />
              <div className="flex flex-wrap gap-2 pt-1">
                <span className="h-6 w-16 rounded-full bg-surface-muted" />
                <span className="h-6 w-20 rounded-full bg-surface-muted" />
                <span className="h-6 w-14 rounded-full bg-surface-muted" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
