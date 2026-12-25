// `download` step: collects the outputs of the cloud step before it into a staged folder and commits one AssetVersion.
// When the commit fails, the files are kept in `<jobFiles>/<job>/<cloud step>/.kept-result` with their sizes and
// SHA-256, and a retry registers that copy.

import { copyFile, mkdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MOTIONS_FILE_NAME } from '@shared/motion/recipe'
import { AppFailure, detailsOf, failure, toAppError, toSlug } from '@shared/common'
import type { AppError, AssetId, VersionId } from '@shared/common'
import { ASSET_TYPE_CATEGORY, VERSION_FILES, factsOfVersion } from '@shared/domain/asset'
import type { AssetFlags, AssetKind, AssetVersion, VersionOp, VersionProvenance } from '@shared/domain/asset'
import type { Job, JobNotice, JobStep } from '@shared/domain/job'
import type { PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import { RIG_TYPES, isGenerateRequest, keptStageOf, upstreamFactsAfter } from '@shared/domain/provider'
import type { CloudRequest, CollectedFile, RigType, TaskSnapshot } from '@shared/domain/provider'
import { expiryPassed, expiryText, handleExpiry, retentionEvidence } from '@shared/domain/retention'
import { importScaleOf, rigRestoreFactor, scaleGlbRoots } from '../../library/glbScale'
import { measureFbx, scaleFbxUnits, sortedSizes } from '../../library/fbxScale'
import { hashFile } from '../../library/fsx'
import { splitRelative } from '../../library/paths'
import type { CommitVersionInput, NewAssetFields, StagedFile, StagedVersion } from '../../library/types'
import { isAbort, iso, libraryImageIdsOf, stepKey } from '../model'
import type { StepContext, StepOutcome, StepRunner } from '../types'
import { inspectGlb, jobPreset, recordVersion, recoverStaged, rigSkippedFor, slugForNewAsset, stagedName, storeAcceptance } from './shared'
import type { RunnerDeps } from './shared'
import { removeTree } from '@main/fsRemove'

const STAGE_FILES_TIMEOUT_MS = 90_000
const KEPT_DIR = '.kept-result'
const KEPT_RECORD = 'result.json'

/** Written last: when the record exists, the kept copy is complete. */
export function keptResultRecord(jobFiles: string, jobId: string, cloudStepId: string): string {
  return path.join(jobFiles, jobId, cloudStepId, KEPT_DIR, KEPT_RECORD)
}

interface KeptResult {
  taskId: string
  provider: string
  snapshot: TaskSnapshot
  collected: Array<{ name: string; role: CollectedFile['role']; primary: boolean; format: string; bytes: number; sha256: string; label: string | null }>
  files: Array<{ name: string; bytes: number; sha256: string }>
}

const SECOND_MODEL_ROLES: readonly string[] = ['model_alt', 'pbr_model', 'base_model']
const FORMAT_NAME = /^[a-z0-9]{1,8}$/
const UNNAMED_FORMAT = '3d'

/** Model formats the collector skipped. The label names the format where the link does not (an OBJ in a zip). */
async function skippedFormats(dir: string): Promise<string[]> {
  let record: unknown
  try {
    record = JSON.parse(await readFile(path.join(dir, VERSION_FILES.taskRecord), 'utf8'))
  } catch {
    return []
  }
  const skipped = typeof record === 'object' && record !== null ? (record as { skipped?: unknown }).skipped : undefined
  if (!Array.isArray(skipped)) return []
  const formats: string[] = []
  for (const entry of skipped) {
    if (typeof entry !== 'object' || entry === null) continue
    const { role, label, format } = entry as { role?: unknown; label?: unknown; format?: unknown }
    if (typeof role !== 'string' || !SECOND_MODEL_ROLES.includes(role)) continue
    const named = [label, format].map((value) => (typeof value === 'string' ? value.toLowerCase() : '')).find((value) => FORMAT_NAME.test(value))
    const name = named ?? UNNAMED_FORMAT
    if (!formats.includes(name)) formats.push(name)
  }
  return formats
}

/** The converted file is an export next to the kept primary. */
function fileRole(file: CollectedFile, isConvert: boolean): StagedFile['role'] {
  if (path.basename(file.path) === VERSION_FILES.taskRecord) return 'task_record'
  if (file.primary) return isConvert ? 'model_export' : 'model'
  switch (file.role) {
    case 'model':
    case 'model_alt':
    case 'pbr_model':
    case 'rig':
      return 'model_export'
    case 'base_model':
      return 'model_source'
    case 'texture':
      return 'texture'
    case 'animation':
      return 'animation'
    case 'thumbnail':
    case 'preview':
      return 'preview'
    case 'splat':
    case 'mask':
    case 'other':
      return 'other'
  }
}

function modelOf(request: CloudRequest): string | null {
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return request.params.model
    case 'texture':
    case 'rig':
    case 'segment':
      return request.model
    default:
      return null
  }
}

