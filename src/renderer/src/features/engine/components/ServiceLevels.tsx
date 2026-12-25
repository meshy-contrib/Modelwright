import { useMemo } from 'react'
import type { ServiceLevel } from '@shared/domain/engine'
import { useTranslation } from '@/i18n'
import { useConnectedEditors, useUnityProjects } from '@/stores'
import { editorOf, projectLevel } from '../model'
import { LevelBadge } from './badges'

/** Best first. */
const LEVELS: readonly ServiceLevel[] = ['B', 'A1', 'A0']

export function ServiceLevels() {
  const { t } = useTranslation('engine')
  const projects = useUnityProjects()
  const editors = useConnectedEditors()
  const counts = useMemo(() => {
    const out: Record<ServiceLevel, number> = { B: 0, A1: 0, A0: 0 }
    for (const project of projects) out[projectLevel(project, editorOf(project, editors))]++
    return out
  }, [projects, editors])

  return (
    <section className="flex min-w-0 shrink-0 flex-col rounded-lg border border-line bg-panel" aria-labelledby="engine-levels-title">
      <header className="flex flex-col gap-0.5 px-4 pt-3.5 pb-2">
        <h2 id="engine-levels-title" className="text-md font-semibold text-fg">
          {t('levels.title')}
        </h2>
        <p className="text-sm text-subtle">{t('levels.intro')}</p>
      </header>
      <ol className="flex flex-col divide-y divide-line">
        {LEVELS.map((level) => (
          <li key={level} className="flex min-w-0 flex-col gap-1 px-4 py-2">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <LevelBadge level={level} explain={false} />
              <span className="text-sm text-fg">{t(`level.${level}.when`)}</span>
              {counts[level] > 0 && (
                <span className="ml-auto shrink-0 text-xs text-subtle tabular-nums">{t('levels.projects', { count: counts[level] })}</span>
              )}
            </div>
            <p className="text-sm text-muted">{t(`level.${level}.what`)}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}
