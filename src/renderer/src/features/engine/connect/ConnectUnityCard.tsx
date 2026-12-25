// 「连接此项目」: finds the user's Unity projects, opens the right Unity and shows the progress. Purpose `default`
// saves the project as the default target, `once` does not.

import { useEffect, useMemo, useRef, useState } from 'react'
import { CircleCheck, FolderSearch, Gamepad2, Loader2, TriangleAlert } from 'lucide-react'
import type { ConnectProblemCode, ConnectProgress, ConnectPurpose, ProjectSearch, UnityProject } from '@shared/domain/engine'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { findProject, projectKey, sameProject, useAutomaticDelivery, useConnectedEditors, useEngineStore, useSettingsStore, useUnityProjects } from '@/stores'
import { Button, Callout, Skeleton, toast } from '@/ui'
import { isConnecting, useConnectProgress, useConnectStore, useRunningConnection } from './store'

export interface ConnectUnityCardProps {
  purpose: ConnectPurpose
  onLater?: () => void
  onConnected?: (progress: ConnectProgress) => void
}

/** Failed runs whose project may still be opened by hand. */
const OPENS_LATER: readonly ConnectProblemCode[] = ['no_editor', 'launch_failed', 'editor_exited', 'timeout']

function byRecency(a: UnityProject, b: UnityProject): number {
  if ((a.connectedEditorId !== null) !== (b.connectedEditorId !== null)) return a.connectedEditorId !== null ? -1 : 1
  return (b.hub?.lastModified ?? 0) - (a.hub?.lastModified ?? 0)
}

/** Name plus as many parent folders as needed to tell equal names apart. */
function labelOf(project: UnityProject, all: readonly UnityProject[]): { name: string; where: string | null } {
  const name = project.hub?.title ?? project.name
  const twins = all.filter((other) => other.path !== project.path && (other.hub?.title ?? other.name) === name)
  if (twins.length === 0) return { name, where: null }
  const split = (p: string): string[] => p.split(/[\\/]/).filter(Boolean)
  // a Hub title can differ from the folder name
  const ownFolder = (p: UnityProject): boolean => (split(p.path).at(-1) ?? '').toLowerCase() !== name.toLowerCase()
  const tail = (p: UnityProject, n: number): string => {
    const parts = split(p.path)
    return parts.slice(Math.max(0, parts.length - 1 - n), ownFolder(p) ? parts.length : -1).join('\\')
  }
  const mine = split(project.path)
  for (let n = 1; n < mine.length; n++) {
    const where = tail(project, n)
    if (where !== '' && twins.every((other) => tail(other, n).toLowerCase() !== where.toLowerCase())) return { name, where }
  }
  return { name, where: project.path }
}

