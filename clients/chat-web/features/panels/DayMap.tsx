'use client'

import type { TripView } from '@autix/contracts'
import { motion, type MotionProps } from 'motion/react'
import Image from 'next/image'
import { useState } from 'react'
import { dayMap, type MapPin } from './plan-model'

/** A pin with its photo is this tall; half of it is kept free above the first pin and below the last. */
const PIN_HEIGHT = 128
/** The least distance between two stops: pins two stops apart share a column and must not touch. */
const PIN_STEP = 64

/**
 * A minimalist architectural town map: every stop of the day sits on it with its photo and name,
 * joined by a subtle dashed route. It is as tall as the timeline beside it, and never too short for its pins.
 */
export function DayMap({ stops, day, entrance }: { stops: TripView['days'][number]['stops']; day: number; entrance: MotionProps }) {
  const { pins, route } = dayMap(stops, day)
  return (
    <motion.div
      {...entrance}
      aria-hidden
      data-testid="day-map"
      // The @3xl variant reads PlanTab's row: a column beside the timeline once both fit, else full width under it.
      className="relative w-full shrink-0 overflow-hidden rounded-[24px] border border-border-subtle bg-theme-map-ground @3xl:w-90"
      style={{ minHeight: PIN_HEIGHT + Math.max(1, pins.length - 1) * PIN_STEP }}
    >
      <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
        <Town />
      </svg>
      <div className="absolute inset-x-0" style={{ top: PIN_HEIGHT / 2, bottom: PIN_HEIGHT / 2 }}>
        {route ? (
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible">
            <path d={route} fill="none" strokeWidth={3} strokeDasharray="2 10" strokeLinecap="round" vectorEffect="non-scaling-stroke" className="stroke-text-primary/70" />
          </svg>
        ) : null}
        {pins.map((pin, i) => (
          <Pin key={`${i}:${pin.name}`} pin={pin} />
        ))}
      </div>
    </motion.div>
  )
}

function Pin({ pin }: { pin: MapPin }) {
  const [failed, setFailed] = useState(false)
  return (
    <span
      className="absolute flex w-36 -translate-1/2 flex-col items-center"
      style={{ left: `${pin.x}%`, top: `${pin.y}%` }}
    >
      {pin.image && !failed ? (
        <Image
          src={pin.image}
          alt=""
          width={144}
          height={96}
          onError={() => setFailed(true)}
          className="-mb-2.5 h-24 w-36 rounded-[14px] border-2 border-surface-card object-cover shadow-elev-label"
        />
      ) : null}
      <span className="relative max-w-full truncate rounded-full border-2 border-surface-card bg-accent-primary px-3 py-1 text-caption font-semibold text-text-on-accent shadow-elev-label">
        {pin.name}
      </span>
    </span>
  )
}

function Town() {
  return (
    <>
      <path d="M500 0H600V600H540Q500 450 530 300T500 0Z" className="fill-theme-map-park" />
      <g className="fill-theme-map-block">
        <rect x="104" y="194" width="92" height="62" rx="6" />
        <rect x="224" y="374" width="92" height="62" rx="6" />
        <rect x="344" y="284" width="72" height="62" rx="6" />
        <rect x="224" y="104" width="92" height="62" rx="6" />
        <rect x="104" y="464" width="92" height="30" rx="6" />
      </g>
      <g fill="none" className="stroke-theme-map-road">
        <path d="M0 45H600M0 135H600M0 225H600M0 315H600M0 405H600M0 580H600M150 0V600M270 0V600M390 0V600M560 0V600" strokeWidth={4} />
        <path d="M510 360L600 320M0 560L150 470" strokeWidth={6} />
        <path d="M0 90H600M0 180H600M0 360H600M0 540H600" strokeWidth={8} />
        <path d="M0 270H600M0 450H600" strokeWidth={13} />
        <path d="M90 0V600M330 0V600M510 0V600" strokeWidth={8} />
        <path d="M210 0V600" strokeWidth={13} />
      </g>
      <path d="M440 0C425 150 455 300 432 450S440 560 437 600" fill="none" strokeWidth={26} className="stroke-theme-map-water" />
      <path d="M0 505H600" fill="none" strokeWidth={5} strokeDasharray="14 8" className="stroke-theme-map-rail" />
    </>
  )
}
