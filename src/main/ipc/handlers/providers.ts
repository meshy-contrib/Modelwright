// A draft chain is `[generateRequest, ...chain requests]` of one provider. An entry with a `previous` source is checked
// against the facts folded over the entries before it, a `version` source against that library version.

import { MODEL_MIME, pickUploadFile } from '@main/core/jobs/inputs'
import { AppFailure, appError } from '@shared/common'
import type { VersionId } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import { accountStamp, isGenerateRequest, upstreamFactsAfter } from '@shared/domain/provider'
import type { AnimationPreset, Balance, CloudRequest, Model3dProviderId, ParamIssue, ParamValidation, ResolvedModelInput, RigCheckRecord, UpstreamFacts } from '@shared/domain/provider'
import { versionNotFound } from '@main/core/library/errors'
import { hashFile } from '@main/core/library/fsx'
import { readRigCheck, saveRigCheck } from '@main/core/providers/model3d/shared/rigCheck'
import type { CheckedInput } from '@main/core/providers/model3d/shared/rigCheck'
import type { DomainHandlers, Services } from '../../services'

const BALANCE_TTL_MS = 60_000
const BALANCE_TIMEOUT_MS = 20_000
const ANIMATIONS_TIMEOUT_MS = 20_000
const RIG_CHECK_TIMEOUT_MS = 300_000

/**
 * Checks what a rig would send now: the provider task it chains from, else the file it would upload. `run: false`
 * reads the stored verdict, which a rig job saves as well.
 */
async function rigCheck(services: Services, provider: Model3dProviderId, versionId: VersionId, run: boolean): Promise<RigCheckRecord | null> {
  const adapter = services.providers.model3d(provider)
  const caps = adapter.catalog().opCaps.rig
  if (caps === undefined || caps.precheck !== true || adapter.rigCheck === undefined) {
    throw new AppFailure(appError('unsupported', 'This provider has no rig pre-check', { messageZh: '该服务商不支持绑骨预检', messageJa: 'このプロバイダーはリギングの事前チェックに対応していません' }))
  }
  const version = services.library.getVersion(versionId)
  if (!version) throw versionNotFound()
  const ctx = services.providers.context(provider, AbortSignal.timeout(RIG_CHECK_TIMEOUT_MS))
  const handle = caps.source.task ? services.library.findChainHandle(versionId, provider, 'rig') : null
  let input: CheckedInput
  let resolve: () => Promise<ResolvedModelInput>
  if (handle !== null) {
    input = { kind: 'task', handle }
    resolve = async () => ({ kind: 'task', handle })
  } else {
    const file = pickUploadFile(version, caps.source, ['glb'])
    if (file === null) {
      throw new AppFailure(appError('validation', 'This version has no model file that can be rigged (GLB, FBX, OBJ or STL)', { messageZh: '此版本没有可用于绑骨的模型文件（GLB / FBX / OBJ / STL）', messageJa: 'このバージョンにはリギングに使えるモデルファイル（GLB / FBX / OBJ / STL）がありません' }))
    }
    const abs = services.library.abs(file.path)
    const sha256 = file.sha256 ?? (await hashFile(abs)).sha256
    input = { kind: 'provider', ref: { sha256 } }
    resolve = async () => ({
      kind: 'provider',
      ref: await adapter.prepareInput({ path: abs, mime: MODEL_MIME[file.format] ?? 'application/octet-stream', bytes: file.bytes, sha256, purpose: 'model' }, ctx)
    })
  }
  if (!run) return readRigCheck(ctx, input)
  await saveRigCheck(ctx, input, 'pending')
  try {
    const answer = await adapter.rigCheck(await resolve(), ctx)
    return await saveRigCheck(ctx, input, answer.riggable ? 'pass' : 'fail', answer.rigType)
  } catch (thrown) {
    await saveRigCheck(ctx, input, 'error')
    throw thrown
  }
}

interface BalanceEntry {
  at: number
  /** Changes with the key, region or endpoint. */
  stamp: string
  balance: Balance | null
}

const balances = new Map<Model3dProviderId, BalanceEntry>()
const balancesInFlight = new Map<Model3dProviderId, { stamp: string; promise: Promise<Balance | null> }>()

async function readBalance(services: Services, provider: Model3dProviderId, force: boolean): Promise<Balance | null> {
  const adapter = services.providers.model3d(provider)
  const catalog = adapter.catalog()
  if (!catalog.balance) return null

  const secrets = await Promise.all(catalog.credentials.flatMap((mode) => mode.slots).map((slot) => services.secrets.statusOf(slot)))
  const stamp = accountStamp(catalog, secrets, services.settings.get())
  const cached = balances.get(provider)
  if (!force && cached && cached.stamp === stamp && services.clock.now() - cached.at < BALANCE_TTL_MS) return cached.balance

  const running = balancesInFlight.get(provider)
  if (running && running.stamp === stamp) return running.promise

  const promise = adapter
    .balance(services.providers.context(provider, AbortSignal.timeout(BALANCE_TIMEOUT_MS)))
    .then((balance) => {
      balances.set(provider, { at: services.clock.now(), stamp, balance })
      services.preflight.forgetBalance(provider)
      return balance
    })
    .finally(() => {
      if (balancesInFlight.get(provider)?.promise === promise) balancesInFlight.delete(provider)
    })
  balancesInFlight.set(provider, { stamp, promise })
  return promise
}

