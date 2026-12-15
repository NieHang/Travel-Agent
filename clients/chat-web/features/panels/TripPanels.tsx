'use client'

import { useTranslations } from 'next-intl'
import { PillTabs } from '@/components/ui/PillTabs'
import type { PanelTab } from './tabs'

export function PanelTabs({ tabs, tab, onChange }: { tabs: PanelTab[]; tab: PanelTab; onChange: (tab: PanelTab) => void }) {
  const t = useTranslations('panels')
  return (
    <PillTabs
      aria-label={t('live.title')}
      layoutId="panel-tabs"
      value={tab}
      onChange={onChange}
      items={tabs.map((value) => ({ value, label: t(`tabs.${value}`) }))}
    />
  )
}
