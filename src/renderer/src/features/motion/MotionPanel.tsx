// 动作设计台: motion templates on the current skeleton, previewed live, saved as recipes, baked into a GLB version.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { Bone, FileUp, Gamepad2, Paperclip, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import * as THREE from 'three'
import { detailsOf } from '@shared/common'
import type { AppError, VersionId } from '@shared/common'
import type { AssetDetail, AssetVersion } from '@shared/domain/asset'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import { STANDARD_BASE_MOTIONS } from '@shared/domain/job'
import { vDot, vScale } from '@shared/motion/math'
import { IMPORTED_MAX, INVALID_MOTION_REVISION, RECIPES_MAX, cleanClipName, emptyMotions, freeClipName, mappingOverrides, newRecipeId, recipeRevision, recipeStance, sameClipName, suggestedClipName, upgradesLegacyStance, upgradesRevision } from '@shared/motion/recipe'
import type { ImportedClip, ImportedTrack, MotionMapping, MotionRecipe, MotionsFile } from '@shared/motion/recipe'
import { JOINT_ROLES, mapSkeleton } from '@shared/motion/rigGraph'
import type { JointRole, JointSide, RigGraph } from '@shared/motion/rigGraph'
import { FEASIBLE_WALK_REVISION, MOTION_REVISION, MOTION_STANCES, MOTION_TEMPLATES, MOTION_TEMPLATE_IDS, PARAM_RANGES, PART_TARGETS, PLANTED_RUN_REVISION, defaultStance, isKnownRevision, normaliseParams, partJoints, legCapability, newerFormulaFor, partTargetMissing, sampleClip, wavePalm, walkFeasibility, walkStrideLimit, walkStrideRange } from '@shared/motion/templates'
import type { MotionParamKey, MotionParams, MotionStance, MotionTemplateId } from '@shared/motion/templates'
import { ConfirmDialog, ErrorCallout, HistoryBar } from '@/features/common'
import { announceJobCreated } from '@/features/queue'
import { useAsyncCallback, useHotkey, useInvoke } from '@/hooks'
import { errorMessage, useFormat, useLocale, useTranslation } from '@/i18n'
import { invoke } from '@/ipc/client'
import { resolveAssetUrl } from '@/lib/asset-url'
import { useHistory } from '@/lib/history'
import { settingsPath } from '@/lib/paths'
import { presentError } from '@/lib/present-error'
import { asAppError, userFailure } from '@/lib/errors'
import { registerReset } from '@/stores/registry'
import { useAdvanced } from '@/stores/settings'
import { useActiveViewer } from '@/stores/viewer'
import { captureRestSkeleton, describeViewerError, disposeObjectTree, loadModel, sampleSourceClips } from '@/viewer'
import { explicitLoop as explicitLoopOf } from '@/viewer/motionClips'
import { bringClip } from './importCore'
import { exportAnimatedVersion, infeasibleText, unplayableText } from './exportAnimated'
import type { ModelFormat } from '@/viewer'
import { Button, Callout, Field, Input, RadioCards, SegmentedControl, Select, Skeleton, Slider, Switch, cn, toast } from '@/ui'
import type { RadioCardOption, SegmentedOption, SelectOption } from '@/ui'
import type { Shown } from '../workspace/frame/useShown'
import { NoModelPanel, PanelShell } from '../workspace/panels/PanelShell'
import { RemoveMotionFile } from '../workspace/panels/RemoveMotionFile'
import { useWorkspace } from '../workspace/store'
import { usePlayground } from '../playground/store'
import { keepsWithinPage, useLeaveDirty } from '../shell/leaveGuard'
import { applyRefresh, importedSourceOf, loopFixes, planRefresh, settleRefreshItem } from './refreshPlan'
import { fileLabel, importLoop, importedClipName, mergeChosen, mergeImported, withoutCopies } from './importNames'
import { pickMotionFiles } from './pickMotionFiles'
import type { CapacityChoice } from './importNames'
import { ImportCapacityDialog } from './ImportCapacityDialog'
import type { CapacityAsk } from './ImportCapacityDialog'
import type { AttachedClipRef, LoopFix, RefreshPlanItem } from './refreshPlan'

type ParamsByTemplate = Record<MotionTemplateId, MotionParams>
const SIDES: readonly JointSide[] = ['L', 'R', 'C']

interface ImportReport {
  count: number
  paired: number
  missing: string[]
  /** Trunk joints whose reference direction fell back (no single trunk to follow). */
  fallbacks: string[]
}

interface RefreshResult {
  sha256: string | null
  before: MotionsFile
  plan: RefreshPlanItem[]
  tracks: Map<string, ImportedTrack[]>
  loops: LoopFix[]
  origins: Map<string, NonNullable<ImportedClip['origin']>>
}

function defaultParams(): ParamsByTemplate {
  return Object.fromEntries(MOTION_TEMPLATE_IDS.map((id) => [id, { ...MOTION_TEMPLATES[id].defaults }])) as ParamsByTemplate
}

/** The controls as last set, by version. */
interface Design {
  template: MotionTemplateId
  params: ParamsByTemplate
  name: { value: string; auto: boolean }
  stanceChoice: MotionStance | null
  revisionChoice: number | null
  loadedRevision: number | null
  loadedStride: number | null
}
const designs = new Map<VersionId, Design>()
registerReset(() => designs.clear())

interface Draft {
  file: MotionsFile
  /** Hash of the file this draft was read from or last wrote, null = no file. Every write sends it. */
  sha256: string | null
  /** The folder holds another copy than the one the library recorded. */
  differs?: boolean
}

function motionsTokenOf(detail: AssetDetail, versionId: VersionId): string | null {
  const stored = detail.versions.find((entry) => entry.id === versionId)
  return stored?.files.find((entry) => entry.role === 'motion' && entry.path.endsWith('/motions.json'))?.sha256 ?? null
}

/** `setMotions` answers `motions_changed` when the file changed since it was read. */
function isStaleMotions(error: unknown): boolean {
  return detailsOf(asAppError(error))['reason'] === 'motions_changed'
}

/** The version's motions file is gone or cannot be parsed. */
function isUnreadableMotions(error: AppError): boolean {
  const reason = detailsOf(error)['reason']
  return reason === 'motions_missing' || reason === 'motions_damaged'
}

function MappingList({ graph, onJoint }: { graph: RigGraph; onJoint: (name: string, role: JointRole, side: JointSide) => void }) {
  const { t } = useTranslation('workspace')
  const roles: SelectOption<JointRole>[] = JOINT_ROLES.map((role) => ({ value: role, label: t(`motion.mapping.role.${role}`) }))
  const sides: SelectOption<JointSide>[] = SIDES.map((side) => ({ value: side, label: t(`motion.mapping.side.${side}`) }))
  const listed = graph.joints.filter((j) => !j.helper || j.by === 'override').sort((a, b) => Number(a.role === 'other') - Number(b.role === 'other'))
  const helpers = graph.joints.length - listed.length
  return (
    <details className="group">
      <summary className="cursor-default list-none text-sm text-subtle hover:text-fg">{t('motion.mapping.show', { count: listed.length })}</summary>
      <div className="mt-2 flex flex-col gap-1.5">
        {listed.map((joint) => (
          <div key={joint.name} className="grid grid-cols-[minmax(0,1fr)_7.5rem_5rem] items-center gap-2">
            <span className="truncate text-xs text-fg" title={joint.name}>
              {joint.name}
            </span>
            <Select size="sm" options={roles} value={joint.role} onValueChange={(role) => onJoint(joint.name, role, joint.side)} />
            <Select size="sm" options={sides} value={joint.side} onValueChange={(side) => onJoint(joint.name, joint.role, side)} />
          </div>
        ))}
        {helpers > 0 && <p className="text-xs text-muted">{t('motion.mapping.helpers', { count: helpers })}</p>}
      </div>
    </details>
  )
}

/** `shoulder.L` as 左肩 */
function partName(part: string, t: (key: string, values?: Record<string, unknown>) => string): string {
  const [role, side] = part.split('.')
  const name = t(`motion.mapping.role.${role}`)
  return side === undefined ? name : t('motion.mapping.sided', { side: t(`motion.mapping.side.${side}`), role: name.toLowerCase() })
}

function summaryOf(graph: RigGraph, t: (key: string, values?: Record<string, unknown>) => string): { tone: 'success' | 'warning' | 'info'; text: string } {
  const values = { mapped: graph.mapped, total: graph.joints.length }
  if (graph.mapped === 0) return { tone: 'warning', text: t('motion.mapping.summary.none') }
  if (graph.humanoid) return { tone: 'success', text: t('motion.mapping.summary.humanoid', values) }
  if (graph.legs >= 4) return { tone: 'success', text: t('motion.mapping.summary.quadruped', values) }
  if (graph.legs > 0) return { tone: 'info', text: t('motion.mapping.summary.legged', values) }
  return { tone: 'info', text: t('motion.mapping.summary.legless', values) }
}

