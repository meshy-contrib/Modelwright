import { AppFailure, appError, toAppError } from '@shared/common'
import type { Clock, Logger, VersionId } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import { geometryRecipeOf } from '@shared/domain/asset'
import type { Delivery } from '@shared/domain/engine'
import type { AcceptanceGate, AcceptancePresetSource, AcceptanceReport, AcceptanceRuleId } from '@shared/domain/preflight'
import { NO_PRESET_OVERRIDES } from '@shared/domain/preset'
import type { PresetSelection, ResolvedPreset } from '@shared/domain/preset'
import type { ProviderRegistry } from '../../services'
import type { SettingsStore } from '../../settings/types'
import { versionNotFound } from '../library/errors'
import type { Library } from '../library/types'
import type { InspectRequest, MeshService } from '../mesh/types'
import type { PresetService } from '../presets/types'
import type { UnityService } from '../unity/types'
import { gradeAcceptance } from './acceptance'
import { createEvaluator, submitFailure } from './run'
import type { PreflightService } from './types'

export interface PreflightServiceDeps {
  providers: Pick<ProviderRegistry, 'model3d' | 'status' | 'context'>
  presets: Pick<PresetService, 'resolve' | 'tables'>
  settings: Pick<SettingsStore, 'get'>
  library: Pick<Library, 'getVersion' | 'getImage' | 'getAsset' | 'getFolder' | 'abs' | 'setAnalysis' | 'findChainHandle'>
  mesh: Pick<MeshService, 'inspect'>
  unity: Pick<UnityService, 'inspectProject' | 'deliveriesOfVersion' | 'onDelivery'>
  clock: Clock
  log: Logger
}

interface JudgedPreset {
  preset: ResolvedPreset
  source: AcceptancePresetSource
}

const NEUTRAL_INSPECT_LIMITS = { materialsMax: 8, bonesMax: 256, influencesMax: 4 } as const

/** An assumed preset (import) only limits the mesh size. */
function inspectLimits(judged: JudgedPreset | null): InspectRequest['limits'] {
  if (judged === null) return null
  const { preset } = judged
  const assumed = judged.source === 'asset_type' || judged.source === 'defaults'
  return {
    triangleBudgetMax: preset.tris.max,
    textureMaxSize: assumed ? null : preset.texture.px,
    materialsMax: assumed ? NEUTRAL_INSPECT_LIMITS.materialsMax : preset.materialsMax,
    bonesMax: assumed ? NEUTRAL_INSPECT_LIMITS.bonesMax : preset.rig.bonesMax,
    influencesMax: assumed ? NEUTRAL_INSPECT_LIMITS.influencesMax : preset.rig.influencesMax,
    maxVertsPerMesh: preset.local.maxVertsPerMesh,
    minTexelDensityPxPerM: null
  }
}

