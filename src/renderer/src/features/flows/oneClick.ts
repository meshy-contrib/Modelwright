// `jobs:create` rejects on failing block rows and on two missing confirmations: content rights (PF-ACC-04) and a cost
// above `defaults.confirmCostAboveCredits` (PF-ACC-03). Warnings do not reject.

import { detailsOf } from '@shared/common'
import type { AssetId, FolderId } from '@shared/common'
import type { AssetCategory } from '@shared/domain/asset'
import type { ImageFinding } from '@shared/domain/image'
import { ASSET_PROFILES } from '@shared/data/presets'
import type { DeliveryOptions } from '@shared/domain/engine'
import { ASSET_BRIEF_MAX } from '@shared/domain/job'
import { STANDARD_BASE_MOTIONS } from '@shared/domain/job'
import type { AssetNaming, BaseMotionsStage, GenerateInput, GenerateJobRequest, Job } from '@shared/domain/job'
import { requestSlug } from '@shared/naming'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { PreflightAcks, PreflightCheck, PreflightReport } from '@shared/domain/preflight'
import type { PresetInputMode, PresetSelection, ProviderPresetMapping, ResolvedPreset } from '@shared/domain/preset'
import type { DirectorWarning, ImageReview } from '@shared/domain/prompt'
import type { ChainOpSpec, Model3dProviderId } from '@shared/domain/provider'
import type { AppSettings } from '@shared/domain/settings'
import { invoke, isIpcError } from '@/ipc/client'
import { automaticDelivery, findProject } from '@/stores/engine'

export interface GenerateIntent {
  provider: Model3dProviderId
  input: GenerateInput
  selection: PresetSelection
  name: string
  /** Absent / null = derived from name and brief (`requestSlug`). */
  slug?: string | null
  /** The user's prompt before any rewriting, or the picture's file name. */
  brief?: string | null
  category?: AssetCategory | null
  tags?: string[]
  /** null = 未归类, undefined = by provenance */
  folderId?: FolderId | null
  /** Adds a version to this asset. */
  targetAssetId?: AssetId | null
  postprocess?: boolean
  baseMotions?: boolean
  /** undefined = `defaultDeliveryTarget`, null = no delivery. */
  deliverTo?: string | null
}

export interface BuiltRequest {
  request: GenerateJobRequest
  mapping: ProviderPresetMapping
  resolved: ResolvedPreset
  deliverTo: string | null
}

export type SubmitOutcome =
  | { status: 'submitted'; job: Job; report: PreflightReport }
  | { status: 'blocked'; report: PreflightReport }
  /** Submit again with `acks` (`contentRights: true`, `costAmount: report.cost?.max`). */
  | { status: 'needs_confirmation'; report: PreflightReport; rights: boolean; cost: boolean }

function inputModeOf(input: GenerateInput): PresetInputMode {
  if (input.mode === 'multiview') {
    const views = (Object.keys(input.views) as Array<keyof typeof input.views>).filter((slot) => input.views[slot] !== undefined)
    return { mode: 'multiview', views }
  }
  return { mode: input.mode }
}

/** One-click project, else the pinned one, else that of the only connected editor. */
async function defaultDeliveryTarget(settings: AppSettings): Promise<string | null> {
  const { deliver, projectPath } = settings.defaults.oneClick
  if (!deliver) return null
  if (projectPath !== null) return projectPath
  const { projects, missing } = await invoke('engine:projects', { refresh: false })
  return automaticDelivery(projects, null, missing).path
}

/** Simple view: a rigged result goes out as GLB (Generic rig, no paid FBX conversion) when the project can import it. */
async function automaticDeliveryOptions(settings: AppSettings, projectPath: string, chain: readonly ChainOpSpec[]): Promise<DeliveryOptions> {
  const options = settings.unity.delivery
  if (settings.ui.advanced || options.format !== 'auto') return options
  if (!chain.some((spec) => spec.op === 'rig')) return options
  try {
    const { projects } = await invoke('engine:projects', { refresh: false })
    const project = findProject(projects, projectPath)
    if (project === undefined || project.prefs.format !== 'auto' || project.gltfImporter.id === 'none') return options
    return { ...options, format: 'glb' }
  } catch {
    // no project list, keep the settings
    return options
  }
}

