import type { ReactNode } from 'react'
import { CircleAlert, Info, TriangleAlert, Wand2 } from 'lucide-react'
import { IMAGE_AUTOFIX_LABELS, describeImageFinding } from '@shared/data/checklists'
import type { ImageFinding } from '@shared/domain/image'
import { useText, useTranslation } from '@/i18n'
import { Button, cn } from '@/ui'
import { fixOf, sortFindings } from './findings'
import type { PrepFixId } from './types'

/** Finding id as i18n key part (a dot separates key levels). */
export function findingKey(finding: ImageFinding): string {
  const key = finding.id.replace('.', '_')
  return finding.id === 'exposure.under' && finding.autofix === null ? `${key}_levelled` : key
}

const ICON = {
  block: <CircleAlert aria-hidden className="size-4 text-danger" />,
  warn: <TriangleAlert aria-hidden className="size-4 text-warning" />,
  info: <Info aria-hidden className="size-4 text-info" />
} as const

export interface FindingListProps {
  findings: readonly ImageFinding[]
  upscaled?: boolean
  onFix?: (fix: PrepFixId, finding: ImageFinding) => void
  fixing?: PrepFixId | null
  hideFixes?: readonly PrepFixId[]
  renderAction?: (finding: ImageFinding) => ReactNode
  className?: string
}

export function useFixLabel(): (fix: PrepFixId) => string {
  const { t } = useTranslation('imageprep')
  const text = useText()
  return (fix) => (fix === 'upscale' ? t('findings.fixLabel.upscale') : fix === 'split-sheet' ? t('findings.fixLabel.split-sheet') : text(IMAGE_AUTOFIX_LABELS[fix]))
}

export function FindingList({ findings, upscaled = false, onFix, fixing = null, hideFixes = [], renderAction, className }: FindingListProps) {
  const { t } = useTranslation('imageprep')
  const text = useText()
  const fixLabel = useFixLabel()
  return (
    <ul className={cn('flex flex-col gap-2', className)}>
      {sortFindings(findings).map((finding, index) => {
        const fix = onFix !== undefined ? fixOf(finding, { upscaled }) : null
        const offered = fix !== null && !hideFixes.includes(fix) ? fix : null
        const action = renderAction?.(finding) ?? null
        return (
          <li
            key={`${finding.id}-${finding.view ?? ''}-${index}`}
            className={cn(
              'flex flex-col gap-1 rounded-md border px-2.5 py-2',
              finding.severity === 'block' ? 'border-danger/35 bg-danger/8' : finding.severity === 'warn' ? 'border-warning/30 bg-warning/8' : 'border-line bg-raised'
            )}
          >
            <div className="flex items-start gap-2">
              <span className="flex h-5 shrink-0 items-center">{ICON[finding.severity]}</span>
              <p className="min-w-0 flex-1 text-base text-fg">
                {finding.view !== null && !finding.id.startsWith('multiview.') && <span className="text-muted">{t('findings.onView', { view: t(`view.${finding.view}`) })} · </span>}
                {text(describeImageFinding(finding))}
              </p>
            </div>
            <p className="pl-6 text-sm text-muted">{t(`finding.${findingKey(finding)}`)}</p>
            {(offered !== null || action !== null) && (
              <div className="flex flex-wrap items-center gap-1.5 pt-0.5 pl-6">
                {offered !== null && (
                  <Button
                    size="sm"
                    variant="secondary"
                    leadingIcon={<Wand2 aria-hidden />}
                    loading={fixing === offered}
                    aria-disabled={fixing !== null && fixing !== offered ? true : undefined}
                    onClick={() => onFix?.(offered, finding)}
                  >
                    {fixLabel(offered)}
                  </Button>
                )}
                {action}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
