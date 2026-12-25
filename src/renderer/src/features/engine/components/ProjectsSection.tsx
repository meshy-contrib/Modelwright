import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { UnityProject } from '@shared/domain/engine'
import { ErrorCallout } from '@/features/common'
import { useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { findProject, projectKey, sameProject, useAdvanced, useBridgeStatus, useConnectedEditors, useEngineStore, useSettingsStore, useUnityProjects } from '@/stores'
import { Button, Callout, Skeleton } from '@/ui'
import { ConnectUnityCard } from '../connect/ConnectUnityCard'
import { useRunningConnection } from '../connect/store'
import { editorOf, sortProjects } from '../model'
import { AddProject } from './AddProject'
import { MissingProjects } from './MissingProjects'
import { ProjectCard } from './ProjectCard'

const INITIAL_VISIBLE = 6

export interface ProjectsSectionProps {
  focusPath: string | null
  /** Off when the link is about the project's deliveries. */
  ringFocus?: boolean
  onShowHistory: (projectPath: string) => void
}

export function ProjectsSection({ focusPath, ringFocus = true, onShowHistory }: ProjectsSectionProps) {
  const { t } = useTranslation('engine')
  const projects = useUnityProjects()
  const connecting = useRunningConnection('default')
  const editors = useConnectedEditors()
  const bridge = useBridgeStatus()
  const status = useEngineStore((s) => s.projectsStatus)
  const error = useEngineStore((s) => s.projectsError)
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  // stays open after the editor disconnects
  const [opened, setOpened] = useState<Record<string, true>>({})
  const [showAll, setShowAll] = useState(false)
  const advanced = useAdvanced()
  // one-click may target another project than the starred one
  const oneClick = useSettingsStore((s) => s.settings?.defaults.oneClick)
  const split = useMemo(() => {
    if (oneClick === undefined || !oneClick.deliver || oneClick.projectPath === null) return null
    const target = findProject(projects, oneClick.projectPath)
    const pinned = projects.find((p) => p.prefs.pinned && p.supported)
    return target !== undefined && pinned !== undefined && !sameProject(target.path, pinned.path) ? { target, pinned } : null
  }, [oneClick, projects])
  const ringPath = ringFocus ? focusPath : null
  const [highlight, setHighlight] = useState<string | null>(ringPath)

  useEffect(() => {
    setHighlight(ringPath)
  }, [ringPath])

  useEffect(() => {
    if (highlight === null) return
    const timer = setTimeout(() => setHighlight(null), 2600)
    return () => clearTimeout(timer)
  }, [highlight])

  const sorted = useMemo(() => sortProjects(projects), [projects])
  const indexOf = (path: string | null): number => (path === null ? -1 : sorted.findIndex((p) => sameProject(p.path, path)))
  const visible = showAll || sorted.length <= INITIAL_VISIBLE ? sorted : sorted.slice(0, Math.max(INITIAL_VISIBLE, indexOf(highlight) + 1, indexOf(focusPath) + 1))

  const pin = useCallback(async (project: UnityProject, pinned: boolean): Promise<void> => {
    const updated = await invoke('engine:setProjectPrefs', { path: project.path, prefs: { pinned } })
    useEngineStore.getState().applyProject(updated)
    await useEngineStore.getState().refreshProjects(false)
  }, [])

  const rescan = (): void => void useEngineStore.getState().refreshProjects(true)
  const loading = status === 'loading'
  const [answered, setAnswered] = useState(status === 'ready' || status === 'error' || projects.length > 0)
  useEffect(() => {
    if (status === 'ready' || status === 'error') setAnswered(true)
  }, [status])
  const firstLoad = projects.length === 0 && !answered
  const cardShown = projects.length === 0 ? !firstLoad && status !== 'error' : connecting !== null
  // the card scans when it opens and on window focus
  useEffect(() => {
    if (!cardShown) rescan()
  }, [])
  useEffect(() => {
    if (cardShown) return
    window.addEventListener('focus', rescan)
    return () => window.removeEventListener('focus', rescan)
  }, [cardShown])

  const cards = visible.map((project, index) => {
    const key = projectKey(project.path)
    const editor = editorOf(project, editors)
    const byDefault = sorted.length <= 2 || index === 0 || editor !== null || project.prefs.pinned || (focusPath !== null && sameProject(project.path, focusPath))
    return { project, key, editor, expanded: toggled[key] ?? (opened[key] === true || byDefault) }
  })
  const newlyOpen = cards
    .filter((card) => card.expanded && opened[card.key] !== true)
    .map((card) => card.key)
    .join('\n')
  useEffect(() => {
    if (newlyOpen === '') return
    setOpened((current) => {
      const next = { ...current }
      for (const key of newlyOpen.split('\n')) next[key] = true
      return next
    })
  }, [newlyOpen])

  return (
    <section className="flex min-w-0 flex-col gap-3" aria-labelledby="engine-projects-title">
      <div className="flex min-h-8 items-center gap-2.5">
        <h2 id="engine-projects-title" className="text-md font-semibold text-fg">
          {t('projects.title')}
        </h2>
        {projects.length > 0 && <span className="text-sm text-subtle tabular-nums">{t('projects.count', { count: projects.length })}</span>}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" leadingIcon={<RefreshCw aria-hidden />} loading={loading && projects.length > 0} onClick={rescan}>
          {t('projects.rescan')}
        </Button>
      </div>

      {(advanced || projects.length > 0 || firstLoad) && (
        <AddProject
          onAdded={(project) => {
            setToggled((current) => ({ ...current, [projectKey(project.path)]: true }))
            setShowAll(true)
            setHighlight(project.path)
          }}
        />
      )}

      {status === 'error' && error !== null && <ErrorCallout error={error} title={t('projects.loadFailed')} onRetry={rescan} />}

      <MissingProjects />

      {split !== null && (
        <Callout tone="info" compact>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span>{t('projects.split', { oneClick: split.target.name, pinned: split.pinned.name })}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                useSettingsStore
                  .getState()
                  .patch({ defaults: { oneClick: { projectPath: split.pinned.path } } })
                  .catch((thrown: unknown) => presentError(thrown, { title: t('options.saveFailed') }))
              }}
            >
              {t('projects.useDefault', { name: split.pinned.name })}
            </Button>
          </span>
        </Callout>
      )}

      {firstLoad ? (
        <div className="flex flex-col gap-3" aria-busy>
          <Skeleton className="h-[188px] rounded-lg" />
          <Skeleton className="h-[62px] rounded-lg" />
        </div>
      ) : projects.length === 0 ? (
        cardShown && <ConnectUnityCard purpose="default" />
      ) : (
        <div className="flex flex-col gap-3">
          {cardShown && <ConnectUnityCard purpose="default" />}
          {cards.map(({ project, key, editor, expanded }) => {
            const focused = highlight !== null && sameProject(project.path, highlight)
            return (
              <ProjectCard
                key={key}
                project={project}
                editor={editor}
                bridgeRunning={bridge?.running ?? false}
                expanded={expanded}
                focused={focused}
                onToggle={() => setToggled((current) => ({ ...current, [key]: !expanded }))}
                onPin={(pinned) => pin(project, pinned)}
                onShowHistory={() => onShowHistory(project.path)}
              />
            )
          })}
          {visible.length < sorted.length && (
            <Button variant="ghost" size="sm" className="self-center" onClick={() => setShowAll(true)}>
              {t('projects.showAll', { count: sorted.length - visible.length })}
            </Button>
          )}
        </div>
      )}
    </section>
  )
}
