import { useMemo } from 'react'
import { History } from 'lucide-react'
import { ErrorCallout } from '@/features/common'
import { useTranslation } from '@/i18n'
import { findProject, projectKey, sameProject, useConnectedEditors, useUnityProjects } from '@/stores'
import { Button, EmptyState, Select, Skeleton } from '@/ui'
import type { SelectOption } from '@/ui'
import { editorOf } from '../model'
import { DeliveryRow } from './DeliveryRow'
import { useDeliveryHistory } from './useDeliveryHistory'

const ALL = '*'

export interface DeliveryHistoryProps {
  /** null = all projects */
  projectPath: string | null
  onProjectChange: (projectPath: string | null) => void
}

export function DeliveryHistory({ projectPath, onProjectChange }: DeliveryHistoryProps) {
  const { t } = useTranslation('engine')
  const projects = useUnityProjects()
  const editors = useConnectedEditors()
  const projectsSignature = useMemo(() => projects.map((project) => `${projectKey(project.path)}|${project.name}`).sort().join(';'), [projects])
  const history = useDeliveryHistory(projectPath, projectsSignature)

  const options = useMemo(() => {
    const list: SelectOption[] = [{ value: ALL, label: t('history.allProjects') }]
    const seen = new Set<string>()
    for (const project of projects) {
      seen.add(projectKey(project.path))
      list.push({ value: project.path, label: project.name, description: project.path })
    }
    for (const delivery of history.items) {
      const key = projectKey(delivery.projectPath)
      if (seen.has(key)) continue
      seen.add(key)
      list.push({ value: delivery.projectPath, label: delivery.projectName, description: delivery.projectPath })
    }
    if (projectPath !== null && !seen.has(projectKey(projectPath))) list.push({ value: projectPath, label: projectPath })
    return list
  }, [projects, history.items, projectPath, t])

  const selected = projectPath === null ? ALL : (options.find((option) => sameProject(option.value, projectPath))?.value ?? projectPath)

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="engine-history-title">
      <div className="flex min-h-8 items-center gap-2.5">
        <h2 id="engine-history-title" className="text-md font-semibold text-fg">
          {t('history.title')}
        </h2>
        {history.status === 'ready' && history.total > 0 && <span className="text-sm text-subtle tabular-nums">{t('history.count', { count: history.total })}</span>}
        <span className="flex-1" />
        <Select
          size="sm"
          className="w-52"
          contentClassName="max-w-96"
          align="end"
          aria-label={t('history.filter')}
          options={options}
          value={selected}
          onValueChange={(next) => onProjectChange(next === ALL ? null : next)}
        />
      </div>

      {history.status === 'error' && history.error !== null ? (
        <ErrorCallout error={history.error} title={t('history.loadFailed')} onRetry={history.reload} />
      ) : history.status === 'loading' ? (
        <div className="flex flex-col gap-2" aria-busy>
          <Skeleton className="h-[58px] rounded-md" />
          <Skeleton className="h-[58px] rounded-md" />
          <Skeleton className="h-[58px] rounded-md" />
        </div>
      ) : history.items.length === 0 ? (
        <EmptyState
          size="sm"
          className="rounded-lg border border-dashed border-line-strong py-8"
          icon={<History aria-hidden />}
          title={t(projectPath === null ? 'history.empty.title' : 'history.empty.titleProject')}
        >
          <p className="max-w-[30rem] text-sm text-muted">{t('history.empty.description')}</p>
        </EmptyState>
      ) : (
        <>
          <ul className="flex flex-col gap-2">
            {history.items.map((delivery) => {
              // current location of the project, the recorded path may hold another one
              const project = delivery.home === null ? undefined : findProject(projects, delivery.home?.path ?? delivery.projectPath)
              return (
                <DeliveryRow
                  key={delivery.id}
                  delivery={delivery}
                  project={project}
                  editor={project !== undefined ? editorOf(project, editors) : (editors.find((editor) => sameProject(editor.projectPath, delivery.projectPath)) ?? null)}
                  showProject={projectPath === null}
                />
              )
            })}
          </ul>
          {history.error !== null && <ErrorCallout compact error={history.error} title={t('history.loadFailed')} onRetry={history.loadMore} />}
          {history.items.length < history.total && (
            <div className="flex items-center justify-center gap-3">
              <span className="text-sm text-subtle tabular-nums">{t('history.shown', { shown: history.items.length, total: history.total })}</span>
              <Button size="sm" variant="secondary" loading={history.loadingMore} onClick={history.loadMore}>
                {t('history.loadMore')}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
