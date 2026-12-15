'use client'

import type {
  Component,
  Message,
  SendTurnRequest,
  TripView,
} from '@autix/contracts'
import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiRequestError } from '@/features/auth/api-client'
import { accountId } from '@/features/auth/account-cache'
import { authStore } from '@/features/auth/auth-store'
import { messagesKey } from '@/features/conversations/queries'
import { upsertMessage } from './message-cache'
import { streamTurn } from './ui-stream-client'
import { uiStateKey } from './ui-state'
import {
  createAIUIStore,
  type EntrancePart,
  type StreamDraft,
  type TraceStep,
  type StreamOutcome,
} from '@/stores/ai-ui.store'
import { useStore } from 'zustand'

export type StreamPhase = 'idle' | 'sending' | 'streaming'
export type SendOutcome = { ok: true } | { ok: false; error: ApiRequestError }

const CONVERSATIONS_ROOT = ['conversations'] as const

const aborted = () => new ApiRequestError('ABORTED', 0)

function localAssistantMessage(
  conversationId: string,
  content: string,
  status: 'partial' | 'error',
  replyToMessageId: string,
): Message {
  return {
    id: `local-${replyToMessageId}`,
    conversationId,
    role: 'ASSISTANT',
    content,
    status,
    metadata: null,
    replyToMessageId,
    createdAt: new Date().toISOString(),
  }
}

function invalidateMessages(queryClient: QueryClient, conversationId: string) {
  void queryClient.invalidateQueries({ queryKey: uiStateKey(conversationId) })
  return queryClient.invalidateQueries({
    queryKey: messagesKey(conversationId),
  })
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
    )
      uiStore.getState().reset()
  }, [conversationId, uiStore])

  const send = useCallback(
    async (
      targetId: string,
      request: SendTurnRequest,
    ): Promise<SendOutcome> => {
      if (phaseRef.current !== 'idle') return { ok: false, error: aborted() }

      const controller = new AbortController()
      const requestId = crypto.randomUUID()
      uiStore.getState().begin(requestId, targetId)
      const sourceAccount = accountId()
      const accountChanged = () => sourceAccount !== accountId()
      let rafId: number | null = null
      let bufferedDelta = ''
      let completed = false
      let failed = false

      const clearBufferedText = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
          rafId = null
        }
        bufferedDelta = ''
      }

      const flushBufferedText = () => {
        if (rafId !== null) {
          cancelAnimationFrame(rafId)
          rafId = null
        }
        if (
          !bufferedDelta ||
          accountChanged() ||
          signal.aborted ||
          completed ||
          !mountedRef.current
        ) {
          bufferedDelta = ''
          return
        }
        const delta = bufferedDelta
        bufferedDelta = ''
        uiStore.getState().receive(requestId, { type: 'text', delta })
      }

      const unsubscribeAccount = authStore.subscribe(() => {
        if (accountChanged()) {
          clearBufferedText()
          controller.abort()
          uiStore.getState().reset()
        }
      })
      const { signal } = controller
      controllerRef.current = controller
      cancelPendingTextRef.current = clearBufferedText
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
        clearBufferedText()
        if (cancelPendingTextRef.current === clearBufferedText)
          cancelPendingTextRef.current = null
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
        // InfiniteQuery 分页会按请求开始时的快照写回，发送前先取消它。
        await queryClient.cancelQueries({ queryKey: messagesKey(targetId) })
        await queryClient.cancelQueries({ queryKey: uiStateKey(targetId) })
        if (signal.aborted || accountChanged())
          return { ok: false, error: aborted() }
        try {
          await streamTurn(
            `/api/conversations/${encodeURIComponent(targetId)}/messages`,
            request,
            signal,
            (event) => {
              if (accountChanged() || signal.aborted || completed) return
              if (event.type === 'text') {
                accText += event.delta
                // Leading-edge dispatch keeps first-token latency zero; subsequent tokens within the frame coalesce.
                if (rafId === null) {
                  uiStore.getState().receive(requestId, event)
                  rafId = requestAnimationFrame(flushBufferedText)
                } else {
                  bufferedDelta += event.delta
                }
              } else {
                flushBufferedText()
                uiStore.getState().receive(requestId, event)
              }
              if (phaseRef.current !== 'streaming') {
                phaseRef.current = 'streaming'
                live(() => setPhase('streaming'))
              }
              switch (event.type) {
                case 'start':
                  userMessageId = event.userMessage.id
                  upsertMessage(queryClient, targetId, event.userMessage)
                  void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_ROOT })
                  break
                case 'status':
                  if (event.phase === 'searching') accText = ''
                  break
                case 'text':
                  break
                case 'draft':
                  break
                case 'done':
                  upsertMessage(queryClient, targetId, event.message)
                  queryClient.setQueryData(uiStateKey(targetId), {
                    revision: event.message.metadata?.revision ?? 0,
                    trip: event.trip,
                    components: event.components,
                  })
                  completed = true
                  break
                case 'error':
                  if (event.message) upsertMessage(queryClient, targetId, event.message)
                  void invalidateMessages(queryClient, targetId)
                  completed = true
                  failed = true
                  break
              }
            },
          )
          flushBufferedText()
        } catch (error) {
          flushBufferedText()
          if (!signal.aborted && !(error instanceof ApiRequestError))
            throw error
          if (userMessageId === null) {
            if (
              !accountChanged() &&
              (signal.aborted ||
                (
                  (error as ApiRequestError).details as
                    { streamOpened?: boolean } | undefined
                )?.streamOpened)
            )
              void invalidateMessages(queryClient, targetId)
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
        if (failed)
          return { ok: false, error: new ApiRequestError('MODEL_FAILED', 502) }
        if (completed && !signal.aborted) {
          finish()
          // 助手消息已写入、顺序变了：列表重新排序
          void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_ROOT })
          return { ok: true }
        }

        if (signal.aborted) {
          uiStore.getState().cancel(requestId)
          if (userMessageId === null) {
            void invalidateMessages(queryClient, targetId)
            return { ok: false, error: aborted() }
          }
          // 先写本地消息再失效：setQueryData 会清掉失效标记，顺序反了则没有观察者时永远不会重新拉取
          upsertMessage(
            queryClient,
            targetId,
            localAssistantMessage(targetId, accText, 'partial', userMessageId),
          )
          void invalidateMessages(queryClient, targetId)
          return { ok: true }
        }

        // 流结束但没有 done / error：不能把已收到的 delta 当成完整回复
        if (userMessageId === null) {
          void invalidateMessages(queryClient, targetId)
          return { ok: false, error: new ApiRequestError('NETWORK', 0) }
        }
        upsertMessage(
          queryClient,
          targetId,
          localAssistantMessage(targetId, accText, 'error', userMessageId),
        )
        void invalidateMessages(queryClient, targetId)
        return { ok: true }
      } finally {
        unsubscribeAccount()
        if (signal.aborted) uiStore.getState().cancel(requestId)
        else if (!uiStore.getState().terminal)
          uiStore.getState().receive(requestId, { type: 'error', code: 'MODEL_FAILED' })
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
