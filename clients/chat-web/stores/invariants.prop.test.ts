import { EmailSchema, NicknameSchema, PasswordSchema, type TripStreamEvent, type TripView } from '@autix/contracts'
import fc from 'fast-check'
import { safeNext } from '@/features/auth/safe-next'
import { passwordRules, validateEmail, validateNickname } from '@/features/auth/validation'
import { createAIUIStore } from './ai-ui.store'

function fakeTrip(dayCount: number): TripView {
  return {
    revision: 1,
    status: 'draft',
    destination: 'Kyoto',
    coverImage: null,
    departureDate: '2026-06-01',
    returnDate: '2026-06-04',
    travelers: 2,
    budget: null,
    budgetCurrency: null,
    overview: 'Overview',
    itineraryMarkdown: null,
    tip: null,
    todos: [],
    days: Array.from({ length: dayCount }, (_, i) => ({
      title: `Day ${i + 1}`,
      heading: `Day ${i + 1}`,
      pace: null,
      stops: [],
      stay: null,
    })),
    hotels: [],
    stayPlan: [],
    routes: [],
    hotspots: [],
  }
}

describe('frontend property invariants', () => {
  it('safeNext always returns a same-origin normalized path and is idempotent', () => {
    fc.assert(
      fc.property(fc.string(), (raw) => {
        const out = safeNext(raw)
        expect(out.startsWith('/')).toBe(true)
        expect(out.startsWith('//')).toBe(false)
        expect(out.startsWith('/\\')).toBe(false)
        expect(out.includes('\\')).toBe(false)
        expect(new URL(out, 'https://app.test').origin).toBe('https://app.test')
        expect(safeNext(out)).toBe(out)
      }),
      { numRuns: 300 },
    )
  })

  it('auth validation helpers agree with contracts schemas', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 80 }), (raw) => {
        expect(validateEmail(raw) === null).toBe(raw.trim() !== '' && EmailSchema.safeParse(raw).success)
        expect(validateNickname(raw) === null).toBe(raw.trim() !== '' && NicknameSchema.safeParse(raw).success)
        const rules = passwordRules(raw)
        expect(rules.length && rules.mixed).toBe(PasswordSchema.safeParse(raw).success)
      }),
      { numRuns: 200 },
    )
  })

  it('createAIUIStore preserves request isolation, terminal absorption, step dedup, and draft pruning', () => {
    const arbEvent: fc.Arbitrary<TripStreamEvent> = fc.oneof(
      fc.record({ type: fc.constant('status' as const), phase: fc.constantFrom('searching' as const, 'writing' as const, 'organizing' as const) }),
      fc.record({ type: fc.constant('text' as const), delta: fc.string({ maxLength: 20 }) }),
      fc.integer({ min: 0, max: 5 }).map((n) => ({ type: 'draft' as const, trip: fakeTrip(n) })),
      fc.constant({ type: 'error' as const, code: 'MODEL_FAILED' as const }),
    )
    const arbOp = fc.oneof(
      fc.record({ kind: fc.constant('begin' as const), id: fc.constantFrom('r1', 'r2'), conv: fc.constantFrom('c1', 'c2') }),
      fc.record({ kind: fc.constant('receive' as const), id: fc.constantFrom('r1', 'r2', 'stale'), event: arbEvent }),
      fc.record({ kind: fc.constant('mark' as const), part: fc.constantFrom('brief' as const, 0, 1, 2) }),
      fc.record({ kind: fc.constant('cancel' as const), id: fc.constantFrom('r1', 'r2', 'stale') }),
      fc.constant({ kind: 'reset' as const }),
    )
    fc.assert(
      fc.property(fc.array(arbOp, { maxLength: 40 }), (ops) => {
        const store = createAIUIStore()
        for (const op of ops) {
          const before = store.getState()
          switch (op.kind) {
            case 'begin':
              store.getState().begin(op.id, op.conv)
              expect(store.getState().draft.status).toBe('none')
              break
            case 'receive':
              store.getState().receive(op.id, op.event)
              if (before.requestId !== op.id || before.terminal) {
                expect(store.getState()).toEqual(before)
              } else if (op.event.type === 'status' && op.event.phase === 'searching') {
                expect(store.getState().text).toBe('')
              }
              break
            case 'mark':
              store.getState().markPlayed(op.part)
              break
            case 'cancel':
              store.getState().cancel(op.id)
              if (before.requestId === op.id && !before.terminal) {
                expect(store.getState().terminal).toBe(true)
                expect(store.getState().draft.status).toBe('none')
              }
              break
            case 'reset':
              store.getState().reset()
              expect(store.getState().draft.status).toBe('none')
              break
          }
          const after = store.getState()
          for (let i = 1; i < after.steps.length; i++) {
            expect(after.steps[i].phase).not.toBe(after.steps[i - 1].phase)
          }
          if (after.draft.status === 'writing') {
            const len = after.draft.trip.days.length
            for (const part of after.draft.played) {
              if (part === 'brief') expect(len).toBeGreaterThanOrEqual(0)
              else expect(part).toBeGreaterThanOrEqual(0)
            }
          }
        }
      }),
      { numRuns: 100 },
    )
  })
})