export function ConnectUnityCard({ purpose, onLater, onConnected }: ConnectUnityCardProps) {
  const { t } = useTranslation('engine')
  const text = useText()
  const f = useFormat()
  const projects = useUnityProjects()
  const status = useEngineStore((s) => s.projectsStatus)
  const automatic = useAutomaticDelivery()

  const [selected, setSelected] = useState<string | null>(null)
  const [search, setSearch] = useState<ProjectSearch | null>(null)
  const [searching, setSearching] = useState(false)
  const [asking, setAsking] = useState<{ from: UnityProject; to: UnityProject } | null>(null)
  const [changing, setChanging] = useState(false)
  const [scanned, setScanned] = useState(false)
  const searchedFolder = useRef<string | null>(null)

  const searchFailed = (thrown: unknown): void => {
    presentError(thrown, { title: t('connect.searchFailed'), id: 'connect-search' })
  }

  const searchAgain = async (onError: (thrown: unknown) => void): Promise<void> => {
    const folder = searchedFolder.current
    if (folder === null) return
    setSearching(true)
    try {
      const found = await invoke('engine:findProjects', { folder })
      if (searchedFolder.current !== folder) return
      setSearch(found)
      if (found.found.length === 1) setSelected((current) => current ?? found.found[0]?.path ?? null)
    } catch (thrown) {
      onError(thrown)
    } finally {
      setSearching(false)
    }
  }

  // a project may have been created in Unity Hub meanwhile
  useEffect(() => {
    const scan = (): void => {
      void useEngineStore
        .getState()
        .refreshProjects(true)
        .then(() => {
          // connections started before a window reload
          for (const project of useEngineStore.getState().projects) void useConnectStore.getState().load(project.path)
        })
        .finally(() => setScanned(true))
      void searchAgain(() => undefined)
    }
    scan()
    window.addEventListener('focus', scan)
    return () => window.removeEventListener('focus', scan)
  }, [])

  const usable = useMemo(() => projects.filter((p) => p.supported).sort(byRecency), [projects])
  // the project set as default; the only open one does not count
  const defaultPath = automatic.reason === 'default' ? automatic.path : null
  const current = purpose === 'default' && defaultPath !== null ? (usable.find((p) => sameProject(p.path, defaultPath)) ?? null) : null
  const running = useRunningConnection(purpose)
  const focusPath = selected ?? (changing ? null : (running?.projectPath ?? current?.path ?? null))
  const progress = useConnectProgress(focusPath)
  const editors = useConnectedEditors()
  // Unity was closed after connecting
  const gone = progress !== null && progress.step === 'ready' && !editors.some((e) => sameProject(e.projectPath, progress.projectPath))

  useEffect(() => {
    if (focusPath !== null) void useConnectStore.getState().load(focusPath)
  }, [focusPath])

  useEffect(() => {
    if (progress?.step === 'ready' && progress.connected) onConnected?.(progress)
    // once per reached state
  }, [progress?.step, progress?.connected])

  const connect = async (path: string): Promise<void> => {
    await useConnectStore
      .getState()
      .connect(path, purpose)
      .catch((thrown: unknown) => presentError(thrown, { title: t('connect.failed') }))
  }

  const failedPath =
    progress?.step === 'failed' && progress.purpose === purpose && progress.problem !== null && OPENS_LATER.includes(progress.problem.code) ? progress.projectPath : null
  // an open editor counts once it has loaded the plugin on disk
  const lateEditor =
    failedPath === null || findProject(projects, failedPath)?.plugin.pendingReload === true ? null : (editors.find((e) => sameProject(e.projectPath, failedPath))?.editorId ?? null)
  const resumed = useRef<string | null>(null)
  useEffect(() => {
    if (failedPath === null || lateEditor === null || resumed.current === lateEditor) return
    resumed.current = lateEditor
    void connect(failedPath)
    // once per editor session
  }, [failedPath, lateEditor])

  const start = async (project: UnityProject): Promise<void> => {
    if (purpose === 'default' && current !== null && !sameProject(current.path, project.path) && asking === null) {
      setAsking({ from: current, to: project })
      return
    }
    setAsking(null)
    setChanging(false)
    setSelected(project.path)
    await connect(project.path)
  }

  const later = async (): Promise<void> => {
    if (purpose === 'default') {
      const oneClick = useSettingsStore.getState().settings?.defaults.oneClick
      if (oneClick?.deliver) {
        await useSettingsStore
          .getState()
          .patch({ defaults: { oneClick: { deliver: false } } })
          .catch((thrown: unknown) => presentError(thrown, { title: t('options.saveFailed') }))
      }
    }
    onLater?.()
  }

  const browse = async (): Promise<void> => {
    try {
      const picked = await invoke('app:pickFolder', { title: t('connect.browseTitle'), defaultPath: search?.folder ?? null })
      if (picked.path === null) return
      setSearching(true)
      const found = await invoke('engine:findProjects', { folder: picked.path })
      searchedFolder.current = found.folder
      setSearch(found)
      setSelected(found.found.length === 1 ? (found.found[0]?.path ?? null) : null)
      await useEngineStore.getState().refreshProjects(false)
    } catch (thrown) {
      searchFailed(thrown)
    } finally {
      setSearching(false)
    }
  }

  const openHub = (): void => {
    void invoke('engine:openHub').catch((thrown: unknown) => presentError(thrown, { title: t('connect.openHubFailed') }))
  }

  const focusEditor = (projectPath: string): void => {
    invoke('engine:focusEditor', { projectPath }).then(
      ({ focused }) => {
        if (!focused) toast.info(t('project.focusFailed'), { id: `focus-${projectPath}`, description: t('project.focusFailedHint') })
      },
      (thrown: unknown) => presentError(thrown, { title: t('project.focusFailed'), id: `focus-${projectPath}` })
    )
  }

  const shell = (children: React.ReactNode): React.ReactElement => (
    <section className="flex flex-col gap-3 rounded-lg border border-line bg-raised p-4">{children}</section>
  )

  if (progress !== null && progress.step !== 'cancelled' && !gone && (selected !== null || !changing)) {
    const name = progress.projectName
    const running = isConnecting(progress)
    const line =
      progress.step === 'ready'
        ? t('connect.step.ready', { name })
        : progress.step === 'failed'
          ? t('connect.step.failed', { name })
          : t(`connect.step.${progress.step}`, { name })
    return shell(
      <div className="flex flex-col gap-2">
        <p className="flex items-center gap-2 text-base font-medium text-fg">
          {running ? <Loader2 aria-hidden className="size-4 animate-spin text-muted" /> : progress.step === 'ready' ? <CircleCheck aria-hidden className="size-4 text-success" /> : <TriangleAlert aria-hidden className="size-4 text-warning" />}
          {line}
        </p>
        {progress.step === 'waiting' && <p className="text-sm text-muted">{t('connect.step.waitingHint')}</p>}
        {progress.step === 'ready' && <p className="text-sm text-muted">{t(progress.savedAsDefault ? 'connect.step.readyDefault' : 'connect.step.readyOnce')}</p>}
        {progress.problem !== null && (
          <Callout tone={progress.step === 'failed' ? 'warning' : 'info'} compact>
            <span data-selectable>{text(progress.problem.message)}</span>
          </Callout>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {running && progress.slow && (
            <Button size="sm" variant="secondary" onClick={() => focusEditor(progress.projectPath)}>
              {t('connect.lookAtUnity')}
            </Button>
          )}
          {running && (
            <Button size="sm" variant="ghost" onClick={() => void useConnectStore.getState().cancel(progress.projectPath)}>
              {t('connect.cancel')}
            </Button>
          )}
          {!running && progress.problem?.code === 'no_editor' && (
            <Button size="sm" variant="secondary" onClick={openHub}>
              {t('connect.openHub')}
            </Button>
          )}
          {!running && (progress.step === 'failed' || progress.problem?.code === 'importer_failed') && (
            <Button size="sm" variant="primary" onClick={() => void connect(progress.projectPath)}>
              {t('connect.retry')}
            </Button>
          )}
          {!running && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSelected(null)
                setChanging(true)
              }}
            >
              {t('connect.change')}
            </Button>
          )}
          {running && onLater !== undefined && (
            <Button size="sm" variant="ghost" onClick={() => onLater()}>
              {t('connect.laterWhileWaiting')}
            </Button>
          )}
        </div>
        <details className="text-xs text-subtle">
          <summary className="cursor-default select-none">{t('connect.details')}</summary>
          <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5" data-selectable>
            <dt>{t('connect.detailPath')}</dt>
            <dd className="break-all">{progress.projectPath}</dd>
            {progress.editorVersion !== null && (
              <>
                <dt>{t('connect.detailEditor')}</dt>
                <dd>{progress.editorVersion}</dd>
              </>
            )}
            <dt>{t('connect.detailStarted')}</dt>
            <dd>{f.dateTime(progress.startedAt)}</dd>
          </dl>
        </details>
      </div>
    )
  }

  if (current !== null && current.connectedEditorId !== null && !changing) {
    return shell(
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-base text-fg">
          <CircleCheck aria-hidden className="size-4 text-success" />
          {t('connect.current', { name: labelOf(current, usable).name })}
        </p>
        <Button size="sm" variant="ghost" onClick={() => setChanging(true)}>
          {t('connect.change')}
        </Button>
      </div>
    )
  }

  if (current !== null && current.connectedEditorId === null && !changing && asking === null && (selected === null || sameProject(selected, current.path))) {
    const name = labelOf(current, usable).name
    return shell(
      <div className="flex flex-col gap-3">
        <p className="text-base text-fg">{t('connect.currentClosed', { name })}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void start(current)}>
            {t('connect.reopen')}
          </Button>
          <Button variant="ghost" onClick={() => setChanging(true)}>
            {t('connect.change')}
          </Button>
          {onLater !== undefined && (
            <Button variant="ghost" onClick={() => onLater()}>
              {t('connect.laterWhileWaiting')}
            </Button>
          )}
        </div>
      </div>
    )
  }

  if (asking !== null) {
    const from = labelOf(asking.from, usable).name
    const to = labelOf(asking.to, usable).name
    return shell(
      <div className="flex flex-col gap-3">
        <p className="text-base text-fg">{t('connect.switchAsk', { from, to })}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs text-subtle" data-selectable>
          <dt>{from}</dt>
          <dd className="break-all">{asking.from.path}</dd>
          <dt>{to}</dt>
          <dd className="break-all">{asking.to.path}</dd>
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void start(asking.to)}>
            {t('connect.switchYes', { to })}
          </Button>
          <Button variant="ghost" onClick={() => setAsking(null)}>
            {t('connect.switchNo', { from })}
          </Button>
        </div>
      </div>
    )
  }

  if (!scanned && (status === 'idle' || status === 'loading')) {
    return shell(
      <div className="flex flex-col gap-2" aria-busy>
        <p className="text-sm text-muted">{t('connect.finding')}</p>
        <Skeleton className="h-12 rounded-md" />
      </div>
    )
  }

  const list = search !== null ? search.found.filter((p) => p.supported) : usable
  const chosen = selected !== null ? (list.find((p) => sameProject(p.path, selected)) ?? usable.find((p) => sameProject(p.path, selected)) ?? null) : list.length === 1 ? (list[0] ?? null) : null
  const searchNote =
    search === null ? null : search.found.length === 0 ? (search.complete ? t('connect.searchNone') : t('connect.searchIncomplete')) : !search.complete ? t('connect.searchIncomplete') : null
  const browseButton = (
    <Button size="sm" variant="secondary" loading={searching} leadingIcon={<FolderSearch aria-hidden />} onClick={() => void browse()}>
      {t('connect.browse')}
    </Button>
  )
  const laterButton =
    onLater !== undefined ? (
      <Button variant="ghost" onClick={() => void later()}>
        {t('connect.later')}
      </Button>
    ) : null

  if (chosen !== null) {
    const label = labelOf(chosen, usable)
    return shell(
      <div className="flex flex-col gap-3">
        <p className="text-base font-medium text-fg">{t(purpose === 'once' ? 'connect.askOnce' : 'connect.askOne', { name: label.name })}</p>
        {label.where !== null && <p className="text-xs text-subtle">{label.where}</p>}
        <p className="text-sm text-muted">{t(purpose === 'once' ? 'connect.askOnceHint' : 'connect.askHint')}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" onClick={() => void start(chosen)}>
            {t(purpose === 'once' ? 'connect.goOnce' : 'connect.go')}
          </Button>
          {laterButton}
        </div>
        {searchNote !== null && <p className="text-sm text-muted">{searchNote}</p>}
        <button type="button" className="self-start text-xs text-subtle underline underline-offset-2 hover:text-fg" onClick={() => void browse()}>
          {t('connect.notThis')}
        </button>
      </div>
    )
  }

  if (list.length > 1) {
    return shell(
      <div className="flex flex-col gap-3">
        <p className="text-base font-medium text-fg">{t('connect.pick', { count: list.length })}</p>
        <p className="text-sm text-muted">{t(purpose === 'once' ? 'connect.askOnceHint' : 'connect.askHint')}</p>
        <ul className="flex flex-col gap-1.5">
          {list.map((project) => {
            const label = labelOf(project, list)
            const modified = project.hub?.lastModified ?? null
            return (
              <li key={projectKey(project.path)}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 rounded-md border border-line px-3 py-2 text-left hover:border-line-strong hover:bg-hover"
                  onClick={() => void start(project)}
                >
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate text-base text-fg">{label.name}</span>
                    {label.where !== null && <span className="truncate text-xs text-subtle">{label.where}</span>}
                  </span>
                  {modified !== null && <span className="shrink-0 text-xs text-subtle">{t('connect.modified', { date: f.relativeTime(new Date(modified).toISOString() as never) })}</span>}
                </button>
              </li>
            )
          })}
        </ul>
        {searchNote !== null && <p className="text-sm text-muted">{searchNote}</p>}
        <div className="flex flex-wrap items-center gap-2">
          {browseButton}
          {laterButton}
        </div>
      </div>
    )
  }

  const registered = search?.registered.filter((p) => p.supported) ?? []
  // Unity too old for the plugin
  const old = (search !== null ? search.found : projects).filter((p) => p.problems.some((problem) => problem.code === 'editor_unsupported'))
  const oldNote = old.length === 0 ? null : old.length === 1 ? t('connect.tooOldOne', { name: old[0]?.name ?? '', version: old[0]?.editor?.raw ?? '' }) : t('connect.tooOldSome', { count: old.length })
  const body = searchNote ?? (oldNote === null ? t('connect.noneHint') : null)
  return shell(
    <div className="flex flex-col gap-3">
      <p className="flex items-center gap-2 text-base font-medium text-fg">
        <Gamepad2 aria-hidden className="size-4 text-muted" />
        {t(oldNote === null ? 'connect.noneTitle' : 'connect.noneUsableTitle')}
      </p>
      {oldNote !== null && (
        <p className="text-sm text-muted">{oldNote}</p>
      )}
      {body !== null && <p className="text-sm text-muted">{body}</p>}
      {registered.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm text-muted">{t('connect.registered')}</p>
          {registered.map((project) => (
            <button key={projectKey(project.path)} type="button" className="rounded-md border border-line px-3 py-2 text-left hover:bg-hover" onClick={() => setSelected(project.path)}>
              <span className="flex min-w-0 flex-col">
                <span>{labelOf(project, registered).name}</span>
                {labelOf(project, registered).where !== null && <span className="truncate text-xs text-subtle">{labelOf(project, registered).where}</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      <div className="flex">{browseButton}</div>
      {search !== null && search.found.length === 0 && (
        <Button size="sm" variant="ghost" className="self-start" loading={searching} onClick={() => void searchAgain(searchFailed)}>
          {t('connect.searchAgain')}
        </Button>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={openHub}>
          {t('connect.openHub')}
        </Button>
        {laterButton}
      </div>
    </div>
  )
}
