'use client'

import type {
  Component,
  SendTurnRequest,
  TripView,
} from '@autix/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from 'zustand'
import { accountId } from '@/features/auth/account-cache'
import { ApiRequestError } from '@/features/auth/api-client'
import { authStore } from '@/features/auth/auth-store'
import {
  createAIUIStore,
  type EntrancePart,
  type StreamDraft,
  type StreamOutcome,
  type TraceStep,
} from '@/stores/ai-ui.store'
import {
  applyTurnStreamEvent,
  invalidateConversationList,
  invalidateTurnQueries,
  prepareTurnCache,
  settleInterruptedTurn,
} from './message-cache'
import { streamTurn } from './ui-stream-client'

export type StreamPhase = 'idle' | 'sending' | 'streaming'
export type SendOutcome = { ok: true } | { ok: false; error: ApiRequestError }

const aborted = () => new ApiRequestError('ABORTED', 0)

function createFrameTextBuffer(
  onFlush: (delta: string) => void,
  canFlush: () => boolean,
) {
  let rafId: number | null = null
  let buffered = ''

  const cancelFrame = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
  }

  const flush = () => {
    cancelFrame()
    if (!buffered || !canFlush()) {
      buffered = ''
      return
    }
    const delta = buffered
    buffered = ''
    onFlush(delta)
  }

  const clear = () => {
    cancelFrame()
    buffered = ''
  }

  return {
    push: (delta: string) => {
      if (rafId === null) {
        onFlush(delta)
        rafId = requestAnimationFrame(flush)
      } else {
        buffered += delta
      }
    },
    flush,
    clear,
  }
}

