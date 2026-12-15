'use client'

import type { Command, Message, Page } from '@autix/contracts'
import { useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { ArrowDown } from 'lucide-react'
import dynamic from 'next/dynamic'
import { usePathname, useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { flushSync } from 'react-dom'
import { PillButton } from '@/components/ui/PillButton'
import { StageGrid } from '@/components/ui/StageGrid'
import { toast } from '@/components/ui/toast'
import { ApiRequestError } from '@/features/auth/api-client'
import { useAuth } from '@/features/auth/auth-store'
import { usePendingPrompt } from '@/features/auth/pending-prompt'
import { createConversation, listMessages } from '@/features/conversations/api'
import { messagesKey, useMessages } from '@/features/conversations/queries'
import { isSystemDark, readThemeCookie, resolveTheme } from '@/lib/theme'
import {
  canRunThemeSweep,
  preloadThemeSweep,
  runThemeSweep,
} from '@/lib/theme-sweep'
import { useCountdown } from '@/lib/use-countdown'
import { PanelTabs, SaveTripButton } from '@/features/panels/TripPanels'
import { panelTabs, type PanelTab } from '@/features/panels/tabs'
import { useIsDesktop } from '@/lib/use-media-query'
import type { StreamDraft } from '@/stores/ai-ui.store'
import { Composer } from './Composer'
import { MessageList, SkeletonBubbles } from './MessageList'
import { TopBar } from './TopBar'
import { useChatStream, type SendOutcome } from './use-chat-stream'
import { useStickToBottom } from './use-stick-to-bottom'
import {
  fetchUIState,
  hasItineraryPlan,
  uiStateKey,
  useUIState,
} from './ui-state'

const CHIP_COUNT = 4
const DRAWER_EXIT_FALLBACK_MS = 500
const UI_STATE_STALE_MS = 10_000
const HistoryDrawer = dynamic(
  () => import('@/features/conversations/HistoryDrawer').then((m) => m.HistoryDrawer),
  { ssr: false },
)
const MobileSheet = dynamic(
  () => import('@/features/panels/MobileSheet').then((m) => m.MobileSheet),
  { ssr: false },
)
const LiveTripPanels = dynamic(
  () => import('@/features/panels/LiveTripPanels').then((m) => m.LiveTripPanels),
  { ssr: false },
)
const MobileTrip = dynamic(
  () => import('@/features/panels/MobileTrip').then((m) => m.MobileTrip),
  { ssr: false },
)

/** '/chat' → null；'/chat/abc' → 'abc'；多于一段取第一段。 */
export function conversationIdFromPath(pathname: string): string | null {
  const match = /^\/chat\/([^/]+)/.exec(pathname)
  if (!match) return null
  try {
    return decodeURIComponent(match[1])
  } catch {
    return match[1]
  }
}

function SuggestionChips({ onPick }: { onPick: (text: string) => void }) {
  const t = useTranslations('chat')
  return (
    <div className="flex flex-wrap justify-center gap-2">
      {Array.from({ length: CHIP_COUNT }, (_, i) => {
        const text = t(`chips.${i}`)
        return (
          <PillButton key={i} variant="clear" size="sm" onClick={() => onPick(text)}>
            {text}
          </PillButton>
        )
      })}
    </div>
  )
}

export function ChatScreen(): ReactNode {
  const t = useTranslations('chat')
  const tc = useTranslations('common')
  const tp = useTranslations('panels')
  const chatLabelId = useId()
  const router = useRouter()
  const queryClient = useQueryClient()
  const auth = useAuth()
  const pathId = conversationIdFromPath(usePathname())
  const [sweepingTo, setSweepingTo] = useState<{
    from: string | null
    to: string
  } | null>(null)
  if (sweepingTo && sweepingTo.from !== pathId) {
    setSweepingTo(null)
  }
  const id =
    sweepingTo && sweepingTo.from === pathId ? sweepingTo.to : pathId

  const [input, setInput] = useState('')
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerMounted, setDrawerMounted] = useState(false)
  const [sheetOpen, setSheetOpen] = useState(false)
  const isDesktop = useIsDesktop()
  const [panelTab, setPanelTab] = useState<PanelTab>('plan')
  // The turn contract accepts only the two app locales.
  const locale = useLocale() === 'en' ? 'en' : 'zh'

  const [missingId, setMissingId] = useState<string | null>(null)
  const countdown = useCountdown()
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const drawerButtonRef = useRef<HTMLButtonElement>(null)
  const busyRef = useRef(false)
  const switchTokenRef = useRef(0)
  const drawerExitResolveRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    switchTokenRef.current += 1
  }, [pathId])

  useEffect(
    () => () => {
      switchTokenRef.current += 1
      drawerExitResolveRef.current?.()
    },
    [],
  )

  const stream = useChatStream(id)
  const sendTurn = stream.send
  // 首条消息发出、地址还没同步前，按正在生成的会话展示
  const viewId = id ?? stream.activeConversationId
  const generating = stream.phase !== 'idle'
  const query = useMessages(viewId, generating)
  const uiState = useUIState(viewId)
  const nickname = auth.status === 'authed' ? auth.user.nickname : ''

  const notFound =
    query.error?.code === 'CONVERSATION_NOT_FOUND' ||
    (missingId !== null && missingId === viewId)
  const messages = useMemo(
    () =>
      notFound
        ? []
        : (query.data?.pages.flatMap((page) => page.items) ?? [])
            .slice()
            .reverse(),
    [notFound, query.data],
  )
  const streamed = stream.streamConversationId === viewId
  const draft: StreamDraft = streamed ? stream.draft : { status: 'none' }
  const panelData =
    draft.status === 'writing'
      ? draft.trip
      : streamed && stream.trip !== undefined
        ? stream.trip
        : (uiState.data?.trip ?? null)
  const loadingInitial = viewId !== null && query.isPending && !notFound
  // Once `done` arrives the saved message is already in the cache; showing the
  // streamed bubble too would render its components twice until the stream closes.
  const pending =
    generating &&
    stream.activeConversationId === viewId &&
    stream.outcome !== 'completed'
      ? { text: stream.text, components: stream.components, steps: stream.steps }
      : null
  const revision = uiState.data?.revision ?? 0
  const tabs = useMemo(() => panelTabs(panelData), [panelData])
  const shownTab = tabs.includes(panelTab) ? panelTab : 'plan'
  const topBarCenter = useMemo(
    () =>
      isDesktop ? (
        <PanelTabs tabs={tabs} tab={shownTab} onChange={setPanelTab} />
      ) : null,
    [isDesktop, tabs, shownTab],
  )
  const hasPlan = hasItineraryPlan(panelData)
  const topBarRight = useMemo(
    () => (isDesktop ? <SaveTripButton disabled={!hasPlan} /> : null),
    [isDesktop, hasPlan],
  )

  const stick = useStickToBottom(
    `${messages.at(-1)?.id ?? ''}|${pending?.text.length ?? -1}|${pending?.components?.length ?? 0}|${loadingInitial}`,
    viewId,
  )

  const startCountdown = countdown.start
  const submit = useCallback(
    async (raw: string, target: string | null) => {
      const content = raw.trim()
      if (!content || busyRef.current || stream.phase !== 'idle') return
      // 首次消息拉取还在途中：它可能盖掉流写入缓存的用户消息，等它结束再发
      if (target !== null && loadingInitial) return
      // The trip revision is not loaded yet; a guessed revision would only get a 409.
      if (target !== null && uiState.isPending) return
      busyRef.current = true
      setInput('')
      let conversationId = target
      let outcome: SendOutcome
      try {
        if (conversationId === null) {
          const created = await createConversation()
          conversationId = created.id
          // 预置空缓存：新会话不必拉取消息，也避免拉取结果盖掉流写入的消息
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
        // oxlint-disable-next-line typescript/switch-exhaustiveness-check -- 其余错误码都弹同一个发送失败提示
        switch (outcome.error.code) {
          case 'RATE_LIMITED':
            if (outcome.error.retryAfter !== undefined)
              startCountdown(outcome.error.retryAfter)
            break
          case 'CONVERSATION_NOT_FOUND':
            setMissingId(conversationId)
            break
          case 'ABORTED':
            break
          default:
            toast(t('sendFailed'), { tone: 'danger' })
        }
      }
    },
    [
      stream.phase,
      loadingInitial,
      uiState.isPending,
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
      if (!viewId || busyRef.current || generating || loadingInitial || uiState.isPending) return
      busyRef.current = true
      try {
        const outcome = await sendTurn(viewId, { revision: uiState.data?.revision ?? 0, command, locale })
        if (!outcome.ok && outcome.error.code !== 'ABORTED') {
          toast(t('sendFailed'), { tone: 'danger' })
          void queryClient.invalidateQueries({ queryKey: uiStateKey(viewId) })
        }
      } finally {
        busyRef.current = false
      }
    },
    [viewId, generating, loadingInitial, uiState.isPending, uiState.data?.revision, sendTurn, locale, t, queryClient],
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
    if (loadingInitial || uiState.isPending || id === null) return
    const { prompt } = deferredPrompt.current
    deferredPrompt.current = null
    void submit(prompt, id)
  }, [id, loadingInitial, uiState.isPending, submit])

  usePendingPrompt(auth.status === 'authed', (pendingPrompt) => {
    if (pendingPrompt.conversationId !== undefined) {
      if (pendingPrompt.conversationId !== id) return
      if (loadingInitial || uiState.isPending)
        deferredPrompt.current = {
          prompt: pendingPrompt.prompt,
          conversationId: pendingPrompt.conversationId,
        }
      else void submit(pendingPrompt.prompt, id)
      return
    }
    if (id === null) void submit(pendingPrompt.prompt, null)
  })

  const pickChip = (text: string) => {
    setInput(text)
    composerRef.current?.focus()
  }

  const toggleDrawer = useCallback(() => {
    setDrawerMounted(true)
    const nextOpen = !drawerOpen
    if (nextOpen) {
      switchTokenRef.current += 1
      if (isDesktop) preloadThemeSweep()
    }
    setDrawerOpen(nextOpen)
  }, [drawerOpen, isDesktop])
  const closeDrawer = useCallback(() => setDrawerOpen(false), [])
  const handleDrawerExitComplete = useCallback(() => {
    drawerExitResolveRef.current?.()
  }, [])
  const selectConversation = useCallback(
    (targetId: string) => {
      const targetPath = '/chat/' + encodeURIComponent(targetId)
      if (targetId === viewId) {
        setDrawerOpen(false)
        return
      }
      if (!isDesktop || !canRunThemeSweep()) {
        setDrawerOpen(false)
        router.push(targetPath)
        return
      }

      const token = ++switchTokenRef.current
      preloadThemeSweep()
      router.prefetch?.(targetPath)

      const drawerReady = new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          if (drawerExitResolveRef.current === done) {
            drawerExitResolveRef.current = null
          }
          resolve()
        }, DRAWER_EXIT_FALLBACK_MS)
        const done = () => {
          clearTimeout(timer)
          if (drawerExitResolveRef.current === done) {
            drawerExitResolveRef.current = null
          }
          resolve()
        }
        drawerExitResolveRef.current = done
      })
      setDrawerOpen(false)

      const uiStatePromise = queryClient
        .fetchQuery({
          queryKey: uiStateKey(targetId),
          queryFn: ({ signal }) => fetchUIState(targetId, signal),
          staleTime: UI_STATE_STALE_MS,
        })
        .catch(() => null)

      void (async () => {
        const targetUIState = await uiStatePromise
        if (switchTokenRef.current !== token) {
          drawerExitResolveRef.current?.()
          return
        }
        if (!hasItineraryPlan(targetUIState?.trip)) {
          drawerExitResolveRef.current?.()
          router.push(targetPath)
          return
        }

        const messagesReady = queryClient
          .prefetchInfiniteQuery({
            queryKey: messagesKey(targetId),
            queryFn: ({ pageParam, signal }) =>
              listMessages(targetId, { cursor: pageParam }, signal),
            initialPageParam: undefined as string | undefined,
            staleTime: Infinity,
          })
          .catch(() => {})

        await drawerReady
        if (switchTokenRef.current !== token) return

        const theme = resolveTheme(readThemeCookie(), isSystemDark())
        const started = await runThemeSweep({
          origin: drawerButtonRef.current,
          theme,
          work: messagesReady,
          change: () => {
            flushSync(() => {
              setSweepingTo({ from: pathId, to: targetId })
            })
            router.push(targetPath)
          },
        })
        if (!started && switchTokenRef.current === token) {
          router.push(targetPath)
        }
      })()
    },
    [isDesktop, pathId, queryClient, router, viewId],
  )
  const openSheet = useCallback(() => setSheetOpen(true), [])
  const closeSheet = useCallback(() => setSheetOpen(false), [])
  const handleLoadMore = useCallback(() => {
    if (!generating && !busyRef.current) void query.fetchNextPage()
  }, [generating, query])
  const handleCommand = useCallback((command: Command) => {
    void sendCommand(command)
  }, [sendCommand])

  const isNewChat = viewId === null
  let body: ReactNode = null
  if (loadingInitial) {
    body = <SkeletonBubbles count={3} />
  } else if (notFound) {
    body = (
      <div className="m-auto flex flex-col items-center gap-4 text-center">
        <p className="text-heading font-bold text-text-primary">{t('notFound')}</p>
        <PillButton variant="primary" size="md" onClick={() => router.push('/chat')}>
          {t('startNew')}
        </PillButton>
      </div>
    )
  } else if (query.isError) {
    body = (
      <div className="m-auto flex flex-col items-center gap-4 text-center">
        <p className="text-body font-bold text-text-primary">{tc('loadFailed')}</p>
        <PillButton variant="primary" size="md" onClick={() => void query.refetch()}>
          {tc('retry')}
        </PillButton>
      </div>
    )
  } else if (isNewChat) {
    body = (
      <div className="relative isolate m-auto flex w-full flex-col items-center gap-6 overflow-hidden px-2 py-12 text-center">
        <StageGrid cols={11} rows={7} />
        <h1 className="text-display font-bold tracking-[-0.03em] text-text-primary">
          {t('greeting', { nickname })}
        </h1>
        {input === '' && !generating ? <SuggestionChips onPick={pickChip} /> : null}
      </div>
    )
  }

  return (
    <div
      data-testid="chat-screen"
      className="relative grid h-dvh grid-rows-[auto_minmax(0,1fr)] overflow-hidden bg-surface-canvas text-text-primary"
    >
      <TopBar
        center={topBarCenter}
        right={topBarRight}
        drawerButtonRef={drawerButtonRef}
        drawerOpen={drawerOpen}
        onToggleDrawer={toggleDrawer}
      />
      {drawerMounted ? (
        <HistoryDrawer
          open={drawerOpen}
          onClose={closeDrawer}
          onExitComplete={handleDrawerExitComplete}
          onSelectConversation={selectConversation}
          activeId={viewId}
          isBlankNewChat={viewId === null && input === ''}
          returnFocusRef={drawerButtonRef}
        />
      ) : null}
      <div className="relative flex min-h-0">
        <section
          aria-labelledby={chatLabelId}
          className="flex min-h-0 w-full min-w-0 flex-col gap-3 bg-surface-canvas px-4 pt-3 pb-4 lg:max-w-[460px] lg:flex-[1_1_380px] lg:border-r lg:border-border-subtle lg:px-6 lg:pb-6"
        >
          <span id={chatLabelId} className="px-1 pt-0.5 text-label font-medium text-text-secondary">
            {t('conversation')}
          </span>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <MessageList
              scrollRef={stick.ref}
              messages={messages}
              pending={pending}
              generating={generating}
              onCommand={sendCommand}
              activeRevision={uiState.data?.revision}
              hasMore={!notFound && !generating && query.hasNextPage}
              loadingMore={query.isFetchingNextPage}
              loadMoreFailed={
                query.isFetchNextPageError && !query.isFetchingNextPage
              }
              onLoadMore={handleLoadMore}
            >
              {body}
            </MessageList>
            {stick.atBottom ? null : (
              <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2">
                <PillButton
                  variant="clear"
                  size="sm"
                  iconOnly
                  aria-label={t('jumpToLatest')}
                  onClick={stick.scrollToBottom}
                >
                  <ArrowDown size={16} aria-hidden />
                </PillButton>
              </div>
            )}
          </div>
          {!isDesktop ? (
            <PillButton
              variant="secondary"
              size="sm"
              onClick={openSheet}
            >
              {t('viewTrip')}
            </PillButton>
          ) : null}
          <Composer
            ref={composerRef}
            value={input}
            onChange={setInput}
            generating={generating}
            rateLimitSeconds={countdown.seconds}
            onSend={() => void submit(input, id)}
            onStop={stream.stop}
          />
        </section>
        {isDesktop ? (
          <aside
            aria-label={tp('live.title')}
            className="min-h-0 min-w-0 flex-[2_1_560px] overflow-x-hidden overflow-y-auto bg-surface-panel [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <LiveTripPanels
              key={viewId ?? 'new'}
              tab={shownTab}
              data={panelData}
              draft={draft}
              markPlayed={stream.markPlayed}
              busy={generating || uiState.isPending}
              onCommand={handleCommand}
              conversationId={viewId}
            />
          </aside>
        ) : null}
      </div>
      {!isDesktop && sheetOpen ? (
        <MobileSheet open={sheetOpen} onClose={closeSheet}>
          <MobileTrip
            key={viewId ?? 'new'}
            data={panelData}
            draft={draft}
            markPlayed={stream.markPlayed}
            busy={generating || uiState.isPending}
            onCommand={handleCommand}
            conversationId={viewId}
          />
        </MobileSheet>
      ) : null}
    </div>
  )
}
