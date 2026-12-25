// Runners of the local steps: upload, postprocess, thumbnail, deliver, import.

import { keepAssembledParts } from '@shared/domain/postprocess'
import { chmod, copyFile, mkdtemp, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { AppFailure, appError, failure, toAppError, toSlug } from '@shared/common'
import type { VersionId } from '@shared/common'
import { ASSET_TYPE_CATEGORY, introducedFormatErrors } from '@shared/domain/asset'
import type { AssetFlags, AssetKind, AssetVersion, MeshStats, QualityReport } from '@shared/domain/asset'
import type { DeliverStage, ImportJobRequest, Job } from '@shared/domain/job'
import { DELIVERED_STATUSES } from '@shared/domain/engine'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import type { PostProcessOptions, PostProcessOverrides } from '@shared/domain/postprocess'
import type { PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import { isDeviceName, uniqueSlug } from '@shared/naming'
import { removeTree } from '@main/fsRemove'
import { ioFailure } from '../../library/errors'
import { isQuadDominant } from '../../library/facts'
import { assertModelFile, noGeometryRefusal, workerRefusal } from '../../library/import-check'
import type { ImportFormat } from '../../library/import-check'
import { packSelfContained } from '../../library/packGltf'
import { extensionOf } from '../../library/paths'
import { fetchRemoteModel } from '../../library/remoteModel'
import { stageModelSides } from '../../library/sideTextures'
import type { CommitVersionInput, StagedFile } from '../../library/types'
import { isAbort, iso, throwIfAborted } from '../model'
import { projectKey } from '../../unity/paths'
import type { PipelineDecision } from '../runState'
import type { StepContext, StepOutcome, StepRunner } from '../types'
import { inspectLimits, jobPreset, recordVersion, recoverStaged, rigSkippedFor, slugForImport, stagedName, storeAcceptance } from './shared'
import type { RunnerDeps } from './shared'

/** after this the job goes on without a thumbnail */
const THUMBNAIL_TIMEOUT_MS = 60_000

const LINK_FOLDER_PREFIX = 'm3d-link-'

// upload

export function createUploadRunner(deps: RunnerDeps): StepRunner {
  return {
    kinds: ['upload'],
    async run(ctx) {
      await deps.inputs.prepareFollowing(ctx)
      ctx.report.update({ progress: 100, stage: null })
      return { status: 'succeeded', outputVersionId: null }
    }
  }
}

// postprocess

function postprocessStageOf(job: Job): { preset: PresetSelection | null; overrides: PostProcessOverrides } | null {
  const request = job.request
  switch (request.kind) {
    case 'generate':
      return request.postprocess === null ? null : { preset: request.preset, overrides: request.postprocess.overrides }
    case 'modelOp':
    case 'import':
      return request.postprocess
    case 'postprocess':
      return request.stage
    case 'deliver':
      return null
  }
}

/** Auto size was left to a provider without it: use the size the preset resolved. */
function withSizeFallback(job: Job, resolved: ResolvedPreset | null, overrides: PostProcessOverrides): PostProcessOverrides {
  if (resolved === null || overrides.sizeMeters !== null) return overrides
  if (resolved.scale.source !== 'provider_auto') return overrides
  if (job.request.kind !== 'generate' || job.request.params.autoSize) return overrides
  return { ...overrides, sizeMeters: resolved.scale.meters }
}

export function createPostprocessRunner(deps: RunnerDeps): StepRunner {
  return {
    kinds: ['postprocess'],
    async run(ctx) {
      const stage = postprocessStageOf(ctx.job)
      if (stage === null) return { status: 'skipped', reason: 'not_requested' }
      return runPipelineStep(deps, ctx, stage)
    }
  }
}

async function finishPipelineVersion(deps: RunnerDeps, ctx: StepContext, version: AssetVersion, resolved: ResolvedPreset | null): Promise<StepOutcome> {
  recordVersion(ctx, version)
  await storeAcceptance(deps, version, resolved, ['A', 'B'])
  // a static model wrapped to keep its expressions
  const wrapped = version.pipeline?.transform.baked === false
  ctx.report.update({ progress: 100, stage: wrapped ? (version.pipeline?.morphTargets?.kept === true ? 'kept_morphs' : 'wrapper') : null })
  return { status: 'succeeded', outputVersionId: version.id }
}

/** The result stays in the history, the job goes on with its source. Empty `codes`: no list of errors. */
async function holdBackPipelineVersion(deps: RunnerDeps, ctx: StepContext, version: AssetVersion, keptVersionId: VersionId, codes: string[], resolved: ResolvedPreset | null): Promise<StepOutcome> {
  ctx.job.assetId = version.assetId
  await storeAcceptance(deps, version, resolved, ['A', 'B'])
  ctx.log.warn(`Post-processing result ${version.id} is held back (${codes.length > 0 ? `new glTF errors: ${codes.join(', ')}` : 'not confirmed after a restart'}), ${keptVersionId} stays current`)
  ctx.report.update({ progress: 100, stage: 'held_back' })
  return {
    status: 'succeeded',
    outputVersionId: null,
    notices: [{ type: 'version_held_back', stepId: ctx.step.id, versionId: version.id, keptVersionId, codes, deliverySkipped: deliverStageOf(ctx.job) !== null, at: iso(deps.clock.now()) }]
  }
}

/** Grades both files now; null when one cannot be read or its report has no error codes. */
async function measuredFormatErrors(deps: RunnerDeps, ctx: StepContext, source: AssetVersion, result: AssetVersion): Promise<string[] | null> {
  try {
    const [before, after] = await Promise.all([
      deps.mesh.inspect({ path: deps.library.abs(source.modelPath), limits: null }),
      deps.mesh.inspect({ path: deps.library.abs(result.modelPath), limits: null })
    ])
    if (before.validator?.errorCodes === undefined || after.validator?.errorCodes === undefined) return null
    return introducedFormatErrors(before, after)
  } catch (error) {
    ctx.log.warn(`Could not grade the files of ${result.id} and ${source.id} again`, error)
    return null
  }
}

/** The decision recorded with the commit. Without one (older versions) both files are graded again. */
async function recoveredDecision(deps: RunnerDeps, ctx: StepContext, already: AssetVersion): Promise<Pick<PipelineDecision, 'heldBack' | 'codes' | 'sourceVersionId'>> {
  const recorded = ctx.state.engine.pipelineDecisions[already.id]
  if (recorded !== undefined) return recorded
  const sourceId = ctx.state.lastVersionId ?? already.parentId
  const source = sourceId === null ? null : deps.library.getVersion(sourceId)
  const codes = source === null ? null : await measuredFormatErrors(deps, ctx, source, already)
  const current = deps.library.getAsset(already.assetId)?.currentVersionId === already.id
  ctx.log.info(`Graded ${already.id} again: ${codes === null ? 'not measurable' : codes.length === 0 ? 'no new errors' : codes.join(', ')}, ${current ? 'current' : 'not current'}`)
  if (codes !== null && codes.length === 0 && current) return { heldBack: false, codes: [], sourceVersionId: source?.id ?? already.id }
  return { heldBack: true, codes: codes ?? [], sourceVersionId: source?.id ?? already.parentId ?? already.id }
}

export async function adoptPipelineVersion(deps: RunnerDeps, ctx: StepContext, already: AssetVersion): Promise<StepOutcome> {
  const resolved = already.preset?.resolved ?? null
  const decision = await recoveredDecision(deps, ctx, already)
  if (decision.heldBack) return holdBackPipelineVersion(deps, ctx, already, decision.sourceVersionId, decision.codes, resolved)
  return finishPipelineVersion(deps, ctx, already, resolved)
}

/** Shared by `postprocess` and `bake`: staged version, mesh worker, commit. */
export async function runPipelineStep(deps: RunnerDeps, ctx: StepContext, stage: { preset: PresetSelection | null; overrides: PostProcessOverrides }): Promise<StepOutcome> {
  const finish = (version: AssetVersion, resolved: ResolvedPreset | null): Promise<StepOutcome> => finishPipelineVersion(deps, ctx, version, resolved)
  const { job } = ctx
  const already = await recoverStaged(deps, ctx)
  if (already !== null) return adoptPipelineVersion(deps, ctx, already)

  const sourceId = ctx.state.lastVersionId
  const source = sourceId === null ? null : deps.library.getVersion(sourceId)
  if (source === null) throw failure('validation', 'There is no model version to post-process', '没有可供后处理的模型版本', '後処理できるモデルバージョンがありません')
  if (source.modelFormat !== 'glb') return { status: 'skipped', reason: 'not_gltf' }

  // motions only: keeps the version's own preset snapshot and manifest
  const motionsOnly = stage.overrides.motionsOnly === true
  const presetSelection = motionsOnly ? (source.preset?.selection ?? null) : stage.preset
  const frozen = motionsOnly ? null : jobPreset(deps, ctx, stage.preset)
  const resolved = motionsOnly ? (source.preset?.resolved ?? null) : (frozen?.resolved ?? null)
  const asset = deps.library.getAsset(source.assetId)
  const slug = asset?.slug ?? toSlug(job.title)
  const options: PostProcessOptions = motionsOnly
    ? { ...deps.presets.postProcessOptions(resolved, NO_POSTPROCESS_OVERRIDES, slug), motions: stage.overrides.motions ?? null, motionsOnly: true, sourceManifest: source.pipeline ?? null }
    : keepAssembledParts(deps.presets.postProcessOptions(resolved, withSizeFallback(job, resolved, stage.overrides), slug, frozen?.platform ?? null), asset?.tags)

  const staged = await deps.library.beginVersion(source.assetId)
  ctx.state.stagedDir = staged.dir
  ctx.saveState()

  let input: CommitVersionInput
  let introduced: string[] = []
  try {
    const result = await deps.mesh.postProcess(
      {
        inputPath: deps.library.abs(source.modelPath),
        outputDir: staged.dir,
        options,
        identity: { assetId: staged.assetId, versionId: staged.versionId, preset: presetSelection },
        generatorVersion: deps.appInfo().version
      },
      (p) => ctx.report.update({ stage: p.step, progress: Math.min(95, p.fraction * 95) }),
      { signal: ctx.signal }
    )
    const files: StagedFile[] = [
      { role: 'model', name: stagedName(staged, result.modelPath), label: null },
      { role: 'manifest', name: stagedName(staged, result.manifestPath), label: null },
      ...result.extraFiles.map((f): StagedFile => ({ role: f.role, name: stagedName(staged, f.path), label: f.label }))
    ]
    const rigged = source.flags.rigged || result.after.stats.hasSkin
    const animated = source.flags.animated || result.after.stats.animations > 0
    const flags: AssetFlags = {
      ...source.flags,
      rigged,
      animated,
      lods: result.manifest.lods.length > 1,
      collider: result.manifest.colliders.length > 0,
      postprocessed: true
    }
    const kind: AssetKind = animated ? 'animated' : rigged ? 'rigged' : source.kind
    introduced = introducedFormatErrors(result.before, result.after)
    input = {
      staged,
      asset: null,
      parentId: source.id,
      op: 'postprocess',
      jobId: job.id,
      provenance: null,
      recipe: { kind: 'postprocess', options: { ...options, sourceManifest: undefined }, overrides: stage.overrides },
      prompt: source.prompt,
      inputImageIds: source.inputImageIds,
      preset: presetSelection !== null && resolved !== null ? { selection: presetSelection, resolved } : null,
      files,
      kind,
      flags,
      stats: result.after.stats,
      quality: result.after,
      pipeline: result.manifest,
      rigSkipped: rigSkippedFor(job, source, 'postprocess'),
      makeCurrent: introduced.length === 0
    }
    if (source.quality === null) {
      await deps.library
        .setAnalysis(source.id, { quality: result.before, stats: source.stats ?? result.before.stats })
        .catch((e: unknown) => deps.log.warn('Could not store the "before" report on the source version', e))
    }
  } catch (error) {
    await deps.library.abortVersion(staged).catch((e: unknown) => deps.log.warn('Could not remove a staging directory', e))
    ctx.state.stagedDir = null
    ctx.saveState()
    throw error
  }

  // saved before the commit, read back by `recoveredDecision`
  const decisions = ctx.state.engine.pipelineDecisions
  decisions[staged.versionId] = { sourceVersionId: source.id, heldBack: introduced.length > 0, codes: introduced, at: iso(deps.clock.now()) }
  ctx.saveState()

  let version: AssetVersion
  try {
    version = await deps.library.commitVersion(input)
  } catch (error) {
    await deps.library.abortVersion(staged).catch((e: unknown) => deps.log.warn('Could not remove a staging directory', e))
    ctx.state.stagedDir = null
    delete decisions[staged.versionId]
    ctx.saveState()
    throw error
  }
  if (introduced.length > 0) return holdBackPipelineVersion(deps, ctx, version, source.id, introduced, resolved)
  return finish(version, resolved)
}

// thumbnail

/** Also succeeds without a thumbnail (stage `no_thumbnail`). */
export function createThumbnailRunner(deps: RunnerDeps): StepRunner {
  return {
    kinds: ['thumbnail'],
    async run(ctx) {
      const versionId = ctx.state.lastVersionId
      if (versionId === null) return { status: 'skipped', reason: 'no_version' }
      ctx.report.update({ stage: 'rendering' })
      let result: 'stored' | 'failed' | 'timeout'
      try {
        result = await deps.library.awaitThumbnail(versionId, THUMBNAIL_TIMEOUT_MS, ctx.signal)
      } catch (error) {
        if (ctx.signal.aborted || isAbort(error)) throw error
        ctx.log.warn(`Waiting for the thumbnail of ${versionId} failed`, error)
        result = 'failed'
      }
      if (result === 'stored') {
        const url = deps.library.getVersion(versionId)?.thumbnailUrl ?? null
        if (url !== null) ctx.job.thumbnailUrl = url
        ctx.report.update({ stage: null, progress: 100 })
      } else {
        ctx.log.warn(`No thumbnail for ${versionId} (${result})`)
        ctx.report.update({ stage: 'no_thumbnail', progress: 100 })
      }
      return { status: 'succeeded', outputVersionId: null }
    }
  }
}

// deliver

export function deliverStageOf(job: Job): DeliverStage | null {
  const request = job.request
  switch (request.kind) {
    case 'generate':
    case 'modelOp':
    case 'postprocess':
      return request.deliver
    case 'deliver':
      return request.stage
    case 'import':
      return null
  }
}

export function createDeliverRunner(deps: RunnerDeps): StepRunner {
  return {
    kinds: ['deliver'],
    async run(ctx) {
      const { job, step } = ctx
      const stage = deliverStageOf(job)
      if (stage === null) return { status: 'skipped', reason: 'not_requested' }
      // the processing result was held back, there is nothing to send
      if ((job.notices ?? []).some((notice) => notice.type === 'version_held_back')) return { status: 'skipped', reason: 'held_back' }
      const versionId: VersionId | null = ctx.state.lastVersionId
      if (versionId === null) throw failure('validation', 'There is no model version to send to Unity', '没有可发送到 Unity 的模型版本', 'Unity に送信できるモデルバージョンがありません')

      const extras = ctx.state.engine
      const request = job.request
      let options = stage.options
      let formatChoice = extras.deliverChoice
      if (request.kind === 'deliver' && request.formatChoice !== null && request.formatChoice !== 'cloud-fbx') {
        formatChoice ??= request.formatChoice
      }
      const cloudFbx = extras.deliverFormat === 'fbx' || (request.kind === 'deliver' && request.formatChoice === 'cloud-fbx')
      if (cloudFbx) {
        options = { ...options, format: 'fbx' }
        formatChoice = null
      }

      // persisted before the writer runs
      const previous = step.deliveryId === null ? null : deps.unity.getDelivery(step.deliveryId)
      if (previous !== null && previous.versionId === versionId && DELIVERED_STATUSES.includes(previous.status)) {
        return { status: 'succeeded', outputVersionId: null }
      }
      // an unanswered format question keeps its id, anything else gets a new delivery record
      const reuse = step.deliveryId !== null && (previous === null || (previous.status === 'needs_choice' && previous.versionId === versionId))
      // 重新发送: the record's project has to be there still, unless the user picked the target (`targetConfirmed`)
      if (stage.resendOf !== undefined && stage.targetConfirmed !== true) {
        const now = await deps.unity.deliveryHome(stage.resendOf)
        if (now === null) {
          throw failure(
            'validation',
            'The original delivery was not found. Choose the project again, then send.',
            '找不到原发送记录，请重新选择项目后再发送。',
            '元の送信履歴が見つかりません。プロジェクトを選び直してから送信してください。'
          )
        }
        if (now.home === null || projectKey(now.home.path) !== projectKey(stage.projectPath)) {
          throw failure(
            'validation',
            now.home === null ? 'The project of this delivery is no longer in the list. Open “Send again” and choose the target project.' : `The project of this delivery is now at "${now.home.path}", not at the preselected path. Open “Send again” and confirm the target project.`,
            now.home === null ? '该发送记录的项目已不在列表中。请重新打开「重新发送」并选择目标项目。' : `该发送记录的项目现位于「${now.home.path}」，与预选位置不同。请重新打开「重新发送」并确认目标项目。`,
            now.home === null ? 'この送信履歴のプロジェクトは一覧にありません。「再送信」を開き直して、送信先のプロジェクトを選んでください。' : `この送信履歴のプロジェクトは現在「${now.home.path}」にあり、選択されている場所と異なります。「再送信」を開き直して、送信先のプロジェクトを確認してください。`
          )
        }
        if (now.notFound === true) {
          throw failure(
            'validation',
            'The model of this delivery is not in this project. Choose the project again.',
            '此项目中没有该发送记录对应的模型，请重新选择项目。',
            'このプロジェクトに、送信履歴に対応するモデルがありません。プロジェクトを選び直してください。'
          )
        }
      }
      const deliveryId = reuse && step.deliveryId !== null ? step.deliveryId : deps.ids.next('dlv')
      ctx.report.update({ deliveryId, stage: 'planning', progress: 0 })
      ctx.report.flush()
      throwIfAborted(ctx.signal)

      const delivery = await deps.unity.deliver(
        { deliveryId, versionId, projectPath: stage.projectPath, options, formatChoice, jobId: job.id, resendOf: stage.resendOf ?? null },
        (p) => ctx.report.update({ stage: p.stage, progress: Math.min(100, p.fraction * 100) }),
        ctx.signal
      )

      switch (delivery.status) {
        case 'needs_choice': {
          if (delivery.decision === null || delivery.decision.action !== 'ask') {
            throw failure('internal', 'There is no model format that can be sent to Unity', '没有可发送到 Unity 的模型格式', 'Unity に送信できるモデル形式がありません')
          }
          return { status: 'needs_attention', attention: { type: 'format_choice', stepId: step.id, decision: delivery.decision } }
        }
        case 'failed':
          throw new AppFailure(delivery.error ?? appError('io', 'Sending to Unity failed', { messageZh: '发送到 Unity 失败', messageJa: 'Unity に送信できませんでした' }))
        case 'cancelled':
          throw new AppFailure(appError('cancelled', 'The send was canceled', { messageZh: '已取消发送', messageJa: '送信をキャンセルしました' }))
        default:
          ctx.report.update({ stage: delivery.status, progress: 100 })
          return { status: 'succeeded', outputVersionId: null }
      }
    }
  }
}

// import

function flagsFromStats(stats: MeshStats | null): { flags: AssetFlags; kind: AssetKind } {
  const rigged = stats?.hasSkin ?? false
  const animated = (stats?.animations ?? 0) > 0
  const textured = (stats?.textures.length ?? 0) > 0
  return {
    kind: animated ? 'animated' : rigged ? 'rigged' : 'static',
    flags: {
      textured,
      pbr: stats?.textures.some((t) => t.slots.includes('metallicRoughness') || t.slots.includes('normal')) ?? false,
      rigged,
      animated,
      // same rule as the library's `setAnalysis`
      quad: isQuadDominant(stats?.polygons ?? null),
      lods: (stats?.lodTriangles.length ?? 0) > 1,
      collider: (stats?.colliderNodes.length ?? 0) > 0,
      postprocessed: false
    }
  }
}

/** GLB / FBX / OBJ are copied as they are, glTF is packed to GLB. A file that is not a model: `invalid_input`. */
export function createImportRunner(deps: RunnerDeps): StepRunner {
  const finish = async (ctx: StepContext, version: AssetVersion, resolved: ResolvedPreset | null, missingTextures: string[] = []): Promise<StepOutcome> => {
    recordVersion(ctx, version)
    await storeAcceptance(deps, version, resolved, ['A'])
    ctx.report.update({ progress: 100, stage: null })
    return {
      status: 'succeeded',
      outputVersionId: version.id,
      ...(missingTextures.length === 0 ? {} : { notices: [{ type: 'textures_missing', stepId: ctx.step.id, files: missingTextures, at: iso(deps.clock.now()) }] })
    }
  }

  /** The error in terms of the picked file; null when the file is not the cause. The worker sees a staged copy. */
  const aboutTheFile = (ctx: StepContext, sourcePath: string, thrown: unknown): unknown => {
    if (ctx.signal.aborted || isAbort(thrown)) return thrown
    const error = toAppError(thrown)
    return error.kind === 'invalid_input' ? workerRefusal(sourcePath, error, thrown) : null
  }

  /** Throws on `invalid_input`. After other failures (worker down, timeout) the import goes on without statistics. */
  const inspectImported = async (ctx: StepContext, glbPath: string, sourcePath: string, resolved: ResolvedPreset | null): Promise<QualityReport | null> => {
    let report: QualityReport
    try {
      report = await deps.mesh.inspect({ path: glbPath, limits: inspectLimits(resolved) })
    } catch (error) {
      const refusal = aboutTheFile(ctx, sourcePath, error)
      if (refusal !== null) throw refusal
      deps.log.warn('Model inspection failed, committing without statistics', error)
      return null
    }
    // valid container without any vertex
    if (report.stats.vertices === 0) throw noGeometryRefusal(sourcePath)
    return report
  }

  const importFile = async (
    ctx: StepContext,
    request: ImportJobRequest,
    sourcePath: string,
    link: { name: string; sourceUrl: string; sourceSha256: string } | null
  ): Promise<StepOutcome> => {
    const { job } = ctx
    const fileName = link?.name ?? path.basename(sourcePath)
    // checked by the planner, or the name of a downloaded file
    const ext = extensionOf(sourcePath) as ImportFormat
    try {
      const info = await stat(sourcePath)
      if (!info.isFile()) throw new Error('not a file')
    } catch (cause) {
      throw new AppFailure(
        appError('not_found', `The file to import does not exist: ${path.basename(sourcePath)}`, { messageZh: '找不到要导入的文件，可能已被移动或删除', messageJa: 'インポートするファイルが見つかりません。移動または削除された可能性があります。' }),
        { cause }
      )
    }
    try {
      await assertModelFile(sourcePath, ext)
    } catch (thrown) {
      throw ioFailure(thrown, 'Reading the file to import')
    }
    throwIfAborted(ctx.signal)

    const stem = path.basename(fileName, path.extname(fileName))
    const name = request.naming.name.trim().length > 0 ? request.naming.name.trim() : stem
    // English name from the caller, else the file name (木桶.glb -> MuTong), else the label in pinyin
    const slug = request.naming.slug ?? slugForImport(name, stem, request.assetType)
    // Aux.glb is a device name on Windows: numbered like the asset (Aux01)
    const fileStem = isDeviceName(slug) ? uniqueSlug(slug, () => false) : slug
    const selection = request.postprocess?.preset ?? null
    const resolved = jobPreset(deps, ctx, selection).resolved

    const staged = await deps.library.beginVersion(null)
    ctx.state.stagedDir = staged.dir
    ctx.saveState()

    let input: CommitVersionInput
    let missingTextures: string[] = []
    try {
      ctx.report.update({ stage: 'copying', progress: 10 })
      const files: StagedFile[] = []
      let modelFile: string
      // external buffers and images are packed into one GLB (packGltf.ts)
      const selfContained = ext === 'gltf' || ext === 'glb' ? await packSelfContained(sourcePath) : null
      if (selfContained !== null) {
        modelFile = path.join(staged.dir, `${fileStem}.glb`)
        await writeFile(modelFile, selfContained)
      } else if (ext === 'gltf') {
        const packed = await deps.mesh
          .convertLocal({ inputPath: sourcePath, outputDir: staged.dir, name: fileStem, format: 'glb', units: 'm', upAxis: 'y' }, { signal: ctx.signal })
          .catch((error: unknown) => {
            throw aboutTheFile(ctx, sourcePath, error) ?? error
          })
        const glb = packed.files.find((f) => f.toLowerCase().endsWith('.glb'))
        if (glb === undefined) throw failure('invalid_input', 'The glTF file could not be packed into a GLB', '无法将该 glTF 文件打包为 GLB', 'この glTF ファイルを GLB にまとめられませんでした')
        modelFile = path.isAbsolute(glb) ? glb : path.join(staged.dir, glb)
      } else {
        modelFile = path.join(staged.dir, `${fileStem}.${ext}`)
        await copyFile(sourcePath, modelFile)
        if (ext === 'obj' || ext === 'fbx') {
          await chmod(modelFile, 0o666) // the copy of a read-only file is read-only, an OBJ may be rewritten
          // material files and pictures next to an OBJ or FBX (sideTextures.ts)
          const { sides, missing } = await stageModelSides(sourcePath, ext, staged.dir, fileStem, deps.settings.get().language)
          for (const side of sides) files.push({ role: side.role, name: stagedName(staged, side.abs), label: side.label })
          missingTextures = missing
        }
      }
      throwIfAborted(ctx.signal)
      files.unshift({ role: 'model', name: stagedName(staged, modelFile), label: null })

      ctx.report.update({ stage: 'inspecting', progress: 60 })
      const isGlb = modelFile.toLowerCase().endsWith('.glb')
      const quality: QualityReport | null = isGlb ? await inspectImported(ctx, modelFile, sourcePath, resolved) : null
      const { flags, kind } = flagsFromStats(quality?.stats ?? null)
      input = {
        staged,
        asset: {
          name,
          slug,
          category: request.naming.category ?? (request.assetType !== null ? ASSET_TYPE_CATEGORY[request.assetType] : 'prop'),
          assetType: request.assetType,
          tags: request.naming.tags,
          ...(request.naming.folderId === undefined ? {} : { folderId: request.naming.folderId }),
          origin: 'import',
          provider: null,
          prompt: null,
          batchId: null
        },
        parentId: null,
        op: 'import',
        jobId: job.id,
        provenance: null,
        recipe: link === null ? { kind: 'import', fileName } : { kind: 'import', fileName, sourceUrl: link.sourceUrl, sourceSha256: link.sourceSha256 },
        prompt: null,
        inputImageIds: [],
        preset: selection !== null && resolved !== null ? { selection, resolved } : null,
        files,
        kind,
        flags,
        stats: quality?.stats ?? null,
        quality,
        pipeline: null,
        makeCurrent: true
      }
    } catch (error) {
      await deps.library.abortVersion(staged).catch((e: unknown) => deps.log.warn('Could not remove a staging directory', e))
      ctx.state.stagedDir = null
      ctx.saveState()
      throw error
    }

    let version: AssetVersion
    try {
      version = await deps.library.commitVersion(input)
    } catch (error) {
      await deps.library.abortVersion(staged).catch((e: unknown) => deps.log.warn('Could not remove a staging directory', e))
      ctx.state.stagedDir = null
      ctx.saveState()
      throw error
    }
    return finish(ctx, version, resolved, missingTextures)
  }

  return {
    kinds: ['import'],
    async run(ctx) {
      const { job } = ctx
      const request = job.request
      if (request.kind !== 'import') throw failure('internal', 'The task type does not match', '任务类型不匹配', 'タスクの種類が一致しません')

      const already = await recoverStaged(deps, ctx)
      if (already !== null) return finish(ctx, already, already.preset?.resolved ?? null)

      // 从链接导入: downloaded to a temporary file, the recipe keeps the link and its SHA-256
      const link = request.sourceUrl ?? null
      if (link === null || link === '') return importFile(ctx, request, request.filePath, null)
      ctx.report.update({ stage: 'downloading', progress: 5 })
      const remote = await fetchRemoteModel(link, deps.net.fetch, ctx.signal)
      throwIfAborted(ctx.signal)
      // empty folder: side files are looked up next to the model
      const folder = await mkdtemp(path.join(tmpdir(), LINK_FOLDER_PREFIX))
      try {
        const temp = path.join(folder, `m3d-link-${job.id}.${remote.format}`)
        await writeFile(temp, remote.bytes)
        return await importFile(ctx, request, temp, { name: remote.name, sourceUrl: remote.url, sourceSha256: remote.sha256 })
      } finally {
        await removeTree(folder).catch((e: unknown) => deps.log.warn('Could not remove the downloaded link import', e))
      }
    }
  }
}