export function useChatStream(conversationId: string | null): {
  phase: StreamPhase
  text: string
  /** The itinerary this stream drafts, for the panel; kept after `done` so entrances do not replay. */
  draft: StreamDraft
  markPlayed: (part: EntrancePart) => void
  activeConversationId: string | null
  components: Component[]
  /** Phases the in-flight reply has reached. */
  steps: TraceStep[]
  trip: TripView | null | undefined
  streamConversationId: string | null
  outcome: StreamOutcome
  send: (conversationId: string, request: SendTurnRequest) => Promise<SendOutcome>
  stop: () => void
} {
  const queryClient = useQueryClient()
  const [uiStore] = useState(createAIUIStore)
  const ui = useStore(uiStore)
  const [phase, setPhase] = useState<StreamPhase>('idle')
  const [activeConversationId, setActiveConversationId] = useState<
    string | null
  >(null)

  // 同步镜像：send 在同一个事件循环里被连续调用时，state 还没更新，必须靠 ref 判断
  const phaseRef = useRef<StreamPhase>('idle')
  const activeRef = useRef<string | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const cancelPendingTextRef = useRef<(() => void) | null>(null)
  // 初始为 true：挂载 effect 之前发起的 send 也要能更新状态；只有卸载清理把它置 false
  const mountedRef = useRef(true)

  const stop = useCallback(() => {
    cancelPendingTextRef.current?.()
    const requestId = uiStore.getState().requestId
    if (requestId) uiStore.getState().cancel(requestId)
    controllerRef.current?.abort()
  }, [uiStore])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      cancelPendingTextRef.current?.()
      controllerRef.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (activeRef.current !== null && conversationId !== activeRef.current) {
      cancelPendingTextRef.current?.()
      controllerRef.current?.abort()
      uiStore.getState().reset()
    } else if (
      activeRef.current === null &&
      uiStore.getState().conversationId !== conversationId
    ) {
      uiStore.getState().reset()
    }
  }, [conversationId, uiStore])

  const send = useCallback(
    async (
      targetId: string,
      request: SendTurnRequest,
    ): Promise<SendOutcome> => {
      if (phaseRef.current !== 'idle') return { ok: false, error: aborted() }

      const controller = new AbortController()
      const { signal } = controller
      const requestId = crypto.randomUUID()
      uiStore.getState().begin(requestId, targetId)
      const sourceAccount = accountId()
      const accountChanged = () => sourceAccount !== accountId()
      let completed = false
      let failed = false

      const textBuffer = createFrameTextBuffer(
        (delta) => uiStore.getState().receive(requestId, { type: 'text', delta }),
        () => !accountChanged() && !signal.aborted && !completed && mountedRef.current,
      )

      const unsubscribeAccount = authStore.subscribe(() => {
        if (accountChanged()) {
          textBuffer.clear()
          controller.abort()
          uiStore.getState().reset()
        }
      })
      controllerRef.current = controller
      cancelPendingTextRef.current = textBuffer.clear
      phaseRef.current = 'sending'
      activeRef.current = targetId

      const live = (fn: () => void) => {
        if (mountedRef.current) fn()
      }
      live(() => {
        setPhase('sending')
        setActiveConversationId(targetId)
      })

      const finish = () => {
        textBuffer.clear()
        if (cancelPendingTextRef.current === textBuffer.clear) {
          cancelPendingTextRef.current = null
        }
        phaseRef.current = 'idle'
        activeRef.current = null
        if (controllerRef.current === controller) controllerRef.current = null
        live(() => {
          setPhase('idle')
          setActiveConversationId(null)
        })
      }

      let accText = ''
      let userMessageId: string | null = null

      try {
        await prepareTurnCache(queryClient, targetId)
        if (signal.aborted || accountChanged()) {
          return { ok: false, error: aborted() }
        }
        try {
          await streamTurn(
            `/api/conversations/${encodeURIComponent(targetId)}/messages`,
            request,
            signal,
            (event) => {
              if (accountChanged() || signal.aborted || completed) return
              if (event.type === 'text') {
                accText += event.delta
                textBuffer.push(event.delta)
              } else {
                textBuffer.flush()
                uiStore.getState().receive(requestId, event)
              }
              if (phaseRef.current !== 'streaming') {
                phaseRef.current = 'streaming'
                live(() => setPhase('streaming'))
              }
              const effect = applyTurnStreamEvent(queryClient, targetId, event)
              if (effect.userMessageId) userMessageId = effect.userMessageId
              if (effect.clearText) accText = ''
              if (effect.completed) completed = true
              if (effect.failed) failed = true
            },
          )
          textBuffer.flush()
        } catch (error) {
          textBuffer.flush()
          if (!signal.aborted && !(error instanceof ApiRequestError)) {
            throw error
          }
          if (userMessageId === null) {
            const streamOpened = (
              (error as ApiRequestError).details as
                | { streamOpened?: boolean }
                | undefined
            )?.streamOpened
            if (!accountChanged() && (signal.aborted || streamOpened)) {
              void invalidateTurnQueries(queryClient, targetId)
            }
            return {
              ok: false,
              error: signal.aborted
                ? aborted()
                : error instanceof ApiRequestError
                  ? error
                  : new ApiRequestError('NETWORK', 0),
            }
          }
        }

        if (accountChanged()) return { ok: false, error: aborted() }
        if (failed) {
          return { ok: false, error: new ApiRequestError('MODEL_FAILED', 502) }
        }
        if (completed && !signal.aborted) {
          finish()
          invalidateConversationList(queryClient)
          return { ok: true }
        }

        if (signal.aborted) {
          uiStore.getState().cancel(requestId)
          settleInterruptedTurn(queryClient, targetId, {
            userMessageId,
            text: accText,
            status: 'partial',
          })
          return userMessageId === null
            ? { ok: false, error: aborted() }
            : { ok: true }
        }

        settleInterruptedTurn(queryClient, targetId, {
          userMessageId,
          text: accText,
          status: 'error',
        })
        return userMessageId === null
          ? { ok: false, error: new ApiRequestError('NETWORK', 0) }
          : { ok: true }
      } finally {
        unsubscribeAccount()
        if (signal.aborted) uiStore.getState().cancel(requestId)
        else if (!uiStore.getState().terminal) {
          uiStore.getState().receive(requestId, { type: 'error', code: 'MODEL_FAILED' })
        }
        finish()
      }
    },
    [queryClient, uiStore],
  )

  return {
    phase,
    text: phase === 'idle' ? '' : ui.text,
    draft: ui.draft,
    markPlayed: ui.markPlayed,
    activeConversationId,
    send,
    stop,
    components: ui.components,
    steps: ui.steps,
    trip: ui.trip,
    streamConversationId: ui.conversationId,
    outcome: ui.outcome,
  }
}
