import path from 'node:path'
import { isId } from '@shared/common'
import type { AssetId, Clock, IdGenerator, IsoDateTime, Logger, VersionId } from '@shared/common'
import type { AssetVersion, QualityReport, RigSkipped, VersionOp } from '@shared/domain/asset'
import type { AssetNaming, GenerateInput, Job, JobRequest, JobStep } from '@shared/domain/job'
import { importSlug, requestSlug } from '@shared/naming'
import type { AcceptanceGate } from '@shared/domain/preflight'
import { ASSET_PROFILES } from '@shared/data/presets'
import type { AssetTypeId, PlatformProfile, PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import type { Model3dProviderId, TaskSnapshot } from '@shared/domain/provider'
import type { JobEngineDeps, JobLibrary, JobProviders } from '../deps'
import type { InputResolver } from '../inputs'
import type { SharedPoller } from '../poller'
import type { StagedVersion } from '../../library/types'
import type { InspectRequest } from '../../mesh/types'
import type { JobStore, StepContext } from '../types'
import type { FrozenPreset } from '../runState'
import type { ProviderContext } from '../../providers/model3d/types'

/** Succeeded snapshots for the download step. In memory only: their URLs are short-lived. */
export interface SnapshotCache {
  put(key: string, snapshot: TaskSnapshot): void
  take(key: string, maxAgeMs: number): TaskSnapshot | null
}

export function createSnapshotCache(clock: Clock): SnapshotCache {
  const entries = new Map<string, { snapshot: TaskSnapshot; at: number }>()
  return {
    put(key, snapshot) {
      entries.set(key, { snapshot, at: clock.now() })
    },
    take(key, maxAgeMs) {
      const entry = entries.get(key)
      entries.delete(key)
      return entry !== undefined && clock.now() - entry.at <= maxAgeMs ? entry.snapshot : null
    }
  }
}

export interface RunnerDeps {
  log: Logger
  clock: Clock
  ids: IdGenerator
  library: JobLibrary
  providers: JobProviders
  net: JobEngineDeps['net']
  jobFiles: string
  presets: JobEngineDeps['presets']
  mesh: JobEngineDeps['mesh']
  unity: JobEngineDeps['unity']
  preflight: JobEngineDeps['preflight']
  appInfo: JobEngineDeps['appInfo']
  settings: JobEngineDeps['settings']
  store: JobStore
  poller: SharedPoller
  inputs: InputResolver
  snapshots: SnapshotCache
  lifetime: AbortSignal
  tx<T>(fn: () => T): T
  accepted(provider: Model3dProviderId): void
  creationDelay(provider: Model3dProviderId): number
  /** the batch was stopped: no new billed creation, the step ends `held` */
  billingHeld(job: Job, step: JobStep): boolean
  converter: JobEngineDeps['converter']
}

/** The region fixed at creation replaces the region setting. A chained request follows the region of its task. */
export function jobProviderContext(providers: Pick<JobProviders, 'context'>, job: Pick<Job, 'regions'>, provider: Model3dProviderId, signal: AbortSignal): ProviderContext {
  const ctx = providers.context(provider, signal)
  const region = job.regions?.[provider]
  return region === undefined ? ctx : { ...ctx, settings: { ...ctx.settings, region } }
}

export function resolvePreset(deps: Pick<RunnerDeps, 'presets' | 'log'>, selection: PresetSelection | null): ResolvedPreset | null {
  if (selection === null) return null
  try {
    return deps.presets.resolve(selection)
  } catch (error) {
    deps.log.warn('Could not resolve the preset, continuing without its limits', error)
    return null
  }
}

function presetKey(selection: PresetSelection): string {
  const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stable)
    if (typeof value !== 'object' || value === null) return value
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stable((value as Record<string, unknown>)[key])])
    )
  }
  return JSON.stringify(stable(selection))
}

function presetSelectionsOf(request: JobRequest): PresetSelection[] {
  switch (request.kind) {
    case 'generate':
      return request.preset === null ? [] : [request.preset]
    case 'modelOp':
    case 'import':
      return request.postprocess?.preset != null ? [request.postprocess.preset] : []
    case 'postprocess':
      return request.stage.preset === null ? [] : [request.stage.preset]
    case 'deliver':
      return []
  }
}

function freezeOne(deps: Pick<RunnerDeps, 'presets' | 'log'>, selection: PresetSelection, at: IsoDateTime): FrozenPreset {
  const resolved = resolvePreset(deps, selection)
  const platform = resolved === null ? null : (deps.presets.tables().platforms.find((row) => row.id === resolved.platform) ?? null)
  return { key: presetKey(selection), selection, resolved, platform, at }
}

export function freezePresets(deps: Pick<RunnerDeps, 'presets' | 'log'>, request: JobRequest, at: IsoDateTime): FrozenPreset[] {
  const out: FrozenPreset[] = []
  for (const selection of presetSelectionsOf(request)) {
    const key = presetKey(selection)
    if (!out.some((entry) => entry.key === key)) out.push(freezeOne(deps, selection, at))
  }
  return out
}