function promptOf(request: CloudRequest): string | null {
  if (request.op === 'text_to_3d') return request.prompt
  if (request.op === 'texture' && request.prompt.kind === 'text') return request.prompt.text
  return null
}

function pbrAfter(request: CloudRequest, parent: AssetVersion | null): boolean {
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return request.params.pbr
    case 'texture':
      return request.pbr
    case 'remesh':
      return (parent?.flags.pbr ?? false) && request.bakeTextures
    default:
      return parent?.flags.pbr ?? false
  }
}

function rigTypeAfter(request: CloudRequest, snapshot: TaskSnapshot, parent: AssetVersion | null): RigType | null {
  const reported = snapshot.info['rigType']
  const known = RIG_TYPES.find((t) => t === reported)
  if (known !== undefined) return known
  if (request.op === 'rig') return request.rigType === 'auto' ? null : request.rigType
  if (request.op === 'animate' || request.op === 'convert') return parent?.provenance?.rigType ?? null
  return null
}

function partNamesAfter(request: CloudRequest, snapshot: TaskSnapshot, parent: AssetVersion | null): string[] | null {
  const reported = snapshot.info['partNames']
  if (Array.isArray(reported)) {
    const names = reported.filter((n): n is string => typeof n === 'string')
    if (names.length > 0) return names
  }
  // rebuilt geometry drops the parts
  return request.op === 'texture' || request.op === 'convert' ? (parent?.provenance?.partNames ?? null) : null
}

function primaryFallbackOf(snapshot: TaskSnapshot): { wanted: string; got: string } | null {
  const value = snapshot.info['primaryFallback']
  if (typeof value !== 'object' || value === null) return null
  const { wanted, got } = value as { wanted?: unknown; got?: unknown }
  return typeof wanted === 'string' && typeof got === 'string' ? { wanted, got } : null
}

/** Unresolved, without a `previous` source. */
function recipeRequest(request: CloudRequest, parentId: VersionId | null): CloudRequest {
  switch (request.op) {
    case 'text_to_3d':
    case 'image_to_3d':
    case 'multiview_to_3d':
      return request
    default:
      if (request.source.kind !== 'previous' || parentId === null) return request
      return { ...request, source: { kind: 'version', versionId: parentId } }
  }
}

function presetSelectionOf(job: Job, parent: AssetVersion | null): PresetSelection | null {
  switch (job.request.kind) {
    case 'generate':
      return job.request.preset
    case 'modelOp':
      return job.request.postprocess?.preset ?? parent?.preset?.selection ?? null
    default:
      return parent?.preset?.selection ?? null
  }
}

