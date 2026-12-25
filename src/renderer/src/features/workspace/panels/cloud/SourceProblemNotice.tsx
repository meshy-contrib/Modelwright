import { useFormat, useTranslation } from '@/i18n'
import { Callout } from '@/ui'
import type { SourceProblem } from './source'

export function SourceProblemNotice({ problem, provider }: { problem: SourceProblem; provider: string }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  let message: string
  if (problem.kind === 'needsTask') message = t('cloud.source.needsTask', { provider })
  else if (problem.kind === 'needsLink') message = t('cloud.source.needsLink', { provider })
  else if (problem.kind === 'format') message = t('cloud.source.format', { provider, format: problem.format.toUpperCase(), accepted: problem.accepted.map((format) => format.toUpperCase()).join(' / ') })
  else message = t('cloud.source.tooLarge', { provider, size: f.bytes(problem.bytes), max: f.bytes(problem.maxBytes) })
  return (
    <Callout compact tone="warning">
      {message}
    </Callout>
  )
}
