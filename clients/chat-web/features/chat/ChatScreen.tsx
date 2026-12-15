'use client'

import type { Command } from '@autix/contracts'
import { ArrowDown } from 'lucide-react'
import dynamic from 'next/dynamic'
import { usePathname, useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { PillButton } from '@/components/ui/PillButton'
import { StageGrid } from '@/components/ui/StageGrid'
import { useAuth } from '@/features/auth/auth-store'
import { useMessages } from '@/features/conversations/queries'
import { PanelTabs } from '@/features/panels/TripPanels'
import { panelTabs, type PanelTab } from '@/features/panels/tabs'
import { useIsDesktop } from '@/lib/use-media-query'
import type { StreamDraft } from '@/stores/ai-ui.store'
import { Composer } from './Composer'
import { MessageList, SkeletonBubbles } from './MessageList'
import { TopBar } from './TopBar'
import { useChatStream } from './use-chat-stream'
import { useConversationSwitch } from './use-conversation-switch'
import { useStickToBottom } from './use-stick-to-bottom'
import { useTurnSubmit } from './use-turn-submit'
import { useUIState } from './ui-state'

const CHIP_COUNT = 4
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
  const auth = useAuth()
  const pathId = conversationIdFromPath(usePathname())

  const [input, setInput] = useState('')
  const [sheetOpen, setSheetOpen] = useState(false)
  const isDesktop = useIsDesktop()
  const [panelTab, setPanelTab] = useState<PanelTab>('plan')
  const locale = useLocale() === 'en' ? 'en' : 'zh'
  const composerRef = useRef<HTMLTextAreaElement>(null)
  const drawerButtonRef = useRef<HTMLButtonElement>(null)

  const switcher = useConversationSwitch({
    pathId,
    isDesktop,
    drawerButtonRef,
  })
  const id = switcher.activeId
  const stream = useChatStream(id)
  const viewId = id ?? stream.activeConversationId

  const generating = stream.phase !== 'idle'
  const query = useMessages(viewId, generating)
  const uiState = useUIState(viewId)
  const nickname = auth.status === 'authed' ? auth.user.nickname : ''

  const loadingInitial = viewId !== null && query.isPending
  const revision = uiState.data?.revision ?? 0

  const turnSubmit = useTurnSubmit({
    id,
    viewId,
    authed: auth.status === 'authed',
    streamPhase: stream.phase,
    generating,
    loadingInitial,
    uiStatePending: uiState.isPending,
    revision,
    locale,
    sendTurn: stream.send,
    setInput,
  })

  const notFound =
    query.error?.code === 'CONVERSATION_NOT_FOUND' ||
    (turnSubmit.missingId !== null && turnSubmit.missingId === viewId)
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
  const pending =
    generating &&
    stream.activeConversationId === viewId &&
    stream.outcome !== 'completed'
      ? { text: stream.text, components: stream.components, steps: stream.steps }
      : null
  const tabs = useMemo(() => panelTabs(panelData), [panelData])
  const shownTab = tabs.includes(panelTab) ? panelTab : 'plan'
  const topBarCenter = useMemo(
    () =>
      isDesktop ? (
        <PanelTabs tabs={tabs} tab={shownTab} onChange={setPanelTab} />
      ) : null,
    [isDesktop, tabs, shownTab],
  )

  const stick = useStickToBottom(
    `${messages.at(-1)?.id ?? ''}|${pending?.text.length ?? -1}|${pending?.components?.length ?? 0}|${loadingInitial && !notFound}`,
    viewId,
  )

  const pickChip = (text: string) => {
    setInput(text)
    composerRef.current?.focus()
  }
  const openSheet = useCallback(() => setSheetOpen(true), [])
  const closeSheet = useCallback(() => setSheetOpen(false), [])
  const handleLoadMore = useCallback(() => {
    if (!generating && !turnSubmit.busyRef.current) void query.fetchNextPage()
  }, [generating, query, turnSubmit.busyRef])
  const handleSelectConversation = useCallback(
    (targetId: string) => {
      switcher.selectConversation(targetId, viewId)
    },
    [switcher, viewId],
  )
  const handleCommand = useCallback(
    (command: Command) => {
      void turnSubmit.sendCommand(command)
    },
    [turnSubmit],
  )

  const isNewChat = viewId === null
  let body: ReactNode = null
  if (loadingInitial && !notFound) {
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
        drawerButtonRef={drawerButtonRef}
        drawerOpen={switcher.drawerOpen}
        onToggleDrawer={switcher.toggleDrawer}
      />
      {switcher.drawerMounted ? (
        <HistoryDrawer
          open={switcher.drawerOpen}
          onClose={switcher.closeDrawer}
          onExitComplete={switcher.handleDrawerExitComplete}
          onSelectConversation={handleSelectConversation}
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
              onCommand={turnSubmit.sendCommand}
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
            rateLimitSeconds={turnSubmit.rateLimitSeconds}
            onSend={() => void turnSubmit.submit(input, id)}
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
