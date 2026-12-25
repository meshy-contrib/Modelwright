import type { Grade, GradeScope } from '@shared/domain/asset'
import { GRADE_LABELS } from '@shared/domain/asset'
import { useText, useTranslation } from '@/i18n'
import { Badge, Tooltip, cn } from '@/ui'
import type { BadgeProps, BadgeTone } from '@/ui'

const TONE: Record<Grade, BadgeTone> = { A: 'success', B: 'cyan', C: 'warning', D: 'danger' }

export interface GradeBadgeProps extends Omit<BadgeProps, 'tone' | 'children'> {
  /** null = not graded */
  grade: Grade | null
  withLabel?: boolean
  tooltip?: boolean
  hideUngraded?: boolean
  /** What the grade does not cover yet (未后处理), shown in place of its meaning. */
  qualifier?: string | null
}

export function useGradeQualifier(): (scope: GradeScope | null | undefined) => string | null {
  const { t } = useTranslation('assets')
  return (scope) => (scope === 'unmeasured' ? t('quality.notMeasured') : scope === 'unprocessed' ? t('quality.notProcessedSummary') : null)
}

export function GradeBadge({ grade, withLabel = false, tooltip = !withLabel, hideUngraded = false, qualifier = null, size = 'md', className, ...props }: GradeBadgeProps) {
  const { t } = useTranslation('assets')
  const text = useText()
  if (grade === null) {
    if (hideUngraded) return null
    return (
      <Badge tone="neutral" appearance="outline" size={size} className={cn('justify-center tabular-nums', !withLabel && 'min-w-5', className)} {...props}>
        {withLabel ? t('card.ungraded') : '—'}
      </Badge>
    )
  }
  const label = qualifier ?? text(GRADE_LABELS[grade])
  const badge = (
    <Badge
      tone={TONE[grade]}
      appearance={qualifier !== null ? 'outline' : 'soft'}
      size={size}
      className={cn('justify-center font-semibold', qualifier !== null && 'bg-surface/80', !withLabel && (size === 'sm' ? 'min-w-4' : 'min-w-5'), className)}
      aria-label={t('card.grade', { grade, label })}
      {...props}
    >
      {grade}
      {withLabel && <span className="font-normal">{label}</span>}
    </Badge>
  )
  return tooltip ? <Tooltip content={t('card.grade', { grade, label })}>{badge}</Tooltip> : badge
}
