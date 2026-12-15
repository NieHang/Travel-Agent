import type { Message, Page, TripStreamEvent } from '@autix/contracts'
import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { messagesKey } from '@/features/conversations/queries'
import { uiStateKey } from './ui-state'

type MessagePages = InfiniteData<Page<Message>>

const CONVERSATIONS_ROOT = ['conversations'] as const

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

/** 把消息放到缓存里最新的位置（pages[0].items 的开头，缓存为时间倒序）；已有同 id 则替换；缓存不存在时建一页。 */
function upsertMessage(
  queryClient: QueryClient,
  conversationId: string,
  message: Message,
): void {
  queryClient.setQueryData<MessagePages>(messagesKey(conversationId), (data) => {
    if (!data || data.pages.length === 0) {
      return {
        pages: [{ items: [message], nextCursor: null }],
        pageParams: [undefined],
      }
    }
    const exists = data.pages.some((p) => p.items.some((m) => m.id === message.id))
    if (exists) {
      return {
        ...data,
        pages: data.pages.map((p) => ({
          ...p,
          items: p.items.map((m) => (m.id === message.id ? message : m)),
        })),
      }
    }
    const [first, ...rest] = data.pages
    return { ...data, pages: [{ ...first, items: [message, ...first.items] }, ...rest] }
  })
}

export function invalidateTurnQueries(
  queryClient: QueryClient,
  conversationId: string,
): Promise<void> {
  void queryClient.invalidateQueries({ queryKey: uiStateKey(conversationId) })
  return queryClient.invalidateQueries({
    queryKey: messagesKey(conversationId),
  })
}

export function invalidateConversationList(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: CONVERSATIONS_ROOT })
}

export async function prepareTurnCache(
  queryClient: QueryClient,
  conversationId: string,
): Promise<void> {
  // InfiniteQuery 分页会按请求开始时的快照写回，发送前先取消它。
  await queryClient.cancelQueries({ queryKey: messagesKey(conversationId) })
  await queryClient.cancelQueries({ queryKey: uiStateKey(conversationId) })
}

export function applyTurnStreamEvent(
  queryClient: QueryClient,
  conversationId: string,
  event: TripStreamEvent,
): { userMessageId?: string; completed?: boolean; failed?: boolean; clearText?: boolean } {
  switch (event.type) {
    case 'start':
      upsertMessage(queryClient, conversationId, event.userMessage)
      invalidateConversationList(queryClient)
      return { userMessageId: event.userMessage.id }
    case 'status':
      return event.phase === 'searching' ? { clearText: true } : {}
    case 'text':
    case 'draft':
      return {}
    case 'done':
      upsertMessage(queryClient, conversationId, event.message)
      queryClient.setQueryData(uiStateKey(conversationId), {
        revision: event.message.metadata?.revision ?? 0,
        trip: event.trip,
        components: event.components,
      })
      return { completed: true }
    case 'error':
      if (event.message) upsertMessage(queryClient, conversationId, event.message)
      void invalidateTurnQueries(queryClient, conversationId)
      return { completed: true, failed: true }
  }
}

export function settleInterruptedTurn(
  queryClient: QueryClient,
  conversationId: string,
  opts: {
    userMessageId: string | null
    text: string
    status: 'partial' | 'error'
  },
): void {
  if (opts.userMessageId !== null) {
    // 先写本地消息再失效：setQueryData 会清掉失效标记，顺序反了则没有观察者时永远不会重新拉取
    upsertMessage(
      queryClient,
      conversationId,
      localAssistantMessage(conversationId, opts.text, opts.status, opts.userMessageId),
    )
  }
  void invalidateTurnQueries(queryClient, conversationId)
}
