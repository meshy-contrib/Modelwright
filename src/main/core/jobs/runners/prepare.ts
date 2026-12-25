// `prepare`: a GLB version of the job's model for the motions and the bake. An FBX is converted by the app window
// (convertBroker.ts), a GLB is copied byte for byte. Motions file and animation attachments are copied along.

import { copyFile, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { assetUrl, versionDir } from '@shared/domain/asset'
import type { AssetFlags, AssetVersion } from '@shared/domain/asset'
import { MOTIONS_FILE_NAME } from '@shared/motion/recipe'
import { hashFile } from '../../library/fsx'
import type { CommitVersionInput, StagedFile } from '../../library/types'
import { iso, throwIfAborted } from '../model'
import type { StepContext, StepOutcome, StepRunner } from '../types'
import { checkFrozen, fail, freezeCompletion, glbAnimationNames, nameInVersion, remapOrigins } from '../completion'
import type { FrozenFile, PreparedFacts } from '../completion'
import { recordVersion, recoverStaged } from './shared'
import type { RunnerDeps } from './shared'

/** `<stem>.glb`, or another name when an attachment already has it (case-insensitive, like Windows). */
function derivedModelName(stem: string, attachmentNames: readonly string[]): string {
  const taken = new Set<string>([MOTIONS_FILE_NAME.toLowerCase()])
  for (const name of attachmentNames) {
    const lower = name.toLowerCase()
    taken.add(lower)
    taken.add(lower.split('/')[0]!)
  }
  const candidates = [`${stem}.glb`, `${stem}-model.glb`]
  for (let k = 2; k < 1000; k++) candidates.push(`${stem}-model-${k}.glb`)
  const free = candidates.find((name) => !taken.has(name.toLowerCase()))
  if (free === undefined) throw fail('internal', 'No free file name for the converted model', '转换后的模型没有可用的文件名', '変換後のモデルに使えるファイル名がありません', 'name_taken')
  return free
}

async function factsOf(deps: RunnerDeps, version: AssetVersion): Promise<PreparedFacts> {
  const bytes = await readFile(deps.library.abs(version.modelPath))
  return { versionId: version.id, hasSkin: version.stats?.hasSkin ?? version.flags.rigged, nativeClips: glbAnimationNames(bytes) }
}

export function createPrepareRunner(deps: RunnerDeps): StepRunner {
  return {
    kinds: ['prepare'],
    async run(ctx: StepContext): Promise<StepOutcome> {
      const { job } = ctx
      // the job's own rig step failed: nothing to derive, the unrigged model goes on
      if (job.request.kind === 'generate' && (job.notices ?? []).some((notice) => notice.type === 'rig_skipped')) {
        ctx.log.info('prepare skipped: rig step not finished')
        return { status: 'skipped', reason: 'rig_skipped' }
      }

      // 1. version committed by an earlier run of this step
      const adopted = await recoverStaged(deps, ctx)
      if (adopted !== null) return finish(ctx, adopted, await factsOf(deps, adopted), true)

      // 2. frozen with the job, or now from its last version (a rig that came back as an FBX)
      let frozen = ctx.state.engine.completion
      if (frozen === null) {
        const sourceId = ctx.state.lastVersionId
        if (sourceId === null) throw fail('validation', 'There is no model version to convert', '没有可转换的模型版本', '変換できるモデルバージョンがありません', 'no_version')
        frozen = await freezeCompletion(deps.library, sourceId, iso(deps.clock.now()))
        ctx.state.engine.completion = frozen
        ctx.saveState()
      }
      if (ctx.state.lastVersionId !== frozen.sourceVersionId) {
        throw fail('internal', 'The current version is not the source version of the task', '当前版本与任务的源版本不一致', '現在のバージョンが、タスクの元のバージョンと一致しません', 'source_mismatch')
      }
      const source = deps.library.getVersion(frozen.sourceVersionId)
      if (source === null) throw fail('validation', 'The source version of this task was deleted', '要补全动作的源版本已被删除', 'モーションを補完する元のバージョンは削除されています', 'source_missing')
      ctx.report.update({ stage: 'checking', progress: 2 })
      await checkFrozen(deps.library, frozen)
      throwIfAborted(ctx.signal)

      const asset = deps.library.getAsset(source.assetId)
      const stem = (asset?.slug ?? 'Model').replace(/[^A-Za-z0-9_-]/g, '') || 'Model'
      const attachmentNames = frozen.attachments.map((attachment) => nameInVersion(source, attachment.path)).filter((name) => name !== MOTIONS_FILE_NAME)
      const modelName = derivedModelName(stem, attachmentNames)
      const staged = await deps.library.beginVersion(source.assetId)
      ctx.state.stagedDir = staged.dir
      ctx.saveState()

      let input: CommitVersionInput
      let facts: PreparedFacts
      try {
        const modelAbs = path.join(staged.dir, modelName)
        if (frozen.format === 'glb') {
          ctx.report.update({ stage: 'copying', progress: 10 })
          await copyFile(deps.library.abs(frozen.model.path), modelAbs)
        } else {
          ctx.report.update({ stage: 'converting', progress: 10 })
          const result = await deps.converter.convert({ modelUrl: assetUrl(frozen.model.path), format: 'fbx' }, ctx.signal)
          throwIfAborted(ctx.signal)
          if (result.report.failedResources.length > 0) {
            const names = result.report.failedResources.slice(0, 5).join(', ')
            throw fail('validation', `Textures of the FBX could not be loaded: ${names}. Put them back where they were and retry.`, `无法读取 FBX 的贴图：${names}。请将贴图放回原位置后重试。`, `FBX のテクスチャを読み込めませんでした：${names}。テクスチャを元の場所に戻してから再試行してください。`, 'missing_textures')
          }
          if (result.report.skinnedMeshes === 0) throw fail('unsupported', 'The FBX has no skinned mesh: base motions need a rigged model', '该 FBX 没有蒙皮网格，基础动作需要已绑骨的模型', 'この FBX にはスキンメッシュがありません。基本モーションにはリギング済みのモデルが必要です。', 'no_skin')
          await writeFile(modelAbs, result.glb)
        }
        throwIfAborted(ctx.signal)
        ctx.report.update({ stage: 'inspecting', progress: 70 })
        const quality = await deps.mesh.inspect({ path: modelAbs, limits: null })
        if (!quality.stats.hasSkin) throw fail('unsupported', 'The model has no skin: base motions need a rigged model', '该模型没有蒙皮，基础动作需要已绑骨的模型', 'このモデルにはスキンがありません。基本モーションにはリギング済みのモデルが必要です。', 'no_skin')

        const files: StagedFile[] = [{ role: 'model', name: modelName, label: null }]
        const copied: Array<{ from: FrozenFile; toPath: string }> = []
        for (const attachment of frozen.attachments) {
          const name = nameInVersion(source, attachment.path)
          if (name === MOTIONS_FILE_NAME) continue
          if (name.toLowerCase() === modelName.toLowerCase()) throw fail('internal', `The name of the converted model, ${modelName}, collides with the attachment ${name}`, `转换后的模型文件名 ${modelName} 与附件 ${name} 冲突`, `変換後のモデルのファイル名 ${modelName} が、添付ファイル ${name} と重複しています`, 'name_taken')
          const to = path.join(staged.dir, ...name.split('/'))
          await copyFile(deps.library.abs(attachment.path), to)
          if ((await hashFile(to)).sha256 !== attachment.sha256) throw fail('validation', `The attachment ${name} changed while it was copied. Try again.`, `动画附件 ${name} 在复制过程中发生了变化，请重试`, `添付アニメーション ${name} がコピー中に変更されました。もう一度お試しください。`, 'source_changed')
          files.push({ role: 'animation', name, label: attachment.label })
          copied.push({ from: attachment, toPath: `${versionDir(staged.assetId, staged.versionId)}/${name}` })
        }
        if (frozen.motions !== null) {
          await writeFile(path.join(staged.dir, MOTIONS_FILE_NAME), Buffer.from(JSON.stringify(remapOrigins(frozen.motions, copied), null, 2), 'utf8'))
          files.push({ role: 'motion', name: MOTIONS_FILE_NAME, label: null })
        }
        facts = { versionId: staged.versionId, hasSkin: true, nativeClips: glbAnimationNames(await readFile(modelAbs)) }
        const flags: AssetFlags = { ...source.flags, rigged: true, animated: quality.stats.animations > 0 }
        input = {
          staged,
          asset: null,
          parentId: source.id,
          op: 'convert',
          jobId: job.id,
          provenance: null,
          recipe: { kind: 'local_convert', from: frozen.format, sourceVersionId: source.id },
          prompt: source.prompt,
          inputImageIds: source.inputImageIds,
          preset: source.preset ?? null,
          files,
          kind: quality.stats.animations > 0 ? 'animated' : 'rigged',
          flags,
          stats: quality.stats,
          quality,
          pipeline: null,
          rigSkipped: null,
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
      return finish(ctx, version, facts, false)
    }
  }
}

function finish(ctx: StepContext, done: AssetVersion, prepared: PreparedFacts, wasAdopted: boolean): StepOutcome {
  const record = ctx.state.engine.completion
  if (record !== null) {
    ctx.state.engine.completion = { ...record, prepared }
    ctx.saveState()
  }
  recordVersion(ctx, done)
  ctx.report.update({ stage: wasAdopted ? 'adopted' : 'prepared', progress: 100 })
  return { status: 'succeeded', outputVersionId: done.id }
}
