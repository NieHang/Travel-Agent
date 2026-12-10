'use client'

import type { TripView } from '@autix/contracts'
import { motion, type MotionProps } from 'motion/react'
import Image from 'next/image'
import { useState } from 'react'
import { dayMap, type MapPin } from './plan-model'

export type CityMotifKind = 'maple' | 'sakura' | 'snow' | 'coastal' | 'ginkgo' | 'metro' | 'compass'

const MOTIF_RULES: readonly { kind: CityMotifKind; pattern: RegExp }[] = [
  { kind: 'maple', pattern: /京都|宇治|岚山|嵐山|日光|香岚溪|kyoto|uji|arashiyama|nikko/i },
  { kind: 'snow', pattern: /北海道|札幌|小樽|富良野|瑞士|苏黎世|因特拉肯|采尔马特|冰岛|雷克雅未克|芬兰|挪威|哈尔滨|长白山|阿勒泰|班夫|hokkaido|sapporo|otaru|furano|switzerland|zurich|interlaken|zermatt|iceland|reykjavik|finland|norway|harbin|banff/i },
  { kind: 'coastal', pattern: /冲绳|沖繩|三亚|巴厘|普吉|夏威夷|马尔代夫|悉尼|黄金海岸|圣托里尼|济州|厦门|青岛|大连|珠海|垦丁|芽庄|长滩|迈阿密|尼斯|okinawa|sanya|bali|phuket|hawaii|maldives|sydney|santorini|jeju|xiamen|qingdao|miami|nice/i },
  { kind: 'sakura', pattern: /东京|東京|大阪|奈良|箱根|镰仓|鎌倉|横滨|福冈|名古屋|日本|首尔|釜山|tokyo|osaka|nara|hakone|kamakura|yokohama|fukuoka|nagoya|japan|seoul|busan/i },
  { kind: 'ginkgo', pattern: /北京|西安|南京|成都|杭州|苏州|重庆|洛阳|大理|丽江|桂林|上海|台北|香港|beijing|xi'?an|nanjing|chengdu|hangzhou|suzhou|chongqing|luoyang|dali|lijiang|guilin|shanghai|taipei|hong\s?kong/i },
  { kind: 'metro', pattern: /巴黎|伦敦|罗马|佛罗伦萨|威尼斯|米兰|巴塞罗那|马德里|布拉格|维也纳|阿姆斯特丹|纽约|旧金山|新加坡|paris|london|rome|florence|venice|milan|barcelona|madrid|prague|vienna|amsterdam|new\s?york|san\s?francisco|singapore/i },
]

export function cityMotif(destination: string | null | undefined): CityMotifKind {
  if (!destination) return 'compass'
  const hit = MOTIF_RULES.find((rule) => rule.pattern.test(destination))
  return hit ? hit.kind : 'compass'
}

const SPOTS = [
  { x: 9, y: 90, size: 30, tilt: -18, alt: false },
  { x: 90, y: 78, size: 32, tilt: 10, alt: true },
  { x: 50, y: 52, size: 22, tilt: 24, alt: false },
  { x: 88, y: 10, size: 28, tilt: -12, alt: true },
  { x: 10, y: 12, size: 24, tilt: 30, alt: false },
] as const

const MOTIF_TONES: Record<CityMotifKind, readonly [string, string]> = {
  maple: ['fill-motif-maple-a text-motif-maple-a', 'fill-motif-maple-b text-motif-maple-b'],
  sakura: ['fill-motif-sakura-a text-motif-sakura-a', 'fill-motif-sakura-b text-motif-sakura-b'],
  snow: ['fill-motif-snow-a text-motif-snow-a', 'fill-motif-snow-b text-motif-snow-b'],
  coastal: ['fill-motif-coastal-a text-motif-coastal-a', 'fill-motif-coastal-b text-motif-coastal-b'],
  ginkgo: ['fill-motif-ginkgo-a text-motif-ginkgo-a', 'fill-motif-ginkgo-b text-motif-ginkgo-b'],
  metro: ['fill-motif-metro-a text-motif-metro-a', 'fill-motif-metro-b text-motif-metro-b'],
  compass: ['fill-motif-compass-a text-motif-compass-a', 'fill-motif-compass-b text-motif-compass-b'],
}

const MAPLE_PATH = 'M12 2l2.2 4.6 3.6-1.6-.9 4.4 4.6.4-3.3 3.2 2.3 2.8-4.4.6.3 3.6-4.4-2.4V22h-1v-4.4l-4.4 2.4.3-3.6-4.4-.6 2.3-2.8L1.5 9.8l4.6-.4-.9-4.4 3.6 1.6z'
const SAKURA_PETAL = 'M12 11.4C10 8.8 9.1 5.3 10.6 3c.5-.8 1.1-.1 1.4.8.3-.9.9-1.6 1.4-.8 1.5 2.3.6 5.8-1.4 8.4z'
const GINKGO_PATH = 'M12 21.5V15.3C7.2 15.3 3.2 12.6 2.4 7.9 4.6 5.5 8.6 5.3 11.1 7.7L12 10.4l.9-2.7c2.5-2.4 6.5-2.2 8.7.2-.8 4.7-4.8 7.4-9.6 7.4z'
const COASTAL_PATH = 'M2.5 15.5c2.2-3.4 4.8-3.4 6.8-.9 1.6 2 3.6 2 5.2-.5 1.8-3 4.6-3 7 0v4.1c0 1.2-.9 2.1-2.1 2.1H4.6c-1.2 0-2.1-.9-2.1-2.1z'
const METRO_PATH = 'M12 2l2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z'
const COMPASS_PATH = 'M12 3q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9z'

function MotifGlyph({ kind, tone }: { kind: CityMotifKind; tone: string }) {
  switch (kind) {
    case 'maple':
      return <path d={MAPLE_PATH} strokeWidth={1.5} strokeLinejoin="round" className={`stroke-surface-card ${tone}`} />
    case 'sakura':
      return (
        <g className={tone}>
          {[0, 72, 144, 216, 288].map((angle) => (
            <path
              key={angle}
              d={SAKURA_PETAL}
              transform={`rotate(${angle} 12 12)`}
              strokeWidth={1.1}
              strokeLinejoin="round"
              className="stroke-surface-card"
            />
          ))}
          <circle cx="12" cy="12" r="2" className="fill-surface-card" />
        </g>
      )
    case 'snow':
      return (
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" className={tone}>
          {[0, 60, 120].map((angle) => (
            <g key={angle} transform={`rotate(${angle} 12 12)`}>
              <path d="M12 3v18M9.5 5.6 12 7.8l2.5-2.2M9.5 18.4 12 16.2l2.5 2.2" strokeWidth={3.2} className="stroke-surface-card" />
              <path d="M12 3v18M9.5 5.6 12 7.8l2.5-2.2M9.5 18.4 12 16.2l2.5 2.2" strokeWidth={1.7} stroke="currentColor" />
            </g>
          ))}
        </g>
      )
    case 'coastal':
      return (
        <g className={tone}>
          <path d={COASTAL_PATH} strokeWidth={1.4} strokeLinejoin="round" className="stroke-surface-card" />
          <path d="M4.5 9.8c2.2-2.9 5.3-3.1 7.6-.6 1.8 1.9 4.1 1.6 6.4-1.2" fill="none" strokeWidth={2.2} strokeLinecap="round" stroke="currentColor" />
        </g>
      )
    case 'ginkgo':
      return <path d={GINKGO_PATH} strokeWidth={1.4} strokeLinejoin="round" className={`stroke-surface-card ${tone}`} />
    case 'metro':
      return (
        <g className={tone}>
          <path d={METRO_PATH} strokeWidth={1.4} strokeLinejoin="round" className="stroke-surface-card" />
          <circle cx="12" cy="12" r="2" className="fill-surface-card" />
        </g>
      )
    case 'compass':
      return <path d={COMPASS_PATH} strokeWidth={1.4} strokeLinejoin="round" className={`stroke-surface-card ${tone}`} />
  }
}

/** A pin with its photo is this tall; half of it is kept free above the first pin and below the last. */
const PIN_HEIGHT = 128
/** The least distance between two stops: pins two stops apart share a column and must not touch. */
const PIN_STEP = 64

/**
 * A minimalist architectural town map: every stop of the day sits on it with its photo and name,
 * joined by a subtle dashed route and destination-matched corner motifs.
 */
export function DayMap({ stops, day, destination, entrance }: {
  stops: TripView['days'][number]['stops']
  day: number
  destination?: string | null
  entrance: MotionProps
}) {
  const { pins, route } = dayMap(stops, day)
  const motif = cityMotif(destination)
  const tones = MOTIF_TONES[motif]
  return (
    <motion.div
      {...entrance}
      aria-hidden
      data-testid="day-map"
      data-motif={motif}
      // The @3xl variant reads PlanTab's row: a column beside the timeline once both fit, else full width under it.
      className="relative w-full shrink-0 overflow-hidden rounded-[24px] border border-border-subtle bg-theme-map-ground @3xl:w-90"
      style={{ minHeight: PIN_HEIGHT + Math.max(1, pins.length - 1) * PIN_STEP }}
    >
      <svg viewBox="0 0 600 600" preserveAspectRatio="xMidYMid slice" className="absolute inset-0 size-full">
        <Town />
      </svg>
      {SPOTS.map((spot, i) => (
        <svg
          key={i}
          viewBox="0 0 24 24"
          className="pointer-events-none absolute -translate-1/2 opacity-85 drop-shadow-[0_2px_4px_rgb(0_0_0/0.08)]"
          style={{ left: `${spot.x}%`, top: `${spot.y}%`, width: spot.size, height: spot.size, rotate: `${spot.tilt}deg` }}
        >
          <MotifGlyph kind={motif} tone={tones[spot.alt ? 1 : 0]} />
        </svg>
      ))}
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

export function Town() {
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
