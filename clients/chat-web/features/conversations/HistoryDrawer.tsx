'use client'

import { useReducedMotion } from '@/lib/use-reduced-motion'

import { Drawer } from '@heroui/react'
import { MessagesSquare, Search, SearchX, X } from 'lucide-react'
import { AnimatePresence, motion, useIsPresent } from 'motion/react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { GlassInput } from '@/components/liquid-glass/glass-input'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { EmptyState } from '@/components/ui/EmptyState'
import { PillButton } from '@/components/ui/PillButton'
import { Skeleton } from '@/components/ui/Skeleton'
import { springs, tweens } from '@/lib/motion'
import { ConversationItem } from './ConversationItem'
import { useConversations, useDeleteConversation } from './queries'

type Props = {
  open: boolean
  onClose: () => void
  onExitComplete?: () => void
  onSelectConversation?: (id: string) => void
  activeId: string | null
  isBlankNewChat: boolean
  returnFocusRef: RefObject<HTMLElement | null>
}

function DrawerContent({
  onClose,
  onSelectConversation,
  activeId,
  isBlankNewChat,
}: Omit<Props, 'open' | 'returnFocusRef' | 'onExitComplete'>) {
  const t = useTranslations('drawer')
  const tc = useTranslations('common')
  const router = useRouter()
  const [search, setSearch] = useState('')
  const [q, setQ] = useState('')
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const query = useConversations(q)
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = query
  const deletion = useDeleteConversation()
  const rows = useRef<(HTMLButtonElement | null)[]>([])
  const root = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const items = query.data?.pages.flatMap((page) => page.items) ?? []
  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300)
    return () => clearTimeout(timer)
  }, [search])
  useEffect(() => {
    if (!sentinel.current || !hasNextPage || isFetching || isFetchNextPageError) return
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) void fetchNextPage()
    }, { root: root.current, rootMargin: '120px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage])
  const visit = (path: string) => { router.push(path); onClose() }
  return (
    <>
      <PillButton
        variant="primary"
        size="md"
        block
        onClick={() => {
          if (isBlankNewChat) onClose()
          else visit('/chat')
        }}
      >
        {t('newChat')}
      </PillButton>
      <GlassInput
        autoFocus
        type="search"
        size="md"
        material="tinted"
        start={<Search aria-hidden />}
        clearable
        clearLabel={t('clear')}
        aria-label={t('search')}
        placeholder={t('search')}
        value={search}
        onValueChange={setSearch}
        className="w-full border border-border-subtle bg-surface-muted/60 text-text-primary"
        inputClassName="[&::-webkit-search-cancel-button]:hidden"
      />
      <div
        ref={root}
        data-slot="drawer-body"
        style={{ touchAction: 'pan-y' }}
        className="-mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-2"
      >
        <ul aria-label={t('search')} className="flex flex-col gap-1.5 pr-1 pb-4">
          <AnimatePresence initial={false}>
            {items.map((conversation, index) => <ConversationItem key={conversation.id} conversation={conversation}
              active={conversation.id === activeId} rowRef={(element) => { rows.current[index] = element }}
              onMove={(step) => rows.current[(index + step + items.length) % items.length]?.focus()}
              onOpen={() => {
                if (onSelectConversation) onSelectConversation(conversation.id)
                else visit('/chat/' + encodeURIComponent(conversation.id))
              }}
              onDelete={() => setDeleteId(conversation.id)} />)}
          </AnimatePresence>
        </ul>
        {query.isPending || query.isFetchingNextPage ? <div aria-hidden className="flex flex-col gap-2">
          {[0, 1, 2].map((index) => <div key={index} data-testid="drawer-skeleton"><Skeleton className="h-14 rounded-2xl" /></div>)}
        </div> : null}
        {query.isError && !query.isFetching ? <div className="flex flex-col items-center gap-2 py-4">
          <p className="text-label text-text-secondary">{tc('loadFailed')}</p><PillButton variant="primary" size="sm" onClick={() => {
            if (query.isFetchNextPageError) void fetchNextPage(); else void query.refetch()
          }}>{tc('retry')}</PillButton>
        </div> : !query.isPending && items.length === 0 ? <EmptyState icon={q ? SearchX : MessagesSquare} title={q ? t('noMatch') : t('empty')} /> : null}
        <div ref={sentinel} aria-hidden className="h-px" />
      </div>
      <ConfirmDialog open={deleteId !== null} title={t('confirmTitle')} body={t('confirmBody')}
        cancelLabel={tc('cancel')} confirmLabel={t('delete')} onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (!deleteId) return
          const id = deleteId
          setDeleteId(null)
          deletion.mutate({ id }, { onSuccess: () => {
            if (id === activeId) { router.replace('/chat'); onClose() }
          } })
        }} />
    </>
  )
}

function DrawerLayer({ onClose, onExitComplete, ...props }: Omit<Props, 'open' | 'returnFocusRef'>) {
  const t = useTranslations('chat')
  const tc = useTranslations('common')
  const reduced = useReducedMotion()
  const isPresent = useIsPresent()
  const onExitCompleteRef = useRef(onExitComplete)
  useEffect(() => {
    onExitCompleteRef.current = onExitComplete
  }, [onExitComplete])
  useEffect(() => () => onExitCompleteRef.current?.(), [])

  return (
    <Drawer.Backdrop
      isOpen={isPresent}
      isExiting={!isPresent}
      onOpenChange={(next) => { if (!next) onClose() }}
      isDismissable
      variant="transparent"
      className={`z-50 opacity-100 transition-none ${isPresent ? '' : 'pointer-events-none'}`}
    >
      <motion.div
        data-testid="drawer-scrim"
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={tweens.fade}
        className="fixed inset-0 bg-surface-scrim"
      />
      <Drawer.Content placement="left" className="z-50">
        <motion.div
          initial={reduced ? { opacity: 0 } : { x: '-100%' }}
          animate={reduced ? { opacity: 1 } : { x: 0 }}
          exit={reduced ? { opacity: 0, transition: tweens.fade } : { x: '-100%', transition: tweens.fade }}
          transition={reduced ? tweens.fade : springs.drawer}
          className="h-full w-full lg:max-w-[360px]"
        >
          <Drawer.Dialog
            aria-label={t('history')}
            className="h-full w-full max-w-none translate-none gap-4 rounded-none border-r border-border-subtle bg-surface-panel p-4 text-text-primary outline-none transition-none"
          >
            <div
              ref={(element) => {
                // React Aria 省略 aria-modal；Drawer.Dialog 仍负责完整的焦点管理。
                element?.closest('[role="dialog"]')?.setAttribute('aria-modal', 'true')
              }}
              className="flex justify-end"
            >
              <PillButton variant="secondary" size="md" iconOnly aria-label={tc('close')} onClick={onClose}>
                <X size={18} aria-hidden />
              </PillButton>
            </div>
            <DrawerContent {...props} onClose={onClose} />
          </Drawer.Dialog>
        </motion.div>
      </Drawer.Content>
    </Drawer.Backdrop>
  )
}

export function HistoryDrawer({ open, onClose, onExitComplete, returnFocusRef, ...props }: Props) {
  const wasOpen = useRef(false)
  useEffect(() => {
    if (!open && wasOpen.current) returnFocusRef.current?.focus()
    wasOpen.current = open
  }, [open, returnFocusRef])
  return (
    <AnimatePresence>
      {open ? (
        <DrawerLayer
          key="history-drawer"
          {...props}
          onClose={onClose}
          onExitComplete={onExitComplete}
        />
      ) : null}
    </AnimatePresence>
  )
}
