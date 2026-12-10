'use client'

import { useRef, useState } from 'react'
import { ArrowRight, Loader2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { GlassCard } from '@/components/liquid-glass/glass-card'
import { toast } from '@/components/ui/toast'
import { authStore } from '@/features/auth/auth-store'
import { savePendingPrompt } from '@/features/auth/pending-prompt'
import { createConversation } from '@/features/conversations/api'

const CHIP_INDICES = [0, 1, 2, 3] as const

export function PromptForm() {
  const t = useTranslations('landing')
  const tc = useTranslations('chat')
  const router = useRouter()
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const inFlight = useRef(false)

  const submit = async () => {
    const prompt = value.trim()
    if (!prompt || inFlight.current) return
    if (authStore.getState().status !== 'authed') {
      savePendingPrompt({ prompt })
      router.push('/login?next=/chat')
      return
    }
    inFlight.current = true
    setBusy(true)
    try {
      const conversation = await createConversation()
      savePendingPrompt({ prompt, conversationId: conversation.id })
      router.push('/chat/' + encodeURIComponent(conversation.id))
    } catch {
      toast(tc('sendFailed'), { tone: 'danger' })
    } finally {
      inFlight.current = false
      setBusy(false)
    }
  }

  return (
    <div className="flex w-full flex-col gap-4">
      <GlassCard className="w-full rounded-[28px] border border-border-subtle p-1.5">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
          className="flex flex-col gap-2 sm:flex-row sm:items-center"
        >
          <input
            ref={input}
            type="text"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            maxLength={4000}
            aria-label={t('placeholder')}
            placeholder={t('placeholder')}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              if (!event.nativeEvent.isComposing && event.keyCode !== 229) {
                void submit()
              }
            }}
            className="h-12 min-w-0 flex-1 rounded-[22px] bg-transparent px-4 text-base text-text-primary placeholder:text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-text-primary"
          />
          <GlassButton
            type={busy ? 'button' : 'submit'}
            size="lg"
            material="tinted"
            disabled={!value.trim()}
            aria-label={t('submit')}
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            icon={
              busy ? (
                <Loader2
                  aria-hidden="true"
                  className="animate-spin motion-reduce:animate-none"
                />
              ) : (
                <ArrowRight aria-hidden="true" />
              )
            }
            className={`w-full bg-accent-primary text-text-on-accent sm:w-auto ${busy ? 'cursor-progress' : ''}`}
          >
            {t('submit')}
          </GlassButton>
        </form>
      </GlassCard>

      <div className="flex flex-wrap justify-center gap-2">
        {CHIP_INDICES.map((i) => {
          const text = t(`chips.${i}`)
          return (
            <GlassButton
              key={i}
              size="sm"
              material="clear"
              tint={0.85}
              onClick={() => {
                setValue(text)
                input.current?.focus()
              }}
            >
              {text}
            </GlassButton>
          )
        })}
      </div>
    </div>
  )
}
