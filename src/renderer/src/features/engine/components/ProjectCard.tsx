import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import {
  AppWindow,
  ChevronRight,
  CircleCheck,
  CircleDashed,
  Ellipsis,
  FolderOpen,
  History,
  Info,
  PackageMinus,
  PackagePlus,
  Star,
  Trash2,
  TriangleAlert
} from 'lucide-react'
import type { AppError } from '@shared/common'
import { DEFAULT_IMPORT_ROOT } from '@shared/bridge/sidecar'
import type { ConnectedEditor, DeliveryFormat, PluginDependents, UnityProject } from '@shared/domain/engine'
import { ConfirmDialog, ErrorCallout } from '@/features/common'
import { useNow } from '@/hooks'
import { describeError, useFormat, useLocale, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { projectKey, useEngineStore } from '@/stores'
import {
  Badge,
  Button,
  Callout,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Field,
  IconButton,
  Input,
  Select,
  Spinner,
  StatusDot,
  cn,
  toast
} from '@/ui'
import type { SelectOption } from '@/ui'
import { isConnecting, useConnectProgress, useConnectStore } from '../connect/store'
import { DELIVERY_FORMATS, disconnectReason, listedProblems, pluginAction, pluginPending, projectLevel } from '../model'
import { useEngineOps } from '../ops'
import { EditorBadge, LevelBadge, PipelineBadge } from './badges'

type Tone = 'ok' | 'warn' | 'off' | 'busy' | 'info'

const TONE_ICON: Record<Tone, ReactNode> = {
  ok: <CircleCheck aria-hidden className="text-success" />,
  warn: <TriangleAlert aria-hidden className="text-warning" />,
  off: <CircleDashed aria-hidden className="text-subtle" />,
  busy: <Spinner size="md" className="text-accent-text" />,
  info: <Info aria-hidden className="text-info" />
}

interface StatusLineProps {
  tone: Tone
  label: string
  status: ReactNode
  hint?: ReactNode
  action?: ReactNode
  note?: ReactNode
}

function StatusLine({ tone, label, status, hint, action, note }: StatusLineProps) {
  return (
    <div className="flex min-w-0 flex-col gap-2 px-4 py-2.5" aria-busy={tone === 'busy' || undefined}>
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex h-5 w-4 shrink-0 items-center justify-center [&_svg]:size-4">{TONE_ICON[tone]}</span>
        <span className="w-[5.5rem] shrink-0 text-base text-muted">{label}</span>
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-h-5 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-base text-fg">{status}</div>
          {hint !== undefined && hint !== null && hint !== '' && <p className="text-sm text-subtle">{hint}</p>}
        </div>
        {action !== undefined && action !== null && <div className="-my-1 flex shrink-0 items-center gap-1.5">{action}</div>}
      </div>
      {note !== undefined && note !== null && <div className="pl-7">{note}</div>}
    </div>
  )
}

export interface ProjectCardProps {
  project: UnityProject
  editor: ConnectedEditor | null
  bridgeRunning: boolean
  expanded: boolean
  onToggle: () => void
  /** Opened by `/engine?project=`: scroll here and ring once. */
  focused?: boolean
  onPin: (pinned: boolean) => Promise<void>
  onShowHistory: () => void
}

export function ProjectCard({ project, editor, bridgeRunning, expanded, onToggle, focused = false, onPin, onShowHistory }: ProjectCardProps) {
  const { t } = useTranslation('engine')
  const { t: tc } = useTranslation('common')
  const f = useFormat()
  const text = useText()
  const locale = useLocale()
  const ref = useRef<HTMLElement>(null)

  const opKey = projectKey(project.path)
  const pluginOp = useEngineOps((s) => s.plugin[opKey])
  const gltfOp = useEngineOps((s) => s.gltf[opKey])
  const ops = useEngineOps.getState()

  const [confirm, setConfirm] = useState<'uninstall' | 'remove' | null>(null)
  const [pinning, setPinning] = useState(false)
  const [focusing, setFocusing] = useState(false)
  const [savingPrefs, setSavingPrefs] = useState(false)
  const [rootDraft, setRootDraft] = useState<string | null>(null)
  const [rootError, setRootError] = useState<AppError | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (!focused) return
    ref.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [focused])

  const connected = editor !== null
  const level = projectLevel(project, editor)
  const installing = gltfOp !== undefined && gltfOp.status === 'pending'
  const now = useNow(1000, installing)

  const connectRun = useConnectProgress(project.path)

  // actions

  const openAndConnect = (): void => {
    useConnectStore
      .getState()
      .connect(project.path, 'once')
      .catch((thrown: unknown) => presentError(thrown, { title: t('connect.failed') }))
  }

  const focusEditor = (): void => {
    if (focusing) return
    setFocusing(true)
    invoke('engine:focusEditor', { projectPath: project.path })
      .then(
        ({ focused: done }) => {
          if (!done) toast.info(t('project.focusFailed'), { id: `focus-${project.path}`, description: t('project.focusFailedHint') })
        },
        (thrown: unknown) => presentError(thrown, { title: t('project.focusFailed'), id: `focus-${project.path}` })
      )
      .finally(() => setFocusing(false))
  }

  const savePrefs = async (prefs: Partial<UnityProject['prefs']>): Promise<boolean> => {
    setSavingPrefs(true)
    try {
      const updated = await invoke('engine:setProjectPrefs', { path: project.path, prefs })
      useEngineStore.getState().applyProject(updated)
      return true
    } catch (thrown) {
      const error = asAppError(thrown)
      if (prefs.importRoot !== undefined && prefs.importRoot !== project.prefs.importRoot && alive.current) setRootError(error)
      else presentError(error, { title: t('project.prefsFailed'), id: `prefs-${project.path}` })
      return false
    } finally {
      setSavingPrefs(false)
    }
  }

  const commitRoot = (): void => {
    if (rootDraft === null) return
    const next = rootDraft.trim() === '' || rootDraft.trim() === DEFAULT_IMPORT_ROOT ? null : rootDraft.trim()
    if (next === project.prefs.importRoot) {
      setRootDraft(null)
      setRootError(null)
      return
    }
    setRootError(null)
    const sent = rootDraft
    void savePrefs({ importRoot: next }).then((saved) => {
      if (saved) setRootDraft((current) => (current === sent ? null : current))
    })
  }

  const pin = (): void => {
    if (pinning) return
    setPinning(true)
    onPin(!project.prefs.pinned)
      .catch((thrown: unknown) => presentError(thrown, { title: t('project.prefsFailed'), id: `prefs-${project.path}` }))
      .finally(() => setPinning(false))
  }

  const showInFolder = (): void => {
    invoke('app:showInFolder', { path: project.path }).catch((thrown: unknown) => presentError(thrown, { title: t('project.showFailed') }))
  }

  const remove = async (): Promise<void> => {
    try {
      await invoke('engine:removeProject', { path: project.path })
      await useEngineStore.getState().refreshProjects(false)
    } catch (thrown) {
      presentError(thrown, { title: t('project.removeFailed') })
      throw thrown
    }
  }

  // plugin line

  const plugin = project.plugin
  const pluginBusy = pluginOp?.status === 'pending'
  const lastOp = pluginOp?.status === 'done' ? pluginOp : null
  const pending = pluginPending(project)
  const problems = listedProblems(project)
  const action = pluginAction(project)
  const version = plugin.version !== null && plugin.version !== '' ? `v${plugin.version}` : null
  const installedText = version !== null ? t('plugin.installed', { version }) : t('plugin.installedUnknown')
  const bundled = plugin.bundledVersion !== '' ? `v${plugin.bundledVersion}` : null
  let pluginTone: Tone = 'ok'
  let pluginStatus: ReactNode
  let pluginHint: string | null = null
  switch (plugin.state) {
    case 'not_installed':
      pluginTone = 'off'
      pluginStatus = t('plugin.notInstalled')
      pluginHint = project.supported || project.editor === null ? t('plugin.notInstalledHint') : t('plugin.unsupportedHint')
      break
    case 'up_to_date':
      pluginStatus = installedText
      pluginHint = plugin.mode === 'manifest' ? t('plugin.manifestMode') : null
      break
    case 'outdated':
      pluginTone = 'info'
      pluginStatus = (
        <>
          {installedText}
          {bundled !== null && (
            <Badge tone="info" size="sm">
              {t('plugin.upgradeTo', { version: bundled })}
            </Badge>
          )}
        </>
      )
      pluginHint = t('plugin.upgradeHint')
      break
    case 'too_old':
      pluginTone = 'warn'
      pluginStatus = version !== null ? t('plugin.tooOld', { version }) : installedText
      pluginHint = t('plugin.tooOldHint')
      break
    case 'newer':
      pluginStatus = installedText
      pluginHint = bundled !== null ? t('plugin.newerHint', { version: bundled }) : null
      break
  }
  // the hint appears once: open note, else connection line, else here
  if (pending?.kind === 'reload') {
    pluginTone = 'info'
    pluginStatus = t('plugin.awaitingReload', { version: `v${pending.version}` })
    pluginHint = lastOp !== null || (editor !== null && editor.needsUpgrade) ? null : t('plugin.awaitingReloadHint')
  } else if (pending?.kind === 'unload') {
    pluginTone = 'info'
    pluginStatus = t('plugin.awaitingUnload')
    pluginHint = null
  }
  if (pluginBusy) pluginTone = 'busy'
  const caughtUp = lastOp !== null && lastOp.action === 'install' && lastOp.result.to !== null && editor !== null && pending === null && plugin.version === lastOp.result.to
  useEffect(() => {
    if (caughtUp) useEngineOps.getState().dismiss('plugin', project.path)
  }, [caughtUp, project.path])

  // the plugin needs Unity 2022.3 or later
  const installBlocked = project.editor !== null && !project.supported
  const pluginButton =
    action !== null && !installBlocked ? (
      <Button
        size="sm"
        variant={action === 'upgrade' ? 'secondary' : 'primary'}
        leadingIcon={<PackagePlus aria-hidden />}
        loading={pluginBusy}
        onClick={() => void ops.installPlugin(project.path)}
      >
        {t(`plugin.action.${action}`)}
      </Button>
    ) : null

  let pluginNote: ReactNode = null
  let noteWantsFocus = false
  if (pluginOp?.status === 'failed') {
    pluginNote = (
      <ErrorCallout
        compact
        error={pluginOp.error}
        title={t(pluginOp.action === 'install' ? 'plugin.installFailed' : 'plugin.uninstallFailed')}
        onRetry={() => void (pluginOp.action === 'install' ? ops.installPlugin(project.path) : ops.uninstallPlugin(project.path))}
        onDismiss={() => ops.dismiss('plugin', project.path)}
      />
    )
  } else if (lastOp !== null) {
    const { result } = lastOp
    let key: string
    if (result.action === 'installed' || result.action === 'upgraded') key = `plugin.done.${result.action}${result.editorWasOpen ? 'Open' : 'Closed'}`
    else if (result.action === 'up-to-date') key = 'plugin.done.upToDate'
    else if (result.action === 'removed') key = pending?.kind === 'unload' ? 'plugin.done.removedOpen' : 'plugin.done.removed'
    else key = 'plugin.done.notInstalled'
    noteWantsFocus = pending !== null || ((result.action === 'installed' || result.action === 'upgraded') && result.editorWasOpen && project.openState === 'open')
    pluginNote = (
      <Callout
        compact
        tone={result.action === 'removed' || result.action === 'not-installed' ? 'info' : 'success'}
        onDismiss={() => ops.dismiss('plugin', project.path)}
        action={
          noteWantsFocus ? (
            <Button size="sm" variant="outline" leadingIcon={<AppWindow aria-hidden />} loading={focusing} onClick={focusEditor}>
              {t('project.focus')}
            </Button>
          ) : undefined
        }
      >
        {t(key, { version: result.to !== null ? `v${result.to}` : '' })}
      </Callout>
    )
  }

  // glTF importer line

  const importer = project.gltfImporter
  const hasImporter = importer.id !== 'none'
  // through the connected editor, needs a current plugin
  const liveInstall = connected && !editor.needsUpgrade
  // install started, Unity still reports no importer
  const gltfAwaited = gltfOp?.status === 'done' && gltfOp.result.state !== 'installed' && !hasImporter ? gltfOp : null
  let gltfTone: Tone = hasImporter ? 'ok' : 'warn'
  let gltfStatus: ReactNode
  let gltfHint: ReactNode = null
  if (gltfAwaited !== null) {
    gltfTone = 'info'
    gltfStatus = t(gltfAwaited.result.state === 'pending_restart' ? 'gltf.awaitingManifest' : 'gltf.awaitingEditor', { version: gltfAwaited.version })
  } else if (gltfOp !== undefined && gltfOp.status === 'pending') {
    gltfTone = 'busy'
    gltfStatus = (
      <>
        {t('gltf.installing', { version: gltfOp.version })}
        {gltfOp.live && <span className="text-sm text-subtle tabular-nums">{t('gltf.elapsed', { time: f.duration(Math.max(0, now - gltfOp.startedAt), 'clock') })}</span>}
      </>
    )
    gltfHint = t(gltfOp.live ? 'gltf.installingLive' : 'gltf.installingManifest')
  } else if (hasImporter) {
    const name = importer.id === 'gltfast' ? 'glTFast' : 'UnityGLTF'
    gltfStatus = importer.version !== null && importer.version !== '' ? `${name} ${importer.version}` : t('gltf.versionUnknown', { name })
    gltfHint = t('gltf.presentHint')
  } else if (importer.recommendedGltfast === null) {
    gltfTone = 'off'
    gltfStatus = t('gltf.missing')
    gltfHint = t('gltf.unsupportedHint')
  } else {
    gltfStatus = t('gltf.missing')
    gltfHint = t(liveInstall ? 'gltf.missingLive' : connected ? 'gltf.missingOldPlugin' : 'gltf.missingOffline')
  }
  const gltfButton =
    !hasImporter && !installing && gltfAwaited === null && importer.recommendedGltfast !== null ? (
      <Button
        size="sm"
        variant="secondary"
        leadingIcon={<PackagePlus aria-hidden />}
        onClick={() => void ops.installGltf(project, liveInstall)}
      >
        {t('gltf.install', { version: importer.recommendedGltfast })}
      </Button>
    ) : null

  const gltfConfirmed = gltfOp?.status === 'done' && gltfOp.result.state !== 'installed' && connected && importer.id === 'gltfast'
  useEffect(() => {
    if (gltfConfirmed) useEngineOps.getState().confirmGltf(project.path)
  }, [gltfConfirmed, project.path])

  let gltfNote: ReactNode = null
  if (gltfOp?.status === 'failed') {
    gltfNote = (
      <ErrorCallout
        compact
        error={gltfOp.error}
        title={t('gltf.failed')}
        onRetry={() => void ops.installGltf(project, liveInstall)}
        onDismiss={() => ops.dismiss('gltf', project.path)}
      />
    )
  } else if (gltfOp?.status === 'done' && !(connected && hasImporter && importer.id !== 'gltfast')) {
    // the editor's report wins over the install result
    const state = connected && hasImporter ? 'installed' : gltfOp.result.state
    const key = state === 'installed' ? 'gltf.done.installed' : state === 'installing' ? 'gltf.done.installing' : 'gltf.done.pendingRestart'
    gltfNote = (
      <Callout compact tone={state === 'installed' ? 'success' : 'info'} onDismiss={() => ops.dismiss('gltf', project.path)}>
        {t(key, { version: state === 'installed' && importer.id === 'gltfast' && importer.version !== null && importer.version !== '' ? importer.version : gltfOp.version })}
      </Callout>
    )
  }

  // connection line

  let connectionTone: Tone
  let connectionStatus: ReactNode
  let connectionHint: ReactNode
  let connectionAction: ReactNode = null
  const focusButton = (
    <Button size="sm" variant="ghost" leadingIcon={<AppWindow aria-hidden />} loading={focusing} onClick={focusEditor}>
      {t('project.focus')}
    </Button>
  )
  if (editor !== null) {
    connectionTone = editor.needsUpgrade || pending?.kind === 'unload' ? 'warn' : 'ok'
    // '' for untitled scenes and before the editor's first report
    const facts = [editor.activeScene !== '' ? t('connection.scene', { scene: editor.activeScene }) : '', editor.buildTarget, editor.colorSpace].filter((fact) => fact !== '')
    connectionStatus = (
      <>
        {t('connection.connected')}
        <Badge tone={editor.state === 'ready' ? 'success' : 'info'} size="sm">
          {editor.state !== 'ready' && <Spinner size="xs" />}
          {t(`connection.state.${editor.state}`)}
        </Badge>
      </>
    )
    if (pending?.kind === 'unload') connectionHint = <span className="text-warning">{t('connection.awaitingUnload')}</span>
    else if (editor.needsUpgrade) connectionHint = <span className="text-warning">{t(pending?.kind === 'reload' ? 'connection.awaitingReload' : 'connection.needsUpgrade')}</span>
    else connectionHint = facts.join(' · ')
    if (!noteWantsFocus) connectionAction = focusButton
  } else {
    const reason = disconnectReason(project, bridgeRunning)
    connectionTone = reason === 'open_waiting' || reason === 'bridge_off' || reason === 'plugin_too_old' ? 'warn' : 'off'
    connectionStatus = t(reason === 'unsupported' ? 'connection.impossible' : reason === 'open_waiting' ? 'connection.waiting' : 'connection.disconnected')
    connectionHint = t(`connection.reason.${reason}`)
    if (reason === 'open_waiting' && !noteWantsFocus) connectionAction = focusButton
    const canOpen = project.supported && project.editor !== null && bridgeRunning && (reason === 'closed' || reason === 'stale_lock' || reason === 'no_plugin' || reason === 'plugin_too_old')
    if (connectRun !== null && isConnecting(connectRun)) {
      connectionTone = 'busy'
      connectionStatus = t(`connect.step.${connectRun.step}`, { name: project.name })
      connectionHint = connectRun.step === 'waiting' ? t('connect.step.waitingHint') : null
      connectionAction = (
        <Button size="sm" variant="ghost" onClick={() => void useConnectStore.getState().cancel(project.path)}>
          {t('connect.cancel')}
        </Button>
      )
    } else if (!canOpen && connectRun !== null && connectRun.step === 'failed' && connectRun.problem !== null) {
      connectionTone = 'warn'
      connectionHint = (
        <span className="text-warning" data-selectable>
          {text(connectRun.problem.message)}
        </span>
      )
    } else if (canOpen) {
      const failed = connectRun !== null && connectRun.step === 'failed' ? connectRun : null
      const running = project.openState === 'open'
      connectionHint = t(running ? 'connection.installHint' : 'connection.openHint')
      if (failed?.problem != null) {
        connectionTone = 'warn'
        connectionHint = (
          <span className="text-warning" data-selectable>
            {text(failed.problem.message)}
          </span>
        )
      }
      connectionAction =
        failed?.problem?.code === 'no_editor' ? (
          <Button size="sm" variant="secondary" onClick={() => void invoke('engine:openHub').catch((thrown: unknown) => presentError(thrown, { title: t('connect.openHubFailed') }))}>
            {t('connect.openHub')}
          </Button>
        ) : (
          <Button size="sm" variant="secondary" leadingIcon={<AppWindow aria-hidden />} onClick={openAndConnect}>
            {t(failed !== null ? 'connect.retry' : running ? 'connection.installAndConnect' : 'connection.openAndConnect')}
          </Button>
        )
    }
  }

  // preferences

  const formats: SelectOption<DeliveryFormat>[] = DELIVERY_FORMATS.map((format) => ({
    value: format,
    label: format === 'auto' ? t('format.auto') : format.toUpperCase(),
    description: t(`format.hint.${format}`)
  }))
  const rootValue = rootDraft ?? project.prefs.importRoot ?? ''
  const rootMessage = rootError !== null ? describeError(rootError, locale).message : null

  const openLabel = project.openState === 'open' ? t('project.open') : t('project.closed')

  return (
    <article
      ref={ref}
      className={cn(
        'flex min-w-0 flex-col rounded-lg border bg-panel transition-shadow duration-300',
        connected ? 'border-line-strong' : 'border-line',
        focused && 'shadow-[0_0_0_2px_var(--color-accent)]'
      )}
    >
      <header className="flex min-w-0 flex-col gap-1 py-3 pr-3 pl-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className="flex min-w-0 flex-1">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={onToggle}
              className="group/toggle flex min-w-0 flex-1 cursor-default items-center gap-2 rounded-sm text-left"
            >
              <ChevronRight aria-hidden className={cn('size-4 shrink-0 text-subtle transition-transform duration-150 group-hover/toggle:text-fg', expanded && 'rotate-90')} />
              <span className="min-w-0 truncate text-md font-semibold text-fg" title={project.name}>
                {project.name}
              </span>
              {project.prefs.pinned && (
                <Badge tone="accent" size="sm" icon={<Star aria-hidden />}>
                  {t('project.defaultTarget')}
                </Badge>
              )}
              <EditorBadge editor={project.editor} />
              <PipelineBadge pipeline={project.renderPipeline} />
              <StatusDot
                tone={project.openState === 'open' ? 'success' : 'neutral'}
                pulse={editor !== null && editor.state !== 'ready'}
                className="shrink-0 font-normal whitespace-nowrap"
              >
                {openLabel}
              </StatusDot>
            </button>
          </h3>
          <span className="shrink-0 text-sm text-subtle max-[1279px]:hidden">{t('project.sendsAs')}</span>
          <LevelBadge level={level} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton label={tc('action.more')} size="sm" tooltip={false}>
                <Ellipsis aria-hidden />
              </IconButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem icon={<FolderOpen aria-hidden />} onSelect={showInFolder}>
                {tc('action.showInFolder')}
              </DropdownMenuItem>
              <DropdownMenuItem icon={<History aria-hidden />} onSelect={onShowHistory}>
                {t('project.showHistory')}
              </DropdownMenuItem>
              {project.openState === 'open' && (
                <DropdownMenuItem icon={<AppWindow aria-hidden />} onSelect={focusEditor}>
                  {t('project.focus')}
                </DropdownMenuItem>
              )}
              {((plugin.installed && pending?.kind !== 'unload') || project.source === 'manual') && <DropdownMenuSeparator />}
              {plugin.installed && pending?.kind !== 'unload' && (
                <DropdownMenuItem danger icon={<PackageMinus aria-hidden />} disabled={pluginBusy} onSelect={() => setConfirm('uninstall')}>
                  {t('plugin.uninstall')}
                </DropdownMenuItem>
              )}
              {project.source === 'manual' && (
                <DropdownMenuItem danger icon={<Trash2 aria-hidden />} onSelect={() => setConfirm('remove')}>
                  {t('project.remove')}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="flex min-w-0 items-center gap-1 pl-6">
          <p className="min-w-0 truncate font-mono text-sm text-subtle" data-selectable title={project.path}>
            {project.path}
          </p>
          <IconButton label={tc('action.showInFolder')} size="xs" className="-my-1" onClick={showInFolder}>
            <FolderOpen aria-hidden />
          </IconButton>
        </div>
      </header>

      {expanded && (
        <>
          {problems.length > 0 && (
            <div className="flex flex-col gap-1.5 px-4 pb-2.5">
              {problems.map((problem, index) => (
                <Callout key={problem.code ?? index} compact tone="warning">
                  {text(problem)}
                </Callout>
              ))}
            </div>
          )}

          <div className="flex flex-col divide-y divide-line border-t border-line">
            <StatusLine
              tone={pluginTone}
              label={t('plugin.label')}
              status={pluginStatus}
              hint={pluginHint}
              action={pluginButton}
              note={pluginNote}
            />
            <StatusLine
              tone={gltfTone}
              label={t('gltf.label')}
              status={gltfStatus}
              hint={gltfHint}
              action={gltfButton}
              note={gltfNote}
            />
            <StatusLine
              tone={connectionTone}
              label={t('connection.label')}
              status={connectionStatus}
              hint={connectionHint}
              action={connectionAction}
            />
          </div>

          <footer className="flex min-w-0 flex-wrap items-start gap-x-5 gap-y-2 border-t border-line px-4 py-3">
            <Field layout="horizontal" label={t('prefs.format')} labelWidth="auto" className="shrink-0">
              <Select<DeliveryFormat>
                size="sm"
                className="w-28"
                contentClassName="w-72"
                options={formats}
                value={project.prefs.format}
                disabled={savingPrefs}
                onValueChange={(format) => void savePrefs({ format })}
              />
            </Field>
            <Field layout="horizontal" label={t('prefs.importRoot')} labelWidth="auto" error={rootMessage} className="min-w-64 flex-1">
              <Input
                size="sm"
                value={rootValue}
                placeholder={DEFAULT_IMPORT_ROOT}
                inputClassName="font-mono"
                onChange={(event) => {
                  setRootDraft(event.target.value)
                  if (rootError !== null) setRootError(null)
                }}
                onBlur={commitRoot}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return
                  if (event.key === 'Enter') {
                    event.preventDefault()
                    commitRoot()
                  } else if (event.key === 'Escape' && rootDraft !== null) {
                    event.stopPropagation()
                    setRootDraft(null)
                    setRootError(null)
                  }
                }}
              />
            </Field>
            <div className="ml-auto flex min-h-8 shrink-0 items-center gap-3">
              {project.lastDeliveryAt !== null && (
                <button type="button" onClick={onShowHistory} className="cursor-default rounded-xs text-sm text-subtle hover:text-fg">
                  {t('project.lastDelivery', { time: f.relativeTime(project.lastDeliveryAt) })}
                </button>
              )}
              <Button
                size="sm"
                variant={project.prefs.pinned ? 'secondary' : 'ghost'}
                leadingIcon={<Star aria-hidden className={project.prefs.pinned ? 'fill-current text-accent-text!' : undefined} />}
                aria-pressed={project.prefs.pinned}
                loading={pinning}
                onClick={pin}
              >
                {t(project.prefs.pinned ? 'project.defaultTarget' : 'project.makeDefault')}
              </Button>
            </div>
          </footer>
        </>
      )}

      {confirm === 'uninstall' && (
        <ConfirmDialog
          open
          tone="danger"
          title={t('plugin.uninstallTitle', { name: project.name })}
          description={t('plugin.uninstallBody')}
          confirmLabel={t('plugin.uninstall')}
          onOpenChange={(open) => !open && setConfirm(null)}
          onConfirm={() => ops.uninstallPlugin(project.path)}
        >
          <UninstallDependents projectPath={project.path} />
        </ConfirmDialog>
      )}
      {confirm === 'remove' && (
        <ConfirmDialog
          open
          tone="danger"
          title={t('project.removeTitle', { name: project.name })}
          description={t('project.removeBody')}
          confirmLabel={t('project.remove')}
          onOpenChange={(open) => !open && setConfirm(null)}
          onConfirm={remove}
        />
      )}
    </article>
  )
}

/** Prefabs and scenes that would show "Missing script" without the plugin's runtime scripts. */
function UninstallDependents({ projectPath }: { projectPath: string }) {
  const { t } = useTranslation('engine')
  const [found, setFound] = useState<PluginDependents | 'loading' | 'failed'>('loading')
  useEffect(() => {
    let alive = true
    invoke('engine:pluginDependents', { projectPath })
      .then((result) => alive && setFound(result))
      .catch(() => alive && setFound('failed'))
    return () => {
      alive = false
    }
  }, [projectPath])
  if (found === 'failed') return null
  if (found === 'loading') return <p className="text-sm text-muted">{t('plugin.dependents.loading')}</p>
  const used = found.prefabs + found.scenes
  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className={used > 0 ? 'text-warning' : 'text-muted'}>{used > 0 ? t('plugin.dependents.some', { prefabs: found.prefabs, scenes: found.scenes }) : t('plugin.dependents.none')}</p>
      {found.unreadable > 0 && <p className="text-muted">{t('plugin.dependents.unreadable', { count: found.unreadable })}</p>}
      {!found.complete && <p className="text-muted">{t('plugin.dependents.partial')}</p>}
    </div>
  )
}
