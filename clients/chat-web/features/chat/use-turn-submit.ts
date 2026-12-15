'use client'

import type { Command, Message, Page, SendTurnRequest } from '@autix/contracts'
import { useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { useTranslations } from 'next-intl'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from '@/components/ui/toast'
import { ApiRequestError } from '@/features/auth/api-client'
import { usePendingPrompt } from '@/features/auth/pending-prompt'
import { createConversation } from '@/features/conversations/api'
import { messagesKey } from '@/features/conversations/queries'
import { useCountdown } from '@/lib/use-countdown'
import { uiStateKey } from './ui-state'
import type { SendOutcome, StreamPhase } from './use-chat-stream'

export function useTurnSubmit({
  id,
  viewId,
  authed,
  streamPhase,
  generating,
  loadingInitial,
  uiStatePending,
  revision,
  locale,
  sendTurn,
  setInput,
}: {
  id: string | null
  viewId: string | null
  authed: boolean
  streamPhase: StreamPhase
  generating: boolean
  loadingInitial: boolean
  uiStatePending: boolean
  revision: number
  locale: 'zh' | 'en'
  sendTurn: (conversationId: string, request: SendTurnRequest) => Promise<SendOutcome>
  setInput: React.Dispatch<React.SetStateAction<string>>
}) {
  const t = useTranslations('chat')
  const queryClient = useQueryClient()
  const [missingId, setMissingId] = useState<string | null>(null)
  const countdown = useCountdown()
  const startCountdown = countdown.start
  const busyRef = useRef(false)

  const submit = useCallback(
    async (raw: string, target: string | null) => {
      const content = raw.trim()
      if (!content || busyRef.current || streamPhase !== 'idle') return
      if (target !== null && loadingInitial) return
      if (target !== null && uiStatePending) return
      busyRef.current = true
      setInput('')
      let conversationId = target
      let outcome: SendOutcome
      try {
        if (conversationId === null) {
          const created = await createConversation()
          conversationId = created.id
          queryClient.setQueryData<InfiniteData<Page<Message>>>(
            messagesKey(created.id),
            {
              pages: [{ items: [], nextCursor: null }],
              pageParams: [undefined],
            },
          )
          window.history.replaceState(null, '', '/chat/' + created.id)
        }
        outcome = await sendTurn(conversationId, {
          revision: target === null ? 0 : revision,
          command: { type: 'message', text: content },
          locale,
        })
      } catch (error) {
        outcome = {
          ok: false,
          error:
            error instanceof ApiRequestError
              ? error
              : new ApiRequestError('NETWORK', 0),
        }
      } finally {
        busyRef.current = false
      }
      if (!outcome.ok) {
        setInput((current) => (current === '' ? raw : current))
        const code = outcome.error.code
        if (code === 'RATE_LIMITED') {
          if (outcome.error.retryAfter !== undefined) {
            startCountdown(outcome.error.retryAfter)
          }
        } else if (code === 'CONVERSATION_NOT_FOUND') {
          setMissingId(conversationId)
        } else if (code !== 'ABORTED') {
          toast(t('sendFailed'), { tone: 'danger' })
        }
      }
    },
    [
      streamPhase,
      loadingInitial,
      uiStatePending,
      setInput,
      queryClient,
      sendTurn,
      revision,
      locale,
      startCountdown,
      t,
    ],
  )

  const sendCommand = useCallback(
    async (command: Command) => {
      if (!viewId || busyRef.current || generating || loadingInitial || uiStatePending) return
      busyRef.current = true
      try {
        const outcome = await sendTurn(viewId, { revision, command, locale })
        if (!outcome.ok && outcome.error.code !== 'ABORTED') {
          toast(t('sendFailed'), { tone: 'danger' })
          void queryClient.invalidateQueries({ queryKey: uiStateKey(viewId) })
        }
      } finally {
        busyRef.current = false
      }
    },
    [viewId, generating, loadingInitial, uiStatePending, revision, sendTurn, locale, t, queryClient],
  )

  const deferredPrompt = useRef<{
    prompt: string
    conversationId: string
  } | null>(null)

  useEffect(() => {
    if (deferredPrompt.current === null) return
    if (deferredPrompt.current.conversationId !== id) {
      deferredPrompt.current = null
      return
    }
    if (loadingInitial || uiStatePending || id === null) return
    const { prompt } = deferredPrompt.current
    deferredPrompt.current = null
    void submit(prompt, id)
  }, [id, loadingInitial, uiStatePending, submit])

  usePendingPrompt(authed, (pendingPrompt) => {
    if (pendingPrompt.conversationId !== undefined) {
      if (pendingPrompt.conversationId !== id) return
      if (loadingInitial || uiStatePending) {
        deferredPrompt.current = {
          prompt: pendingPrompt.prompt,
          conversationId: pendingPrompt.conversationId,
        }
      } else {
        void submit(pendingPrompt.prompt, id)
      }
      return
    }
    if (id === null) void submit(pendingPrompt.prompt, null)
  })

  return {
    missingId,
    busyRef,
    rateLimitSeconds: countdown.seconds,
    submit,
    sendCommand,
  }
}