function factsOfVersion(version: AssetVersion, provider: Model3dProviderId): UpstreamFacts {
  // a version made elsewhere reaches this provider as an upload, its op is unknown
  const own = version.provenance !== null && version.provenance.provider === provider
  return {
    op: own ? (version.provenance?.op ?? null) : null,
    model: own ? (version.provenance?.model ?? null) : null,
    textured: version.flags.textured,
    rigged: version.flags.rigged,
    animated: version.flags.animated,
    quad: version.flags.quad
  }
}

function chainIssue(code: string, path: string, zh: string, en: string, ja: string): ParamIssue {
  return { code, severity: 'block', path, message: { zh, en, ja }, fix: null }
}

/** One result per entry, in order. `request` has the auto-fixes applied. */
function validateChain(services: Services, requests: readonly CloudRequest[]): ParamValidation[] {
  const { provider } = requests[0]!
  const adapter = services.providers.model3d(provider)

  const validations: ParamValidation[] = []
  let facts: UpstreamFacts | null = null
  requests.forEach((request, index) => {
    if (request.provider !== provider) {
      throw new AppFailure(
        appError('validation', 'All steps of one chain must use the same provider', { messageZh: '同一流程的每一步必须使用同一服务商', messageJa: '1 つのフローのすべてのステップで、同じプロバイダーを使ってください', details: { index } })
      )
    }
    const generation = isGenerateRequest(request)
    const extraIssues: ParamIssue[] = []
    let upstream: UpstreamFacts | null | undefined
    if (generation) {
      upstream = undefined
    } else if (request.source.kind === 'previous') {
      upstream = facts
      if (index === 0) {
        extraIssues.push(chainIssue('previous_without_predecessor', 'source', '流程的第一步没有「上一步」的结果可用', 'The first step of a chain has no previous result to use', 'フローの最初のステップには、使える「前のステップ」の結果がありません'))
      }
    } else if (request.source.kind === 'version') {
      const version = services.library.getVersion(request.source.versionId as VersionId)
      if (version) upstream = factsOfVersion(version, provider)
      else {
        upstream = null
        extraIssues.push(chainIssue('version_not_found', 'source', '找不到源模型版本（可能已被删除）', 'The source model version was not found (it may have been deleted)', '元のモデルのバージョンが見つかりません（削除された可能性があります）'))
      }
    } else {
      upstream = undefined
    }

    const validation = adapter.validate(request, upstream)
    const issues = extraIssues.length > 0 ? [...extraIssues, ...validation.issues] : validation.issues
    validations.push({ ok: validation.ok && extraIssues.length === 0, request: validation.request, issues })
    facts = upstreamFactsAfter(validation.request, generation ? null : (upstream ?? null))
  })
  return validations
}

function matchesSearch(preset: AnimationPreset, needle: string): boolean {
  const haystack = [preset.id, preset.label.zh, preset.label.en, preset.category ?? ''].join('\n').toLowerCase()
  return needle.split(/\s+/).every((word) => haystack.includes(word))
}

export const providersHandlers: DomainHandlers<'providers'> = {
  'providers:catalog': (_req, services) => services.providers.catalogs(),

  'providers:status': (_req, services) => services.providers.status(),

  'providers:balance': (req, services) => readBalance(services, req.provider, req.force),

  'providers:rigCheck': (req, services) => rigCheck(services, req.provider, req.versionId, req.run),

  'providers:validate': (req, services) => ({ validations: validateChain(services, req.requests) }),

  'providers:estimateCost': (req, services) => {
    const fixed = validateChain(services, req.requests).map((v) => v.request)
    return services.providers.model3d(req.requests[0]!.provider).estimateCost(fixed)
  },

  'providers:animations': async (req, services) => {
    const adapter = services.providers.model3d(req.provider)
    const caps = adapter.catalog().opCaps.animate
    if (!caps) return { presets: [] }
    const search = req.search?.trim() ?? ''
    if (caps.presetSource === 'api' && adapter.listAnimations) {
      const ctx = services.providers.context(req.provider, AbortSignal.timeout(ANIMATIONS_TIMEOUT_MS))
      return { presets: await adapter.listAnimations(ctx, search === '' ? null : search) }
    }
    if (search === '') return { presets: caps.presets }
    const needle = search.toLowerCase()
    return { presets: caps.presets.filter((preset) => matchesSearch(preset, needle)) }
  }
}