/** As frozen at creation. Jobs of older versions resolve it now and freeze it. */
export function jobPreset(deps: Pick<RunnerDeps, 'presets' | 'log' | 'clock'>, ctx: Pick<StepContext, 'state' | 'saveState'>, selection: PresetSelection | null): { resolved: ResolvedPreset | null; platform: PlatformProfile | null } {
  if (selection === null) return { resolved: null, platform: null }
  const frozen = ctx.state.engine.presets
  const key = presetKey(selection)
  const known = frozen.find((entry) => entry.key === key)
  if (known !== undefined) return { resolved: known.resolved, platform: known.platform }
  const entry = freezeOne(deps, selection, new Date(deps.clock.now()).toISOString())
  frozen.push(entry)
  ctx.saveState()
  return { resolved: entry.resolved, platform: entry.platform }
}

function typeLabelEn(assetType: AssetTypeId | null): string | null {
  return assetType === null ? null : (ASSET_PROFILES.find((profile) => profile.id === assetType)?.en ?? null)
}

/** From the display name and the brief, or the prompt when there is no brief. */
export function slugForNewAsset(naming: Pick<AssetNaming, 'name' | 'brief'>, input: GenerateInput, assetType: AssetTypeId | null): string {
  return requestSlug(naming, input, typeLabelEn(assetType))
}

export function slugForImport(name: string, fileStem: string, assetType: AssetTypeId | null): string {
  return importSlug(name, fileStem, typeLabelEn(assetType))
}

export function stagedName(staged: StagedVersion, absPath: string): string {
  return path.relative(staged.dir, absPath).split(path.sep).join('/')
}

/** Parses `…/assets/<assetId>/<versionId>`. */
function idsOfStagedDir(dir: string): { assetId: AssetId; versionId: VersionId } | null {
  const parts = dir.replace(/\\/g, '/').replace(/\/+$/, '').split('/')
  const versionId = parts[parts.length - 1]
  const assetId = parts[parts.length - 2]
  if (!isId('ver', versionId) || !isId('ast', assetId)) return null
  return { assetId, versionId }
}

/** Returns the version a crashed run of this step already committed, else removes its leftover folder. */
export async function recoverStaged(deps: Pick<RunnerDeps, 'library' | 'log'>, ctx: StepContext): Promise<AssetVersion | null> {
  const dir = ctx.state.stagedDir
  if (dir === null) return null
  const ids = idsOfStagedDir(dir)
  if (ids !== null) {
    const existing = deps.library.getVersion(ids.versionId)
    if (existing !== null && existing.jobId === ctx.job.id) return existing
    if (existing === null) {
      try {
        await deps.library.abortVersion({ ...ids, newAsset: deps.library.getAsset(ids.assetId) === null, dir })
      } catch (error) {
        deps.log.warn('Could not remove a leftover staging directory', error)
      }
    }
  }
  ctx.state.stagedDir = null
  ctx.saveState()
  return null
}

/** In memory. The engine persists `lastVersionId` and `stagedDir` together with the step's success. */
export function recordVersion(ctx: StepContext, version: AssetVersion): void {
  ctx.job.assetId = version.assetId
  if (!ctx.job.versionIds.includes(version.id)) ctx.job.versionIds.push(version.id)
}

/** From the job's `rig_skipped` notice, else from the source version. null for rig and animate results. */
export function rigSkippedFor(job: Job, source: AssetVersion | null, op: VersionOp): RigSkipped | null {
  if (op === 'rig' || op === 'animate') return null
  const notice = job.notices?.find((n): n is Extract<NonNullable<Job['notices']>[number], { type: 'rig_skipped' }> => n.type === 'rig_skipped')
  return notice !== undefined ? { error: notice.error } : (source?.rigSkipped ?? null)
}

/** null = neutral thresholds */
export function inspectLimits(resolved: ResolvedPreset | null): InspectRequest['limits'] {
  if (resolved === null) return null
  return {
    triangleBudgetMax: resolved.tris.max,
    textureMaxSize: resolved.texture.px,
    materialsMax: resolved.materialsMax,
    bonesMax: resolved.rig.bonesMax,
    influencesMax: resolved.rig.influencesMax,
    maxVertsPerMesh: resolved.local.maxVertsPerMesh,
    minTexelDensityPxPerM: null
  }
}

/** A failed inspection is logged and the version committed without statistics. */
export async function inspectGlb(
  deps: Pick<RunnerDeps, 'mesh' | 'log'>,
  absPath: string,
  resolved: ResolvedPreset | null
): Promise<QualityReport | null> {
  try {
    return await deps.mesh.inspect({ path: absPath, limits: inspectLimits(resolved) })
  } catch (error) {
    deps.log.warn('Model inspection failed, committing without statistics', error)
    return null
  }
}

export async function storeAcceptance(
  deps: Pick<RunnerDeps, 'preflight' | 'library' | 'log'>,
  version: AssetVersion,
  resolved: ResolvedPreset | null,
  gates: AcceptanceGate[]
): Promise<void> {
  try {
    const acceptance = deps.preflight.acceptance({ version, quality: version.quality, preset: resolved, gates })
    await deps.library.setAnalysis(version.id, { acceptance })
  } catch (error) {
    deps.log.warn('Acceptance grading failed', error)
  }
}
