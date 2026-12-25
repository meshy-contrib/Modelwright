import { createContext, useContext } from 'react'
import type { ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { useTranslation } from '@/i18n'
import type { SettingsSection } from '@/lib/paths'
import { settingsPath } from '@/lib/paths'
import { cn } from '@/ui'
import type { Plan } from './usePlan'

export const PlanContext = createContext<Plan | null>(null)

export function usePlanContext(): Plan {
  const plan = useContext(PlanContext)
  if (plan === null) throw new Error('usePlanContext() needs <GeneratePanel> above it')
  return plan
}

/** `Field` props for a value that follows the preset or the input until the user edits it. */
export function useAutoMarker(): (on: boolean, source?: 'preset' | 'input') => { auto: boolean; autoHint?: string } {
  const { t } = useTranslation('generate')
  return (on, source = 'preset') => (source === 'input' ? { auto: on, autoHint: t('auto.input') } : { auto: on })
}

export function TextLink({ onClick, children, className }: { onClick: () => void; children: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={cn('cursor-default rounded-xs text-accent-text underline-offset-2 hover:underline', className)}>
      {children}
    </button>
  )
}

export function SettingsLink({ section, children }: { section: SettingsSection; children: ReactNode }) {
  const navigate = useNavigate()
  return (
    <TextLink onClick={() => void navigate(settingsPath(section))}>
      {children}
    </TextLink>
  )
}
