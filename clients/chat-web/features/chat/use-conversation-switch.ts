'use client'

import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { listMessages } from '@/features/conversations/api'
import { messagesKey } from '@/features/conversations/queries'
import { isSystemDark, readThemeCookie, resolveTheme } from '@/lib/theme'
import {
  canRunThemeSweep,
  preloadThemeSweep,
  runThemeSweep,
} from '@/lib/theme-sweep'
import { fetchUIState, hasItineraryPlan, uiStateKey } from './ui-state'

const DRAWER_EXIT_FALLBACK_MS = 500
const UI_STATE_STALE_MS = 10_000

export function useConversationSwitch({
  pathId,
  isDesktop,
  drawerButtonRef,
}: {
  pathId: string | null
  isDesktop: boolean
  drawerButtonRef: RefObject<HTMLButtonElement | null>
}) {
  const router = useRouter()
  const queryClient = useQueryClient()
  const [sweepingTo, setSweepingTo] = useState<{
    from: string | null
    to: string
  } | null>(null)
  if (sweepingTo && sweepingTo.from !== pathId) {
    setSweepingTo(null)
  }
  const activeId =
    sweepingTo && sweepingTo.from === pathId ? sweepingTo.to : pathId

  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerMounted, setDrawerMounted] = useState(false)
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
    (targetId: string, currentViewId: string | null) => {
      const targetPath = '/chat/' + encodeURIComponent(targetId)
      if (targetId === currentViewId) {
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
    [drawerButtonRef, isDesktop, pathId, queryClient, router],
  )

  return {
    activeId,
    drawerOpen,
    drawerMounted,
    toggleDrawer,
    closeDrawer,
    handleDrawerExitComplete,
    selectConversation,
  }
}
