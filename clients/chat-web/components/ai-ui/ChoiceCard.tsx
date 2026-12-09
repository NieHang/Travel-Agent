'use client'
import type { Command, Component, TripType } from '@autix/contracts'

/** Without `onCommand` the options are read-only. */
export function ChoiceCard({ component, onCommand }: {
  component: Extract<Component, { type: 'choice' }>
  onCommand?: (command: Command) => void
}) {
  return (
    // The bubble hugs its content; a fixed width keeps single-column options from shrinking to their text.
    <section aria-label={component.title} className="flex w-72 max-w-full flex-col gap-3 sm:w-auto">
      <h3 className="text-label font-medium text-text-secondary">{component.title}</h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {component.options.map((option) => (
          <button
            key={option.value}
            type="button"
            disabled={!onCommand}
            className="min-h-11 rounded-[max(8px,calc(var(--radius-trip-sm)_-_16px))] border border-border-subtle bg-surface-card px-4 py-2.5 text-left text-body font-semibold text-text-primary transition-colors enabled:cursor-pointer enabled:hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary disabled:cursor-not-allowed disabled:opacity-40"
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
