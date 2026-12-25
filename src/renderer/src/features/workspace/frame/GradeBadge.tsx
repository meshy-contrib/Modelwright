import { GRADE_LABELS } from '@shared/domain/asset'
import type { Grade, GradeScope } from '@shared/domain/asset'
import { useText, useTranslation } from '@/i18n'
import { Badge, Tooltip, cn } from '@/ui'
import type { BadgeProps, BadgeTone } from '@/ui'

const TONE: Record<Grade, BadgeTone> = { A: 'success', B: 'cyan', C: 'warning', D: 'danger' }

export interface GradeBadgeProps extends Omit<BadgeProps, 'tone' | 'children'> {
  grade: Grade | null
  /** A scope other than `full` is drawn as an outline. */
  scope?: GradeScope | null
  /** Shows the meaning next to the letter ("A · 技术检查通过"). */
  withLabel?: boolean
}

export function GradeBadge({ grade, scope = null, withLabel = false, appearance = 'soft', size = 'md', className, ...props }: GradeBadgeProps) {
  const { t } = useTranslation('workspace')
  const text = useText()
  if (grade === null) return null
  const meaning = text(GRADE_LABELS[grade])
  const open = scope === 'unprocessed' || scope === 'unmeasured'
  const label = `${t('grade.label', { grade })} · ${meaning}${open ? ` · ${t(`grade.scope.${scope}`)}` : ''}`
  const badge = (
    <Badge tone={TONE[grade]} appearance={open ? 'outline' : appearance} size={size} aria-label={label} className={cn('font-semibold', className)} {...props}>
      {grade}
      {withLabel && <span className="font-normal">· {meaning}</span>}
    </Badge>
  )
  return withLabel ? badge : <Tooltip content={label}>{badge}</Tooltip>
}
