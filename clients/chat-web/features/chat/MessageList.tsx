'use client'

import {
  CommandSchema,
  type Command,
  type Component,
  type Message,
} from '@autix/contracts'
import {
  memo,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from 'react'
import { useTranslations } from 'next-intl'
import { PillButton } from '@/components/ui/PillButton'
import { Skeleton } from '@/components/ui/Skeleton'
import type { ComponentMode } from '@/components/ai-ui/ComponentRenderer'
import type { TraceStep } from '@/stores/ai-ui.store'
import { MessageBubble } from './MessageBubble'

const LOCKED: ComponentMode = { kind: 'locked' }

export type PendingReply = {
  text: string
  components?: Component[]
  steps: TraceStep[]
}

export function SkeletonBubbles({ count }: { count: number }) {
  return (
    <div
      aria-hidden
      data-testid="skeleton-bubbles"
      className="flex flex-col gap-3"
    >
      {Array.from({ length: count }, (_, i) => (
        <Skeleton
          key={i}
          className={`h-14 rounded-[20px]! ${i % 2 === 0 ? 'w-3/5 self-start' : 'w-2/5 self-end'}`}
        />
      ))}
    </div>
  )
}

/**
 * 助手回复与它所回应的那条用户消息共用一个 key：流式气泡被缓存里的消息
 * （先是本地消息，刷新后是服务端消息）替换时是同一个 DOM 节点，不重播入场动画。
 */
function replyKeys(messages: Message[]): {
  keys: string[]
  pendingKey: string
} {
  const keys: string[] = []
  const used = new Set<string>()
  let lastUserId: string | null = null
  for (const message of messages) {
    let key = `m:${message.id}`
    if (message.role === 'USER') {
      lastUserId = message.id
    } else {
      const targetUserId = message.replyToMessageId ?? lastUserId
      if (targetUserId && !used.has(`reply:${targetUserId}`)) {
        key = `reply:${targetUserId}`
      }
    }
    used.add(key)
    keys.push(key)
  }
  const last = messages.at(-1)
  return {
    keys,
    pendingKey: last?.role === 'USER' ? `reply:${last.id}` : 'reply:pending',
  }
}

export const MessageList = memo(function MessageList({
  scrollRef,
  messages,
  pending,
  hasMore,
  loadingMore,
  loadMoreFailed,
  onLoadMore,
  children,
  onCommand,
  generating = false,
  activeRevision,
}: {
  scrollRef: RefObject<HTMLDivElement | null>
  /** 时间正序 */
  messages: Message[]
  /** 正在生成的回复；null 表示没有 */
  pending: PendingReply | null
  hasMore: boolean
  loadingMore: boolean
  /** 加载更早的消息失败：不再自动重试，改为显示重试按钮 */
  loadMoreFailed: boolean
  onLoadMore: () => void
  /** 没有消息时的内容（问候、骨架、错误状态） */
  children?: ReactNode
  generating?: boolean
  /** Trip revision whose components are interactive; older messages render read-only. */
  activeRevision?: number
  onCommand?: (command: Command) => void
}) {
  const tc = useTranslations('common')
  const sentinel = useRef<HTMLDivElement>(null)
  const heightBeforeLoad = useRef<number | null>(null)
  const sawLoading = useRef(false)
  const loadMore = useRef(onLoadMore)
  useEffect(() => {
    loadMore.current = onLoadMore
  })
  // 加载更早的消息：记下加载前的 scrollHeight，加载后补上增加的高度
  useLayoutEffect(() => {
    if (loadingMore) {
      sawLoading.current = true
      return
    }
    const el = scrollRef.current
    if (!el || heightBeforeLoad.current === null || !sawLoading.current) return
    el.scrollTop += el.scrollHeight - heightBeforeLoad.current
    heightBeforeLoad.current = null
  }, [loadingMore, messages, scrollRef])

  // 每次加载结束都重建观察者：哨兵仍然可见时会立即再触发一次
  useEffect(() => {
    const root = scrollRef.current
    const target = sentinel.current
    if (!root || !target || !hasMore || loadingMore || loadMoreFailed) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        heightBeforeLoad.current = root.scrollHeight
        sawLoading.current = false
        loadMore.current()
      },
      { root, rootMargin: '120px 0px 0px 0px' },
    )
    observer.observe(target)
    return () => observer.disconnect()
  }, [hasMore, loadingMore, loadMoreFailed, scrollRef])

  const retryLoadMore = () => {
    const el = scrollRef.current
    if (el) heightBeforeLoad.current = el.scrollHeight
    sawLoading.current = false
    loadMore.current()
  }
  const { keys, pendingKey } = useMemo(() => replyKeys(messages), [messages])
  // 流式气泡与消息在同一个数组里，key 相同时才会被 React 当作同一个节点
  const historyBubbles = useMemo(
    () =>
      messages.map((message, index) => {
        const revision = message.metadata?.revision
        const interactive =
          revision !== undefined && revision === activeRevision
        // The user message right after a reply records which command answered it.
        const next = messages[index + 1]
        const answer =
          next?.role === 'USER'
            ? CommandSchema.safeParse(next.metadata?.command)
            : undefined
        const mode: ComponentMode = answer?.success
          ? { kind: 'answered', command: answer.data }
          : interactive && !generating && onCommand
            ? { kind: 'live', onCommand }
            : LOCKED
        return (
          <MessageBubble
            key={keys[index]}
            role={message.role}
            content={message.content}
            status={message.status}
            trace={message.metadata?.trace ?? null}
            components={message.metadata?.components}
            mode={mode}
            onResume={index === messages.length - 1 && !generating && onCommand ? resumeCommand(messages, index, onCommand) : undefined}
          />
        )
      }),
    [messages, keys, activeRevision, generating, onCommand],
  )
  const pendingTrace = useMemo(() => (pending ? { steps: pending.steps } : null), [pending])
  const bubbles = [...historyBubbles]
  if (pending) {
    // Streamed components only become actionable once the turn is saved.
    bubbles.push(
      <MessageBubble
        key={pendingKey}
        role="ASSISTANT"
        content={pending.text}
        status="running"
        trace={pendingTrace}
        components={pending.components}
      />,
    )
  }

  return (
    <div
      ref={scrollRef}
      data-testid="message-scroll"
      style={{ overflowAnchor: 'none' }}
      className="@container min-h-0 flex-1 overflow-y-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div className="flex min-h-full flex-col gap-4 py-4">
        <div ref={sentinel} aria-hidden className="h-px shrink-0" />
        {loadingMore ? <SkeletonBubbles count={1} /> : null}
        {loadMoreFailed && !loadingMore ? (
          <div className="flex items-center justify-center gap-3">
            <span className="text-label font-semibold text-text-primary">
              {tc('loadFailed')}
            </span>
            <PillButton variant="primary" size="sm" onClick={retryLoadMore}>
              {tc('retry')}
            </PillButton>
          </div>
        ) : null}
        {messages.length === 0 && !pending ? children : null}
        {bubbles}
      </div>
    </div>
  )
})

/**
 * A failed or stopped reply resends the command that asked for it. Its trip state was never
 * saved, so sending it again from the current revision picks up where the reply left off.
 */
function resumeCommand(messages: Message[], index: number, onCommand: (command: Command) => void) {
  const reply = messages[index]
  if (reply?.role !== 'ASSISTANT' || reply.status === 'complete') return undefined
  const asked = reply.replyToMessageId
    ? messages.find((m) => m.id === reply.replyToMessageId)
    : messages[index - 1]
  if (asked?.role !== 'USER') return undefined
  const command = CommandSchema.safeParse(asked.metadata?.command)
  return command.success ? () => onCommand(command.data) : undefined
}
