import type { ReactNode } from 'react'
import { ChevronDown, Gamepad2, Library, Settings2, TriangleAlert } from 'lucide-react'
import { useNavigate } from 'react-router'
import type { ServiceLevel } from '@shared/domain/engine'
import { serviceLevelOf } from '@/features/home/lib/unity'
import { projectFolderName } from '@/features/queue'
import { useTranslation } from '@/i18n'
import { enginePath } from '@/lib/paths'
import { invoke } from '@/ipc/client'
import { presentError } from '@/lib/present-error'
import { findProject, useAutomaticDelivery, useConnectedEditors, useEngineStore, useSettingsStore, useUnityProjects } from '@/stores'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger, cn } from '@/ui'
import { setDropTarget } from './store'
import type { DropItem } from './store'

const LIBRARY = '::library'

export interface TargetView {
  /** null = library only. */
  path: string | null
  name: string | null
  /** null for the library and for an unknown project */
  level: ServiceLevel | null
}

export function useTargetView(path: string | null): TargetView {
  const projects = useUnityProjects()
  const editors = useConnectedEditors()
  if (path === null) return { path: null, name: null, level: null }
  const project = findProject(projects, path)
  if (project === undefined) return { path, name: projectFolderName(path), level: null }
  return { path, name: project.name, level: serviceLevelOf(project, editors) }
}

/** "MyGame · 实时导入" / "仅保存到资产库". With `level={false}` the caller shows the service level. */
export function TargetLabel({ view, level = true, className }: { view: TargetView; level?: boolean; className?: string }) {
  const { t } = useTranslation('home')
  const name = view.path === null ? t('target.library') : (view.name ?? view.path)
  const full = view.path !== null && view.level !== null ? t('target.project', { name, level: t(`common:delivery.level.${view.level}`) }) : name
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5', className)} title={full}>
      {view.path === null ? <Library aria-hidden className="size-3.5 shrink-0" /> : <Gamepad2 aria-hidden className="size-3.5 shrink-0" />}
      <span className="min-w-0 truncate">{level ? full : name}</span>
    </span>
  )
}

/** Why this target was chosen, shown when it is not simply the default project. */
export function DeliveryLine({ className }: { className?: string }) {
  const { t } = useTranslation('home')
  const navigate = useNavigate()
  const { path, reason, known } = useAutomaticDelivery()
  const view = useTargetView(path)
  const projects = useUnityProjects()
  const missing = useEngineStore((s) => s.missingProjects)
  const oneClick = useSettingsStore((s) => s.settings?.defaults.oneClick)
  if (!known || oneClick === undefined || reason === 'default') return null

  const setDeliver = (deliver: boolean): void => {
    useSettingsStore
      .getState()
      .patch({ defaults: { oneClick: { deliver } } })
      .catch((thrown: unknown) => presentError(thrown, { title: t('target.changeFailed') }))
  }
  const makeDefault = async (): Promise<void> => {
    const project = path !== null ? findProject(projects, path) : undefined
    if (project === undefined) return
    try {
      await invoke('engine:setProjectPrefs', { path: project.path, prefs: { pinned: true } })
      await useEngineStore.getState().refreshProjects(false)
    } catch (thrown) {
      presentError(thrown, { title: t('target.changeFailed') })
    }
  }
  const toEngine = (): void => void navigate(enginePath())
  const action = (label: string, onClick: () => void) => (
    <Button key={label} size="sm" variant="ghost" className="h-6 px-1.5 text-xs" onClick={onClick}>
      {label}
    </Button>
  )
  const usable = projects.filter((p) => p.supported)
  const knownDefault = oneClick.projectPath !== null || usable.some((p) => p.prefs.pinned) || missing.some((m) => m.pinned)

  let text: string
  let actions: ReactNode[]
  if (reason === 'onlyOpen') {
    text = t('target.whyOnlyOpen')
    actions = [action(t('target.makeDefault'), () => void makeDefault()), action(t('target.libraryOnly'), () => setDeliver(false))]
  } else if (reason === 'missing') {
    text = t('target.whyMissing', { name: view.name ?? '' })
    actions = [action(t('target.findAgain'), toEngine), action(t('target.libraryOnly'), () => setDeliver(false))]
  } else if (reason === 'none' && usable.length > 0) {
    text = t('target.whyNoDefault')
    actions = [action(t('target.chooseDefault'), toEngine)]
  } else if (reason === 'off' && (knownDefault || usable.length > 0)) {
    text = t('target.whyOff')
    actions = [action(t('target.sendToUnity'), () => setDeliver(true))]
  } else {
    text = t('target.whyNoProject')
    actions = [action(t('target.connect'), toEngine)]
  }

  const warn = reason === 'missing'
  return (
    <p className={cn('flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs', warn ? 'text-warning' : 'text-subtle', className)}>
      {warn && <TriangleAlert aria-hidden className="size-3.5 shrink-0" />}
      <span className="min-w-0 break-words">{text}</span>
      {actions}
    </p>
  )
}

/** Picked on the strip, else resolved by the last check, else the default. */
export function useShownTarget(item: DropItem): string | null {
  const fallback = useAutomaticDelivery().path
  if (item.target !== undefined) return item.target
  const built = item.check?.built ?? null
  return built !== null ? built.deliverTo : fallback
}

export function TargetMenu({ item, disabled = false }: { item: DropItem; disabled?: boolean }) {
  const { t } = useTranslation('home')
  const navigate = useNavigate()
  const projects = useUnityProjects()
  const editors = useConnectedEditors()
  const path = useShownTarget(item)
  const view = useTargetView(path)
  const usable = projects.filter((project) => project.supported)
  const current = path === null ? LIBRARY : (findProject(projects, path)?.path ?? path)

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <Button size="sm" variant="outline" className="w-full min-w-0 justify-between gap-2 px-2" trailingIcon={<ChevronDown aria-hidden className="size-3! text-subtle" />}>
          <TargetLabel view={view} level={false} />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-72">
        <DropdownMenuLabel>{t('target.choose')}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={current} onValueChange={(next) => setDropTarget(item.id, next === LIBRARY ? null : next)}>
          {usable.map((project) => (
            <DropdownMenuRadioItem key={project.path} value={project.path}>
              <span className="flex items-center justify-between gap-3">
                <span className="truncate">{project.name}</span>
                <span className="shrink-0 text-xs text-subtle">{t(`common:delivery.level.${serviceLevelOf(project, editors)}`)}</span>
              </span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value={LIBRARY}>
            {t('target.library')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem icon={<Settings2 aria-hidden />} onSelect={() => void navigate(enginePath())}>
          {t('target.manage')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
