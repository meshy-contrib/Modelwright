// Base-motion steps. `motions` merges the recipes into motions.json, a retry finds its recipes by id (job +
// template). `bake` writes the saved motions into a new GLB version, frozen at its first run (run state `bakes`).

import { AppFailure, appError, detailsOf, toAppError } from '@shared/common'
import type { BaseMotionsStage, Job, JobNotice, StepMotionsOutcome } from '@shared/domain/job'
import { NO_POSTPROCESS_OVERRIDES } from '@shared/domain/postprocess'
import { baseRecipes, checkBaseMotions, mergeBaseMotions } from '@shared/motion/baseMotions'
import { iso, throwIfAborted } from '../model'
import type { StepContext, StepOutcome, StepRunner } from '../types'
import type { AssetVersion } from '@shared/domain/asset'
import { geometryRecipeOf } from '@shared/domain/asset'
import { adoptPipelineVersion, runPipelineStep } from './local'
import { recoverStaged } from './shared'
import type { RunnerDeps } from './shared'

function isMotionsChanged(error: unknown): boolean {
  return detailsOf(toAppError(error))['reason'] === 'motions_changed'
}

const SAVE_ATTEMPTS = 3

type SkipReason = Extract<JobNotice, { type: 'motions_skipped' }>['reason']

function motionsSpecOf(request: Job['request']): BaseMotionsStage | null {
  if (request.kind === 'generate') return request.motions ?? null
  if (request.kind === 'postprocess') return request.complete?.motions ?? null
  return null
}

export function createMotionsRunner(deps: RunnerDeps): StepRunner {
  return {
    kinds: ['motions'],
    async run(ctx: StepContext): Promise<StepOutcome> {
      const { job, step } = ctx
      const spec = motionsSpecOf(job.request)
      if (spec === null) return { status: 'skipped', reason: 'not_requested' }
      const skip = (reason: SkipReason, detail: string | null): StepOutcome => {
        ctx.log.info(`base motions not saved (${reason})`, { detail })
        return { status: 'skipped', reason, notices: [{ type: 'motions_skipped', stepId: step.id, reason, detail, at: iso(deps.clock.now()) }] }
      }
      const versionId = ctx.state.lastVersionId
      const version = versionId === null ? null : deps.library.getVersion(versionId)
      if (version === null) throw new AppFailure(appError('validation', 'There is no model version to save base motions on', { messageZh: '没有可保存基础动作的模型版本', messageJa: '基本モーションを保存できるモデルバージョンがありません' }))
      const prepared = ctx.state.engine.completion?.prepared ?? null
      const onPrepared = prepared !== null && prepared.versionId === version.id
      if (onPrepared) {
        if (!prepared.hasSkin) return skip('no_skeleton', 'the prepared model has no skin')
      } else {
        const rigSkipped = (job.notices ?? []).some((notice) => notice.type === 'rig_skipped') || version.rigSkipped !== null
        if (rigSkipped) return skip('no_skeleton', 'the rig step did not finish')
        if (!version.flags.rigged) return skip('no_skeleton', null)
      }
      if (version.modelFormat !== 'glb') return skip('not_gltf', version.modelFormat)
      const native = new Set(onPrepared ? prepared.nativeClips.map((name) => name.toLowerCase()) : [])

      ctx.report.update({ stage: 'reading', progress: 10 })
      const input = await deps.mesh.skeleton(deps.library.abs(version.modelPath), { signal: ctx.signal })
      throwIfAborted(ctx.signal)
      if (input === null) return skip('no_skeleton', null)

      const at = iso(deps.clock.now())
      for (let attempt = 1; ; attempt++) {
        const snapshot = await deps.library.readMotionsSnapshot(version.id)
        const check = checkBaseMotions(input, spec, snapshot.file)
        if (check.failure !== null) return skip(check.failure, check.detail)
        // jobs of older versions have no revision: 1
        const all = baseRecipes(job.id, { templates: check.moving, stance: spec.stance, ...(spec.revision !== undefined ? { revision: spec.revision } : {}) }, at)
        const saved = new Set((snapshot.file?.recipes ?? []).map((r) => r.id))
        const keptNative = all.filter((recipe) => native.has(recipe.name) && !saved.has(recipe.id)).map((recipe) => recipe.name)
        const recipes = all.filter((recipe) => !keptNative.includes(recipe.name))
        const merge = mergeBaseMotions(snapshot.file, recipes)
        let sha256 = snapshot.sha256
        if (merge.added.length > 0) {
          ctx.report.update({ stage: 'saving', progress: 60 })
          try {
            await deps.library.setMotions(version.id, merge.file, { expectedSha256: snapshot.sha256 })
          } catch (error) {
            // saved elsewhere meanwhile (open motion studio): read and merge again
            if (isMotionsChanged(error) && attempt < SAVE_ATTEMPTS) {
              ctx.log.info('motions file changed during the merge, reading it again', { attempt })
              continue
            }
            throw error
          }
          sha256 = (await deps.library.readMotionsSnapshot(version.id)).sha256
        }
        const ours = new Set([...merge.present, ...merge.added])
        const outcome: StepMotionsOutcome = {
          versionId: version.id,
          saved: recipes.map((recipe) => recipe.name).filter((name) => ours.has(name)),
          keptUser: merge.keptUser,
          ...(keptNative.length > 0 ? { keptNative } : {}),
          sha256
        }
        ctx.report.update({ stage: merge.added.length > 0 ? 'saved' : 'already_saved', progress: 100, motions: outcome })
        // templates this rig cannot do (a revision >= 5 walk) are named in a notice
        const partial: JobNotice[] = check.infeasible.length === 0 ? [] : [{ type: 'motions_partial', stepId: step.id, left: check.infeasible.map(({ template, reason, limit }) => ({ template, reason, limit })), at: iso(deps.clock.now()) }]
        return { status: 'succeeded', outputVersionId: null, ...(partial.length > 0 ? { notices: partial } : {}) }
      }
    }
  }
}

