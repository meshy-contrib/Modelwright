// 组装台: edits the part placements of an assembled version. Draft and undo are in lib/history.ts, the maths in
// ../parts/placement.ts.
import { useEffect, useRef, useState } from 'react'
import { Boxes, ChevronDown, Crosshair, Eye, EyeOff, Gamepad2, History, Magnet, Minus, MousePointer2, Move, Plus, Puzzle, RotateCcw, RotateCw, Scaling, Send, SlidersHorizontal } from 'lucide-react'
import type { AssetId, IsoDateTime, JobId, VersionId } from '@shared/common'
import { geometryRecipeOf } from '@shared/domain/asset'
import type { Asset, AssetVersion } from '@shared/domain/asset'
import { isJobSettled } from '@shared/domain/job'
import type { PartsPlan } from '@shared/domain/parts'
import { ASSEMBLED_ASSET_TAG } from '@shared/domain/postprocess'
import type { ManualPlacement } from '@shared/mesh/assembly'
import { AssetThumb, HistoryBar } from '@/features/common'
import { openSendToUnity } from '@/features/dialogs'
import { useHotkey } from '@/hooks'
import { useFormat, useText, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { useHistories, useHistory } from '@/lib/history'
import type { HistoryState } from '@/lib/history'
import { isErrorKind } from '@/lib/errors'
import { presentError } from '@/lib/present-error'
import { assetQuery, useAssetPages, useJob } from '@/stores'
import { useActiveViewer } from '@/stores/viewer'
import {
  Button,
  Callout,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Field,
  IconButton,
  SegmentedControl,
  Toolbar,
  ToolbarButton,
  ToolbarGroup,
  ToolbarSeparator,
  ToolbarToggle,
  cn,
  toast
} from '@/ui'
import type { GizmoMode, PartNodeTransform } from '@/viewer'
import { keepsWithinPage, useLeaveDirty } from '../../shell/leaveGuard'
import type { Shown } from '../frame/useShown'
import { assembleParts, latestAssemblyJob, planAssetOf, settledInLog } from '../parts/assemble'
import { assemblyIdentity, benchBase, compareWithLayout, layoutFromRows, orientationPending, placementsFromLayout, rowsFromLayout } from '../parts/layout'
import { useAssemblySettlement } from '../parts/useAssemblySettlement'
import { onPlanStored, updatePlan } from '../parts/planWrites'
import { exactRotation } from '@shared/mesh/partRotation'
import type { SlotPlacement } from '@shared/mesh/assembly'
import type { AssemblyScene } from '@shared/mesh/assemblyHolders'
import { alignParts, nudgeParts, scaleParts, snapToNeighbour, turnParts } from '../parts/placement'
import type { AlignMode, Axis, PartBounds } from '../parts/placement'
import { useWorkspace } from '../store'
import { comparedVersion, mainPaneVersion } from '../viewport/compare'
import { CoverCheckPanel } from './CoverCheckPanel'
import { NoModelPanel, PanelShell } from './PanelShell'
import { PlacementField } from './PlacementField'
import { placementDraftId } from './unsavedDrafts'

const AXES = ['forward', 'up', 'across'] as const
/** Views relative to the character. Assembled parts face +x, their right side is +z. */
const CHARACTER_VIEWS = [
  { id: 'face', preset: 'right' },
  { id: 'back', preset: 'left' },
  { id: 'left', preset: 'back' },
  { id: 'right', preset: 'front' },
  { id: 'top', preset: 'top' }
] as const
const TURNS = [
  { id: 'yaw', field: 'yawDegrees' },
  { id: 'pitch', field: 'pitchDegrees' },
  { id: 'roll', field: 'rollDegrees' }
] as const
const EMPTY_ROWS: PartNodeTransform[] = []
const FLASH_MS = 900
/** 5 % per step, a quarter with Shift. */
const SCALE_STEP = 1.05
const SCALE_STEP_BIG = 1.25
const TOOLS: ReadonlyArray<{ id: GizmoMode; key: string }> = [
  { id: 'none', key: '1' },
  { id: 'translate', key: '2' },
  { id: 'rotate', key: '3' },
  { id: 'scale', key: '4' }
]
const ALIGN_MODES: readonly AlignMode[] = ['center', 'min', 'max']
const SNAP_DIRECTIONS: ReadonlyArray<{ id: string; axis: Axis; direction: 1 | -1; shortcut?: string }> = [
  { id: 'up', axis: 1, direction: 1, shortcut: 'Home' },
  { id: 'down', axis: 1, direction: -1, shortcut: 'End' },
  { id: 'forward', axis: 0, direction: 1 },
  { id: 'back', axis: 0, direction: -1 },
  { id: 'left', axis: 2, direction: -1 },
  { id: 'right', axis: 2, direction: 1 }
]

/** Job of the assembly submitted last from a version, kept like the drafts. */
const submittedJobs = new Map<VersionId, JobId>()

export function AssemblyPanel({ shown }: { shown: Shown }) {
  const compareVersionId = useWorkspace((s) => s.compareVersionId)
  const version = shown.version
  if (version === null || shown.asset === null) return <NoModelPanel module="assemble" shown={shown} />
  if (!shown.asset.tags.includes(ASSEMBLED_ASSET_TAG)) return <AssemblyChooser shown={shown} version={version} />
  // in a comparison the main (right) pane shows the current version, edit that one
  const edited = mainPaneVersion(version, shown.current, comparedVersion({ compareVersionId, current: shown.current, versions: shown.versions })) ?? version
  if (!asAssembled(edited)) return <ProcessedAssembly shown={shown} version={edited} />
  return <AssemblyWorkbench key={edited.id} shown={shown} version={edited} />
}

/** Post-processing, cloud steps and rigging rename or join the parts. */
function asAssembled(version: AssetVersion): boolean {
  const { kind } = geometryRecipeOf(version.recipe)
  return version.kind === 'static' && (kind === 'import' || kind === 'texture_edit')
}

function assembledSource(version: AssetVersion, versions: readonly AssetVersion[]): AssetVersion | null {
  if (asAssembled(version)) return version
  const parent = versions.find((entry) => entry.id === version.parentId)
  return parent === undefined ? null : assembledSource(parent, versions)
}

function ProcessedAssembly({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const source = assembledSource(version, shown.versions)
  return (
    <PanelShell module="assemble" shown={shown} target={version}>
      <div className="flex flex-col gap-3 px-4 pt-4 pb-4">
        <Callout tone="info" title={t('assemble.processed.title')} compact>
          {source !== null && t('assemble.processed.body')}
        </Callout>
        {source !== null && (
          <Button size="sm" variant="primary" onClick={() => shown.open({ assetId: version.assetId, versionId: source.id === shown.current?.id ? null : source.id, module: 'assemble' })}>
            {t('assemble.processed.back')}
          </Button>
        )}
      </div>
    </PanelShell>
  )
}

function AssemblyChooser({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const candidates = useAssetPages(assetQuery({ text: ASSEMBLED_ASSET_TAG, limit: 60 }), 1)
  const assemblies = candidates.items.filter((asset) => asset.tags.includes(ASSEMBLED_ASSET_TAG))
  return (
    <PanelShell module="assemble" shown={shown} target={version}>
      <div className="flex flex-col gap-4 px-4 pt-4 pb-4">
        <Callout tone="info" title={t('assemble.chooser.title')} compact>
          {t('assemble.chooser.body')}
        </Callout>
        {assemblies.length === 0 ? (
          <p className="text-sm text-muted">
            {candidates.loading ? '' : t('assemble.chooser.none')}
          </p>
        ) : (
          <Field label={t('assemble.chooser.list')}>
            <div className="flex flex-col gap-1">
              {assemblies.map((asset) => (
                <div key={asset.id} className="flex items-center gap-2 rounded border border-line p-2">
                  <AssetThumb asset={asset} size={32} />
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm text-fg" title={asset.name}>
                      {asset.name}
                    </span>
                    <span className="text-xs text-muted tabular-nums">{f.dateTime(asset.createdAt)}</span>
                  </span>
                  <Button size="sm" variant="secondary" onClick={() => shown.open({ assetId: asset.id, versionId: null, module: 'assemble' })}>
                    {t('assemble.chooser.open')}
                  </Button>
                </div>
              ))}
            </div>
          </Field>
        )}
        <Button size="sm" variant="ghost" leadingIcon={<Puzzle aria-hidden />} onClick={() => shown.setWhere({ module: 'parts' })}>
          {t('assemble.chooser.toParts')}
        </Button>
      </div>
    </PanelShell>
  )
}

function AssemblyWorkbench({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const text = useText()
  const f = useFormat()
  const activeViewer = useActiveViewer((s) => s.viewer)
  const serial = useActiveViewer((s) => s.serial)
  const loadedVersionId = useActiveViewer((s) => s.versionId)
  const viewer = loadedVersionId === version.id ? activeViewer : null
  const planAssetId = shown.asset === null ? null : planAssetOf(shown.asset)
  const [plan, setPlan] = useState<PartsPlan | null | undefined>(undefined)
  const [base, setBase] = useState<{ asset: Asset; versions: AssetVersion[] } | null>(null)
  const [scene, setScene] = useState<AssemblyScene | null>(null)
  const [pickedBase, setPickedBase] = useState<VersionId | null>(null)
  // one draft per version, kept while the app runs
  const docKey = placementDraftId(version.id)
  const history = useHistory<PartNodeTransform[]>(docKey)
  const rows = history.present ?? EMPTY_ROWS
  const latestHistory = useRef(history)
  latestHistory.current = history
  const [initial, setInitial] = useState<PartNodeTransform[]>([])
  const latestInitial = useRef(initial)
  latestInitial.current = initial
  const [flash, setFlash] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [selection, setSelection] = useState<string[]>([])
  const [tool, setTool] = useState<GizmoMode>('translate')
  const [snapping, setSnapping] = useState(true)
  const [alignMode, setAlignMode] = useState<AlignMode>('center')
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set())
  const { t: tShell } = useTranslation('shell')
  useLeaveDirty(docKey, history.dirty, {
    title: tShell('leave.title'),
    description: tShell('leave.bodyKept', { what: tShell('leave.placement') }),
    confirmLabel: tShell('leave.confirm'),
    cancelLabel: tShell('leave.keep'),
    keeps: keepsWithinPage
  })
  const [busy, setBusy] = useState(false)
  // re-keys the number fields when rows change from outside
  const [generation, setGeneration] = useState(0)
  const latest = useRef<PartsPlan | null | undefined>(plan)
  latest.current = plan

  const labelOf = (name: string): string => {
    const part = plan?.parts.find((entry) => entry.spec.id === name)
    return part === undefined ? name : text(part.spec.label)
  }
  const latestLabel = useRef(labelOf)
  latestLabel.current = labelOf

  useEffect(() => {
    if (planAssetId === null) {
      setPlan(null)
      return
    }
    let alive = true
    void (async () => {
      try {
        // the source character may be deleted, base is null then
        const [loaded, detail] = await Promise.all([
          invoke('library:partsPlan', { assetId: planAssetId }),
          invoke('library:get', { assetId: planAssetId }).catch((thrown: unknown) => {
            if (!isErrorKind(thrown, 'not_found')) throw thrown
            return null
          })
        ])
        if (!alive) return
        setPlan(loaded)
        setBase(detail)
      } catch (thrown) {
        if (!alive) return
        setPlan(null)
        presentError(thrown)
      }
    })()
    return () => {
      alive = false
    }
  }, [planAssetId])

  useAssemblySettlement(plan)
  useEffect(() => {
    if (planAssetId === null) return
    return onPlanStored(planAssetId, (stored) => {
      latest.current = stored
      setPlan(stored)
    })
  }, [planAssetId])

  // An assembly is an asset of its own: opens the one made here, unless parts were moved since.
  const submitted = submittedJobs.get(version.id) ?? null
  const submittedJob = useJob(submitted)
  const submittedDone = submitted !== null && plan !== null && plan !== undefined && settledInLog(plan, submitted)
  useEffect(() => {
    if (!submittedDone || busy) return
    submittedJobs.delete(version.id)
    const draft = latestHistory.current
    if (submittedJob?.status !== 'succeeded' || submittedJob.assetId === null || draft.dirty) return
    if (draft.origin !== null) draft.start(draft.origin)
    shown.open({ assetId: submittedJob.assetId, versionId: null, module: 'assemble' })
  }, [submittedDone, busy])

  // The plan's last assembly, when another one is open.
  const assembledVersionId = plan?.assembledVersionId ?? null
  const [newer, setNewer] = useState<AssetId | null>(null)
  useEffect(() => {
    setNewer(null)
    if (assembledVersionId === null) return
    let alive = true
    void invoke('library:versions', { versionIds: [assembledVersionId] })
      .then(({ versions }) => {
        const found = versions.find((entry) => entry.asset.deletedAt === null)
        if (alive && found !== undefined && found.asset.id !== version.assetId) setNewer(found.asset.id)
      })
      .catch(presentError)
    return () => {
      alive = false
    }
  }, [assembledVersionId, version.assetId])

  // The first view of a version starts the draft, a reload puts the draft back onto the model.
  useEffect(() => {
    if (viewer === null || loadedVersionId !== version.id) return
    setScene(viewer.assemblyScene())
    const nodes = viewer.listPartNodes()
    const draft = latestHistory.current.present
    if (draft === null) {
      latestHistory.current.start(nodes)
      setInitial(nodes)
    } else {
      for (const row of draft) viewer.setPartTransform(row.name, row)
      const loaded = latestHistory.current.origin ?? draft
      setInitial((current) => (current.length > 0 ? current : loaded))
    }
    setGeneration((g) => g + 1)
  }, [viewer, serial, version.id, loadedVersionId])

  useEffect(() => {
    if (viewer === null) return
    viewer.setPartEditing(true)
    const offSelect = viewer.on('partSelect', (event) => {
      setSelected(event.active)
      setSelection(event.names)
    })
    const offEdit = viewer.on('partEdit', (event) => {
      if (!event.final) return
      const nodes = viewer.listPartNodes()
      const part = event.names.length > 1 ? t('assemble.step.many', { part: latestLabel.current(event.name), count: event.names.length }) : latestLabel.current(event.name)
      const label = event.mode === 'translate' ? t('assemble.step.move', { part }) : event.mode === 'rotate' ? t('assemble.step.rotate', { part }) : t('assemble.step.scale', { part })
      latestHistory.current.commit(nodes, label, { key: `${event.name}.${event.mode}` })
      setGeneration((g) => g + 1)
    })
    return () => {
      // commits a running drag
      viewer.setPartEditing(false)
      offSelect()
      offEdit()
    }
  }, [viewer, serial, t])
  // the other panels show the placement in the file, after the cleanup above has committed a running drag
  useEffect(
    () => () => {
      if (viewer === null || useActiveViewer.getState().versionId !== version.id) return
      for (const row of latestInitial.current) viewer.setPartTransform(row.name, row)
    },
    [viewer, serial, version.id]
  )
  useEffect(() => {
    viewer?.setPartGizmoMode(tool)
  }, [viewer, serial, tool])
  useEffect(() => {
    viewer?.setPartSnapping(snapping)
  }, [viewer, serial, snapping])
  const latestHidden = useRef(hidden)
  latestHidden.current = hidden
  useEffect(() => {
    setHidden(new Set())
    return () => {
      for (const name of latestHidden.current) viewer?.setPartVisible(name, true)
    }
  }, [viewer, serial])
  const toggleHidden = (name: string): void => {
    const next = new Set(hidden)
    const hide = !next.has(name)
    if (hide) next.add(name)
    else next.delete(name)
    setHidden(next)
    viewer?.setPartVisible(name, !hide)
  }

  const applyRows = (list: readonly PartNodeTransform[]): void => {
    for (const row of list) viewer?.setPartTransform(row.name, row)
  }

  const commitRows = (next: readonly PartNodeTransform[], label: string, key: string | null): void => {
    let changed = false
    next.forEach((row, index) => {
      if (row === rows[index]) return
      changed = true
      viewer?.setPartTransform(row.name, row)
    })
    if (!changed) return
    history.commit([...next], label, { key })
    setGeneration((g) => g + 1)
  }

  const update = (name: string, patch: Partial<Omit<PartNodeTransform, 'name'>>, label: string, key: string): void => {
    const next = rows.map((row) => (row.name === name ? { ...row, ...patch } : row))
    const changed = next.find((row) => row.name === name)
    if (changed !== undefined) viewer?.setPartTransform(name, changed)
    history.commit(next, label, { key })
  }

  const reset = (): void => {
    applyRows(initial)
    history.commit(initial, t('assemble.step.reset'))
    setGeneration((g) => g + 1)
  }
  const restoreLayout = (): void => {
    const layout = plan?.layout ?? null
    if (layout === null) return
    const result = rowsFromLayout(rows, layout)
    commitRows(result.rows, t('assemble.step.restoreLayout'), null)
    if (result.skipped.length > 0) toast.info(t('assemble.layout.skipped', { parts: f.list(result.skipped.map(labelOf)) }))
  }
  const restorePending = (): void => {
    const pending = plan?.pendingLayout ?? null
    if (pending === null) return
    const result = rowsFromLayout(rows, pending.layout)
    commitRows(result.rows, t('assemble.step.restorePending'), null)
    if (result.skipped.length > 0) toast.info(t('assemble.layout.skipped', { parts: f.list(result.skipped.map(labelOf)) }))
  }
  const confirmOrientation = (name: string): void => {
    const current = plan ?? null
    const row = rows.find((entry) => entry.name === name)
    const version = row?.sourceVersionId ?? null
    if (current === null || version === null) return
    void updatePlan(current.assetId, current.id, (latestPlan) => ({
      ...latestPlan,
      parts: latestPlan.parts.map((part) => (part.spec.id === name && part.model.versionId === version ? { ...part, orientation: { versionId: version as VersionId } } : part))
    })).catch(presentError)
  }
  const resetPart = (name: string): void => {
    const auto = initial.find((row) => row.name === name)
    if (auto === undefined) return
    update(name, { position: auto.position, scale: auto.scale, yawDegrees: auto.yawDegrees, pitchDegrees: auto.pitchDegrees, rollDegrees: auto.rollDegrees }, t('assemble.step.resetPart', { part: labelOf(name) }), `${name}.reset`)
    setGeneration((g) => g + 1)
  }

  const targets = selection.length > 0 ? selection : selected === null ? [] : [selected]
  const reference = selected ?? targets[targets.length - 1] ?? null
  const acting = { enabled: reference !== null }
  const targetLabel = (): string => (reference === null ? '' : targets.length > 1 ? t('assemble.step.many', { part: labelOf(reference), count: targets.length }) : labelOf(reference))
  const boundsNow = (): PartBounds[] => (viewer?.listPartBounds() ?? []).filter((entry) => entry.visible && !hidden.has(entry.name)).map(({ name, min, max }) => ({ name, min, max }))

  const turn = (deltaDeg: number): void => {
    if (reference === null) return
    commitRows(turnParts(rows, targets, reference, deltaDeg), t('assemble.step.rotate', { part: targetLabel() }), `${reference}.turn`)
  }
  const scaleBy = (factor: number): void => {
    if (reference === null) return
    commitRows(scaleParts(rows, targets, reference, factor), t('assemble.step.scale', { part: targetLabel() }), `${reference}.scaleStep`)
  }
  const align = (axis: Axis): void => {
    if (reference === null || targets.length < 2) return
    commitRows(alignParts(rows, boundsNow(), targets, reference, axis, alignMode), t('assemble.step.align', { part: targetLabel() }), null)
  }
  const snap = (axis: Axis, direction: 1 | -1): void => {
    if (reference === null) return
    const next = snapToNeighbour(rows, boundsNow(), targets, axis, direction)
    if (next === null) {
      toast.info(t('assemble.quick.nothingThere'))
      return
    }
    commitRows(next, t('assemble.step.snap', { part: targetLabel() }), null)
  }
  /** Axis 0 = 前后, 1 = 上下, 2 = 左右. */
  const nudge = (axis: Axis, cm: number): void => {
    if (reference === null) return
    commitRows(nudgeParts(rows, targets, axis, cm / 100), t('assemble.step.nudge', { part: targetLabel() }), `${reference}.nudge`)
  }
  const selectAll = (): void => {
    const names = rows.map((row) => row.name).filter((name) => !hidden.has(name))
    if (names.length > 0) viewer?.selectParts(names, selected !== null && names.includes(selected) ? selected : names[names.length - 1])
  }

  const refreshFromHistory = (part: string | null): void => {
    const now = useHistories.getState().docs[docKey] as HistoryState<PartNodeTransform[]> | undefined
    if (now !== undefined) applyRows(now.present)
    setGeneration((g) => g + 1)
    setFlash(part)
  }
  const undoNow = (): void => {
    const step = history.undo()
    if (step !== null) refreshFromHistory(step.key?.split('.')[0] ?? null)
  }
  const redoNow = (): void => {
    const step = history.redo()
    if (step !== null) refreshFromHistory(step.key?.split('.')[0] ?? null)
  }
  const jumpNow = (position: number): void => {
    history.jumpTo(position)
    refreshFromHistory(null)
  }
  useEffect(() => {
    if (flash === null) return
    const timer = setTimeout(() => setFlash(null), FLASH_MS)
    return () => clearTimeout(timer)
  }, [flash])

  const select = (name: string | null): void => viewer?.selectPart(name)
  const focus = (): void => {
    viewer?.focusSelectedPart()
  }
  // before the viewport's own 1–4, W and F
  const own = { first: true }
  useHotkey('ctrl+z', undoNow, { enabled: history.canUndo, inInputs: false })
  useHotkey(['ctrl+y', 'ctrl+shift+z'], redoNow, { enabled: history.canRedo, inInputs: false })
  useHotkey('1', () => setTool('none'), own)
  useHotkey(['2', 'w'], () => setTool('translate'), own)
  useHotkey('3', () => setTool('rotate'), own)
  useHotkey(['4', 'r'], () => setTool('scale'), own)
  useHotkey('q', () => turn(-90), acting)
  useHotkey('e', () => turn(90), acting)
  useHotkey('shift+q', () => turn(-15), acting)
  useHotkey('shift+e', () => turn(15), acting)
  useHotkey('home', () => snap(1, 1), acting)
  useHotkey('end', () => snap(1, -1), acting)
  useHotkey('ctrl+a', selectAll, { enabled: rows.length > 0, inInputs: false })
  useHotkey('f', focus, { ...acting, first: true })
  // Escape clears the selection before it navigates back
  useHotkey('escape', () => select(null), acting)
  useHotkey('arrowup', () => nudge(0, 1), acting)
  useHotkey('arrowdown', () => nudge(0, -1), acting)
  useHotkey('arrowright', () => nudge(2, 1), acting)
  useHotkey('arrowleft', () => nudge(2, -1), acting)
  useHotkey('pageup', () => nudge(1, 1), acting)
  useHotkey('pagedown', () => nudge(1, -1), acting)
  useHotkey('shift+arrowup', () => nudge(0, 5), acting)
  useHotkey('shift+arrowdown', () => nudge(0, -5), acting)
  useHotkey('shift+arrowright', () => nudge(2, 5), acting)
  useHotkey('shift+arrowleft', () => nudge(2, -5), acting)
  useHotkey('shift+pageup', () => nudge(1, 5), acting)
  useHotkey('shift+pagedown', () => nudge(1, -5), acting)
  // the hotkey hook cannot spell "+", which needs Shift on most layouts
  const latestScaleBy = useRef(scaleBy)
  latestScaleBy.current = scaleBy
  useEffect(() => {
    if (reference === null) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
      const grow = event.key === '=' || event.key === '+'
      const shrink = event.key === '-' || event.key === '_'
      if (!grow && !shrink) return
      event.preventDefault()
      const step = event.shiftKey ? SCALE_STEP_BIG : SCALE_STEP
      latestScaleBy.current(grow ? step : 1 / step)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [reference])

  // only a product with exactly the plan's parts and versions can confirm a layout
  const identity = plan === null || plan === undefined ? null : assemblyIdentity(rows, plan)
  const mismatched = identity?.mismatched ?? []
  const unknownParts = identity?.unknown ?? []
  const missingParts = identity?.missing ?? []
  const extraParts = identity?.extra ?? []
  const pendingFacing = plan === null || plan === undefined ? [] : orientationPending(rows, plan)
  const pendingImport = plan !== null && plan !== undefined && plan.pendingLayout?.status === 'importing'
  const waiting = submittedJob !== undefined && !isJobSettled(submittedJob.status)
  const unassembled = plan !== null && plan !== undefined && history.present !== null && initial.length > 0 && !waiting && rows !== initial
  /** confirm: matches the plan, rebuild: no version list, loadNew: any other set */
  const applyMode: 'confirm' | 'rebuild' | 'loadNew' =
    identity?.complete === true ? 'confirm' : mismatched.length === 0 && missingParts.length === 0 && extraParts.length === 0 && unknownParts.length > 0 ? 'rebuild' : 'loadNew'
  const basePick = scene === null || base === null ? null : benchBase(scene, base.versions)
  const baseWaiting = basePick?.status === 'gone' && pickedBase === null

  /** `confirm` stores the layout once the import is done, the other modes only make a new product. */
  const submit = async (mode: 'confirm' | 'rebuild' | 'loadNew'): Promise<void> => {
    if (busy || plan === null || plan === undefined || base === null || basePick === null) return
    if (basePick.status === 'none') {
      toast.error(t('parts.manual.noBase'))
      return
    }
    const baseVersionId = basePick.status === 'gone' ? pickedBase! : basePick.versionId
    const baseSha256 = basePick.status === 'product' ? basePick.sha256 : null
    setBusy(true)
    try {
      const bounds = (viewer?.listPartBounds() ?? []).map(({ name, min, max }) => ({ name, min, max }))
      const swapped = new Set(mode === 'loadNew' ? mismatched : [])
      const manual: Record<string, ManualPlacement> = {}
      const slots: Record<string, SlotPlacement> = {}
      for (const row of rows) {
        const box = bounds.find((entry) => entry.name === row.name)
        if (swapped.has(row.name) && box !== undefined) slots[row.name] = { min: [...box.min], max: [...box.max], yaw: row.yawDegrees, pitch: row.pitchDegrees, roll: row.rollDegrees }
        else manual[row.name] = { scale: row.scale, translation: row.position, yaw: row.yawDegrees, pitch: row.pitchDegrees, roll: row.rollDegrees, rotation: exactRotation(row) }
      }
      if (mode !== 'confirm' && missingParts.length > 0) {
        const fromLayout = placementsFromLayout(plan)
        for (const id of missingParts) {
          if (fromLayout.manual[id] !== undefined) manual[id] = fromLayout.manual[id]!
          else if (fromLayout.slots[id] !== undefined) slots[id] = fromLayout.slots[id]!
        }
      }
      const confirm = mode === 'confirm' ? layoutFromRows({ rows, bounds, plan, baseVersionId, baseSha256, now: new Date().toISOString() }) : undefined
      const expect = confirm === undefined ? undefined : Object.fromEntries(Object.entries(confirm.parts).map(([id, record]) => [id, record.sha256 ?? null]))
      const stored = await assembleParts({
        plan,
        baseVersionId,
        characterName: base.asset.name,
        assetType: plan.assetType,
        manual,
        slots,
        expectBase: baseSha256,
        ...(confirm !== undefined ? { confirm, expect } : {})
      })
      toast.success(t(mode === 'confirm' ? 'parts.manual.applied' : 'assemble.identity.rebuilt'))
      submittedJobs.set(version.id, latestAssemblyJob(stored) as JobId)
      history.markWritten(rows)
    } catch (thrown) {
      presentError(thrown)
    } finally {
      setBusy(false)
    }
  }
  const apply = (): Promise<void> => submit(applyMode)
  const comparison = plan === null || plan === undefined || (plan.layout ?? null) === null ? null : compareWithLayout(rows, plan.layout!)
  const layoutState = comparison === null ? 'none' : comparison.unrecorded.length > 0 || comparison.absent.length > 0 ? 'set' : comparison.replaced.length > 0 ? 'replaced' : comparison.same ? 'same' : 'changed'
  const setChanges =
    comparison === null
      ? ''
      : f.clauses(
          [
            comparison.unrecorded.length > 0 ? t('assemble.layout.unrecorded', { parts: f.list(comparison.unrecorded.map(labelOf)) }) : null,
            comparison.absent.length > 0 ? t('assemble.layout.absent', { parts: f.list(comparison.absent.map(labelOf)) }) : null
          ].filter((entry): entry is string => entry !== null)
        )
  const pendingError = (error: string | null): string => {
    // plans of older versions
    if (error?.startsWith('readback:')) return t('assemble.pending.readback')
    if (error === 'job:lost') return t('assemble.pending.lost')
    if (error === 'cancelled') return t('assemble.pending.cancelled')
    if (error === 'import:noVersion') return t('assemble.pending.noVersion')
    return t('assemble.pending.failed', { error: (error ?? '').replace(/[。.]$/, '') })
  }

  const current = selected === null ? null : (rows.find((row) => row.name === selected) ?? null)
  const headPart = plan?.parts.find((part) => part.spec.role === 'head' && rows.some((row) => row.name === part.spec.id)) ?? null
  const hairPart = plan?.parts.find((part) => part.spec.role === 'hair' && rows.some((row) => row.name === part.spec.id)) ?? null
  const toolIcon = (id: GizmoMode) =>
    id === 'none' ? <MousePointer2 aria-hidden /> : id === 'translate' ? <Move aria-hidden /> : id === 'rotate' ? <RotateCw aria-hidden /> : <Scaling aria-hidden />

  return (
    <PanelShell module="assemble" shown={shown} target={version}>
      <div className="flex flex-col gap-4 px-4 pt-4 pb-4">
        <Callout tone="info" compact>
          {t('assemble.intro')}
        </Callout>
        {viewer === null && <span className="text-xs text-muted">{t('parts.manual.noViewer')}</span>}
        {plan === null && (
          <Callout tone="warning" compact>
            {t('parts.manual.noPlan')}
          </Callout>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Toolbar aria-label={t('assemble.tool.label')}>
            <ToolbarGroup value={tool} onValueChange={(value) => setTool(value as GizmoMode)} aria-label={t('assemble.tool.label')}>
              {TOOLS.map(({ id, key }) => (
                <ToolbarToggle key={id} value={id} label={t(`assemble.tool.${id}`)} shortcut={key}>
                  {toolIcon(id)}
                </ToolbarToggle>
              ))}
            </ToolbarGroup>
            <ToolbarSeparator />
            <ToolbarButton label={t('assemble.tool.focus')} shortcut="F" disabled={reference === null} onClick={focus}>
              <Crosshair aria-hidden />
            </ToolbarButton>
            <ToolbarToggle label={t('assemble.tool.snapping')} pressed={snapping} onPressedChange={setSnapping}>
              <Magnet aria-hidden />
            </ToolbarToggle>
          </Toolbar>
          <HistoryBar handle={history} onUndo={undoNow} onRedo={redoNow} onJump={jumpNow} />
        </div>
        <p className="text-xs text-subtle">
          {t('assemble.tool.select')}
          <br />
          {t('assemble.tool.snap')}
          <br />
          {t('assemble.tool.nudge')}
        </p>

        <Field label={t('assemble.quick.title')}>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="secondary" leadingIcon={<RotateCcw aria-hidden />} disabled={reference === null} title="Q" onClick={() => turn(-90)}>
              {t('assemble.quick.turnLeft')}
            </Button>
            <Button size="sm" variant="secondary" leadingIcon={<RotateCw aria-hidden />} disabled={reference === null} title="E" onClick={() => turn(90)}>
              {t('assemble.quick.turnRight')}
            </Button>
            <Button size="sm" variant="secondary" leadingIcon={<Minus aria-hidden />} disabled={reference === null} title="−" onClick={() => scaleBy(1 / SCALE_STEP)}>
              {t('assemble.quick.shrink')}
            </Button>
            <Button size="sm" variant="secondary" leadingIcon={<Plus aria-hidden />} disabled={reference === null} title="+" onClick={() => scaleBy(SCALE_STEP)}>
              {t('assemble.quick.grow')}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" variant="secondary" trailingIcon={<ChevronDown aria-hidden />} disabled={reference === null}>
                  {t('assemble.quick.snapMenu')}
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                {SNAP_DIRECTIONS.map((entry) => (
                  <DropdownMenuItem key={entry.id} shortcut={entry.shortcut} onSelect={() => snap(entry.axis, entry.direction)}>
                    {t(`assemble.quick.snap.${entry.id}`)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </Field>

        {targets.length >= 2 && reference !== null && (
          <Field label={t('assemble.align.title', { part: labelOf(reference) })}>
            <div className="flex flex-wrap items-center gap-1.5">
              <SegmentedControl
                size="sm"
                value={alignMode}
                onValueChange={(value) => setAlignMode(value as AlignMode)}
                options={ALIGN_MODES.map((mode) => ({ value: mode, label: t(`assemble.align.mode.${mode}`) }))}
                aria-label={t('assemble.align.modeLabel')}
              />
              {AXES.map((axis, k) => (
                <Button key={axis} size="sm" variant="secondary" onClick={() => align(k as Axis)}>
                  {t(`assemble.align.axis.${axis}`)}
                </Button>
              ))}
            </div>
          </Field>
        )}

        <Field label={t('assemble.views.title')} hint={t('assemble.views.hint')}>
          <div className="flex flex-wrap gap-1">
            {CHARACTER_VIEWS.map((entry) => (
              <Button key={entry.id} size="sm" variant="ghost" onClick={() => viewer?.setView(entry.preset)}>
                {t(`assemble.views.${entry.id}`)}
              </Button>
            ))}
          </div>
        </Field>

        <Field label={t('assemble.hierarchy')}>
          <div className="flex flex-col gap-1">
            {rows.map((row) => {
              const isSelected = selection.includes(row.name)
              const isActive = row.name === selected
              const isHidden = hidden.has(row.name)
              return (
                <div
                  key={row.name}
                  className={cn(
                    'flex items-center gap-1 rounded border px-1 py-0.5 transition-colors duration-150',
                    isActive ? 'border-accent bg-accent/12' : isSelected ? 'border-accent/60 bg-accent/6' : 'border-line hover:border-line-strong hover:bg-hover',
                    flash === row.name && 'border-accent bg-accent/20'
                  )}
                >
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    className={cn(
                      'flex min-w-0 flex-1 cursor-default items-center gap-2 rounded px-1 py-0.5 text-left text-sm outline-none',
                      'focus-visible:shadow-[0_0_0_2px_var(--color-surface),0_0_0_4px_var(--color-accent)]',
                      isSelected ? 'text-fg' : isHidden ? 'text-subtle' : 'text-muted hover:text-fg'
                    )}
                    onClick={(event) => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey) viewer?.togglePart(row.name)
                      else select(row.name)
                    }}
                    onDoubleClick={() => {
                      select(row.name)
                      // frame after the selection has reached the viewer
                      setTimeout(focus, 0)
                    }}
                  >
                    <Boxes aria-hidden className="size-3.5 shrink-0 text-subtle" />
                    <span className={cn('min-w-0 flex-1 truncate', isHidden && 'line-through')} title={labelOf(row.name)}>
                      {labelOf(row.name)}
                    </span>
                    <span className="shrink-0 text-xs text-subtle tabular-nums">
                      {Math.round(row.scale * 100) / 100}× · {Math.round(row.yawDegrees)}°
                      {Math.round(row.pitchDegrees) !== 0 || Math.round(row.rollDegrees) !== 0 ? ` · ${Math.round(row.pitchDegrees)}° · ${Math.round(row.rollDegrees)}°` : ''}
                    </span>
                  </button>
                  {mismatched.includes(row.name) && (
                    <span className="shrink-0 rounded bg-danger/15 px-1 text-[10px] text-danger" title={t('assemble.identity.rowHint')}>
                      {t('assemble.identity.chip')}
                    </span>
                  )}
                  {pendingFacing.includes(row.name) && (
                    <span className="shrink-0 rounded bg-warning/15 px-1 text-[10px] text-warning" title={t('assemble.orientation.rowHint')}>
                      {t('assemble.orientation.chip')}
                    </span>
                  )}
                  <IconButton size="xs" label={t(isHidden ? 'assemble.row.show' : 'assemble.row.hide')} active={isHidden} onClick={() => toggleHidden(row.name)}>
                    {isHidden ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
                  </IconButton>
                  <IconButton size="xs" label={t('assemble.row.resetPart')} onClick={() => resetPart(row.name)}>
                    <RotateCcw aria-hidden />
                  </IconButton>
                </div>
              )
            })}
          </div>
        </Field>

        <Field label={current === null ? t('assemble.inspector') : t('assemble.inspectorOf', { part: labelOf(current.name) })}>
          {current === null ? (
            <p className="text-xs text-muted">
              {t('assemble.none')}
            </p>
          ) : (
            <div className="flex flex-col gap-1.5">
              {targets.length > 1 && (
                <p className="text-xs text-muted">
                  {t('assemble.selection.count', { count: targets.length, part: labelOf(current.name) })}
                </p>
              )}
              <div className="grid grid-cols-4 gap-1 text-xs text-muted">
                {AXES.map((axis, k) => (
                  <PlacementField
                    key={`${generation}-${current.name}-${axis}`}
                    label={t(`parts.manual.${axis}`)}
                    step="0.5"
                    value={Math.round((current.position[k] ?? 0) * 1000) / 10}
                    onValue={(value) => {
                      const position: [number, number, number] = [current.position[0], current.position[1], current.position[2]]
                      position[k] = value / 100
                      update(current.name, { position }, t('assemble.step.move', { part: labelOf(current.name) }), `${current.name}.${axis}`)
                    }}
                  />
                ))}
                <PlacementField
                  key={`${generation}-${current.name}-scale`}
                  label={t('parts.manual.scale')}
                  step="0.01"
                  min="0.01"
                  value={Math.round(current.scale * 1000) / 1000}
                  onValue={(value) => {
                    if (value > 0) update(current.name, { scale: value }, t('assemble.step.scale', { part: labelOf(current.name) }), `${current.name}.scale`)
                  }}
                />
              </div>
              {pendingFacing.includes(current.name) && (
                <Callout tone="warning" compact>
                  <div className="flex flex-col gap-1.5">
                    <span>{t('assemble.orientation.body')}</span>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="secondary" leadingIcon={<RotateCw aria-hidden />} onClick={() => commitRows(turnParts(rows, [current.name], current.name, 180), t('assemble.step.rotate', { part: labelOf(current.name) }), `${current.name}.turn`)}>
                        {t('assemble.orientation.turn')}
                      </Button>
                      <Button size="sm" variant="secondary" disabled={(current.sourceVersionId ?? null) === null || !(identity?.matching.includes(current.name) ?? false)} onClick={() => confirmOrientation(current.name)}>
                        {t('assemble.orientation.confirm')}
                      </Button>
                    </div>
                  </div>
                </Callout>
              )}
              <div className="grid grid-cols-3 gap-1 text-xs text-muted">
                {TURNS.map((turn) => (
                  <PlacementField
                    key={`${generation}-${current.name}-${turn.id}`}
                    label={t(`parts.manual.${turn.id}`)}
                    step="5"
                    value={Math.round(current[turn.field] * 10) / 10}
                    onValue={(value) => update(current.name, { [turn.field]: value } as Partial<Omit<PartNodeTransform, 'name'>>, t('assemble.step.rotate', { part: labelOf(current.name) }), `${current.name}.${turn.id}`)}
                  />
                ))}
              </div>
            </div>
          )}
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" leadingIcon={<RotateCcw aria-hidden />} disabled={rows.length === 0} onClick={reset}>
            {t('parts.manual.reset')}
          </Button>
          <Button size="sm" leadingIcon={<History aria-hidden />} disabled={rows.length === 0 || (plan?.layout ?? null) === null} onClick={restoreLayout}>
            {t('assemble.layout.restore')}
          </Button>
          <Button
            size="sm"
            variant="primary"
            leadingIcon={<Boxes aria-hidden />}
            disabled={busy || rows.length === 0 || plan === null || plan === undefined || base === null || scene === null || baseWaiting || (applyMode !== 'confirm' && pendingImport)}
            loading={busy}
            onClick={() => void apply()}
          >
            {t(applyMode === 'loadNew' ? 'assemble.identity.loadNew' : applyMode === 'rebuild' ? 'assemble.identity.rebuild' : 'parts.manual.apply')}
          </Button>
        </div>
        {basePick?.status === 'gone' && (
          <Callout tone="warning" compact>
            {pickedBase === null || basePick.newest === null ? t('assemble.base.gone') : t('assemble.base.picked', { index: basePick.newest.index })}
            {pickedBase === null && basePick.newest !== null && (
              <div className="mt-2">
                <Button size="sm" variant="secondary" onClick={() => setPickedBase(basePick.newest!.id)}>
                  {t('assemble.base.use', { index: basePick.newest.index })}
                </Button>
              </div>
            )}
          </Callout>
        )}
        {mismatched.length > 0 && (
          <Callout tone="warning" compact>
            {t('assemble.identity.mismatched', { parts: f.list(mismatched.map(labelOf)) })}
          </Callout>
        )}
        {missingParts.length > 0 && (
          <Callout tone="warning" compact>
            {t('assemble.identity.missing', { parts: f.list(missingParts.map(labelOf)) })}
          </Callout>
        )}
        {extraParts.length > 0 && (
          <Callout tone="warning" compact>
            {t('assemble.identity.extra', { parts: f.list(extraParts.map(labelOf)) })}
          </Callout>
        )}
        {applyMode === 'rebuild' && (
          <Callout tone="info" compact>
            {t('assemble.identity.unknown')}
          </Callout>
        )}
        {applyMode !== 'confirm' && pendingImport && (
          <p className="text-xs text-warning">
            {t('assemble.pending.busy')}
          </p>
        )}
        {mismatched.length === 0 && pendingFacing.length > 0 && (
          <p className="text-xs text-warning">
            {t('assemble.orientation.beforeConfirm', { parts: f.list(pendingFacing.map(labelOf)) })}
          </p>
        )}
        {plan !== null && plan !== undefined && (plan.pendingLayout ?? null) !== null && (
          <Callout tone={plan.pendingLayout!.status === 'failed' ? 'warning' : 'info'} compact>
            <div className="flex flex-col gap-1.5">
              <span>
                {plan.pendingLayout!.status === 'failed'
                  ? pendingError(plan.pendingLayout!.error)
                  : t(plan.pendingLayout!.kind === 'replay' ? 'assemble.pending.replaying' : 'assemble.pending.importing')}
              </span>
              {plan.pendingLayout!.status === 'failed' && (
                <div>
                  <Button size="sm" variant="secondary" leadingIcon={<History aria-hidden />} onClick={restorePending}>
                    {t('assemble.pending.restore')}
                  </Button>
                </div>
              )}
            </div>
          </Callout>
        )}
        {plan !== null && plan !== undefined && (plan.layout ?? null) === null && (
          <Callout tone="info" compact>
            {t('assemble.layout.startingPoint')}
          </Callout>
        )}
        {plan !== null && plan !== undefined && (plan.layout ?? null) !== null && (
          <p className="text-xs text-muted">
            {layoutState === 'set'
              ? t('assemble.layout.set', { at: f.dateTime(plan.layout!.confirmedAt as IsoDateTime), changes: setChanges })
              : layoutState === 'replaced'
                ? t('assemble.layout.replaced', { at: f.dateTime(plan.layout!.confirmedAt as IsoDateTime), parts: f.list(comparison!.replaced.map(labelOf)) })
                : t(layoutState === 'same' ? 'assemble.layout.same' : 'assemble.layout.changed', { at: f.dateTime(plan.layout!.confirmedAt as IsoDateTime) })}
          </p>
        )}

        {newer !== null && !waiting && (
          <Callout tone="info" compact>
            {t('assemble.newer.body')}
            <div className="mt-2">
              <Button size="sm" variant="secondary" onClick={() => shown.open({ assetId: newer, versionId: null, module: 'assemble' })}>
                {t('assemble.newer.open')}
              </Button>
            </div>
          </Callout>
        )}

        {plan !== null && plan !== undefined && headPart !== null && hairPart !== null && (
          <CoverCheckPanel viewer={viewer} plan={plan} onPlan={setPlan} rows={rows} head={headPart.spec.id} hair={hairPart.spec.id} headVersionId={headPart.model.versionId} />
        )}

        <Field label={t('assemble.next.title')} hint={unassembled ? <span className="text-warning">{t('assemble.next.unassembled')}</span> : t('assemble.next.hint')}>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" leadingIcon={<SlidersHorizontal aria-hidden />} disabled={waiting} onClick={() => shown.setWhere({ module: 'postprocess' })}>
              {t('assemble.next.postprocess')}
            </Button>
            <Button size="sm" variant="secondary" leadingIcon={<Send aria-hidden />} disabled={waiting} onClick={() => openSendToUnity([version.id])}>
              {t('assemble.next.send')}
            </Button>
            <Button size="sm" variant="secondary" leadingIcon={<Gamepad2 aria-hidden />} disabled={waiting} onClick={() => shown.setWhere({ module: 'playground' })}>
              {t('assemble.next.playground')}
            </Button>
            {planAssetId !== null && (
              <Button size="sm" variant="ghost" leadingIcon={<Puzzle aria-hidden />} onClick={() => shown.open({ assetId: planAssetId, versionId: null, module: 'parts' })}>
                {t('assemble.next.parts')}
              </Button>
            )}
          </div>
        </Field>
        <p className="text-xs text-subtle">{t('parts.manual.note')}</p>
      </div>
    </PanelShell>
  )
}
