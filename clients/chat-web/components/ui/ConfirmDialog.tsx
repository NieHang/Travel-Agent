'use client'

import { useEffect, useRef } from 'react'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '@/components/liquid-glass/glass-dialog'

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  body: string
  confirmLabel: string
  cancelLabel: string
  onConfirm: () => void
  onCancel: () => void
}) {
  const cancelRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    // Keep initial focus on the safe cancel button even when opening right after a menu closes.
    const timer = setTimeout(() => cancelRef.current?.focus(), 0)
    return () => clearTimeout(timer)
  }, [open])

  return (
    <GlassDialog
      alert
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel()
      }}
    >
      <GlassDialogContent>
        <GlassDialogTitle>{title}</GlassDialogTitle>
        <GlassDialogDescription>{body}</GlassDialogDescription>
        <GlassDialogFooter>
          <GlassDialogClose ref={cancelRef} autoFocus onClick={onCancel}>
            {cancelLabel}
          </GlassDialogClose>
          <GlassDialogClose variant="solid" onClick={onConfirm}>
            {confirmLabel}
          </GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}
