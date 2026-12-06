'use client'
import { FloatingCard } from '@/components/ui/FloatingCard'

const CARDS: Record<'zh' | 'en', readonly (readonly [string, string])[]> = {
  zh: [
    ['商业广场', '放慢脚步，看看当地人的日常'],
    ['老城小屋', '€120'],
    ['商业广场', '放慢脚步，看看当地人的日常'],
    ['商业广场', '🍴 24'],
  ],
  en: [
    ['Commerce Square', 'Slow down and discover everyday local life'],
    ['Old Town House', '€120'],
    ['Commerce Square', 'Slow down and discover everyday local life'],
    ['Commerce Square', '🍴 24'],
  ],
}

export function FloatingCards({ locale }: { locale: 'zh' | 'en' }) {
  const cards = CARDS[locale]
  const positions = ['left-[3%] top-[18%]', 'right-[3%] top-[22%]', 'left-[6%] bottom-[10%]', 'right-[5%] bottom-[8%]']
  return <div aria-hidden inert data-testid="floating-cards" className="pointer-events-none absolute inset-0 hidden lg:block">
    {cards.map(([title, note], i) => <FloatingCard key={i} rotate={i % 2 ? 8 : -8} delay={0.5 + i * 0.1}
      className={`absolute w-48 xl:w-56 ${positions[i]}`}>
      <div className="image-placeholder mb-3 h-20 rounded-card" />
      <p className="font-bold">{title}</p><p className="text-sm">{note}</p>
    </FloatingCard>)}
  </div>
}