export function createPreflightService(deps: PreflightServiceDeps): PreflightService {
  const log = deps.log.child('preflight')
  const evaluate = createEvaluator({ ...deps, log })
  const nowIso = (): string => new Date(deps.clock.now()).toISOString()

  /**
   * The version's own preset. Without one, a version that was not post-processed gets an assumed preset: its asset's
   * type, else the default type, on the default platform and style. null = none.
   */
  function presetOfVersion(version: AssetVersion): JudgedPreset | null {
    if (version.preset !== null) return { preset: version.preset.resolved, source: 'version' }
    // colour fixes follow the version they were made from
    if (geometryRecipeOf(version.recipe).kind === 'postprocess') return null
    const own = deps.library.getAsset(version.assetId)?.assetType ?? null
    const defaults = deps.settings.get().defaults.preset
    try {
      const preset = deps.presets.resolve({ assetType: own ?? defaults.assetType, platform: defaults.platform, style: defaults.style, overrides: NO_PRESET_OVERRIDES })
      return { preset, source: own !== null ? 'asset_type' : 'defaults' }
    } catch (thrown) {
      log.warn('acceptance: the default preset could not be resolved', { kind: toAppError(thrown).kind })
      return null
    }
  }

  function deliveriesOf(versionId: VersionId): readonly Delivery[] {
    try {
      return deps.unity.deliveriesOfVersion(versionId)
    } catch (thrown) {
      log.warn('acceptance: the deliveries of the version could not be read', { versionId, kind: toAppError(thrown).kind })
      return []
    }
  }

  /** One grading per version at a time, each reads and stores the ticks. */
  const versionLocks = new Map<VersionId, Promise<unknown>>()
  const withVersionLock = async <T>(versionId: VersionId, run: () => Promise<T>): Promise<T> => {
    const next = (versionLocks.get(versionId) ?? Promise.resolve()).catch(() => undefined).then(run)
    versionLocks.set(versionId, next)
    try {
      return await next
    } finally {
      if (versionLocks.get(versionId) === next) versionLocks.delete(versionId)
    }
  }

  /** `selection` null = the version's own preset, `ticks` null = the stored ones. Call inside `withVersionLock`. */
  async function gradeStored(versionId: VersionId, selection: PresetSelection | null, ticks: readonly AcceptanceRuleId[] | null): Promise<AcceptanceReport> {
    let version = deps.library.getVersion(versionId)
    if (version === null) {
      throw versionNotFound()
    }
    const judged: JudgedPreset | null = selection !== null ? { preset: deps.presets.resolve(selection), source: 'what_if' } : presetOfVersion(version)

    let unreadable = false
    if (version.quality === null && version.modelFormat === 'glb') {
      try {
        const quality = await deps.mesh.inspect({ path: deps.library.abs(version.modelPath), limits: inspectLimits(judged) })
        version = await deps.library.setAnalysis(versionId, version.stats === null ? { stats: quality.stats, quality } : { quality })
      } catch (thrown) {
        const error = toAppError(thrown)
        // unreadable models fail QG-GEO-01, other errors leave the measured rows skipped
        unreadable = error.kind === 'invalid_input'
        log.warn('acceptance: inspect failed', { versionId, kind: error.kind })
      }
    }

    // FBX / OBJ are not post-processed locally, judge gate B right away
    const gates: AcceptanceGate[] = version.pipeline !== null || version.modelFormat !== 'glb' ? ['A', 'B'] : ['A']
    const report = gradeAcceptance(
      {
        version,
        quality: version.quality,
        preset: judged?.preset ?? null,
        gates,
        ...(judged !== null ? { presetSource: judged.source } : {}),
        deliveries: deliveriesOf(versionId),
        confirmed: ticks ?? version.acceptance?.confirmed ?? []
      },
      nowIso()
    )
    if (!unreadable) return report
    return {
      ...report,
      grade: 'D',
      checks: report.checks.map((c) =>
        c.id === 'QG-GEO-01'
          ? { ...c, status: 'fail', detail: { zh: '模型文件无法解析，可能已损坏或不是有效的 GLB', en: 'The model file could not be parsed: it may be damaged or not a valid GLB', ja: 'モデルファイルを解析できません。破損しているか、有効な GLB ではない可能性があります' } }
          : c
      )
    }
  }

  const acceptanceFor = (versionId: VersionId, selection: PresetSelection | null): Promise<AcceptanceReport> =>
    withVersionLock(versionId, async () => {
      const report = await gradeStored(versionId, selection, null)
      if (selection === null) await deps.library.setAnalysis(versionId, { acceptance: report })
      return report
    })

  deps.unity.onDelivery((delivery) => {
    const stored = deps.library.getVersion(delivery.versionId)?.acceptance
    if (stored == null) return
    const reached = delivery.status === 'imported' || delivery.status === 'written'
    // the awaited import failed, needs a choice or was given up
    const waitOver = stored.unity?.state === 'importing' && stored.unity.deliveryId === delivery.id && delivery.status !== 'notified' && delivery.status !== 'deferred'
    if (!reached && !waitOver) return
    acceptanceFor(delivery.versionId, null).catch((thrown: unknown) => {
      log.warn('acceptance: the report could not be graded again after a delivery', { versionId: delivery.versionId, kind: toAppError(thrown).kind })
    })
  })

  return {
    async run(input, signal) {
      return (await evaluate(input, 'full', signal)).report
    },

    forgetBalance(provider) {
      evaluate.forgetBalance(provider)
    },

    async assertSubmittable(request, signal) {
      const evaluation = await evaluate({ request, imageFindings: [], director: null }, 'submit', signal)
      const failure = submitFailure(evaluation)
      if (failure !== null) throw failure
    },

    acceptance(input) {
      const withUnity = { ...input, deliveries: input.deliveries ?? deliveriesOf(input.version.id) }
      if (input.preset !== null) return gradeAcceptance(withUnity, nowIso())
      const judged = presetOfVersion(input.version)
      return gradeAcceptance({ ...withUnity, preset: judged?.preset ?? null, ...(judged !== null ? { presetSource: judged.source } : {}) }, nowIso())
    },

    acceptanceFor,

    confirmAcceptance(versionId, checkId, confirmed) {
      return withVersionLock(versionId, async () => {
        const version = deps.library.getVersion(versionId)
        if (version === null) {
          throw versionNotFound()
        }
        const ticks = new Set<AcceptanceRuleId>(version.acceptance?.confirmed ?? [])
        if (confirmed) ticks.add(checkId)
        else ticks.delete(checkId)
        const report = await gradeStored(versionId, null, [...ticks])
        const row = report.checks.find((check) => check.id === checkId)
        if (row === undefined || row.confirmed === null || row.confirmed === undefined) {
          const waits = row?.waitsFor === 'delivery'
          throw new AppFailure(
            appError(
              'validation',
              waits ? 'This check can be confirmed after the version has been sent to Unity' : 'This check needs no manual confirmation',
              {
                messageZh: waits ? '此项需在发送到 Unity 后确认' : '此项无需人工确认',
                messageJa: waits ? 'この項目は、Unity に送信してから確認してください' : 'この項目の確認は不要です',
                details: { checkId, status: row?.status ?? null }
              }
            )
          )
        }
        await deps.library.setAnalysis(versionId, { acceptance: report })
        return report
      })
    }
  }
}