function newAssetFields(job: Job, selection: PresetSelection | null, prompt: string | null): NewAssetFields {
  if (job.request.kind === 'generate') {
    const { naming, input, provider, batch } = job.request
    const name = naming.name.trim().length > 0 ? naming.name.trim() : job.title
    return {
      name,
      slug: naming.slug ?? slugForNewAsset(naming, input, selection?.assetType ?? null),
      category: naming.category ?? (selection !== null ? ASSET_TYPE_CATEGORY[selection.assetType] : 'prop'),
      assetType: selection?.assetType ?? null,
      tags: naming.tags,
      origin: input.mode,
      provider,
      prompt,
      batchId: batch?.batchId ?? null,
      ...(naming.folderId === undefined ? {} : { folderId: naming.folderId })
    }
  }
  return {
    name: job.title,
    slug: toSlug(job.title),
    category: 'prop',
    assetType: selection?.assetType ?? null,
    tags: [],
    origin: 'import',
    provider: job.provider,
    prompt,
    batchId: job.batchId
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch {
    return false
  }
}

export function createDownloadRunner(deps: RunnerDeps): StepRunner {
  const parentOf = (ctx: StepContext): AssetVersion | null =>
    ctx.state.lastVersionId === null ? null : deps.library.getVersion(ctx.state.lastVersionId)

  const copyParentModel = async (staged: StagedVersion, parent: AssetVersion, taken: ReadonlySet<string>): Promise<StagedFile> => {
    const source = deps.library.abs(parent.modelPath)
    const base = path.basename(parent.modelPath)
    const ext = path.extname(base)
    const name = taken.has(base) ? `${base.slice(0, base.length - ext.length)}.source${ext}` : base
    await copyFile(source, path.join(staged.dir, name))
    return { role: 'model', name, label: null }
  }

  /** Files of an earlier stage (a text motion's clip): the kept copies, else fetched now. */
  const bringStageFiles = async (
    ctx: StepContext,
    cloudStep: JobStep,
    snapshot: TaskSnapshot,
    staged: StagedVersion,
    provider: string
  ): Promise<{ files: StagedFile[]; notices: JobNotice[] }> => {
    const adapter = deps.providers.model3d(provider as never)
    const fetchFiles = adapter.stageFiles?.bind(adapter)
    const records = ctx.state.engine.stageFiles
    const record = records[cloudStep.id]
    if (fetchFiles === undefined && record === undefined) return { files: [], notices: [] }
    const at = iso(deps.clock.now())
    const keepDir = path.join(deps.jobFiles, ctx.job.id, cloudStep.id)
    if (record?.status === 'saved') {
      const out: StagedFile[] = []
      try {
        for (const file of record.files) {
          await copyFile(path.join(keepDir, file.name), path.join(staged.dir, file.name))
          out.push({ role: 'animation', name: file.name, label: file.label })
        }
        return { files: out, notices: [] }
      } catch (error) {
        ctx.log.warn('Saved files of the earlier stage are missing, downloading them again', error)
        for (const file of out) await rm(path.join(staged.dir, file.name), { force: true }).catch(() => undefined)
      }
    }
    if (fetchFiles === undefined) return { files: [], notices: [] }
    const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(STAGE_FILES_TIMEOUT_MS)])
    try {
      // fetched into the job folder first, which outlives the staging
      await mkdir(keepDir, { recursive: true })
      const kept = await fetchFiles(snapshot.handle, keepDir, deps.providers.context(adapter.id, signal))
      if (kept === null) return { files: [], notices: [] }
      records[cloudStep.id] = {
        taskId: kept.taskId,
        status: 'saved',
        files: kept.files.map((f) => ({ name: path.basename(f.path), bytes: f.bytes, sha256: f.sha256, format: f.format, label: f.label })),
        error: null,
        at
      }
      ctx.saveState()
      const out: StagedFile[] = []
      for (const f of kept.files) {
        const name = path.basename(f.path)
        await copyFile(f.path, path.join(staged.dir, name))
        out.push({ role: 'animation', name, label: f.label })
      }
      return { files: out, notices: [] }
    } catch (thrown) {
      if (ctx.signal.aborted) throw thrown
      const error = toAppError(thrown)
      const taskId = error.provider?.requestId ?? record?.taskId ?? snapshot.handle.taskId
      records[cloudStep.id] = { taskId, status: 'missing', files: [], error: error.message, at }
      ctx.saveState()
      ctx.log.warn('Could not download the files of the earlier stage', error)
      const code = error.provider?.code
      const reason = code === 'clip_expired' ? 'expired' : code === 'clip_gone' || error.kind === 'not_found' ? 'gone' : code === 'clip_link_missing' ? 'no_link' : 'failed'
      return { files: [], notices: [{ type: 'stage_file_missing', stepId: cloudStep.id, taskId, reason, at }] }
    }
  }

  const keptDirOf = (ctx: StepContext, cloudStep: JobStep): string => path.join(deps.jobFiles, ctx.job.id, cloudStep.id, KEPT_DIR)

  /** Copies what `collect` delivered into the job folder, record last. `moved`: delivered files set aside. */
  const keepResult = async (
    ctx: StepContext,
    cloudStep: JobStep,
    snapshot: TaskSnapshot,
    provider: string,
    staged: StagedVersion,
    collected: readonly CollectedFile[],
    moved: ReadonlyMap<string, string>
  ): Promise<void> => {
    const dir = keptDirOf(ctx, cloudStep)
    try {
      await removeTree(dir)
      const files: KeptResult['files'] = []
      const keep = async (name: string, source: string): Promise<{ bytes: number; sha256: string }> => {
        const dest = path.join(dir, 'files', ...splitRelative(name))
        await mkdir(path.dirname(dest), { recursive: true })
        await copyFile(source, dest)
        const digest = await hashFile(source)
        files.push({ name, ...digest })
        return digest
      }
      const kept: KeptResult['collected'] = []
      for (const f of collected) {
        const name = stagedName(staged, f.path)
        const digest = await keep(name, moved.get(f.path) ?? f.path)
        kept.push({ name, role: f.role, primary: f.primary, format: f.format, bytes: digest.bytes, sha256: digest.sha256, label: f.label })
      }
      const record = path.join(staged.dir, VERSION_FILES.taskRecord)
      if (!kept.some((f) => f.name === VERSION_FILES.taskRecord) && (await exists(record))) await keep(VERSION_FILES.taskRecord, record)
      const result: KeptResult = { taskId: snapshot.handle.taskId, provider, snapshot: { ...snapshot, outputs: [] }, collected: kept, files }
      await writeFile(path.join(dir, KEPT_RECORD), JSON.stringify(result, null, 2))
      ctx.log.info(`Result of task ${result.taskId} saved in the job folder`)
    } catch (error) {
      ctx.log.warn('Could not save the result in the job folder', error)
      await removeTree(dir).catch(() => undefined)
    }
  }

  const readKept = async (ctx: StepContext, cloudStep: JobStep, provider: string): Promise<KeptResult | null> => {
    const dir = keptDirOf(ctx, cloudStep)
    if (cloudStep.handle === null) return null
    let record: KeptResult
    try {
      record = JSON.parse(await readFile(path.join(dir, KEPT_RECORD), 'utf8')) as KeptResult
    } catch {
      if (await exists(dir)) await removeTree(dir).catch(() => undefined)
      return null
    }
    const drop = async (why: string): Promise<null> => {
      ctx.log.warn(`Saved result of step ${cloudStep.id} not used (${why}), downloading it again`)
      await removeTree(dir).catch(() => undefined)
      return null
    }
    if (record.taskId !== cloudStep.handle.taskId || record.provider !== provider) return drop('it belongs to another task')
    if (!Array.isArray(record.files) || !Array.isArray(record.collected) || !record.collected.some((f) => f.primary)) return drop('its record is damaged')
    const names = new Set<string>()
    for (const file of record.files) {
      try {
        splitRelative(file.name)
      } catch {
        return drop('its record names an unusable path')
      }
      const now = await hashFile(path.join(dir, 'files', ...file.name.split('/'))).catch(() => null)
      if (now === null || now.bytes !== file.bytes || now.sha256 !== file.sha256) return drop(`${file.name} does not match its record`)
      names.add(file.name)
    }
    if (record.collected.some((f) => !names.has(f.name))) return drop('its record is damaged')
    return record
  }

  const forgetKept = async (ctx: StepContext, cloudStep: JobStep): Promise<void> => {
    await removeTree(keptDirOf(ctx, cloudStep)).catch(() => undefined)
  }

  const finish = async (ctx: StepContext, version: AssetVersion, resolved: ResolvedPreset | null): Promise<StepOutcome> => {
    recordVersion(ctx, version)
    await storeAcceptance(deps, version, resolved, ['A'])
    ctx.report.update({ progress: 100, stage: null })
    return { status: 'succeeded', outputVersionId: version.id }
  }

  /** errors from the provider side, as opposed to local writes */
  const collectFailures = new WeakSet<object>()

  const produce = async (
    ctx: StepContext,
    planned: CloudRequest,
    cloudStep: JobStep,
    snapshot: TaskSnapshot,
    assetId: AssetId | null,
    kept: KeptResult | null
  ): Promise<StepOutcome> => {
    const { job } = ctx
    const adapter = deps.providers.model3d(planned.provider)
    const staged = await deps.library.beginVersion(assetId)
    ctx.state.stagedDir = staged.dir
    ctx.saveState()
    const parent = staged.newAsset ? null : parentOf(ctx)
    const isConvert = planned.op === 'convert' && parent !== null

    let input: CommitVersionInput
    let resolved: ResolvedPreset | null
    let notices: JobNotice[] = []
    let arrived: CollectedFile[] | null = null
    const originals = new Map<string, string>()
    const keepArrived = async (): Promise<void> => {
      if (arrived !== null && arrived.some((f) => f.primary)) await keepResult(ctx, cloudStep, snapshot, planned.provider, staged, arrived, originals)
    }
    try {
      let collected: CollectedFile[]
      if (kept !== null) {
        const keptDir = keptDirOf(ctx, cloudStep)
        for (const file of kept.files) {
          const dest = path.join(staged.dir, ...file.name.split('/'))
          await mkdir(path.dirname(dest), { recursive: true })
          await copyFile(path.join(keptDir, 'files', ...file.name.split('/')), dest)
        }
        collected = kept.collected.map((f) => ({ role: f.role, primary: f.primary, path: path.join(staged.dir, ...f.name.split('/')), format: f.format, bytes: f.bytes, sha256: f.sha256, label: f.label }))
        ctx.log.info(`Using the saved result of task ${kept.taskId}`)
      } else {
        try {
          collected = await adapter.collect(snapshot, staged.dir, deps.providers.context(adapter.id, ctx.signal), (p) => {
            ctx.report.update({
              bytes: { done: p.done, total: p.total },
              progress: p.total !== null && p.total > 0 ? Math.min(90, (p.done / p.total) * 90) : null,
              retrying: p.retrying ?? null
            })
          })
        } catch (thrown) {
          if (typeof thrown === 'object' && thrown !== null) collectFailures.add(thrown)
          throw thrown
        }
        arrived = collected
      }
      const primary = collected.find((f) => f.primary)
      if (primary === undefined) {
        throw failure('provider', 'The provider returned no model file for this task', '服务商未返回模型文件', 'プロバイダーからモデルファイルが返されませんでした')
      }
      ctx.report.update({ stage: 'committing', progress: 92, retrying: null })

      const files: StagedFile[] = collected.map((f) => ({ role: fileRole(f, isConvert), name: stagedName(staged, f.path), label: f.label }))
      const names = new Set(files.map((f) => f.name))
      if (!names.has(VERSION_FILES.taskRecord) && (await exists(path.join(staged.dir, VERSION_FILES.taskRecord)))) {
        files.push({ role: 'task_record', name: VERSION_FILES.taskRecord, label: null })
      }
      if (isConvert && parent !== null) {
        files.push(await copyParentModel(staged, parent, names))
        // same bones: the parent's motions and joint mapping carry over
        const motions = parent.files.find((f) => f.role === 'motion')
        if (motions !== undefined && !names.has(MOTIONS_FILE_NAME)) {
          await copyFile(deps.library.abs(motions.path), path.join(staged.dir, MOTIONS_FILE_NAME))
          files.push({ role: 'motion', name: MOTIONS_FILE_NAME, label: 'motions' })
        }
      }

      const selection = presetSelectionOf(job, parent)
      resolved = selection !== null && parent?.preset?.selection === selection ? (parent.preset?.resolved ?? null) : jobPreset(deps, ctx, selection).resolved

      const after = upstreamFactsAfter(planned, parent === null ? null : factsOfVersion(parent))
      let flags: AssetFlags
      let kind: AssetKind
      let stats = null
      let quality = null
      if (isConvert && parent !== null) {
        flags = { ...parent.flags }
        kind = parent.kind
        stats = parent.stats
        quality = parent.quality
      } else {
        flags = {
          textured: after.textured,
          pbr: pbrAfter(planned, parent),
          rigged: after.rigged,
          animated: after.animated,
          quad: after.quad,
          lods: false,
          collider: false,
          postprocessed: false
        }
        kind = after.animated ? 'animated' : after.rigged ? 'rigged' : 'static'
        // a quad request can be answered with a GLB, which cannot hold quads
        const fallback = primaryFallbackOf(snapshot)
        if (fallback !== null) {
          flags.quad = false
          deps.log.warn('Primary format differs from the requested one', { jobId: job.id, stepId: cloudStep.id, ...fallback })
        }
        // a kept Meshy preview has no textures and no PBR
        const kept = keptStageOf(snapshot.info)
        if (kept !== null) {
          flags.textured = flags.textured && kept.textured
          flags.pbr = flags.pbr && kept.pbr
        }
        // Tripo returns rigged models 1 m tall: undone with a scale node (GLB) or the unit factor (FBX)
        const sourceSize = parent?.stats?.size ?? null
        const importScale = importScaleOf(snapshot.info['importNormalization'])
        // Meshy rigs to a requested height (`height_meters`)
        const keepsSourceHeight = planned.op === 'rig' && (planned.heightMeters === null || (sourceSize !== null && Math.abs(planned.heightMeters / (sourceSize[1] ?? 1) - 1) <= 0.02))
        if (primary.format.toLowerCase() === 'glb') {
          quality = await inspectGlb(deps, primary.path, resolved)
          stats = quality?.stats ?? null
          const deliveredSize = stats?.size ?? null
          if (planned.op === 'rig' && keepsSourceHeight && sourceSize !== null && deliveredSize !== null) {
            const factor = rigRestoreFactor(sourceSize, deliveredSize, importScale)
            if (factor !== null) {
              const primaryName = stagedName(staged, primary.path)
              const rawName = primaryName.replace(/\.glb$/i, '') + '.provider.glb'
              const rawPath = path.join(staged.dir, rawName)
              await rename(primary.path, rawPath)
              originals.set(primary.path, rawPath)
              await writeFile(primary.path, scaleGlbRoots(new Uint8Array(await readFile(rawPath)), factor))
              files.push({ role: 'model_source', name: rawName, label: 'provider' })
              ctx.log.info('rig result rescaled to the source size', { factor })
              quality = await inspectGlb(deps, primary.path, resolved)
              stats = quality?.stats ?? null
            }
          }
        } else if (primary.format.toLowerCase() === 'fbx' && planned.op === 'rig' && keepsSourceHeight && sourceSize !== null) {
          // an FBX with node scales keeps its size
          let measured: ReturnType<typeof measureFbx> | null = null
          try {
            measured = measureFbx(new Uint8Array(await readFile(primary.path)))
          } catch (error) {
            ctx.log.warn('Could not measure the FBX rig result, size unchanged', error)
          }
          // sorted sizes: an FBX may use another up axis
          const factor = measured !== null && !measured.scaled && measured.size !== null && measured.unitOffset !== null ? rigRestoreFactor(sortedSizes(sourceSize), sortedSizes(measured.size), importScale) : null
          if (factor !== null) {
            const primaryName = stagedName(staged, primary.path)
            const rawName = primaryName.replace(/\.fbx$/i, '') + '.provider.fbx'
            const rawPath = path.join(staged.dir, rawName)
            await rename(primary.path, rawPath)
            originals.set(primary.path, rawPath)
            await writeFile(primary.path, scaleFbxUnits(new Uint8Array(await readFile(rawPath)), factor))
            files.push({ role: 'model_source', name: rawName, label: 'provider' })
            ctx.log.info('FBX rig result rescaled to the source size', { factor })
          }
        }
      }

      const extra = await bringStageFiles(ctx, cloudStep, snapshot, staged, planned.provider)
      files.push(...extra.files)
      notices = extra.notices
      const left = await skippedFormats(staged.dir)
      if (left.length > 0) notices = [...notices, { type: 'formats_skipped', stepId: ctx.step.id, formats: left, at: iso(deps.clock.now()) }]

      const prompt = promptOf(planned) ?? (planned.op === 'text_to_3d' ? null : (parent?.prompt ?? null))
      const op: VersionOp = isGenerateRequest(planned) ? 'generate' : planned.op
      const provenance: VersionProvenance = {
        provider: planned.provider,
        op: planned.op,
        model: modelOf(planned),
        handle: snapshot.handle,
        creditsUsed: snapshot.creditsUsed ?? cloudStep.cost.actual,
        ...((snapshot.creditsUsed !== null || snapshot.creditsPartial === true ? snapshot.creditsPartial === true : cloudStep.cost.partial === true)
          ? { creditsPartial: true as const }
          : {}),
        rigType: rigTypeAfter(planned, snapshot, parent),
        partNames: partNamesAfter(planned, snapshot, parent)
      }
      input = {
        staged,
        asset: staged.newAsset ? newAssetFields(job, selection, promptOf(planned)) : null,
        parentId: parent?.id ?? null,
        op,
        jobId: job.id,
        provenance,
        recipe: { kind: 'cloud', request: recipeRequest(planned, parent?.id ?? null) },
        prompt,
        inputImageIds: libraryImageIdsOf(planned),
        preset: selection !== null && resolved !== null ? { selection, resolved } : null,
        files,
        kind,
        flags,
        stats,
        quality,
        pipeline: null,
        rigSkipped: rigSkippedFor(job, parent, op),
        makeCurrent: true
      }
    } catch (error) {
      await keepArrived()
      await deps.library.abortVersion(staged).catch((e: unknown) => deps.log.warn('Could not remove a staging directory', e))
      ctx.state.stagedDir = null
      ctx.saveState()
      throw error
    }

    let version: AssetVersion
    try {
      version = await deps.library.commitVersion(input)
    } catch (error) {
      await keepArrived()
      await deps.library.abortVersion(staged).catch((e: unknown) => deps.log.warn('Could not remove a staging directory', e))
      ctx.state.stagedDir = null
      ctx.saveState()
      throw error
    }
    await removeTree(path.join(deps.jobFiles, job.id, cloudStep.id)).catch(() => undefined)
    await rmdir(path.join(deps.jobFiles, job.id)).catch(() => undefined)
    const outcome = await finish(ctx, version, resolved)
    return outcome.status === 'succeeded' && notices.length > 0 ? { ...outcome, notices } : outcome
  }

  return {
    kinds: ['download'],

    async run(ctx) {
      const { job, step } = ctx
      const cloudStep = job.steps[step.index - 1]
      const planned = cloudStep === undefined ? undefined : deps.store.stepPlan(job.id, cloudStep.id)?.cloud?.request
      if (cloudStep === undefined || cloudStep.handle === null || planned === undefined) {
        throw failure('internal', 'The cloud task information is missing, so nothing can be downloaded. Check the provider console before generating again.', '缺少云端任务的信息，无法下载。请先在服务商控制台核对，再决定是否重新生成。', 'クラウドタスクの情報がないため、ダウンロードできません。プロバイダーのコンソールで確認してから、生成し直すかどうかを決めてください。')
      }

      const already = await recoverStaged(deps, ctx)
      if (already !== null) {
        await forgetKept(ctx, cloudStep)
        return finish(ctx, already, already.preset?.resolved ?? null)
      }

      const adapter = deps.providers.model3d(planned.provider)
      const catalog = adapter.catalog()
      ctx.report.update({ stage: 'collecting', progress: 0, retrying: null })

      // past the estimated retention date, the provider's own answer decides whether the result is gone
      const taskId = cloudStep.handle.taskId
      const keptUntil = handleExpiry(cloudStep.handle)
      const late = (): boolean => expiryPassed(keptUntil, deps.clock.now())
      const goneFailure = (cause: AppError | null, retryable: boolean): AppFailure =>
        failure(
          'expired',
          `${catalog.label.en} no longer returns the result of task ${taskId} (estimated to be kept until ${expiryText(keptUntil)}). It is not in the library: check the provider console, or generate it again.`,
          `${catalog.label.zh} 已不再提供任务 ${taskId} 的结果（预计保留至 ${expiryText(keptUntil)}）。该结果未存入资产库，请在服务商控制台核对，或重新生成。`,
          `${catalog.label.ja} はタスク ${taskId} の結果を提供しなくなりました（保存期間の目安：${expiryText(keptUntil)} まで）。結果はライブラリに保存されていません。プロバイダーのコンソールで確認するか、生成し直してください。`,
          { retryable, ...(cause?.provider ? { provider: cause.provider } : {}), details: { taskId, expiresAt: keptUntil, cause: cause?.kind ?? null } }
        )
      const withNote = (error: AppError): AppFailure =>
        new AppFailure({
          ...error,
          message: `${error.message} (past the estimated retention of ${expiryText(keptUntil)}: the provider may have deleted the result. Retry later; task ID: ${taskId})`,
          messageZh: `${error.messageZh ?? error.message}（已过预计保留期 ${expiryText(keptUntil)}，服务商可能已删除结果。可稍后重试，任务 ID：${taskId}）`,
          messageJa: `${error.messageJa ?? error.message}（保存期間の目安 ${expiryText(keptUntil)} を過ぎており、プロバイダーが結果を削除した可能性があります。しばらくしてから再試行してください。タスク ID：${taskId}）`,
          details: { ...detailsOf(error), taskId, expiresAt: keptUntil }
        })
      const told = (thrown: unknown, remote: boolean): unknown => {
        if (!remote || !late() || ctx.signal.aborted || isAbort(thrown)) return thrown
        const error = toAppError(thrown)
        const evidence = retentionEvidence(error)
        return evidence === 'gone' ? goneFailure(error, false) : evidence === 'unsure' ? withNote(error) : thrown
      }

      const kept = await readKept(ctx, cloudStep, planned.provider)
      // result URLs are fresh right after the cloud step; after a restart or a wait the task is read again
      let snapshot = kept?.snapshot ?? deps.snapshots.take(stepKey(job.id, cloudStep.id), (catalog.resultUrlTtlSec * 1000) / 2)
      if (snapshot === null) {
        try {
          snapshot = await deps.poller.request(adapter.id, cloudStep.handle, 0, ctx.signal)
        } catch (thrown) {
          throw told(thrown, true)
        }
        if (snapshot.status !== 'succeeded') {
          // `lost` may still change: retryable
          if (late()) throw goneFailure(null, snapshot.status === 'lost')
          throw failure(
            'expired',
            `The result of cloud task ${taskId} is no longer available`,
            '云端任务的结果已不可用，无法下载',
            'クラウドタスクの結果はすでに利用できないため、ダウンロードできません'
          )
        }
      }
      if (kept === null && snapshot.outputs.length === 0) return { status: 'skipped', reason: 'no_outputs' }

      // the target asset may have been deleted while the task ran: save as a new one
      const targetAssetId = job.request.kind === 'generate' ? job.request.targetAssetId : null
      const intended = job.assetId ?? targetAssetId ?? parentOf(ctx)?.assetId ?? null
      const gone = (assetId: AssetId): boolean => deps.library.getAsset(assetId) === null
      const fromProvider = (error: unknown): boolean => typeof error === 'object' && error !== null && collectFailures.has(error)
      if (intended === null || gone(intended)) {
        if (intended !== null) ctx.log.warn(`Asset ${intended} no longer exists, saving the result of task ${taskId} as a new asset`)
        try {
          return await produce(ctx, planned, cloudStep, snapshot, null, kept)
        } catch (error) {
          throw told(error, fromProvider(error))
        }
      }
      try {
        return await produce(ctx, planned, cloudStep, snapshot, intended, kept)
      } catch (error) {
        const reported = told(error, fromProvider(error))
        if (reported !== error) throw reported
        if (ctx.signal.aborted || isAbort(error) || !gone(intended)) throw error
        ctx.log.warn(`Asset ${intended} was deleted during the download, saving the result of task ${taskId} as a new asset`)
        ctx.report.update({ stage: 'collecting', progress: 0, bytes: null, retrying: null })
        return produce(ctx, planned, cloudStep, snapshot, null, kept)
      }
    }
  }
}
