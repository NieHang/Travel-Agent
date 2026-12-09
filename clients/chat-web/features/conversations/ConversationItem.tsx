'use client'

import { useReducedMotion } from '@/lib/use-reduced-motion'

import type { Conversation } from '@autix/contracts'
import { MoreHorizontal } from 'lucide-react'
import { motion } from 'motion/react'
import { useFormatter, useNow, useTranslations } from 'next-intl'
import { useEffect, useRef, useState, type Ref } from 'react'
import {
  GlassDropdownMenu,
  GlassDropdownMenuContent,
  GlassDropdownMenuItem,
  GlassDropdownMenuTrigger,
} from '@/components/liquid-glass/glass-dropdown-menu'
import { springs } from '@/lib/motion'
import { useRenameConversation } from './queries'

export function ConversationItem({ conversation, active, onOpen, onDelete, rowRef, onMove }: {
  conversation: Conversation
  active: boolean
  onOpen: () => void
  onDelete: () => void
  rowRef: Ref<HTMLButtonElement>
  onMove: (step: number) => void
}) {
  const t = useTranslations('drawer')
  const formatter = useFormatter()
  const now = useNow({ updateInterval: 60_000 })
  const reduced = useReducedMotion()
  const rename = useRenameConversation()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(conversation.title)
  const input = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)
  useEffect(() => {
    if (!editing) return
    // 等菜单关闭后的焦点恢复结束，再选中编辑框。
    const timer = setTimeout(() => {
      input.current?.focus()
      input.current?.select()
    }, 0)
    return () => clearTimeout(timer)
  }, [editing])
  const save = () => {
    if (!editing || cancelled.current) return
    cancelled.current = true
    setEditing(false)
    const title = draft.trim()
    if (title && title !== conversation.title) rename.mutate({ id: conversation.id, title })
  }
  return (
    <motion.li
      layout={!reduced}
      exit={{ opacity: 0, height: 0 }}
      transition={springs.smooth}
      className="group flex min-w-0 items-center gap-2 rounded-2xl"
    >
      {editing ? (
        <input
          ref={input}
          aria-label={t('rename')}
          maxLength={60}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Escape') {
              event.stopPropagation()
              cancelled.current = true
              setEditing(false)
            } else if (event.key === 'Enter') {
              event.preventDefault()
              save()
            }
          }}
          className="min-h-10 min-w-0 flex-1 rounded-full border border-border-strong bg-surface-card px-3 text-body text-text-primary outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-text-primary"
        />
      ) : (
        <button
          ref={rowRef}
          type="button"
          aria-current={active ? 'page' : undefined}
          onClick={onOpen}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              onMove(event.key === 'ArrowDown' ? 1 : -1)
            }
          }}
          className={`flex min-h-14 min-w-0 flex-1 cursor-pointer flex-col items-start justify-center rounded-2xl px-3.5 py-2 text-left transition-colors ${active ? 'bg-surface-muted text-text-primary' : 'hover:bg-surface-muted/60'}`}
        >
          <span className={`w-full truncate text-body text-text-primary ${active ? 'font-semibold' : 'font-medium'}`}>
            {conversation.title || t('newChat')}
          </span>
          <span className="text-caption text-text-secondary tabular-nums">
            {formatter.relativeTime(new Date(conversation.updatedAt), now)}
          </span>
        </button>
      )}
      <GlassDropdownMenu>
        <GlassDropdownMenuTrigger
          aria-label={t('more')}
          className="w-10 !px-0 border border-border-subtle bg-surface-card text-text-primary opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100"
        >
          <MoreHorizontal size={18} aria-hidden />
        </GlassDropdownMenuTrigger>
        <GlassDropdownMenuContent align="end">
          <GlassDropdownMenuItem
            onSelect={() => {
              cancelled.current = false
              setDraft(conversation.title)
              setEditing(true)
            }}
          >
            {t('rename')}
          </GlassDropdownMenuItem>
          <GlassDropdownMenuItem destructive onSelect={onDelete}>
            {t('delete')}
          </GlassDropdownMenuItem>
        </GlassDropdownMenuContent>
      </GlassDropdownMenu>
    </motion.li>
  )
}