/** idle / walk / wave for humanoid rigs. They are baked into a GLB, so an FBX rig is converted first (`derive`). */
export function baseMotionsFor(resolved: Pick<ResolvedPreset, 'rig'>, chain: readonly ChainOpSpec[]): BaseMotionsStage | null {
  if (resolved.rig?.apply !== true || resolved.rig.kind !== 'humanoid') return null
  const rig = chain.find((spec): spec is Extract<ChainOpSpec, { op: 'rig' }> => spec.op === 'rig')
  if (rig === undefined) return null
  return rig.outFormat === 'glb' ? { ...STANDARD_BASE_MOTIONS, templates: [...STANDARD_BASE_MOTIONS.templates] } : { ...STANDARD_BASE_MOTIONS, templates: [...STANDARD_BASE_MOTIONS.templates], derive: 'glb' }
}

export async function buildGenerateRequest(intent: GenerateIntent, settings: AppSettings): Promise<BuiltRequest> {
  const { resolved, mapping } = await invoke('presets:map', { selection: intent.selection, provider: intent.provider, input: inputModeOf(intent.input) })
  const deliverTo = intent.deliverTo === undefined ? await defaultDeliveryTarget(settings) : intent.deliverTo
  const postprocess = intent.postprocess ?? settings.defaults.oneClick.postprocess
  const brief = (intent.brief ?? '').trim().slice(0, ASSET_BRIEF_MAX)
  const naming: AssetNaming = {
    name: intent.name,
    slug: intent.slug ?? requestSlug({ name: intent.name, brief: brief.length > 0 ? brief : null }, intent.input, ASSET_PROFILES.find((profile) => profile.id === intent.selection.assetType)?.en ?? null),
    ...(brief.length > 0 ? { brief } : {}),
    category: intent.category ?? null,
    tags: intent.tags ?? [],
    folderId: intent.folderId
  }
  const request: GenerateJobRequest = {
    kind: 'generate',
    provider: intent.provider,
    input: intent.input,
    params: mapping.params,
    preset: intent.selection,
    chain: mapping.chain,
    postprocess: postprocess ? { overrides: NO_POSTPROCESS_OVERRIDES } : null,
    deliver: deliverTo === null ? null : { projectPath: deliverTo, options: await automaticDeliveryOptions(settings, deliverTo, mapping.chain) },
    motions: intent.baseMotions === false ? null : baseMotionsFor(resolved, mapping.chain),
    naming,
    targetAssetId: intent.targetAssetId ?? null,
    batch: null,
    acks: null
  }
  return { request, mapping, resolved, deliverTo }
}

export function runPreflight(
  request: GenerateJobRequest,
  imageFindings: ImageFinding[],
  director: { warnings: DirectorWarning[]; imageReviews: ImageReview[] } | null = null
): Promise<PreflightReport> {
  return invoke('preflight:run', { request, imageFindings, director })
}

/** The rows that stop a submission. The missing cost confirmation (PF-ACC-03) is asked for in a dialog. */
export function blockingChecks(report: PreflightReport): PreflightCheck[] {
  return report.checks.filter((check) => check.status === 'fail' && check.severity === 'block' && check.id !== 'PF-ACC-03')
}

/** `AppError.details.checks` */
function refusedChecks(thrown: unknown): string[] | null {
  if (!isIpcError(thrown, 'validation')) return null
  const checks = detailsOf(thrown.error)['checks']
  return Array.isArray(checks) ? checks.filter((id): id is string => typeof id === 'string') : null
}

/** `acks` = what the user confirmed after `needs_confirmation`. */
export async function submitChecked(report: PreflightReport, acks: PreflightAcks | null = null): Promise<SubmitOutcome> {
  if (blockingChecks(report).length > 0) return { status: 'blocked', report }
  const fixed = report.fixedRequest
  const request = acks === null ? fixed : { ...fixed, acks }
  try {
    const { job } = await invoke('jobs:create', { request })
    return { status: 'submitted', job, report }
  } catch (thrown) {
    const checks = refusedChecks(thrown)
    if (checks === null || checks.length === 0) throw thrown
    const rights = checks.includes('PF-ACC-04')
    const cost = checks.includes('PF-ACC-03')
    // another block appeared since the pre-flight, a confirmation does not clear it
    if (checks.some((id) => id !== 'PF-ACC-04' && id !== 'PF-ACC-03')) throw thrown
    return { status: 'needs_confirmation', report, rights, cost }
  }
}

export async function oneClick(intent: GenerateIntent, imageFindings: ImageFinding[], settings: AppSettings): Promise<SubmitOutcome & { built: BuiltRequest }> {
  const built = await buildGenerateRequest(intent, settings)
  const report = await runPreflight(built.request, imageFindings)
  return { ...(await submitChecked(report)), built }
}