export function MotionPanel({ shown }: { shown: Shown }) {
  const version = shown.version
  if (shown.asset === null || version === null) return <NoModelPanel module="motion" shown={shown} />
  return <MotionStudio key={version.id} shown={shown} version={version} />
}

function MotionStudio({ shown, version }: { shown: Shown; version: AssetVersion }) {
  const { t } = useTranslation('workspace')
  const f = useFormat()
  const locale = useLocale()
  const advanced = useAdvanced()
  const restEntry = useWorkspace((state) => state.restSkeleton)
  const rest = restEntry !== null && restEntry.versionId === version.id ? restEntry.rest : null
  const clipSources = useWorkspace((state) => state.clipSources)
  const fileClips = clipSources !== null && clipSources.versionId === version.id ? clipSources.fileClips : []
  const standIns = useMemo(() => (clipSources !== null && clipSources.versionId === version.id ? new Set(clipSources.unplayable.filter((name) => clipSources.fileClips.includes(name))) : new Set<string>()), [clipSources, version.id])
  const setMotionPreview = useWorkspace((state) => state.setMotionPreview)
  const bumpMotions = useWorkspace((state) => state.bumpMotions)
  const trackJob = useWorkspace((state) => state.trackJob)

  // the saved file, and the draft (mapping corrections + recipes)
  const saved = useInvoke('library:motionsSnapshot', { versionId: version.id })
  const [draft, setDraft] = useState<Draft | null>(null)
  const { t: tShell } = useTranslation('shell')
  const mapping = useHistory<MotionMapping>(`motion-mapping:${version.id}`)
  useLeaveDirty('motion-mapping', mapping.dirty, {
    title: tShell('leave.title'),
    description: tShell('leave.bodyKept', { what: tShell('leave.mapping') }),
    confirmLabel: tShell('leave.confirm'),
    cancelLabel: tShell('leave.keep'),
    keeps: keepsWithinPage
  })
  useEffect(() => {
    if (saved.data === undefined || draft !== null) return
    setDraft({ file: saved.data.file ?? emptyMotions(), sha256: saved.data.sha256, differs: saved.data.recordedSha256 !== undefined })
  }, [saved.data, draft])
  const [stale, setStale] = useState(false)
  const [rereading, setRereading] = useState(false)
  const rereadMotions = async (): Promise<void> => {
    if (committing.current || rereading) return
    setRereading(true)
    try {
      const fresh = await invoke('library:motionsSnapshot', { versionId: version.id })
      const fileNow = fresh.file ?? emptyMotions()
      setRefresh(null)
      setDraft({ file: fileNow, sha256: fresh.sha256, differs: fresh.recordedSha256 !== undefined })
      mapping.start(fileNow.mapping)
      setStale(false)
      bumpMotions()
    } catch (error) {
      presentError(error, { title: t('motion.rereadFailed'), id: 'motion-reread' })
    } finally {
      setRereading(false)
    }
  }
  // one whole-file write at a time
  const committing = useRef(false)
  const commitMotions = async (next: MotionsFile, base: string | null, backup = false): Promise<string | null> => {
    if (committing.current) throw userFailure(t('motion.busy'))
    committing.current = true
    try {
      const detail = await invoke('library:setMotions', { versionId: version.id, file: next, expectedSha256: base, ...(backup ? { backup: true } : {}) })
      return motionsTokenOf(detail, version.id)
    } catch (error) {
      if (isStaleMotions(error)) setStale(true)
      throw error
    } finally {
      committing.current = false
    }
  }
  // 新建动作文件: without `expectedSha256` the write replaces a file that cannot be read
  const startAnew = useAsyncCallback(() => invoke('library:setMotions', { versionId: version.id, file: emptyMotions(), backup: true }), {
    onSuccess: () => {
      saved.retry()
      bumpMotions()
    },
    onError: (error) => presentError(error, { title: t('motion.unreadable.failed'), id: 'motion-start-anew' })
  })
  // 使用此文件: writing the file back over its token makes it the recorded one
  const navigate = useNavigate()
  const [adopting, setAdopting] = useState(false)
  const adoptShownFile = async (): Promise<void> => {
    if (draft === null || adopting) return
    setAdopting(true)
    try {
      const token = await commitMotions(draft.file, draft.sha256)
      setDraft({ file: draft.file, sha256: token })
      bumpMotions()
    } catch (error) {
      presentError(error, { title: t('motion.differs.useFailed'), id: 'motion-differs' })
    } finally {
      setAdopting(false)
    }
  }
  const savedFile = draft?.file ?? null
  const seenFile = useRef<MotionsFile | null>(null)
  useEffect(() => {
    if (savedFile === null || seenFile.current === savedFile) return
    seenFile.current = savedFile
    // a clean history follows the file, unsaved corrections stay
    if (mapping.present === null || (!mapping.dirty && JSON.stringify(mapping.present) !== JSON.stringify(savedFile.mapping))) mapping.start(savedFile.mapping)
  }, [savedFile, mapping])
  const file = useMemo<MotionsFile | null>(() => (savedFile === null ? null : { ...savedFile, mapping: mapping.present ?? savedFile.mapping }), [savedFile, mapping.present])

  // the design: template, its parameters, the clip name, the preview switch
  const [kept] = useState(() => designs.get(version.id))
  const [template, setTemplate] = useState<MotionTemplateId>(kept?.template ?? 'walk')
  const [params, setParams] = useState<ParamsByTemplate>(kept?.params ?? defaultParams)
  const [name, setName] = useState(kept?.name ?? { value: suggestedClipName('walk'), auto: true })
  const [preview, setPreview] = useState(true)
  // null = the graph's default, until one is picked or a recipe is loaded (old recipes: `rest`)
  const [stanceChoice, setStanceChoice] = useState(kept?.stanceChoice ?? null)
  // a loaded recipe keeps its revision until 「新效果」 is chosen, new designs use the current one
  const [revisionChoice, setRevisionChoice] = useState(kept?.revisionChoice ?? null)
  const [loadedRevision, setLoadedRevision] = useState(kept?.loadedRevision ?? null)
  const [loadedStride, setLoadedStride] = useState(kept?.loadedStride ?? null)
  useEffect(() => {
    designs.set(version.id, { template, params, name, stanceChoice, revisionChoice, loadedRevision, loadedStride })
  }, [version.id, template, params, name, stanceChoice, revisionChoice, loadedRevision, loadedStride])
  const chooseTemplate = (next: MotionTemplateId): void => {
    setTemplate(next)
    setRevisionChoice(null)
    setLoadedRevision(null)
    setLoadedStride(null)
    setName((current) => (current.auto ? { value: suggestedClipName(next), auto: true } : current))
  }
  const loadRecipe = (recipe: MotionRecipe): void => {
    setTemplate(recipe.template)
    setParams((all) => ({ ...all, [recipe.template]: normaliseParams(recipe.template, recipe.params) }))
    setStanceChoice(recipeStance(recipe))
    setRevisionChoice(recipeRevision(recipe))
    setLoadedRevision(recipeRevision(recipe))
    setLoadedStride(normaliseParams(recipe.template, recipe.params).stride)
    setName({ value: recipe.name, auto: false })
  }
  const current = params[template]
  const patchParams = (patch: Partial<MotionParams>): void => setParams((all) => ({ ...all, [template]: normaliseParams(template, { ...all[template], ...patch }) }))
  const clipName = cleanClipName(name.value, suggestedClipName(template))

  // the mapping, from the rest skeleton and the draft's corrections
  const graph = useMemo(() => (rest !== null && file !== null ? mapSkeleton(rest.input, mappingOverrides(file)) : null), [rest, file])
  /** Part template on a part the rig lacks: previewed as the idle, not saved. */
  const missingPart = graph !== null && partTargetMissing(graph, template, current)
  const stance: MotionStance = graph === null ? 'rest' : !graph.humanoid ? 'rest' : (stanceChoice ?? defaultStance(graph))
  const stanceShown = graph !== null && graph.humanoid && template !== 'part'
  const revision = revisionChoice ?? MOTION_REVISION
  const revisionUnknown = !isKnownRevision(revision)
  // the revisions only differ on humanoids
  const revisionShown = graph !== null && graph.humanoid && loadedRevision !== null && newerFormulaFor(template, loadedRevision)
  // longest stride on this rig: `walkStrideRange` from revision 5, the upright `walkStrideLimit` for 2 to 4
  const gaitTemplate: 'walk' | 'run' | null = template === 'walk' ? 'walk' : template === 'run' && revision >= PLANTED_RUN_REVISION ? 'run' : null
  const feasibleWalk = gaitTemplate !== null && revision >= FEASIBLE_WALK_REVISION && isKnownRevision(revision)
  const walkRange = useMemo(
    () => (graph !== null && feasibleWalk ? walkStrideRange(graph, current, stance, revision, gaitTemplate) : null),
    // The range depends on bounce, sway and lean of `current`, not on its stride.
    [graph, feasibleWalk, gaitTemplate, stance, revision, current.bounce, current.sway, current.lean]
  )
  const walkImpossible = walkRange !== null && walkRange.max === null
  const walkCheck = useMemo(() => (graph !== null && feasibleWalk ? walkFeasibility(graph, current, stance, revision, gaitTemplate) : null), [graph, feasibleWalk, gaitTemplate, current, stance, revision])
  const walkRefused = walkCheck !== null && !walkCheck.ok ? walkCheck.reason : null
  const strideLimit = useMemo(() => (graph !== null && (template === 'walk' || feasibleWalk) && revision >= 2 && isKnownRevision(revision) ? (feasibleWalk ? (walkRange?.max ?? null) : walkStrideLimit(graph)) : null), [graph, template, revision, feasibleWalk, walkRange])
  const strideKept = !feasibleWalk && strideLimit !== null && loadedStride !== null && loadedRevision === revision && loadedStride > strideLimit ? loadedStride : null
  const strideMax = strideLimit === null ? PARAM_RANGES.stride.max : (strideKept ?? strideLimit)
  const strideBlocked = walkImpossible || walkRefused !== null || (strideLimit !== null && current.stride > strideMax + 1e-9)
  /** Saved walks this rig cannot do: `refused` from revision 5, `risk` before. `limit` = longest stride that works. */
  const walkNotes = useMemo(() => {
    const notes = new Map<string, { kind: 'refused' | 'risk'; limit: number | null; run: boolean }>()
    if (graph === null || file === null) return notes
    for (const recipe of file.recipes) {
      const r = recipeRevision(recipe)
      if (!isKnownRevision(r) || r < 2) continue
      const run = recipe.template === 'run'
      if (recipe.template !== 'walk' && !(run && r >= PLANTED_RUN_REVISION)) continue
      const id = run ? 'run' : 'walk'
      const rule = Math.max(r, FEASIBLE_WALK_REVISION)
      const params = normaliseParams(id, recipe.params)
      const check = walkFeasibility(graph, params, recipeStance(recipe), rule, id)
      if (check.ok) continue
      notes.set(recipe.id, { kind: r >= FEASIBLE_WALK_REVISION ? 'refused' : 'risk', limit: walkStrideRange(graph, params, recipeStance(recipe), rule, id)?.max ?? null, run })
    }
    return notes
  }, [graph, file])
  const legs = useMemo(() => (graph !== null && isKnownRevision(revision) ? legCapability(graph, template, revision) : null), [graph, template, revision])
  const legsText =
    legs === null || !legs.humanoid || legs.mode === 'unchanged'
      ? null
      : legs.mode !== 'planted'
        ? t('motion.legs.unplanted')
        : legs.legs.length < 2
          ? t('motion.legs.plantedOne')
          : null
  /** From revision 3: knees whose bend plane could not be checked against the body's front. */
  const kneeNote = useMemo(() => {
    if (legs === null || legs.mode !== 'planted' || revision < 3) return null
    if (legs.kneePlane.includes('conflict')) return t('motion.legs.kneeConflict')
    return legs.kneePlane.some((from) => from === 'rest-unverified' || from === 'assumed') ? t('motion.legs.kneeUnverified') : null
  }, [legs, revision, t])
  /** Whether a wave shows the palm, and what is missing when it does not. */
  const palm = useMemo(() => (graph !== null && isKnownRevision(revision) ? wavePalm(graph, template, params[template], stance, revision) : null), [graph, template, params, stance, revision])
  const palmText = palm === null || palm.applied ? null : palm.reason === 'no-arm' ? t('motion.palm.noArm') : palm.reason === 'no-front' ? t('motion.palm.noFront') : null
  /** Height difference of the soles at rest, in mm for a glTF, else as a share of the height. */
  const feetApart = useMemo(() => {
    const soles = graph?.soles
    if (graph === null || soles === undefined || soles.length !== 2 || !(graph.height > 0)) return null
    const low = soles.map((sole) => ({ side: sole.side, y: Math.min(...sole.points.map((p) => vDot(p.at, graph.axes.up))) }))
    const gap = Math.abs(low[0]!.y - low[1]!.y)
    if (!(gap >= Math.max(0.0015 * graph.height, 1e-9))) return null
    const higher = low[0]!.y > low[1]!.y ? low[0]!.side : low[1]!.side
    const amount = version.modelFormat === 'glb' ? t('motion.legs.feetApartMm', { mm: (gap * 1000).toFixed(1) }) : t('motion.legs.feetApartShare', { share: ((gap / graph.height) * 100).toFixed(2) })
    return t('motion.legs.feetApart', { side: t(higher === 'L' ? 'motion.legs.feetSideL' : 'motion.legs.feetSideR'), amount })
  }, [graph, version.modelFormat, t])
  const flipped = file !== null && file.mapping.forward !== null
  const setJoint = (jointName: string, role: JointRole, side: JointSide): void => {
    if (file === null) return
    mapping.commit({ ...file.mapping, joints: { ...file.mapping.joints, [jointName]: { role, side } } }, t('motion.mapping.step.joint', { joint: jointName }), { key: `joint:${jointName}` })
  }
  const setFlip = (flip: boolean): void => {
    if (graph === null || file === null) return
    const forward = flip ? vScale(graph.axes.forward, -1) : null
    mapping.commit({ ...file.mapping, forward }, t(flip ? 'motion.mapping.step.flip' : 'motion.mapping.step.unflip'))
  }
  useHotkey('ctrl+z', () => mapping.undo(), { enabled: mapping.canUndo, inInputs: false })
  useHotkey(['ctrl+y', 'ctrl+shift+z'], () => mapping.redo(), { enabled: mapping.canRedo, inInputs: false })

  const clip = useMemo(() => {
    if (graph === null || !preview || graph.mapped === 0 || revisionUnknown || walkRefused !== null) return null
    return sampleClip(graph, template, current, clipName, stance, revision)
  }, [graph, preview, template, current, clipName, stance, revision, revisionUnknown, walkRefused])
  useEffect(() => {
    setMotionPreview(clip === null ? null : { versionId: version.id, clip })
  }, [clip, version.id, setMotionPreview])
  useEffect(() => () => setMotionPreview(null), [setMotionPreview])
  const restPoseRequests = useWorkspace((state) => state.restPoseRequests)
  const restSeen = useRef(restPoseRequests)
  useEffect(() => {
    if (restPoseRequests === restSeen.current) return
    restSeen.current = restPoseRequests
    setPreview(false)
  }, [restPoseRequests])

  const write = useAsyncCallback(
    async ({ next, backup = false }: { next: MotionsFile; backup?: boolean }) => {
      if (draft === null) throw userFailure(t('motion.busy'))
      const token = await commitMotions(next, draft.sha256, backup)
      if (next.mapping !== draft.file.mapping) mapping.markWritten(next.mapping)
      bumpMotions()
      return { next, token }
    },
    {
      onSuccess: ({ next, token }) => {
        setDraft({ file: next, sha256: token })
      },
      onError: (error) => presentError(error, { title: t('motion.saveFailed'), id: 'motion-save' })
    }
  )
  const saveRecipe = async (): Promise<void> => {
    if (file === null) return
    const recipe: MotionRecipe = { id: newRecipeId(), name: clipName, template, params: current, stance, ...(revision > 1 ? { revision } : {}), createdAt: new Date().toISOString() }
    if (!file.recipes.some((r) => sameClipName(r.name, clipName)) && file.recipes.length >= RECIPES_MAX) {
      presentError(userFailure(t('motion.capacity.recipesFull', { max: RECIPES_MAX })), { title: t('motion.saveFailed'), id: 'motion-save' })
      return
    }
    const next: MotionsFile = { ...file, recipes: [...file.recipes.filter((r) => !sameClipName(r.name, clipName)), recipe], imported: (file.imported ?? []).filter((clip) => !sameClipName(clip.name, clipName)) }
    const backup = upgradesLegacyStance(file, clipName, stance) || upgradesRevision(file, clipName, revision)
    // `write.run` resolves undefined after a failure it has already shown
    if ((await write.run({ next, backup })) !== undefined) toast.success(t('motion.savedToast', { name: clipName }), { id: 'motion-saved' })
  }
  const removeRecipe = async (recipe: MotionRecipe): Promise<void> => {
    if (savedFile === null) return
    if ((await write.run({ next: { ...savedFile, recipes: savedFile.recipes.filter((r) => r.id !== recipe.id) } })) !== undefined) toast.success(t('motion.removedToast', { name: recipe.name }), { id: 'motion-saved' })
  }
  const saveMapping = async (): Promise<void> => {
    if (file !== null) await write.run({ next: file })
  }

  const exportGlb = useAsyncCallback(
    async () => {
      if (mapping.dirty) throw userFailure(t('motion.exportGlb.mappingDirty'))
      const exported = await exportAnimatedVersion(version, `${shown.asset?.name ?? version.id}-animated`, { noModel: t('motion.exportGlb.noModel'), noClips: t('motion.exportGlb.noClips'), unplayable: (recipes) => unplayableText(t, recipes), infeasible: (recipes) => infeasibleText(t, recipes) }, activeViewer?.renderer ?? null)
      return exported.path === null ? null : { path: exported.path, clips: exported.clips.length, bones: exported.bones }
    },
    {
      onSuccess: (result) => {
        if (result === null) return
        toast.success(t('motion.exportGlb.done', { path: result.path, clips: result.clips, bones: result.bones }), { id: 'motion-export-glb' })
      },
      onError: (error) => presentError(error, { title: t('motion.exportGlb.failed'), id: 'motion-export-glb' })
    }
  )

  // Motion files are sampled on their own bones and retargeted by joint role (shared/motion/retarget.ts).
  const activeViewer = useActiveViewer((state) => state.viewer)
  const [importReport, setImportReport] = useState<ImportReport | null>(null)
  interface ImportEntry {
    path: string
    label: string
    format: ModelFormat | undefined
    sha256: string | null
  }
  const entryOf = (file: AssetVersion['files'][number]): ImportEntry => ({
    path: file.path,
    sha256: file.sha256 ?? null,
    label: fileLabel(file),
    format: file.format === 'glb' || file.format === 'gltf' || file.format === 'fbx' ? file.format : undefined
  })
  const attachedFiles = useMemo(() => version.files.filter((f) => f.role === 'animation' && (f.format === 'glb' || f.format === 'gltf' || f.format === 'fbx')), [version.files])
  const onlyWithLabel = (label: string): boolean => version.files.filter((f) => f.role === 'animation' && fileLabel(f) === label).length === 1
  const importedFrom = (entry: AssetVersion['files'][number]): ImportedClip[] => {
    const label = fileLabel(entry)
    return (file?.imported ?? []).filter((clip) => (clip.origin !== undefined ? clip.origin.path === entry.path : onlyWithLabel(label) && clip.source.startsWith(importedSourceOf(label, ''))))
  }

  // open question of an import past IMPORTED_MAX, answered with cancel on unmount
  const [capacityAsk, setCapacityAsk] = useState<(CapacityAsk & { resolve: (choice: CapacityChoice | null) => void }) | null>(null)
  const pendingCapacity = useRef<((choice: CapacityChoice | null) => void) | null>(null)
  const askCapacity = (ask: CapacityAsk): Promise<CapacityChoice | null> =>
    new Promise((resolve) => {
      pendingCapacity.current = resolve
      setCapacityAsk({ ...ask, resolve })
    })
  useEffect(() => () => pendingCapacity.current?.(null), [])
  const answerCapacity = (choice: CapacityChoice | null): void => {
    const ask = capacityAsk
    setCapacityAsk(null)
    pendingCapacity.current = null
    ask?.resolve(choice)
  }

  const removeAttached = useAsyncCallback((path: string) => invoke('library:detachFile', { versionId: version.id, path }), {
    onError: (error) => presentError(error, { title: t('animate.external.removeFailed'), id: 'motion-detach' })
  })

  /** Name taken: a `picked` file replaces the motion, an `attached` one gets a free name (same origin: update). */
  const importEntries = async (entries: readonly ImportEntry[], mode: 'picked' | 'attached', added: ReadonlySet<string> = new Set()) => {
    if (file === null || graph === null || rest === null || draft === null) throw userFailure(t('motion.imported.noSkeleton'))
    const own = activeViewer?.renderer ?? null
    const renderer = own ?? new THREE.WebGLRenderer({ canvas: document.createElement('canvas') })
    const clips: ImportedClip[] = []
    const how = new Map<string, { paired: number; missing: string[]; fallbacks: string[] }>()
    const problems: string[] = []
    const unusable = new Set<string>()
    const renamed: string[] = []
    const existing = file.imported ?? []
    // names in lower case
    const taken = new Set<string>([...file.recipes.map((r) => r.name), ...existing.map((c) => c.name)].map((n) => n.toLowerCase()))
    const batch = new Set<string>()
    const claimed = new Set<string>()
    const target = { input: rest.input, graph }
    try {
      for (const entry of entries) {
        const url = resolveAssetUrl(entry.path)
        if (url === null) continue
        const label = entry.label
        let loaded: Awaited<ReturnType<typeof loadModel>>
        try {
          loaded = await loadModel(url, renderer, entry.format ? { format: entry.format } : {})
        } catch (error) {
          problems.push(t('motion.imported.unreadable', { file: label, reason: describeViewerError(error, locale) }))
          unusable.add(entry.path)
          continue
        }
        try {
          if (loaded.animations.length === 0) {
            problems.push(t('motion.imported.noClips', { file: label }))
            unusable.add(entry.path)
            continue
          }
          const sourceRest = captureRestSkeleton(loaded.root)
          if (sourceRest === null) {
            problems.push(t('motion.imported.noBones', { file: label }))
            unusable.add(entry.path)
            continue
          }
          let sampledAll: ReturnType<typeof sampleSourceClips> | undefined
          // by index: two clips may share a name
          const sampledFor = (index: number) => {
            if (sampledAll === undefined) sampledAll = sampleSourceClips(loaded.root, loaded.animations)
            const samples = sampledAll?.clips.find((c) => c.index === index)
            return sampledAll === null || samples === undefined ? null : { graph: sampledAll.graph, samples }
          }
          const sharedNames = new Set(loaded.animations.map((a) => a.name).filter((n, i, all) => all.indexOf(n) !== i))
          for (const [index, animation] of loaded.animations.entries()) {
            const origin = { path: entry.path, clip: animation.name, sha256: entry.sha256 }
            const sourceId = importedSourceOf(label, animation.name)
            // earlier import of this clip: by origin, older records by an unambiguous source text
            const found = sharedNames.has(animation.name) ? null : (existing.find((clip) => (clip.origin !== undefined ? clip.origin.path === origin.path && clip.origin.clip === origin.clip : onlyWithLabel(label) && clip.source === sourceId)) ?? null)
            const previous = found !== null && !claimed.has(found.id) ? found : null
            if (previous !== null) claimed.add(previous.id)
            let name = importedClipName(label, animation.name, loaded.animations.length)
            if (previous === null && (mode === 'attached' ? taken : batch).has(name.toLowerCase())) {
              const stem = name
              name = freeClipName(stem, mode === 'attached' ? taken : new Set([...taken, ...batch]))
              renamed.push(`${stem} → ${name}`)
            }
            if (previous !== null) name = previous.name
            taken.add(name.toLowerCase())
            batch.add(name.toLowerCase())
            const loop = importLoop(explicitLoopOf(animation), name)
            const brought = bringClip({ root: loaded.root, rest: sourceRest, sampled: () => sampledFor(index) }, animation, target, { name, source: sourceId, origin, loop, id: previous?.id, createdAt: previous?.createdAt })
            if (brought === null) {
              problems.push(t('motion.imported.nothingMoves', { name }))
              continue
            }
            // same skeleton with scale or non-joint channels: not imported, listed with the reason
            if (brought.unsupported.length > 0) {
              problems.push(t('motion.attached.notExactSkipped', { name, what: brought.unsupported.join(', ') }))
              continue
            }
            clips.push(brought.clip)
            how.set(brought.clip.id, { paired: brought.paired, missing: brought.missing, fallbacks: brought.fallbacks })
          }
        } finally {
          disposeObjectTree(loaded.root)
        }
      }
    } finally {
      if (own === null) {
        renderer.dispose()
        renderer.forceContextLoss()
      }
    }
    // a file attached by this import goes again when nothing in it can be used
    const dropFiles = entries.filter((entry) => added.has(entry.path) && unusable.has(entry.path))
    for (const entry of dropFiles) await removeAttached.run(entry.path)
    const labels = entries.filter((entry) => !dropFiles.includes(entry)).map((entry) => entry.label)
    if (clips.length === 0) {
      const lead = labels.length === 0 ? [] : [t(mode === 'picked' ? 'motion.imported.attachedNotSaved' : 'motion.attached.nothing', { files: f.list(labels) })]
      throw userFailure([...lead, ...problems].join(' '))
    }
    let merge = mergeImported(existing, clips, mode)
    let saving = clips
    let dropped: ImportedClip[] = []
    if (merge.over > 0) {
      const choice = await askCapacity({ existing, incoming: clips, mode })
      if (choice === null) return { cancelled: true as const, mode }
      merge = mergeChosen(existing, clips, mode, choice)
      saving = clips.filter((clip) => choice.chosen.has(clip.id))
      dropped = existing.filter((clip) => choice.dropped.has(clip.id))
    }
    const names = new Set(saving.map((clip) => clip.name))
    const replacedRecipes = mode === 'picked' ? file.recipes.filter((recipe) => saving.some((clip) => sameClipName(clip.name, recipe.name))) : []
    // not a clip that this import only updates
    const replaced = [...replacedRecipes, ...merge.replaced.filter((clip) => !how.has(clip.id))].map((motion) => motion.name)
    const next: MotionsFile = { ...file, recipes: file.recipes.filter((recipe) => !replacedRecipes.includes(recipe)), imported: merge.imported }
    let token: string | null
    try {
      token = await commitMotions(next, draft.sha256, replacedRecipes.length > 0)
    } catch (error) {
      throw userFailure(`${t('motion.imported.attachedNotSaved', { files: f.list(labels) })} ${errorMessage(asAppError(error))}`)
    }
    setDraft({ file: next, sha256: token })
    mapping.markWritten(next.mapping)
    bumpMotions()
    const saved = saving.map((clip) => ({ clip, how: how.get(clip.id)! }))
    const notes = dropped.length > 0 ? [t('motion.capacity.removed', { names: f.list(dropped.map((clip) => clip.name)) })] : []
    if (replaced.length > 0) notes.push(t('motion.imported.replaced', { names: f.list(replaced) }))
    const report: ImportReport = {
      count: saved.length,
      paired: Math.max(0, ...saved.map((entry) => entry.how.paired)),
      missing: [...new Set(saved.flatMap((entry) => entry.how.missing))],
      fallbacks: [...new Set(saved.flatMap((entry) => entry.how.fallbacks))]
    }
    return { cancelled: false as const, report, names: [...names], problems, notes, renamed: renamed.filter((line) => names.has(line.slice(line.lastIndexOf(' → ') + 3))) }
  }
  type ImportOutcome = Awaited<ReturnType<typeof importEntries>>
  const onImported = (result: ImportOutcome | null): void => {
    if (result === null) return
    if (result.cancelled) {
      toast.info(t(result.mode === 'picked' ? 'motion.capacity.cancelledPicked' : 'motion.capacity.cancelledAttached'), { id: 'motion-import' })
      return
    }
    setImportReport(result.report)
    toast.success(t('motion.imported.toast', { names: f.list(result.names) }), { id: 'motion-import' })
    for (const note of result.notes) toast.info(note, { id: `motion-import-note-${note}` })
    for (const line of result.renamed) toast.warning(t('motion.attached.renamed', { change: line }), { id: `motion-import-rename-${line}` })
    for (const problem of result.problems) toast.warning(problem, { id: `motion-import-${problem}` })
  }
  const importMotions = useAsyncCallback(
    async () => {
      if (committing.current) throw userFailure(t('motion.busy'))
      const paths = await pickMotionFiles(['fbx', 'glb', 'gltf'])
      if (paths.length === 0) return null
      const before = new Set(version.files.map((entry) => entry.path))
      const detail = await invoke('library:attachAnimations', { versionId: version.id, paths })
      const stored = detail.versions.find((entry) => entry.id === version.id)
      const added = (stored?.files ?? []).filter((entry) => entry.role === 'animation' && !before.has(entry.path))
      const { files, copies } = withoutCopies(attachedFiles, added)
      for (const copy of copies) await removeAttached.run(copy.path)
      return importEntries(files.map(entryOf), 'picked', new Set(added.map((entry) => entry.path)))
    },
    {
      onSuccess: onImported,
      onError: (error) => presentError(error, { title: t('motion.imported.failed'), id: 'motion-import' })
    }
  )
  const importAttached = useAsyncCallback(
    async (path: string) => {
      if (committing.current) throw userFailure(t('motion.busy'))
      const entry = attachedFiles.find((f) => f.path === path)
      if (entry === undefined) throw userFailure(t('motion.attached.gone'))
      return importEntries([entryOf(entry)], 'attached')
    },
    {
      onSuccess: onImported,
      onError: (error) => presentError(error, { title: t('motion.imported.failed'), id: 'motion-import' })
    }
  )
  // 从原文件更新已导入的动作: computed and shown first, saved on confirmation (refreshPlan.ts)
  const [refresh, setRefresh] = useState<RefreshResult | null>(null)
  const [fixLoops, setFixLoops] = useState(false)
  const refreshed = refresh === null ? [] : refresh.plan.filter((item) => item.status === 'match')
  const refreshMissing = [...new Set(refreshed.flatMap((item) => item.missing ?? []))]
  const refreshFallbacks = [...new Set(refreshed.flatMap((item) => item.fallbacks ?? []))]
  const computeRefresh = useAsyncCallback(
    async (): Promise<RefreshResult> => {
      if (rest === null) throw userFailure(t('motion.imported.noSkeleton'))
      const snapshot = await invoke('library:motionsSnapshot', { versionId: version.id })
      const before = snapshot.file
      if (before === null || (before.imported ?? []).length === 0) throw userFailure(t('motion.refresh.nothing'))
      const imported = before.imported ?? []
      const target = mapSkeleton(rest.input, mappingOverrides(before))
      const own = activeViewer?.renderer ?? null
      const renderer = own ?? new THREE.WebGLRenderer({ canvas: document.createElement('canvas') })
      const refs: AttachedClipRef[] = []
      const sampledBy = new Map<string, ReturnType<typeof bringClip>>()
      try {
        for (const entry of version.files.filter((file) => file.role === 'animation').map(entryOf)) {
          const url = resolveAssetUrl(entry.path)
          if (url === null) continue
          const { label } = entry
          let loaded: Awaited<ReturnType<typeof loadModel>>
          try {
            loaded = await loadModel(url, renderer, entry.format ? { format: entry.format } : {})
          } catch {
            refs.push({ path: entry.path, label, sha256: entry.sha256, clip: null, failed: true })
            continue
          }
          try {
            const sourceRest = captureRestSkeleton(loaded.root)
            for (const animation of loaded.animations) {
              const ref: AttachedClipRef = { path: entry.path, label, sha256: entry.sha256, clip: animation.name }
              refs.push(ref)
              const candidates = imported.filter((clip) => (clip.origin !== undefined ? clip.origin.path === entry.path && clip.origin.clip === animation.name : clip.source === importedSourceOf(label, animation.name)))
              if (candidates.length === 0 || sourceRest === null) continue
              for (const clip of candidates) {
                const brought = bringClip(
                  { root: loaded.root, rest: sourceRest, sampled: () => { const s = sampleSourceClips(loaded.root, [animation], { fps: clip.fps, maxSeconds: Math.max(0, clip.keys - 1) / clip.fps }); return s === null || s.clips[0] === undefined ? null : { graph: s.graph, samples: s.clips[0] } } },
                  animation,
                  { input: rest.input, graph: target },
                  { name: clip.name, source: clip.source, origin: clip.origin ?? { path: entry.path, clip: animation.name, sha256: entry.sha256 }, loop: clip.loop, id: clip.id, createdAt: clip.createdAt, fps: clip.fps, maxSeconds: Math.max(0, clip.keys - 1) / clip.fps }
                )
                sampledBy.set(`${entry.path}\u0000${animation.name}\u0000${clip.id}`, brought)
              }
            }
          } finally {
            disposeObjectTree(loaded.root)
          }
        }
      } finally {
        if (own === null) {
          renderer.dispose()
          renderer.forceContextLoss()
        }
      }
      const plan = planRefresh(imported, refs)
      const tracks = new Map<string, ImportedTrack[]>()
      const origins = new Map<string, NonNullable<ImportedClip['origin']>>()
      for (const item of plan) {
        if (item.status !== 'match' || item.ref === null) continue
        const clip = imported[item.index]!
        const brought = sampledBy.get(`${item.ref.path}\u0000${item.ref.clip}\u0000${clip.id}`)
        const settled = settleRefreshItem(clip, brought === undefined ? undefined : brought === null ? null : { keys: brought.clip.keys, unsupported: brought.unsupported })
        if (settled !== 'match' || brought === undefined || brought === null) {
          item.status = settled
          if (brought !== undefined && brought !== null && brought.unsupported.length > 0) item.reason = brought.unsupported.join(', ')
          continue
        }
        item.missing = brought.missing
        item.fallbacks = brought.fallbacks
        tracks.set(clip.id, brought.clip.tracks)
        if (clip.origin === undefined && brought.clip.origin !== undefined) origins.set(clip.id, brought.clip.origin)
      }
      const loops = loopFixes(imported)
      return { sha256: snapshot.sha256, before, plan, tracks, loops, origins }
    },
    {
      onSuccess: (result) => setRefresh(result),
      onError: (error) => presentError(error, { title: t('motion.refresh.failed'), id: 'motion-refresh' })
    }
  )
  const saveRefresh = useAsyncCallback(
    async (refresh: RefreshResult) => {
      if (draft?.sha256 !== refresh.sha256 || mapping.dirty) throw userFailure(t('motion.refresh.stale'))
      const loops = new Map(fixLoops ? refresh.loops.map((fix) => [fix.id, fix.after] as const) : [])
      const next = applyRefresh(refresh.before, refresh.tracks, loops, refresh.origins)
      const token = await commitMotions(next, refresh.sha256, true)
      setDraft({ file: next, sha256: token })
      bumpMotions()
      return { updated: refresh.tracks.size, loops: loops.size, kept: refresh.plan.filter((item) => item.status !== 'match').length }
    },
    {
      onSuccess: (result) => {
        setRefresh(null)
        toast.success(t('motion.refresh.done', { updated: result.updated, loops: result.loops, kept: result.kept }), { id: 'motion-refresh' })
      },
      onError: (error) => presentError(error, { title: t('motion.refresh.saveFailed'), id: 'motion-refresh' })
    }
  )

  const busy = write.loading || importMotions.loading || importAttached.loading || removeAttached.loading || computeRefresh.loading || saveRefresh.loading

  const removeImported = async (clip: ImportedClip): Promise<void> => {
    if (savedFile === null) return
    if ((await write.run({ next: { ...savedFile, imported: (savedFile.imported ?? []).filter((entry) => entry.id !== clip.id) } })) !== undefined) {
      toast.success(t('motion.removedToast', { name: clip.name }), { id: 'motion-saved' })
    }
  }

  // Bakes the saved motions and records their hash in the new version.
  const bake = useAsyncCallback(
    async () => {
      if (mapping.dirty) throw userFailure(t('motion.bakeMappingDirty'))
      const saved = await invoke('library:motionsSnapshot', { versionId: version.id })
      if (saved.file === null || (saved.file.recipes.length === 0 && (saved.file.imported ?? []).length === 0)) throw userFailure(t('motion.bakeHint.none'))
      const { job } = await invoke('jobs:create', {
        request: {
          kind: 'postprocess',
          versionId: version.id,
          stage: { preset: version.preset?.selection ?? null, overrides: { ...NO_POSTPROCESS_OVERRIDES, motions: saved.file, motionsOnly: true, motionsSha256: saved.sha256 } },
          deliver: null
        }
      })
      return job
    },
    {
      onSuccess: (job) => {
        announceJobCreated(job)
        trackJob(job.id)
      },
      onError: (error) => presentError(error, { title: t('motion.bakeFailed'), id: 'motion-bake' })
    }
  )

  // 补全基础动作: local job that adds the missing base motions and bakes an animated GLB.
  const complete = useAsyncCallback(
    async () => {
      if (mapping.dirty) throw userFailure(t('motion.bakeMappingDirty'))
      const { job } = await invoke('jobs:create', {
        request: {
          kind: 'postprocess',
          versionId: version.id,
          stage: { preset: null, overrides: NO_POSTPROCESS_OVERRIDES },
          deliver: null,
          complete: { motions: { ...STANDARD_BASE_MOTIONS, templates: [...STANDARD_BASE_MOTIONS.templates] } }
        }
      })
      return job
    },
    {
      onSuccess: (job) => {
        announceJobCreated(job)
        trackJob(job.id)
      },
      onError: (error) => presentError(error, { title: t('motion.complete.failed'), id: 'motion-complete' })
    }
  )

  const hasSkeleton = rest !== null
  const state = restEntry === null || restEntry.versionId !== version.id ? (version.flags.rigged ? 'loading' : 'no-skeleton') : hasSkeleton ? 'ready' : 'no-skeleton'
  const clipCount = file === null ? 0 : file.recipes.length + (file.imported?.length ?? 0)
  const canBake = version.modelFormat === 'glb' && clipCount > 0
  const exportable = clipCount + (version.stats?.animations ?? 0)
  const bakeHint = version.modelFormat !== 'glb' ? t('motion.bakeHint.fbx') : clipCount === 0 ? t('motion.bakeHint.none') : t('motion.bakeHint.glb')
  const templates: RadioCardOption<MotionTemplateId>[] = MOTION_TEMPLATE_IDS.map((id) => ({ value: id, title: t(`motion.template.${id}.title`), description: t(`motion.template.${id}.description`) }))
  const sides: SegmentedOption<'L' | 'R'>[] = [
    { value: 'L', label: t('motion.param.side.L') },
    { value: 'R', label: t('motion.param.side.R') }
  ]
  const stances: SegmentedOption<MotionStance>[] = MOTION_STANCES.map((value) => ({ value, label: t(`motion.stance.${value}`) }))
  const uses = MOTION_TEMPLATES[template].uses

  // the version whose saved motions were baked into this one
  const baked = version.recipe.kind === 'postprocess' && version.recipe.overrides.motionsOnly === true ? version.recipe : null
  const bakedFrom = baked === null ? undefined : shown.versions.find((entry) => entry.id === (baked.sourceVersionId ?? version.parentId))

  const fileActions = (
    <>
      <Button variant="secondary" disabled={busy || state !== 'ready' || exportable === 0} loading={exportGlb.loading} onClick={() => void exportGlb.run()}>
        {t('motion.exportGlb.button')}
      </Button>
      <Button
        variant="secondary"
        disabled={busy || state !== 'ready' || (version.modelFormat !== 'glb' && version.modelFormat !== 'fbx')}
        loading={complete.loading}
        onClick={() => void complete.run()}
      >
        {t('motion.complete.button')}
      </Button>
      {advanced && (
        <p className="text-xs text-muted">
          {t('motion.complete.hint')}
        </p>
      )}
    </>
  )
  const canSave = state === 'ready' && graph !== null && graph.mapped > 0 && file !== null && !missingPart && !revisionUnknown && !strideBlocked
  const footer = (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-subtle">{t('motion.saveHint')}</p>
      {state === 'ready' && feasibleWalk && (walkImpossible || walkRefused !== null) && (
        <p className="text-xs text-warning">
          {walkImpossible ? t(gaitTemplate === 'run' ? 'motion.param.stride.runImpossible' : 'motion.param.stride.walkImpossible') : t('motion.param.stride.overLimit', { stride: current.stride, limit: strideLimit })}
        </p>
      )}
      {state === 'ready' && !feasibleWalk && strideLimit !== null && current.stride > strideLimit + 1e-9 && (
        <p className={cn('text-xs', strideBlocked ? 'text-warning' : 'text-muted')}>
          {strideBlocked ? t('motion.param.stride.overLimit', { limit: strideLimit, stride: current.stride }) : t('motion.param.stride.keptOverLimit', { limit: strideLimit, stride: current.stride })}
        </p>
      )}
      {state === 'ready' && missingPart && (
        <p className="text-xs text-warning">
          {t('motion.param.part.blocked', { part: t(`motion.param.part.${current.part}`) })}
        </p>
      )}
      <Button variant="primary" disabled={busy || !canSave} loading={write.loading} onClick={() => void saveRecipe()}>
        {t('motion.save')}
      </Button>
      <p className="text-xs text-muted">
        {bakeHint}
      </p>
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" disabled={busy || !canBake} loading={bake.loading} onClick={() => void bake.run()}>
          {t('motion.bake')}
        </Button>
        <Button
          variant="ghost"
          leadingIcon={<Gamepad2 aria-hidden />}
          onClick={() => {
            usePlayground.getState().setPick(null)
            shown.setWhere({ module: 'playground' })
          }}
        >
          {t('motion.playground')}
        </Button>
      </div>
      <div className="flex flex-col gap-2 [@media(max-height:760px)]:hidden">{fileActions}</div>
    </div>
  )

  return (
    <PanelShell module="motion" shown={shown} target={version} footer={footer}>
      {capacityAsk !== null && <ImportCapacityDialog ask={capacityAsk} onDone={answerCapacity} />}
      <div className="flex flex-col gap-4 px-4 pt-4 pb-4">
        <p className="text-sm text-muted">{t('motion.intro')}</p>
        {state === 'ready' && file !== null && (
          <div className={cn('flex flex-col gap-1.5', !advanced && 'order-last')}>
            {advanced && <p className="text-xs text-muted">{t('motion.imported.quick')}</p>}
            <Button variant="secondary" size="sm" className="self-start" leadingIcon={<FileUp aria-hidden />} loading={importMotions.loading} disabled={busy} onClick={() => void importMotions.run()}>
              {t('motion.imported.add')}
            </Button>
          </div>
        )}
        {state === 'no-skeleton' && (
          <Callout
            tone="warning"
            title={t('motion.noSkeleton.title')}
            action={
              <Button size="sm" variant="ghost" leadingIcon={<Bone aria-hidden />} onClick={() => shown.setWhere({ module: 'rig' })}>
                {t('motion.noSkeleton.go')}
              </Button>
            }
          >
            {t('motion.noSkeleton.description')}
          </Callout>
        )}
        {state === 'loading' && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted">{t('motion.waiting')}</p>
            <Skeleton className="h-24" />
          </div>
        )}
        {saved.error !== null && saved.data === undefined && (
          <ErrorCallout
            compact
            error={saved.error}
            onRetry={saved.retry}
            action={
              isUnreadableMotions(saved.error) && (
                <Button size="sm" variant="secondary" loading={startAnew.loading} onClick={() => void startAnew.run()}>
                  {t('motion.unreadable.startAnew')}
                </Button>
              )
            }
          />
        )}
        {draft?.differs === true && (
          <Callout
            compact
            tone="warning"
            title={t('motion.differs.title')}
            action={
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={adopting} disabled={busy || adopting} onClick={() => void adoptShownFile()}>
                  {t('motion.differs.use')}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void navigate(settingsPath('library'))}>
                  {t('motion.differs.openSettings')}
                </Button>
              </div>
            }
          >
            {t('motion.differs.body')}
          </Callout>
        )}
        {state === 'ready' && graph !== null && file !== null && (
          <>
            <Field label={t('motion.mapping.label')} hint={t('motion.mapping.hint')} className={advanced ? undefined : 'order-last'}>
              {(() => {
                const { tone, text } = summaryOf(graph, t)
                return (
                  <Callout compact tone={tone}>
                    {text}
                    {!graph.axes.forwardKnown && !flipped && <> {t('motion.mapping.forwardAssumed')}</>}
                  </Callout>
                )
              })()}
              <div className="mt-2">
                <MappingList graph={graph} onJoint={setJoint} />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <Field layout="inline" label={t('motion.mapping.flip')}>
                  <Switch size="sm" checked={flipped} onCheckedChange={setFlip} />
                </Field>
                <HistoryBar handle={mapping} onUndo={() => mapping.undo()} onRedo={() => mapping.redo()} onJump={(position) => mapping.jumpTo(position)} />
                {mapping.dirty && (
                  <Button size="sm" variant="ghost" loading={write.loading} disabled={busy} onClick={() => void saveMapping()}>
                    {t('motion.mapping.save')}
                  </Button>
                )}
              </div>
            </Field>

            <Field label={t('motion.template.label')}>
              <RadioCards options={templates} value={template} onValueChange={chooseTemplate} columns={2} size="sm" clampDescription={false} />
            </Field>

            {(['speed', 'stride', 'bounce', 'sway', 'lean'] as const satisfies readonly MotionParamKey[])
              .filter((key) => uses.includes(key))
              .map((key) => (
                <Field key={key} label={t(`motion.param.${key}.label`)} hint={key === 'stride' && strideLimit !== null ? t('motion.param.stride.walkHint', { limit: strideLimit }) : t(`motion.param.${key}.hint`)}>
                  <Slider
                    value={current[key]}
                    min={PARAM_RANGES[key].min}
                    max={key === 'stride' ? strideMax : PARAM_RANGES[key].max}
                    step={PARAM_RANGES[key].step}
                    unit={key === 'lean' ? t('motion.param.lean.unit') : undefined}
                    onValueChange={(value) => patchParams({ [key]: value })}
                  />
                </Field>
              ))}
            {uses.includes('part') && (
              <Field label={t('motion.param.part.label')} hint={graph !== null && partJoints(graph, current.part, current.side).length === 0 ? t('motion.param.part.missing') : t('motion.param.part.hint')}>
                <Select
                  options={PART_TARGETS.map((target) => ({ value: target, label: t(`motion.param.part.${target}`), description: graph !== null && partJoints(graph, target, current.side).length === 0 ? t('motion.param.part.absent') : undefined }))}
                  value={current.part}
                  onValueChange={(part) => patchParams({ part })}
                />
              </Field>
            )}
            {uses.includes('side') && (
              <Field label={t('motion.param.side.label')}>
                <SegmentedControl fullWidth options={sides} value={current.side} onValueChange={(side) => patchParams({ side })} />
              </Field>
            )}

            {stanceShown && (
              <Field label={t('motion.stance.label')} hint={t('motion.stance.hint')}>
                <SegmentedControl fullWidth options={stances} value={stance} onValueChange={(value) => setStanceChoice(value)} />
              </Field>
            )}

            {legsText !== null && (
              <p className="text-xs text-warning">
                {legsText}
              </p>
            )}
            {kneeNote !== null && (
              <p className="text-xs text-warning">
                {kneeNote}
              </p>
            )}
            {palmText !== null && (
              <p className="text-xs text-warning">
                {palmText}
              </p>
            )}
            {feetApart !== null && (template === 'walk' || template === 'run' || template === 'idle') && (
              <p className="text-xs text-warning">
                {feetApart}
              </p>
            )}
            {revisionShown && (
              <Field label={t('motion.revision.label')} hint={t('motion.revision.hint')}>
                <SegmentedControl
                  fullWidth
                  options={[
                    { value: String(loadedRevision), label: t('motion.revision.old') },
                    { value: String(MOTION_REVISION), label: t('motion.revision.new') }
                  ]}
                  value={String(revision)}
                  onValueChange={(value) => setRevisionChoice(Number(value))}
                />
              </Field>
            )}
            {revisionUnknown && (
              <Callout compact tone="warning">
                {t(revision === INVALID_MOTION_REVISION ? 'motion.revision.invalid' : 'motion.revision.unknown')}
              </Callout>
            )}

            <Field label={t('motion.name.label')} hint={t('motion.name.hint')}>
              <Input value={name.value} maxLength={40} onChange={(event) => setName({ value: event.target.value, auto: false })} />
            </Field>

            <Field layout="inline" label={t('motion.preview.label')} hint={t('motion.preview.hint')}>
              <Switch checked={preview} onCheckedChange={setPreview} />
            </Field>

            <Field label={t('motion.saved.label')}>
              {file.recipes.length === 0 && bakedFrom !== undefined ? (
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm text-muted">{t('motion.saved.baked', { index: bakedFrom.index })}</p>
                  <Button size="sm" variant="secondary" onClick={() => shown.open({ versionId: bakedFrom.id })}>
                    {t('motion.saved.openSource', { index: bakedFrom.index })}
                  </Button>
                </div>
              ) : file.recipes.length === 0 ? (
                <p className="text-sm text-muted">
                  {fileClips.length > 0 ? t('motion.saved.fileOnly', { count: fileClips.length, names: fileClips.join(' · ') }) : t('motion.saved.none')}
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {file.recipes.map((recipe) => (
                    <li key={recipe.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium text-fg" title={recipe.name}>
                          {recipe.name}
                        </span>
                        <span className="truncate text-xs text-muted">
                          {t(MOTION_TEMPLATES[recipe.template].uses.includes('stride') ? 'motion.saved.item' : 'motion.saved.itemPart', { template: t(`motion.template.${recipe.template}.title`), speed: f.number(recipe.params.speed, 2), stride: f.number(recipe.params.stride, 2), sway: f.number(recipe.params.sway, 2) })}
                          {graph.humanoid && recipe.template !== 'part' && <> · {t(`motion.stance.${recipeStance(recipe)}`)}</>}
                        </span>
                        {graph.humanoid && recipe.template !== 'part' && recipe.stance === undefined && (
                          <span className="text-xs text-muted">
                            {t('motion.stance.legacy')}
                          </span>
                        )}
                        {graph.humanoid && newerFormulaFor(recipe.template, recipeRevision(recipe)) && (
                          <span className="text-xs text-muted">
                            {t('motion.revision.legacy')}
                          </span>
                        )}
                        {walkNotes.get(recipe.id)?.kind === 'refused' && (
                          <span className="text-xs text-warning">
                            {walkNotes.get(recipe.id)!.limit === null ? t(walkNotes.get(recipe.id)!.run ? 'motion.saved.runRefusedNone' : 'motion.saved.walkRefusedNone') : t(walkNotes.get(recipe.id)!.run ? 'motion.saved.runRefused' : 'motion.saved.walkRefused', { stride: f.number(recipe.params.stride, 2), limit: walkNotes.get(recipe.id)!.limit })}
                          </span>
                        )}
                        {walkNotes.get(recipe.id)?.kind === 'risk' && (
                          <span className="text-xs text-muted">
                            {walkNotes.get(recipe.id)!.limit === null ? t('motion.saved.walkRiskNone') : t('motion.saved.walkRisk', { limit: walkNotes.get(recipe.id)!.limit })}
                          </span>
                        )}
                        {!isKnownRevision(recipeRevision(recipe)) && (
                          <span className="text-xs text-warning">
                            {t(recipeRevision(recipe) === INVALID_MOTION_REVISION ? 'motion.revision.invalid' : 'motion.revision.unknown')}
                          </span>
                        )}
                        {partTargetMissing(graph, recipe.template, normaliseParams(recipe.template, recipe.params)) && (
                          <span className="text-xs text-warning">
                            {t('motion.saved.missingPart', { part: t(`motion.param.part.${normaliseParams(recipe.template, recipe.params).part}`) })}
                          </span>
                        )}
                        {standIns.has(recipe.name) && (
                          <span className="text-xs text-muted">
                            {t('motion.saved.fileStandsIn', { name: recipe.name })}
                          </span>
                        )}
                      </div>
                      <Button size="sm" variant="ghost" aria-label={t('motion.saved.edit')} disabled={busy || !isKnownRevision(recipeRevision(recipe))} onClick={() => loadRecipe(recipe)}>
                        <Pencil aria-hidden />
                      </Button>
                      <ConfirmDialog
                        tone="danger"
                        trigger={
                          <Button size="sm" variant="ghost" aria-label={t('motion.saved.remove')} disabled={busy}>
                            <Trash2 aria-hidden />
                          </Button>
                        }
                        title={t('motion.removeTitle', { name: recipe.name })}
                        description={t('motion.removeBody')}
                        confirmLabel={t('motion.saved.remove')}
                        onConfirm={() => removeRecipe(recipe)}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </Field>

            {stale && (
              <Callout
                compact
                tone="warning"
                title={t('motion.staleTitle')}
                action={
                  <Button size="sm" variant="secondary" loading={rereading} disabled={busy} onClick={() => void rereadMotions()}>
                    {t('motion.reread')}
                  </Button>
                }
              >
                {t('motion.staleBody')}
              </Callout>
            )}
            <Field label={t('motion.imported.label')} hint={t('motion.imported.hint')}>
              {(file.imported ?? []).length === 0 ? (
                <p className="text-sm text-muted">
                  {t('motion.imported.none')}
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {(file.imported ?? []).map((clip) => (
                    <li key={clip.id} className="flex items-center justify-between gap-2 rounded-md border border-line px-3 py-2">
                      <div className="flex min-w-0 flex-col">
                        <span className="truncate text-sm font-medium text-fg" title={clip.name}>
                          {clip.name}
                        </span>
                        <span className="truncate text-xs text-muted">{t('motion.imported.item', { source: clip.source, duration: f.number(Math.max(0, clip.keys - 1) / clip.fps, 1), tracks: new Set(clip.tracks.map((track) => track.joint)).size })}</span>
                      </div>
                      <ConfirmDialog
                        tone="danger"
                        trigger={
                          <Button size="sm" variant="ghost" aria-label={t('motion.imported.remove')} disabled={busy}>
                            <Trash2 aria-hidden />
                          </Button>
                        }
                        title={t('motion.removeTitle', { name: clip.name })}
                        description={t('motion.removeBody')}
                        confirmLabel={t('motion.imported.remove')}
                        onConfirm={() => removeImported(clip)}
                      />
                    </li>
                  ))}
                </ul>
              )}
              <p className={cn('mt-1.5 text-xs', (file.imported ?? []).length >= IMPORTED_MAX ? 'text-warning' : 'text-muted')}>
                {(file.imported ?? []).length >= IMPORTED_MAX ? t('motion.capacity.full', { max: IMPORTED_MAX }) : t('motion.capacity.count', { count: (file.imported ?? []).length, max: IMPORTED_MAX })}
              </p>
              {attachedFiles.length > 0 && (
                <div className="mt-2 flex flex-col gap-1.5">
                  <p className="text-xs text-muted">{t('motion.attached.label')}</p>
                  {attachedFiles.map((entry) => {
                    const label = fileLabel(entry)
                    const got = importedFrom(entry)
                    return (
                      <div key={entry.path} className="flex items-center gap-2 rounded-md border border-line px-3 py-1.5">
                        <Paperclip aria-hidden className="size-3.5 shrink-0 text-muted" />
                        <div className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm text-fg" title={label}>
                            {label}
                          </span>
                          <span className="truncate text-xs text-muted">{got.length > 0 ? t('motion.attached.imported', { names: f.list(got.map((c) => c.name)) }) : t('motion.attached.notImported', { format: (entry.format ?? '').toUpperCase(), size: f.bytes(entry.bytes) })}</span>
                        </div>
                        <Button size="sm" variant="secondary" loading={importAttached.loading} disabled={busy} onClick={() => void importAttached.run(entry.path)}>
                          {got.length > 0 ? t('motion.attached.again') : t('motion.attached.import')}
                        </Button>
                        <RemoveMotionFile name={label} disabled={busy} onRemove={() => removeAttached.run(entry.path)} />
                      </div>
                    )
                  })}
                </div>
              )}
              <div className="mt-2 flex flex-col gap-2">
                <Button variant="secondary" size="sm" leadingIcon={<FileUp aria-hidden />} loading={importMotions.loading} disabled={busy} onClick={() => void importMotions.run()}>
                  {t('motion.imported.add')}
                </Button>
                {(file.imported ?? []).length > 0 && (
                  <Button
                    variant="secondary"
                    size="sm"
                    leadingIcon={<RefreshCw aria-hidden />}
                    loading={computeRefresh.loading}
                    disabled={busy || mapping.dirty}
                    title={mapping.dirty ? t('motion.refresh.mappingDirty') : undefined}
                    onClick={() => void computeRefresh.run()}
                  >
                    {t('motion.refresh.action')}
                  </Button>
                )}
                {refresh !== null && (
                  <Callout
                    compact
                    tone={refresh.plan.every((item) => item.status === 'match') ? 'info' : 'warning'}
                    title={t('motion.refresh.planTitle')}
                  >
                    <div className="flex flex-col gap-1.5">
                      <span>{t('motion.refresh.plan', { updated: refresh.tracks.size, total: refresh.plan.length })}</span>
                      {refresh.plan
                        .filter((item) => item.status !== 'match')
                        .map((item) => (
                          <span key={item.id} className="text-xs">
                            {t(`motion.refresh.status.${item.status}`, { name: item.name, source: item.source, reason: item.reason ?? '' })}
                          </span>
                        ))}
                      {refreshMissing.length > 0 && <span className="text-xs">{t('motion.imported.missingRoles', { roles: f.list(refreshMissing.map((part) => partName(part, t))) })}</span>}
                      {refreshFallbacks.length > 0 && <span className="text-xs">{t('motion.refresh.fallbacks', { joints: f.list(refreshFallbacks) })}</span>}
                      {refresh.loops.length > 0 && (
                        <label className="flex items-start gap-2 text-xs">
                          <Switch checked={fixLoops} onCheckedChange={setFixLoops} />
                          <span>{t('motion.refresh.loops', { list: f.list(refresh.loops.map((fix) => t(fix.after ? 'motion.refresh.loopOn' : 'motion.refresh.loopOff', { name: fix.name }))) })}</span>
                        </label>
                      )}
                      <span className="text-xs text-muted">{t('motion.refresh.keeps')}</span>
                      <div className="flex gap-2">
                        <Button size="sm" variant="primary" loading={saveRefresh.loading} disabled={busy || (refresh.tracks.size === 0 && !(fixLoops && refresh.loops.length > 0))} onClick={() => void saveRefresh.run(refresh)}>
                          {t('motion.refresh.save')}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={saveRefresh.loading} onClick={() => setRefresh(null)}>
                          {t('motion.refresh.cancel')}
                        </Button>
                      </div>
                    </div>
                  </Callout>
                )}
                {importReport !== null && (
                  <Callout compact tone={importReport.missing.length === 0 ? 'success' : 'info'}>
                    {t('motion.imported.report', { count: importReport.count, paired: importReport.paired })}
                    {importReport.missing.length > 0 && <span> {t('motion.imported.missingRoles', { roles: f.list(importReport.missing.map((part) => partName(part, t))) })}</span>}
                    {importReport.fallbacks.length > 0 && <span> {t('motion.imported.fallbacks', { joints: f.list(importReport.fallbacks) })}</span>}
                  </Callout>
                )}
                <p className="text-xs text-muted">{t('motion.imported.mixamo')}</p>
              </div>
            </Field>

            <Callout
              compact
              tone="info"
              title={t('motion.readyMade.title')}
              action={
                <Button size="sm" variant="ghost" onClick={() => shown.setWhere({ module: 'rig' })}>
                  {t('motion.readyMade.go')}
                </Button>
              }
            >
              {t('motion.readyMade.description')}
            </Callout>
          </>
        )}
        {/* in the footer of a taller window */}
        <div className="order-last hidden flex-col gap-2 [@media(max-height:760px)]:flex">{fileActions}</div>
      </div>
    </PanelShell>
  )
}
