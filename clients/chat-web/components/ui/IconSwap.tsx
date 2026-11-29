'use client'

import { AnimatePresence, motion } from 'motion/react'
import type { ReactNode } from 'react'
import { springs, tweens } from '@/lib/motion'
import { useReducedMotion } from '@/lib/use-reduced-motion'

export function IconSwap({ swapKey, children }: { swapKey: string; children: ReactNode }) {
  const reduced = useReducedMotion()
  const hidden = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }
  const shown = reduced ? { opacity: 1 } : { opacity: 1, scale: 1 }
  return (
    <span className="grid place-items-center">
      <AnimatePresence initial={false}>
        <motion.span
          key={swapKey}
          initial={hidden}
          animate={shown}
          exit={hidden}
          transition={{ scale: springs.snappy, opacity: tweens.fade }}
          className="col-start-1 row-start-1 flex"
        >
          {children}
        </motion.span>
      </AnimatePresence>
    </span>
  )
}
