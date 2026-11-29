import { createStore } from 'zustand/vanilla'
import type { Component, TracePhase, TripStreamEvent, TripView, TurnTrace } from '@autix/contracts'

export type StreamOutcome = 'running' | 'completed' | 'failed' | 'cancelled'
export type TraceStep = TurnTrace['steps'][number]

/** A part of the plan that plays its entrance once: the brief (tip and checklist) or a day index. */
export type EntrancePart = 'brief' | number
/** The itinerary this stream drafts, for the panel. `played`: parts that have shown their entrance. */
export type StreamDraft =
  | { status: 'none' }
  | { status: 'writing'; trip: TripView; played: ReadonlySet<EntrancePart> }
  /** `done` came: the panel shows the saved trip and keeps the entrance record. */
  | { status: 'written'; played: ReadonlySet<EntrancePart> }

type State = {
  requestId: string | null
  conversationId: string | null
  text: string
  draft: StreamDraft
  components: Component[]
  /** Phases this reply has reached, in the same shape the server saves as the message's trace. */
  steps: TraceStep[]
  trip: TripView | null | undefined
  revision: number | undefined
  outcome: StreamOutcome
  terminal: boolean
}
const idle: State = {
  requestId: null, conversationId: null, text: '', draft: { status: 'none' }, components: [], steps: [],
  trip: undefined, revision: undefined, outcome: 'cancelled', terminal: true,
}

function reach(steps: TraceStep[], phase: TracePhase): TraceStep[] {
  return steps.at(-1)?.phase === phase ? steps : [...steps, { phase, at: new Date().toISOString() }]
}

export function createAIUIStore() {
  return createStore<State & {
    begin: (id: string, conversationId: string) => void
    receive: (id: string, event: TripStreamEvent) => void
    cancel: (id: string) => void
    reset: () => void
    markPlayed: (part: EntrancePart) => void
  }>((set, get) => ({
    ...idle,
    begin: (requestId, conversationId) =>
      set({ ...idle, requestId, conversationId, steps: reach([], 'understanding'), outcome: 'running', terminal: false }),
    receive: (id, event) => {
      if (get().requestId !== id || get().terminal) return
      const { steps, draft } = get()
      switch (event.type) {
        case 'start':
          break
        case 'status':
          // The server follows a withdrawal with its own draft, so only the chat text is dropped here.
          set(event.phase === 'searching'
            ? { steps: reach(steps, event.phase), text: '' }
            : { steps: reach(steps, event.phase) })
          break
        // Only status events move the phase, matching the trace the server saves.
        case 'text':
          set({ text: get().text + event.delta })
          break
        case 'draft': {
          // Forget parts the new draft no longer has, so withdrawn days enter again when they return.
          const days = event.trip.days.length
          const played = draft.status === 'writing'
            ? [...draft.played].filter((part) => (part === 'brief' ? days > 0 : part < days))
            : []
          set({ draft: { status: 'writing', trip: event.trip, played: new Set(played) } })
          break
        }
        case 'done':
          set({
            terminal: true,
            outcome: 'completed',
            components: event.components,
            trip: event.trip,
            revision: event.message.metadata?.revision,
            draft: draft.status === 'writing' ? { status: 'written', played: draft.played } : { status: 'none' },
          })
          break
        case 'error':
          set({ terminal: true, outcome: 'failed', draft: { status: 'none' } })
          break
      }
    },
    cancel: (id) => {
      if (get().requestId === id && !get().terminal) set({ terminal: true, outcome: 'cancelled', draft: { status: 'none' } })
    },
    reset: () => set(idle),
    markPlayed: (part) => {
      const { draft } = get()
      if (draft.status === 'none' || draft.played.has(part)) return
      set({ draft: { ...draft, played: new Set([...draft.played, part]) } })
    },
  }))
}
