'use client'
import type { Command, Component, TripType } from '@autix/contracts'

/** Without `onCommand` the options are read-only. */
export function ChoiceCard({ component, onCommand }: {
  component: Extract<Component, { type: 'choice' }>
  onCommand?: (command: Command) => void
}) {
  return (
    <section
      aria-label={component.title}
      className="flex w-full flex-col gap-3 rounded-[20px] border border-border-subtle bg-surface-card p-3.5"
    >
      <h3 className="px-0.5 text-label font-medium text-text-secondary">{component.title}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {component.options.map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={!onCommand}
            className="min-h-11 rounded-xl border border-border-subtle bg-surface-muted/40 px-3.5 py-2.5 text-left text-body font-semibold text-text-primary transition-colors enabled:cursor-pointer enabled:hover:border-border-strong enabled:hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary disabled:cursor-not-allowed disabled:opacity-40"
            onClick={() =>
              onCommand?.(
                component.command === 'set_trip_type'
                  ? { type: 'set_trip_type', value: option.value as TripType }
                  : { type: 'set_destination', value: option.value },
              )
            }
          >
            <span className="block">{option.label}</span>
            {option.description ? <span className="mt-0.5 block text-label font-normal text-text-secondary">{option.description}</span> : null}
          </button>
        ))}
      </div>
    </section>
  )
}
