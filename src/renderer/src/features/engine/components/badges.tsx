import type { ReactNode } from 'react'
import { Ban, CircleAlert, CircleCheck, CircleHelp, FileDown, HardDriveDownload, RefreshCw, Zap } from 'lucide-react'
import type { SidecarModelFormat } from '@shared/bridge/sidecar'
import type { DeliveryStatus, EditorVersion, RenderPipeline, ServiceLevel } from '@shared/domain/engine'
import { useTranslation } from '@/i18n'
import { Badge, Spinner, Tooltip, cn } from '@/ui'
import type { BadgeProps, BadgeTone } from '@/ui'
import { deliveryPhase } from '../model'
import type { DeliveryPhase } from '../model'

const LEVEL_TONE: Record<ServiceLevel, BadgeTone> = { B: 'success', A1: 'info', A0: 'neutral' }
const LEVEL_ICON: Record<ServiceLevel, ReactNode> = {
  B: <Zap aria-hidden />,
  A1: <RefreshCw aria-hidden />,
  A0: <FileDown aria-hidden />
}

export interface LevelBadgeProps extends Omit<BadgeProps, 'tone' | 'children' | 'icon'> {
  level: ServiceLevel
  explain?: boolean
}

/** 实时导入 / 下次刷新时导入 / 仅写入文件 */
export function LevelBadge({ level, explain = true, ...props }: LevelBadgeProps) {
  const { t } = useTranslation('engine')
  const badge = (
    <Badge tone={LEVEL_TONE[level]} icon={LEVEL_ICON[level]} {...props}>
      {t(`level.${level}.name`)}
    </Badge>
  )
  if (!explain) return badge
  return (
    <Tooltip
      content={
        <span className="flex max-w-64 flex-col gap-0.5 py-0.5">
          <span className="text-subtle">{t(`level.${level}.when`)}</span>
          <span>{t(`level.${level}.what`)}</span>
        </span>
      }
    >
      {badge}
    </Tooltip>
  )
}

export function FormatBadge({ format, ...props }: { format: SidecarModelFormat } & Omit<BadgeProps, 'children'>) {
  return (
    <Badge appearance="outline" className="font-mono uppercase" {...props}>
      {format}
    </Badge>
  )
}

const PHASE_CLASS: Record<DeliveryPhase, string> = {
  active: 'text-accent-text',
  question: 'text-warning',
  imported: 'text-success',
  written: 'text-info',
  failed: 'text-danger',
  cancelled: 'text-subtle'
}

function phaseIcon(phase: DeliveryPhase): ReactNode {
  switch (phase) {
    case 'active':
      return <Spinner size="sm" />
    case 'question':
      return <CircleHelp aria-hidden />
    case 'imported':
      return <CircleCheck aria-hidden />
    case 'written':
      return <HardDriveDownload aria-hidden />
    case 'failed':
      return <CircleAlert aria-hidden />
    case 'cancelled':
      return <Ban aria-hidden />
  }
}

export function DeliveryStatusLabel({ status }: { status: DeliveryStatus }) {
  const { t } = useTranslation('engine')
  const phase = deliveryPhase(status)
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-sm whitespace-nowrap [&_svg]:size-3.5 [&_svg]:shrink-0', PHASE_CLASS[phase])}>
      {phaseIcon(phase)}
      {t(`status.${status}`)}
    </span>
  )
}

/** "Unity 2022.3.62f3" · "Unity 中国版 2022.3.62f1c1" · "团结引擎 1.6.7" */
export function EditorBadge({ editor }: { editor: EditorVersion | null }) {
  const { t } = useTranslation('engine')
  if (editor === null) {
    return (
      <Badge tone="warning" appearance="outline">
        {t('project.editorUnknown')}
      </Badge>
    )
  }
  // Tuanjie's internal number is 2022.3.xtN
  const version = editor.flavor === 'tuanjie' && editor.tuanjieVersion !== null ? editor.tuanjieVersion : editor.raw
  const badge = (
    <Badge tone={editor.flavor === 'unity' ? 'neutral' : 'cyan'}>
      {t(`flavor.${editor.flavor}`)}
      <span className="font-mono">{version}</span>
    </Badge>
  )
  const detail = [editor.raw, editor.revision !== null ? `(${editor.revision})` : null].filter((part) => part !== null).join(' ')
  return <Tooltip content={<span className="font-mono">{detail}</span>}>{badge}</Tooltip>
}

export function PipelineBadge({ pipeline }: { pipeline: RenderPipeline }) {
  const { t } = useTranslation('engine')
  return (
    <Badge appearance="outline">
      {t(`pipeline.${pipeline}`)}
    </Badge>
  )
}