export function createBakeRunner(deps: RunnerDeps): StepRunner {
  return {
    kinds: ['bake'],
    async run(ctx: StepContext): Promise<StepOutcome> {
      const { job, step } = ctx
      const motionsStep = job.steps.find((s) => s.kind === 'motions' && s.status === 'succeeded')?.motions ?? null

      // 1. version committed by an earlier run of this step
      const adopted = await recoverStaged(deps, ctx)
      if (adopted !== null) {
        const outcome = await adoptPipelineVersion(deps, ctx, adopted)
        if (outcome.status === 'succeeded' && outcome.outputVersionId !== null) ctx.report.update({ motions: bakedOutcome(adopted, motionsStep) })
        return outcome
      }

      // 2. frozen at the first run, a retry bakes the same snapshot
      const bakes = ctx.state.engine.bakes
      let frozen = bakes[step.id] ?? null
      if (frozen === null) {
        if (motionsStep === null) return { status: 'skipped', reason: 'no_motions' }
        const snapshot = await deps.library.readMotionsSnapshot(motionsStep.versionId)
        const file = snapshot.file
        if (file === null || (file.recipes.length === 0 && (file.imported?.length ?? 0) === 0)) return { status: 'skipped', reason: 'no_motions' }
        frozen = { sourceVersionId: motionsStep.versionId, motionsSha256: snapshot.sha256, motions: file, at: iso(deps.clock.now()) }
        bakes[step.id] = frozen
        ctx.saveState()
      }
      if (ctx.state.lastVersionId !== frozen.sourceVersionId) {
        throw new AppFailure(appError('internal', 'The version to bake is not the one the motions were saved on', { messageZh: '要烘焙的版本与保存动作的版本不一致', messageJa: 'ベイクするバージョンが、モーションを保存したバージョンと一致しません' }))
      }
      ctx.report.update({ stage: 'baking', progress: 0 })
      const outcome = await runPipelineStep(deps, ctx, {
        preset: null,
        overrides: { ...NO_POSTPROCESS_OVERRIDES, motions: frozen.motions, motionsOnly: true, motionsSha256: frozen.motionsSha256 }
      })
      if (outcome.status === 'succeeded' && outcome.outputVersionId !== null) {
        const baked = deps.library.getVersion(outcome.outputVersionId)
        if (baked !== null) ctx.report.update({ motions: bakedOutcome(baked, motionsStep) })
      }
      return outcome
    }
  }
}

function recipeMotionsSha(version: AssetVersion): string | null {
  // a colour fix keeps the clips of its `basis`, which holds the bake's record
  const recipe = version.recipe === null ? null : geometryRecipeOf(version.recipe)
  return recipe !== null && recipe.kind === 'postprocess' ? (recipe.overrides.motionsSha256 ?? null) : null
}

function bakedOutcome(baked: AssetVersion, saved: StepMotionsOutcome | null): StepMotionsOutcome {
  return {
    versionId: baked.parentId ?? saved?.versionId ?? baked.id,
    saved: baked.pipeline?.motions?.clips ?? [],
    keptUser: [],
    sha256: recipeMotionsSha(baked)
  }
}
