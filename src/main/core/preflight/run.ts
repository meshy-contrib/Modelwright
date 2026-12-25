// One pass builds all rows, the cost estimate and the request with auto-fixes applied.
// One row per cause: PF-TXT-01 absorbs provider rules about the prompt, PF-CFG-03 fails only for causes without a row.

import { AppFailure, appError, text, toAppError, toSlug } from '@shared/common'
import type { AppError, Clock, LocalizedText, Logger } from '@shared/common'
import { requestSlug } from '@shared/naming'
import { PREFLIGHT_THRESHOLDS, PROMPT_RULE_ISSUE_CODES } from '@shared/data/checklists'
import { ASSET_PROFILES } from '@shared/data/presets'
import { DEFAULT_IMPORT_ROOT, SIDECAR_SUFFIX } from '@shared/bridge/sidecar'
import type { SidecarModelFormat } from '@shared/bridge/sidecar'
import { factsOfVersion } from '@shared/domain/asset'
import type { AssetKind, AssetVersion } from '@shared/domain/asset'
import type { DeliveryFormat, FormatChoice } from '@shared/domain/engine'
import type { GenerateJobRequest, ModelOpJobRequest } from '@shared/domain/job'
import type { PreflightCheck, PreflightCheckId, PreflightGroup, PreflightReport } from '@shared/domain/preflight'
import type { ResolvedPreset, StyleId, StyleProfile } from '@shared/domain/preset'
import type {
  Balance,
  CloudOp,
  CloudRequest,
  CostEstimate,
  CostUnit,
  Model3dProviderCatalog,
  Model3dProviderId,
  ParamIssue,
  ProviderConfigStatus,
  UpstreamFacts
} from '@shared/domain/provider'
import { isGenerateOp, isGenerateRequest, upstreamFactsAfter } from '@shared/domain/provider'
import type { AppSettings } from '@shared/domain/settings'
import type { ProviderRegistry } from '../../services'
import type { SettingsStore } from '../../settings/types'
import type { Library } from '../library/types'
import type { PresetService } from '../presets/types'
import type { Model3dProvider } from '../providers/model3d/types'
import { chooseModelFormat } from '../unity/format'
import type { FormatFacts, UnityService } from '../unity/types'
import { imageRows } from './images'
import { draftChain, imageTargetsOf, withValidatedChain } from './requests'
import { amountText, count, customCheck, fmt, joinTexts, ruleCheck } from './rows'
import type { PreflightInput } from './types'

export interface RunDeps {
  providers: Pick<ProviderRegistry, 'model3d' | 'status' | 'context'>
  presets: Pick<PresetService, 'resolve' | 'tables'>
  settings: Pick<SettingsStore, 'get'>
  library: Pick<Library, 'getVersion' | 'getImage' | 'getAsset' | 'getFolder' | 'findChainHandle'>
  unity: Pick<UnityService, 'inspectProject'>
  clock: Clock
  log: Logger
}

/** `submit` = the parameter, cost and account rules of `jobs:create`. */
export type RunScope = 'full' | 'submit'

export interface Evaluation {
  report: PreflightReport
  authFailure: boolean
}

const BALANCE_TIMEOUT_MS = 8000
/** Reuse time of a failed or insufficient balance. */
const BALANCE_RETRY_MS = 15000

const SUBMIT_GROUPS: readonly PreflightGroup[] = ['params', 'cost', 'account']

const OP_LABELS: Record<CloudOp, LocalizedText> = {
  text_to_3d: { zh: '文字生成', en: 'text to 3D', ja: 'テキストから生成' },
  image_to_3d: { zh: '图片生成', en: 'image to 3D', ja: '画像から生成' },
  multiview_to_3d: { zh: '多视图生成', en: 'multi-view to 3D', ja: 'マルチビューから生成' },
  texture: { zh: '贴图', en: 'texture', ja: 'テクスチャ' },
  remesh: { zh: '重拓扑', en: 'remesh', ja: 'リトポロジー' },
  rig: { zh: '绑骨', en: 'rig', ja: 'リギング' },
  animate: { zh: '动画', en: 'animate', ja: 'アニメーション' },
  convert: { zh: '格式转换', en: 'convert', ja: '形式変換' },
  segment: { zh: '分割', en: 'segment', ja: '分割' }
}

const TO_KEYS = { kind: 'navigate', label: { zh: '前往设置密钥', en: 'Open key settings', ja: 'API キーの設定へ' }, target: 'settings.keys', url: null } as const
const TO_PRESET = { kind: 'navigate', label: { zh: '前往调整预设', en: 'Open the preset step', ja: 'プリセットの調整へ' }, target: 'preset', url: null } as const
const TO_ENGINE = { kind: 'navigate', label: { zh: '前往引擎页', en: 'Open the Engine page', ja: 'エンジンのページへ' }, target: 'engine', url: null } as const

// Emoji with their modifiers and ZWJ-joined partners, flags as runs of regional indicators. (c), (r), TM and arrows
// stay. Escapes only: editors drop literal U+FE0F / U+200D.
const KEYCAP_RE = /([0-9#*])\u{FE0F}?\u{20E3}/gu
const EMOJI_BASE = String.raw`(?:\p{Emoji_Presentation}|(?=[\u{1F000}-\u{1FFFD}])\p{Extended_Pictographic}|\p{Extended_Pictographic}(?=\u{FE0F}|\u{200D}|\p{Emoji_Modifier}))`
const EMOJI_TAIL = String.raw`(?:\p{Emoji_Modifier}|\u{FE0F}|[\u{E0020}-\u{E007F}])*`
const EMOJI_RE = new RegExp(
  String.raw`\p{Regional_Indicator}+|${EMOJI_BASE}${EMOJI_TAIL}(?:\u{200D}\p{Extended_Pictographic}${EMOJI_TAIL})*|[\u{FE0F}\u{20E3}]`,
  'gu'
)

function stripEmoji(prompt: string): string {
  return prompt.replace(KEYCAP_RE, '$1').replace(EMOJI_RE, '')
}

function charCount(value: string): number {
  return [...value].length
}

interface BalanceAnswer {
  balance: Balance | null
  error: AppError | null
}

interface BalanceEntry {
  account: string
  at: number
  answer: BalanceAnswer
  failing: boolean
}

function accountKey(status: ProviderConfigStatus | null): string {
  if (status === null) return ''
  return JSON.stringify([status.keyHint, status.region, status.baseUrl, [...status.credentials].sort()])
}

export interface Evaluator {
  (input: PreflightInput, scope: RunScope, signal?: AbortSignal): Promise<Evaluation>
  forgetBalance(provider: Model3dProviderId): void
}

export function createEvaluator(deps: RunDeps): Evaluator {
  const balances = new Map<Model3dProviderId, BalanceEntry>()

  async function fetchBalance(
    provider: Model3dProviderId,
    adapter: Model3dProvider,
    account: string,
    signal: AbortSignal | undefined,
    region: string | null = null
  ): Promise<BalanceAnswer> {
    const now = deps.clock.now()
    const hit = balances.get(provider)
    if (hit !== undefined && hit.account === account) {
      const ttl = hit.answer.error === null && !hit.failing ? PREFLIGHT_THRESHOLDS.balanceCacheSec * 1000 : BALANCE_RETRY_MS
      if (now - hit.at < ttl) return hit.answer
    }
    if (signal?.aborted === true) return { balance: null, error: appError('cancelled', 'Canceled', { messageZh: '已取消', messageJa: 'キャンセルしました' }) }
    const controller = new AbortController()
    const forward = (): void => controller.abort()
    signal?.addEventListener('abort', forward, { once: true })
    let answer: BalanceAnswer
    try {
      const base = deps.providers.context(provider, controller.signal)
      const ctx = region === null ? base : { ...base, settings: { ...base.settings, region } }
      const call = adapter.balance(ctx).then(
        (balance) => ({ balance, error: null }) satisfies BalanceAnswer,
        (thrown: unknown) => ({ balance: null, error: toAppError(thrown) }) satisfies BalanceAnswer
      )
      const timer = deps.clock.sleep(BALANCE_TIMEOUT_MS, controller.signal).then(
        () => ({ balance: null, error: appError('timeout', 'Balance request timed out', { messageZh: '余额查询超时', messageJa: '残高の照会がタイムアウトしました' }) }) satisfies BalanceAnswer,
        () => ({ balance: null, error: appError('cancelled', 'Canceled', { messageZh: '已取消', messageJa: 'キャンセルしました' }) }) satisfies BalanceAnswer
      )
      answer = await Promise.race([call, timer])
    } catch (thrown) {
      answer = { balance: null, error: toAppError(thrown) }
    } finally {
      signal?.removeEventListener('abort', forward)
      controller.abort()
    }
    if (answer.error?.kind !== 'cancelled') balances.set(provider, { account, at: now, answer, failing: false })
    if (answer.error !== null) deps.log.warn('preflight: balance unavailable', { provider, kind: answer.error.kind })
    return answer
  }

  async function configStatus(provider: Model3dProviderId): Promise<ProviderConfigStatus | null> {
    try {
      const all = await deps.providers.status()
      return all.find((s) => s.ref.family === 'model3d' && s.ref.id === provider) ?? null
    } catch (thrown) {
      deps.log.warn('preflight: provider status unavailable', { provider, kind: toAppError(thrown).kind })
      return null
    }
  }

  /** Same candidates and order as core/unity/cloudFbx.ts: the asset's provider, then the default one. */
  async function otherConverters(
    request: GenerateJobRequest | ModelOpJobRequest,
    source: AssetVersion | null,
    settings: AppSettings
  ): Promise<Converter[]> {
    const assetId = request.kind === 'generate' ? request.targetAssetId : (source?.assetId ?? null)
    const ids = [assetId !== null ? (deps.library.getAsset(assetId)?.provider ?? null) : null, settings.model3d.defaultProvider]
    const out: Converter[] = []
    for (const id of ids) {
      if (id === null || id === request.provider || out.some((c) => c.catalog.id === id)) continue
      try {
        out.push({ catalog: deps.providers.model3d(id).catalog(), status: await configStatus(id) })
      } catch {
        // unknown provider
      }
    }
    return out
  }

  const evaluate = async (input: PreflightInput, scope: RunScope, signal?: AbortSignal): Promise<Evaluation> => {
    const settings = deps.settings.get()
    const original = input.request
    const providerId = original.provider
    const full = scope === 'full'
    const checks: PreflightCheck[] = []

    // provider
    let adapter: Model3dProvider
    let catalog: Model3dProviderCatalog
    try {
      adapter = deps.providers.model3d(providerId)
      catalog = adapter.catalog()
    } catch (thrown) {
      const error = toAppError(thrown)
      checks.push(
        ruleCheck('PF-CFG-03', 'fail', {
          detail: text(error.messageZh ?? `未知的服务商：${providerId}`, error.message, error.messageJa ?? `不明なプロバイダー：${providerId}`)
        })
      )
      return { report: finish(checks, original, null, null, deps.clock), authFailure: false }
    }

    // preset
    const selection = original.kind === 'generate' ? original.preset : (original.postprocess?.preset ?? null)
    let resolved: ResolvedPreset | null = null
    let presetError: AppError | null = null
    if (selection !== null) {
      try {
        resolved = deps.presets.resolve(selection)
      } catch (thrown) {
        presetError = toAppError(thrown)
      }
    }

    // clean up the request before the provider rules, scope `submit` judges it as it is
    let working: GenerateJobRequest | ModelOpJobRequest = original
    const promptRows: PreflightCheck[] = []
    let emojiFix: PreflightCheck['autoFix'] = null
    if (full && working.kind === 'generate' && working.input.mode === 'text') {
      const before = working.input.prompt
      const stripped = stripEmoji(before)
      if (stripped !== before) {
        // providers reject emoji
        const after = stripped.replace(/[ \t]{2,}/g, ' ').trim()
        working = { ...working, input: { ...working.input, prompt: after } }
        emojiFix = {
          kind: 'param',
          label: text('已移除提示词中服务商不支持的表情符号', 'Emoji that the provider rejects were removed from the prompt', 'プロバイダーが受け付けない絵文字をプロンプトから取り除きました')
        }
      }
    }
    if (full && working.kind === 'generate') {
      const slug = working.naming.slug
      if (slug !== null && !isSlug(slug)) {
        working = { ...working, naming: { ...working.naming, slug: toSlug(slug) } }
      }
    }

    const draft = draftChain(working)
    const validated: CloudRequest[] = []
    const found: Array<{ row: PreflightCheck } | { issue: ParamIssue; op: CloudOp; index: number }> = []
    let versionMissing = false
    let sourceVersion: AssetVersion | null = null
    let facts: UpstreamFacts | null = null
    if (working.kind === 'modelOp') {
      sourceVersion = deps.library.getVersion(working.versionId)
      if (sourceVersion === null) versionMissing = true
      else facts = factsOfVersion(sourceVersion)
    }
    for (const [index, request] of draft.entries()) {
      if (!catalog.ops.includes(request.op)) {
        validated.push(request)
        found.push({
          row: customCheck('param:op_unsupported', 'params', 'block', 'fail', paramLabel(request.op), {
            detail: text(
              `${catalog.label.zh} 不支持「${OP_LABELS[request.op].zh}」`,
              `${catalog.label.en} does not support "${OP_LABELS[request.op].en}"`,
              `${catalog.label.ja} は「${OP_LABELS[request.op].ja}」に対応していません`
            )
          })
        })
        facts = upstreamFactsAfter(request, facts)
        continue
      }
      const result = adapter.validate(request, facts)
      validated.push(result.request)
      for (const issue of result.issues) found.push({ issue, op: request.op, index })
      facts = upstreamFactsAfter(result.request, facts)
    }
    const fixedRequest = withValidatedChain(working, validated)
    const first = validated[0]

    // offline templates judge nothing, but their warnings count
    const director = input.director
    const judged = director !== null && director.source !== 'offline'

    // image section
    if (full) {
      const targets = imageTargetsOf(fixedRequest)
      const rigWanted = (resolved?.rig.apply ?? false) || validated.some((r) => r.op === 'rig')
      checks.push(
        ...imageRows({
          mode: fixedRequest.kind === 'generate' ? fixedRequest.input.mode : 'none',
          targets,
          findings: input.imageFindings,
          reviews: judged ? director.imageReviews : null,
          catalog,
          rigWanted,
          getImage: (id) => deps.library.getImage(id)
        })
      )
    }

    // prompt section
    const textInput = fixedRequest.kind === 'generate' && fixedRequest.input.mode === 'text' ? fixedRequest.input : null
    const length = promptLengthRow(textInput, validated, catalog)
    promptRows.push(length.row)
    if (full) {
      promptRows.push(promptContentRow(textInput, director, judged, emojiFix))
      promptRows.push(promptStyleRow(textInput, selection !== null ? styleRowOf(deps, selection.style) : null))
    }
    checks.push(...promptRows)

    const paramRows: PreflightCheck[] = []
    for (const entry of found) {
      if ('row' in entry) {
        paramRows.push(entry.row)
        continue
      }
      const { issue, op, index } = entry
      const part = PROMPT_RULE_ISSUE_CODES[issue.code]
      if (issue.fix === null && part !== undefined && length.failing.has(`${index}:${part}`)) continue
      paramRows.push(issueRow(issue, op))
    }

    // preset and parameter sections
    if (full) {
      if (selection === null) checks.push(ruleCheck('PF-CFG-01', 'skipped'))
      else if (presetError !== null) {
        checks.push(
          ruleCheck('PF-CFG-01', 'fail', { detail: text(presetError.messageZh ?? presetError.message, presetError.message, presetError.messageJa ?? presetError.message), autoFix: TO_PRESET })
        )
      } else checks.push(ruleCheck('PF-CFG-01', 'pass'))
    }

    checks.push(triangleRow(fixedRequest, validated, resolved))

    if (versionMissing) {
      paramRows.unshift(
        customCheck('param:source_missing', 'params', 'block', 'fail', text('源模型版本存在', 'Source version exists', '元のモデルバージョンが存在する'), {
          detail: text('要处理的版本不存在或已被删除，请在资产库中重新选择', 'The version to process does not exist or was deleted; pick one in the library again', '処理するバージョンは存在しないか、削除されています。ライブラリで選び直してください')
        })
      )
    }
    if (working.kind === 'generate' && working.targetAssetId !== null && deps.library.getAsset(working.targetAssetId) === null) {
      paramRows.unshift(
        customCheck('param:target_missing', 'params', 'block', 'fail', text('要重新生成的资产存在', 'The asset to regenerate exists', '再生成するアセットが存在する'), {
          detail: text(
            '要重新生成的资产不存在或已被删除，请改为生成新资产',
            'The asset to regenerate does not exist or was deleted; generate a new asset instead',
            '再生成するアセットは存在しないか、削除されています。新しいアセットとして生成してください'
          )
        })
      )
    }
    const ruleBlocked = versionMissing || found.some((entry) => 'row' in entry || (entry.issue.fix === null && entry.issue.severity === 'block'))
    if (!ruleBlocked) checks.push(ruleCheck('PF-CFG-03', 'pass'))
    checks.push(...paramRows)

    if (full) {
      checks.push(sizeRow(fixedRequest, first, resolved))
      checks.push(namingRow(original, fixedRequest, resolved, settings, deps.library))
    }
    // models refused by a provider rule already have a row
    const refusedModels = new Set<number>()
    for (const entry of found) {
      if ('issue' in entry && entry.issue.fix === null && entry.issue.severity === 'block' && /(?:^|\.)model$/.test(entry.issue.path)) refusedModels.add(entry.index)
    }
    checks.push(modelPinRow(validated, catalog, refusedModels))

    // cost, balance, credentials
    let cost: CostEstimate | null = null
    // an unknown price is fine, an estimator that threw is a failure
    let costFailed = false
    if (!versionMissing) {
      try {
        const estimate = adapter.estimateCost(validated)
        cost = estimate.basis === 'unknown' ? null : estimate
      } catch (thrown) {
        costFailed = true
        deps.log.warn('preflight: cost estimate failed', { provider: providerId, kind: toAppError(thrown).kind })
      }
    }

    const status = await configStatus(providerId)
    const needsKey = catalog.credentials.some((mode) => mode.slots.length > 0)
    const configured = status === null ? null : status.configured
    let balance: Balance | null = null
    let balanceError: AppError | null = null
    const balanceAsked = catalog.balance && configured !== false
    // a continued task is paid from the wallet of its own region
    const firstOp = validated[0]?.op
    const continued =
      working.kind === 'modelOp' && sourceVersion !== null && firstOp !== undefined && !isGenerateOp(firstOp)
        ? deps.library.findChainHandle(sourceVersion.id, providerId, firstOp)
        : null
    const walletRegion = continued !== null && continued.region !== null && continued.region !== status?.region && catalog.regions.some((r) => r.id === continued.region) ? continued.region : null
    if (balanceAsked) {
      const answer = await fetchBalance(providerId, adapter, walletRegion === null ? accountKey(status) : `${accountKey(status)}|${walletRegion}`, signal, walletRegion)
      balance = answer.balance
      balanceError = answer.error
    }

    const account = accountRow({ catalog, status, needsKey, validated, first, balance, balanceError, cost })
    if (balanceAsked && account.row.status === 'fail') {
      const entry = balances.get(providerId)
      if (entry !== undefined) entry.failing = true
    }
    checks.push(account.row)
    if (full) checks.push(concurrencyRow(adapter, catalog, first, settings))
    checks.push(costRow(cost, costFailed, fixedRequest, settings, catalog))
    checks.push(rightsRow(fixedRequest, director, settings, needsKey))

    // engine
    if (full) {
      const others = fixedRequest.deliver !== null ? await otherConverters(fixedRequest, sourceVersion, settings) : []
      checks.push(await engineRow(fixedRequest, deliveryForecast(fixedRequest, validated, sourceVersion, catalog, status, others), deps))
    }

    const kept = full ? checks : checks.filter((c) => SUBMIT_GROUPS.includes(c.group) || c.id === 'PF-TXT-01')
    return { report: finish(kept, fixedRequest, cost, balance, deps.clock), authFailure: account.authFailure }
  }

  return Object.assign(evaluate, {
    forgetBalance: (provider: Model3dProviderId): void => {
      balances.delete(provider)
    }
  })
}

// report assembly

function finish(
  checks: PreflightCheck[],
  fixedRequest: GenerateJobRequest | ModelOpJobRequest,
  cost: CostEstimate | null,
  balance: Balance | null,
  clock: Clock
): PreflightReport {
  const comparable = balance !== null && cost !== null && balance.unit === cost.unit
  return {
    createdAt: new Date(clock.now()).toISOString(),
    checks,
    blocking: checks.filter((c) => c.status === 'fail' && c.severity === 'block').length,
    cost,
    balance,
    balanceAfter: comparable ? balance.available - cost.max : null,
    fixedRequest
  }
}

// parameter rows

function isSlug(value: string): boolean {
  return value.length <= PREFLIGHT_THRESHOLDS.slugMaxChars && /^[A-Za-z][A-Za-z0-9]*$/.test(value)
}

function paramLabel(op: CloudOp): LocalizedText {
  return text(`参数规则 · ${OP_LABELS[op].zh}`, `Parameter rule · ${OP_LABELS[op].en}`, `パラメーター規則 · ${OP_LABELS[op].ja}`)
}

function issueRow(issue: ParamIssue, op: CloudOp): PreflightCheck {
  const id: PreflightCheckId = `param:${issue.code}`
  if (issue.fix !== null) {
    return customCheck(id, 'params', issue.severity, 'pass', paramLabel(op), {
      autoFix: { kind: 'param', label: issue.message }
    })
  }
  return customCheck(id, 'params', issue.severity, 'fail', paramLabel(op), { detail: issue.message })
}

/** PF-CFG-02: triangle budget of the cloud result, or local decimation. */
function triangleRow(
  request: GenerateJobRequest | ModelOpJobRequest,
  validated: readonly CloudRequest[],
  resolved: ResolvedPreset | null
): PreflightCheck {
  const first = validated[0]
  if (request.kind !== 'generate' || resolved === null || first === undefined) return ruleCheck('PF-CFG-02', 'skipped')
  if (!isGenerateRequest(first)) return ruleCheck('PF-CFG-02', 'skipped')

  // the last op with a face count decides
  let faces = first.params.targetFaces
  let quad = first.params.topology === 'quad'
  let rigged = false
  for (const step of validated.slice(1)) {
    if (step.op === 'remesh') {
      faces = step.targetFaces
      quad = step.topology === 'quad'
    } else if (step.op === 'convert' && (step.quad || step.targetFaces !== null)) {
      faces = step.targetFaces
      quad = quad || step.quad
    } else if (step.op === 'rig' || step.op === 'animate') {
      rigged = true
    }
  }
  const triangles = faces === null ? null : quad ? faces * 2 : faces
  const max = resolved.tris.max
  if (triangles !== null && triangles <= max) return ruleCheck('PF-CFG-02', 'pass', { value: triangles })
  if (triangles === null && (quad || rigged)) {
    return ruleCheck('PF-CFG-02', 'fail', {
      severity: 'info',
      detail: text(`面数可能超过预算上限 ${count(max)} 个三角面`, `The result may exceed the budget maximum of ${count(max)} triangles`, `結果が上限 ${count(max)} ポリゴンを超える可能性があります`)
    })
  }

  const found =
    triangles === null
      ? text(
          `所选模型不支持指定面数，生成结果可能超过预算上限 ${count(max)} 个三角面`,
          `The chosen model takes no face count, so the result may exceed the budget maximum of ${count(max)} triangles`,
          `選んだモデルはポリゴン数を指定できないため、結果が上限 ${count(max)} ポリゴンを超える可能性があります`
        )
      : text(
          `云端会生成约 ${count(triangles)} 个三角面，超过预算上限 ${count(max)} 个`,
          `The cloud result will have about ${count(triangles)} triangles, over the budget maximum of ${count(max)}`,
          `クラウドの結果は約 ${count(triangles)} ポリゴンになり、上限 ${count(max)} を超えます`
        )
  // quads and rigged results cannot be decimated locally
  if (quad) {
    return ruleCheck('PF-CFG-02', 'fail', {
      detail: joinTexts([found, text('四边面结果不支持本地减面', 'quad results cannot be decimated locally', '四角ポリゴンの結果はローカルでポリゴン削減できません')]),
      value: triangles
    })
  }
  if (rigged) {
    return ruleCheck('PF-CFG-02', 'fail', {
      detail: joinTexts([found, text('已绑骨的模型不支持本地减面', 'a rigged model cannot be decimated locally', 'リギング済みのモデルはローカルでポリゴン削減できません')]),
      value: triangles
    })
  }
  if (request.postprocess !== null) return ruleCheck('PF-CFG-02', 'pass', { value: triangles })
  return ruleCheck('PF-CFG-02', 'fail', {
    detail: joinTexts([found, text('本地后处理未开启，无法自动减面', 'local post-processing is off, so it is not decimated automatically', 'ローカルの後処理がオフのため、ポリゴンは自動で削減されません')]),
    value: triangles,
    autoFix: {
      kind: 'postprocess',
      label: text(`开启本地减面（减到 ${count(resolved.tris.target)} 个三角面）`, `Decimate locally to ${count(resolved.tris.target)} triangles`, `ローカルでポリゴンを削減（${count(resolved.tris.target)} ポリゴンまで）`),
      overrides: { triangleTarget: resolved.tris.target }
    }
  })
}

/** PF-CFG-04: a real-world size is set and plausible for the asset type. */
function sizeRow(request: GenerateJobRequest | ModelOpJobRequest, first: CloudRequest | undefined, resolved: ResolvedPreset | null): PreflightCheck {
  if (resolved === null) return ruleCheck('PF-CFG-04', 'skipped')
  const { min, max, source } = resolved.scale
  const typed = request.postprocess?.overrides.sizeMeters ?? null
  if (typed === null && source === 'provider_auto') {
    const generation = first !== undefined && isGenerateRequest(first) ? first : null
    if (generation === null || generation.params.autoSize) return ruleCheck('PF-CFG-04', 'pass')
    // the model has no size estimate
    return ruleCheck('PF-CFG-04', 'fail', {
      detail: text(
        '所选模型无法估算真实尺寸，请填写尺寸或选择子类型',
        'The chosen model cannot estimate a real-world size; enter a size or pick a subtype',
        '選んだモデルは実寸サイズを推定できません。サイズを入力するか、サブタイプを選んでください'
      ),
      autoFix: TO_PRESET
    })
  }
  const meters = typed ?? resolved.scale.meters
  if (meters >= min && meters <= max) return ruleCheck('PF-CFG-04', 'pass', { value: meters })
  const low = meters < min
  return ruleCheck('PF-CFG-04', 'fail', {
    detail: text(
      `尺寸 ${fmt(meters)} 米${low ? '小于' : '大于'}该类型的合理范围 ${fmt(min)}–${fmt(max)} 米，请确认`,
      `${fmt(meters)} m is ${low ? 'below' : 'above'} the plausible range for this type (${fmt(min)}–${fmt(max)} m); check the size`,
      `サイズ ${fmt(meters)} m は、この種類の妥当な範囲（${fmt(min)}–${fmt(max)} m）${low ? 'を下回って' : 'を上回って'}います。確認してください`
    ),
    value: meters,
    autoFix: TO_PRESET
  })
}

/** PF-CFG-05: valid slug, delivery path within the limit. */
function namingRow(
  original: GenerateJobRequest | ModelOpJobRequest,
  fixed: GenerateJobRequest | ModelOpJobRequest,
  resolved: ResolvedPreset | null,
  settings: AppSettings,
  library: Pick<Library, 'getAsset' | 'getFolder'>
): PreflightCheck {
  if (original.kind !== 'generate' || fixed.kind !== 'generate') return ruleCheck('PF-CFG-05', 'skipped')
  const givenSlug = original.naming.slug
  // same slug as jobs/runners/shared.ts slugForNewAsset
  const typeLabelEn = fixed.preset === null ? null : (ASSET_PROFILES.find((profile) => profile.id === fixed.preset?.assetType)?.en ?? null)
  const slug = fixed.naming.slug ?? requestSlug(fixed.naming, fixed.input, typeLabelEn)
  const slugFix: PreflightCheck['autoFix'] =
    givenSlug !== null && givenSlug !== fixed.naming.slug
      ? {
          kind: 'param',
          label: text(`引擎名称已调整为「${slug}」`, `The engine name was changed to "${slug}"`, `エンジン名を「${slug}」に変更しました`)
        }
      : null

  if (fixed.deliver !== null) {
    const naming = settings.naming
    const projectPath = fixed.deliver.projectPath
    const prefs = settings.unity.projects.find((p) => p.path === projectPath)?.prefs
    const root = prefs?.importRoot ?? DEFAULT_IMPORT_ROOT
    const folderId = (fixed.targetAssetId === null ? fixed.naming.folderId : library.getAsset(fixed.targetAssetId)?.folderId) ?? null
    const folder =
      naming.folderPattern
        .replaceAll('{Slug}', slug)
        .replaceAll('{id6}', 'xxxxxx')
        .replaceAll('{Category}', resolved?.naming.categoryFolder ?? 'Props')
        .replaceAll('{Folder}', folderId === null ? '' : (library.getFolder(folderId)?.slug ?? ''))
        .split('/')
        .filter((segment) => segment !== '')
        .join('/') || slug
    const longestSuffix = Object.values(naming.textureSuffixes).reduce((a, b) => (b.length > a.length ? b : a), '')
    const files = [
      `${naming.staticMeshPrefix.length >= naming.skeletalMeshPrefix.length ? naming.staticMeshPrefix : naming.skeletalMeshPrefix}${slug}.glb`,
      `${naming.texturePrefix}${slug}${longestSuffix}.png`,
      `${slug}${SIDECAR_SUFFIX}`
    ]
    const longestFile = files.reduce((a, b) => (b.length > a.length ? b : a), '')
    // Unity writes a `.meta` next to every file
    const length = `${root}/${folder}/${longestFile}.meta`.length
    if (length > naming.maxPathLength) {
      return ruleCheck('PF-CFG-05', 'fail', {
        detail: text(
          `发送到 Unity 后最长的文件路径约 ${length} 个字符，超过上限 ${naming.maxPathLength} 个字符，请缩短引擎名称`,
          `The longest file path inside the Unity project would be about ${length} characters, over the limit of ${naming.maxPathLength}: shorten the engine name`,
          `Unity プロジェクト内で最長のファイルパスが約 ${length} 文字になり、上限 ${naming.maxPathLength} 文字を超えます。エンジン名を短くしてください`
        ),
        value: length
      })
    }
  }
  return ruleCheck('PF-CFG-05', 'pass', { autoFix: slugFix })
}

/** PF-CFG-06: pinned model ids, no alias like "latest". `refused` = chain entries that already have a row. */
function modelPinRow(validated: readonly CloudRequest[], catalog: Model3dProviderCatalog, refused: ReadonlySet<number>): PreflightCheck {
  const problems: LocalizedText[] = []
  let judged = 0
  for (const [index, request] of validated.entries()) {
    if (refused.has(index)) continue
    if (isGenerateRequest(request)) {
      judged++
      const model = catalog.models.find((m) => m.id === request.params.model)
      if (model === undefined) {
        problems.push(
          text(
            `未收录模型版本「${request.params.model}」，请核对名称`,
            `Model "${request.params.model}" is not in the built-in list; check the name`,
            `モデル「${request.params.model}」は内蔵の一覧にありません。名前を確認してください`
          )
        )
      } else if (model.status === 'deprecated') {
        problems.push(text(`模型版本「${model.label.zh}」已被弃用，随时可能下线`, `Model "${model.label.en}" is deprecated and may be retired at any time`, `モデル「${model.label.ja}」は非推奨で、予告なく提供が終了する可能性があります`))
      }
    } else if (request.op === 'texture' || request.op === 'rig' || request.op === 'segment') {
      judged++
      if (request.model === null) continue
      const options = catalog.opCaps[request.op]?.models ?? []
      if (!options.some((o) => o.id === request.model)) {
        problems.push(
          text(
            `未收录「${OP_LABELS[request.op].zh}」的模型版本「${request.model}」，请核对名称`,
            `The ${OP_LABELS[request.op].en} model "${request.model}" is not in the built-in list; check the name`,
            `${OP_LABELS[request.op].ja}のモデル「${request.model}」は内蔵の一覧にありません。名前を確認してください`
          )
        )
      }
    }
  }
  if (judged === 0) return ruleCheck('PF-CFG-06', 'skipped')
  return problems.length === 0 ? ruleCheck('PF-CFG-06', 'pass') : ruleCheck('PF-CFG-06', 'fail', { detail: joinTexts(problems) })
}

// prompt rows

type TextInput = Extract<GenerateJobRequest['input'], { mode: 'text' }>

/** PF-TXT-01. `failing`: `<chain index>:prompt` / `<chain index>:negative`. */
function promptLengthRow(
  input: TextInput | null,
  validated: readonly CloudRequest[],
  catalog: Model3dProviderCatalog
): { row: PreflightCheck; failing: ReadonlySet<string> } {
  const problems: PreflightCheck[] = []
  const failing = new Set<string>()
  let judged = false
  if (input !== null) {
    judged = true
    const length = charCount(input.prompt)
    const max = catalog.prompt.maxChars
    if (input.prompt.trim().length === 0) {
      failing.add('0:prompt')
      problems.push(ruleCheck('PF-TXT-01', 'fail', { detail: text('提示词为空，请填写要生成的内容', 'The prompt is empty; describe what to generate', 'プロンプトが空です。生成したいものを書いてください'), value: 0 }))
    } else if (length > max) {
      failing.add('0:prompt')
      problems.push(
        ruleCheck('PF-TXT-01', 'fail', {
          detail: text(`提示词 ${length} 个字符，超过该服务商上限 ${max}`, `The prompt has ${length} characters, over the provider's limit of ${max}`, `プロンプトが ${length} 文字で、プロバイダーの上限 ${max} を超えています`),
          value: length
        })
      )
    }
    const negativeMax = catalog.prompt.negativeMaxChars
    const negative = input.negativePrompt
    if (negative !== null && negativeMax !== null && charCount(negative) > negativeMax) {
      failing.add('0:negative')
      problems.push(
        ruleCheck('PF-TXT-01', 'fail', {
          detail: text(
            `反向提示词 ${charCount(negative)} 个字符，超过该服务商上限 ${negativeMax}`,
            `The negative prompt has ${charCount(negative)} characters, over the provider's limit of ${negativeMax}`,
            `ネガティブプロンプトが ${charCount(negative)} 文字で、プロバイダーの上限 ${negativeMax} を超えています`
          ),
          value: charCount(negative)
        })
      )
    }
  }
  const textureMax = catalog.opCaps.texture?.promptMaxChars
  for (const [index, request] of validated.entries()) {
    if (request.op !== 'texture' || request.prompt.kind !== 'text') continue
    judged = true
    const length = charCount(request.prompt.text)
    if (textureMax !== undefined && length > textureMax) {
      failing.add(`${index}:prompt`)
      problems.push(
        ruleCheck('PF-TXT-01', 'fail', {
          detail: text(`贴图提示词 ${length} 个字符，超过该服务商上限 ${textureMax}`, `The texture prompt has ${length} characters, over the provider's limit of ${textureMax}`, `テクスチャのプロンプトが ${length} 文字で、プロバイダーの上限 ${textureMax} を超えています`),
          value: length
        })
      )
    }
  }
  const lead = problems[0]
  if (lead !== undefined) {
    return { row: { ...lead, detail: joinTexts(problems.map((p) => p.detail).filter((d): d is LocalizedText => d !== null)) }, failing }
  }
  return { row: ruleCheck('PF-TXT-01', judged ? 'pass' : 'skipped'), failing }
}

/** PF-TXT-02: one object, no scene. `judged` = an LLM read the prompt. */
function promptContentRow(
  input: TextInput | null,
  director: PreflightInput['director'],
  judged: boolean,
  emojiFix: PreflightCheck['autoFix']
): PreflightCheck {
  if (input === null) return ruleCheck('PF-TXT-02', 'skipped')
  const scene = director?.warnings.find((w) => w.code === 'multiple_objects')
  if (scene !== undefined) return ruleCheck('PF-TXT-02', 'fail', { detail: scene.message, autoFix: emojiFix })
  if (!judged && emojiFix === null) {
    return ruleCheck('PF-TXT-02', 'skipped', {
      detail:
        director === null
          ? text('此提示词未经 AI 检查，此项未评估', 'This prompt has had no AI check, so this was not evaluated', 'このプロンプトは AI のチェックを受けていないため、この項目は未評価です')
          : text('提示词来自离线模板，未经 AI 检查，此项未评估', 'The prompt came from the offline templates without an AI check, so this was not evaluated', 'プロンプトはオフラインのテンプレート由来で AI のチェックを受けていないため、この項目は未評価です')
    })
  }
  return ruleCheck('PF-TXT-02', 'pass', { autoFix: emojiFix })
}

function styleRowOf(deps: Pick<RunDeps, 'presets'>, style: StyleId): StyleProfile | null {
  return deps.presets.tables().styles.find((s) => s.id === style) ?? null
}

function fragmentTerms(fragment: string): string[] {
  return fragment
    .toLowerCase()
    .split(/[,，、;；]/)
    .map((term) => term.trim())
    .filter((term) => term.length > 0)
}

/** PF-TXT-03: the prompt has the style's leading term or one of its usual spellings. */
function promptStyleRow(input: TextInput | null, style: StyleProfile | null): PreflightCheck {
  if (input === null || style === null) return ruleCheck('PF-TXT-03', 'skipped')
  const prompt = input.prompt.toLowerCase()
  const leading = [fragmentTerms(style.promptEn)[0], fragmentTerms(style.promptZh)[0]].filter((term): term is string => term !== undefined)
  const markers = [...leading, ...STYLE_SPELLINGS[style.id]]
  if (markers.some((marker) => prompt.includes(marker))) return ruleCheck('PF-TXT-03', 'pass')
  return ruleCheck('PF-TXT-03', 'fail', {
    detail: text('提示词中缺少所选美术风格的描述，可使用「AI 优化」补充', 'The prompt does not mention the selected art style; “AI improve” can add it', 'プロンプトに選んだアートスタイルの記述がありません。「AI で最適化」で補えます')
  })
}

const STYLE_SPELLINGS: Record<StyleId, readonly string[]> = {
  realistic: ['realistic', 'photoreal', 'pbr', 'physically based', '写实'],
  stylized: ['stylized', 'stylised', 'hand-painted', 'hand painted', '风格化', '手绘'],
  lowpoly_flat: ['low poly', 'low-poly', 'lowpoly', 'flat shaded', 'faceted', '低多边形', '低模'],
  anime_toon: ['anime', 'cel shaded', 'cel-shaded', 'toon', '二次元', '卡通', '赛璐璐'],
  voxel: ['voxel', 'blocky', '体素']
}

// account and cost rows

interface AccountInput {
  catalog: Model3dProviderCatalog
  status: ProviderConfigStatus | null
  needsKey: boolean
  validated: readonly CloudRequest[]
  first: CloudRequest | undefined
  balance: Balance | null
  balanceError: AppError | null
  cost: CostEstimate | null
}

/** PF-ACC-01: credentials reach every op and model, balance covers the estimate. */
function accountRow(a: AccountInput): { row: PreflightCheck; authFailure: boolean } {
  const { catalog, status } = a
  const authFail = (detail: LocalizedText): { row: PreflightCheck; authFailure: boolean } => ({
    row: ruleCheck('PF-ACC-01', 'fail', { detail, autoFix: TO_KEYS }),
    authFailure: true
  })

  if (status !== null) {
    if (!status.configured) {
      return authFail(text(`尚未配置 ${catalog.label.zh} 的 API 密钥`, `No API key is configured for ${catalog.label.en}`, `${catalog.label.ja} の API キーが設定されていません`))
    }
    if (status.ops !== null) {
      const usable = status.ops
      const unreachable = [...new Set(a.validated.map((r) => r.op).filter((op) => catalog.ops.includes(op) && !usable.includes(op)))]
      if (unreachable.length > 0) {
        return authFail(
          text(
            `当前密钥无法使用：${unreachable.map((op) => OP_LABELS[op].zh).join('、')}（需要补充该服务商的其他密钥）`,
            `The stored key cannot be used for: ${unreachable.map((op) => OP_LABELS[op].en).join(', ')} (another key of this provider is needed)`,
            `現在の API キーでは使えません：${unreachable.map((op) => OP_LABELS[op].ja).join('、')}（このプロバイダーの別のキーが必要です）`
          )
        )
      }
    }
    const first = a.first
    if (status.models !== null && first !== undefined && isGenerateRequest(first)) {
      if (!status.models.includes(first.params.model)) {
        return authFail(
          text(`当前密钥无法使用模型「${first.params.model}」`, `The stored key cannot use model "${first.params.model}"`, `現在の API キーではモデル「${first.params.model}」を使えません`)
        )
      }
    }
  }
  // a balance answer outweighs an older key test
  if (a.balanceError?.kind === 'auth' || (a.balance === null && status?.keyRejected === true)) {
    return authFail(text(`${catalog.label.zh} 拒绝了当前 API 密钥，请检查密钥`, `${catalog.label.en} rejected the API key; check it`, `${catalog.label.ja} が現在の API キーを拒否しました。キーを確認してください`))
  }

  const { balance, cost } = a
  if (balance !== null) {
    if (cost === null || balance.unit !== cost.unit) return { row: ruleCheck('PF-ACC-01', 'pass', { value: balance.available }), authFailure: false }
    if (balance.available < cost.max) {
      const unit = unitText(cost.unit, catalog)
      return {
        row: ruleCheck('PF-ACC-01', 'fail', {
          detail: text(
            `余额为 ${amountText(balance.available)} ${unit.zh}，低于本次预计最高消耗 ${amountText(cost.max)} ${unit.zh}`,
            `The balance is ${amountText(balance.available)} ${unit.en}, not enough for this request, which may cost up to ${amountText(cost.max)} ${unit.en}`,
            `残高は ${amountText(balance.available)} ${unit.ja}で、今回の最大見込み ${amountText(cost.max)} ${unit.ja}に足りません`
          ),
          value: balance.available,
          autoFix: { kind: 'navigate', label: text('充值', 'Top up', 'チャージ'), target: 'top_up', url: catalog.homepage }
        }),
        authFailure: false
      }
    }
    return { row: ruleCheck('PF-ACC-01', 'pass', { value: balance.available }), authFailure: false }
  }

  // no balance to compare, a free provider without a key passes
  if (!a.needsKey && (cost === null || cost.max === 0)) return { row: ruleCheck('PF-ACC-01', 'pass'), authFailure: false }
  const why =
    a.balanceError !== null
      ? text(`余额查询失败（${a.balanceError.messageZh ?? a.balanceError.message}），无法预先核对余额是否充足`, `The balance request failed (${a.balanceError.message}), so the balance could not be checked in advance`, `残高を取得できなかったため（${a.balanceError.messageJa ?? a.balanceError.message}）、残高が足りるかを事前に確認できません`)
      : text('该服务商不提供余额查询，无法预先核对余额是否充足', 'This provider has no balance lookup, so the balance could not be checked in advance', 'このプロバイダーは残高照会に対応していないため、事前に残高が足りるか確認できません')
  return { row: ruleCheck('PF-ACC-01', 'skipped', { severity: 'info', detail: why }), authFailure: false }
}

/** PF-ACC-02: scheduler pool and its concurrency limit. */
function concurrencyRow(adapter: Model3dProvider, catalog: Model3dProviderCatalog, first: CloudRequest | undefined, settings: AppSettings): PreflightCheck {
  if (first === undefined) return ruleCheck('PF-ACC-02', 'skipped')
  const poolId = adapter.poolOf(first)
  const pool = catalog.pools.find((p) => p.id === poolId)
  if (pool === undefined) return ruleCheck('PF-ACC-02', 'skipped')
  const limit = settings.model3d.providers[catalog.id]?.poolLimits[poolId] ?? pool.defaultLimit
  return ruleCheck('PF-ACC-02', 'pass', {
    detail: text(`「${pool.label.zh}」最多同时运行 ${limit} 个任务，超出部分将排队`, `"${pool.label.en}" runs ${limit} tasks at once; more are queued`, `「${pool.label.ja}」は最大 ${limit} 件のタスクを同時に実行し、それを超えた分は待機します`),
    value: limit
  })
}

/** PF-ACC-03: cost confirmed, or below the threshold. */
function costRow(
  cost: CostEstimate | null,
  failed: boolean,
  request: GenerateJobRequest | ModelOpJobRequest,
  settings: AppSettings,
  catalog: Model3dProviderCatalog
): PreflightCheck {
  if (failed) {
    // no estimate: any explicit confirmation passes
    if ((request.acks?.costAmount ?? null) !== null) {
      return ruleCheck('PF-ACC-03', 'pass', { detail: text('本次消耗无法预估，已确认提交', 'The cost could not be estimated; you confirmed submitting anyway', '消費量を見積もれませんでしたが、確認済みのため送信します') })
    }
    return ruleCheck('PF-ACC-03', 'fail', {
      detail: text('本次消耗无法预估，确认后才能提交', 'The cost could not be estimated; confirm before submitting', '消費量を見積もれません。確認すると送信できます'),
      autoFix: { kind: 'acknowledge', label: text('消耗未知，仍然提交', 'Submit anyway (cost unknown)', '消費量不明のまま送信') }
    })
  }
  if (cost === null) {
    return ruleCheck('PF-ACC-03', 'skipped', { detail: text('该服务商未公开价格，无法预估本次消耗', 'This provider publishes no prices, so the cost could not be estimated', 'このプロバイダーは価格を公開していないため、消費量を見積もれません') })
  }
  const threshold = settings.defaults.confirmCostAboveCredits
  const amount = cost.amount
  if (amount <= 0) return ruleCheck('PF-ACC-03', 'pass', { value: amount })
  // the threshold is in credits, prices in money always need a confirmation
  if (cost.unit === 'credits' && amount <= threshold) return ruleCheck('PF-ACC-03', 'pass', { value: amount })
  const confirmed = request.acks?.costAmount ?? null
  if (confirmed !== null && confirmed + 1e-9 >= amount) return ruleCheck('PF-ACC-03', 'pass', { value: amount })
  const unit = unitText(cost.unit, catalog)
  return ruleCheck('PF-ACC-03', 'fail', {
    detail:
      confirmed !== null
        ? text(
            `预计消耗已变为约 ${amountText(amount)} ${unit.zh}（此前确认为 ${amountText(confirmed)} ${unit.zh}），请重新确认`,
            `The estimate is now about ${amountText(amount)} ${unit.en} (you confirmed ${amountText(confirmed)} ${unit.en}); confirm again`,
            `見込みの消費量が約 ${amountText(amount)} ${unit.ja}に変わりました（以前確認したのは ${amountText(confirmed)} ${unit.ja}）。もう一度確認してください`
          )
        : text(`本次预计消耗 ${amountText(amount)} ${unit.zh}，确认后才能提交`, `This request will cost about ${amountText(amount)} ${unit.en}; confirm before submitting`, `今回の消費は約 ${amountText(amount)} ${unit.ja}の見込みです。確認すると送信できます`),
    value: amount,
    autoFix: { kind: 'acknowledge', label: text(`确认消耗约 ${amountText(amount)} ${unit.zh}`, `Confirm about ${amountText(amount)} ${unit.en}`, `約 ${amountText(amount)} ${unit.ja}の消費を確認`) }
  })
}

/** PF-ACC-04: content rights, remembered once unless the director flagged an IP risk. */
function rightsRow(
  request: GenerateJobRequest | ModelOpJobRequest,
  director: PreflightInput['director'],
  settings: AppSettings,
  needsKey: boolean
): PreflightCheck {
  if (!needsKey) return ruleCheck('PF-ACC-04', 'skipped')
  const ipRisk = director?.warnings.find((w) => w.code === 'ip_risk')
  const perJob = request.acks?.contentRights === true
  const remembered = settings.defaults.contentRightsAcknowledged && ipRisk === undefined
  if (perJob || remembered) return ruleCheck('PF-ACC-04', 'pass')
  return ruleCheck('PF-ACC-04', 'fail', {
    detail:
      ipRisk !== undefined
        ? ipRisk.message
        : text('内容中如有真人肖像、他人 IP 或品牌标识，请确认已获授权', 'If the content shows real people, third-party IP or brand marks, confirm that you have permission', '実在の人物の肖像、他者の IP、ブランドマークを含む場合は、許諾を得ていることを確認してください'),
    autoFix: {
      kind: 'acknowledge',
      label: text('我确认拥有相关内容的使用权', 'I confirm I have the rights to this content', 'このコンテンツの使用権を持っていることを確認します')
    }
  })
}

function unitText(unit: CostUnit, catalog: Model3dProviderCatalog): LocalizedText {
  if (unit === catalog.pricing.unit) return catalog.pricing.unitLabel
  return unit === 'credits' ? text('积分', 'credits', 'クレジット') : unit === 'CNY' ? text('元', 'CNY', '元') : text('美元', 'USD', 'ドル')
}

function deliverable(format: string): format is SidecarModelFormat {
  return format === 'glb' || format === 'fbx' || format === 'obj'
}

interface Converter {
  catalog: Model3dProviderCatalog
  status: ProviderConfigStatus | null
}

/** Same rule as `routeWith` in core/unity/cloudFbx.ts for an uploaded file. */
function convertsUploadToFbx(converter: Converter, kind: AssetKind, primary: SidecarModelFormat): boolean {
  const { catalog, status } = converter
  const convert = catalog.opCaps.convert
  if (convert === undefined || !catalog.ops.includes('convert')) return false
  if (!(kind === 'static' ? convert.formats : convert.riggedFormats).includes('fbx')) return false
  const accepted = convert.source.formats.length === 0 || (convert.source.formats as readonly string[]).includes(primary)
  const reachable = status === null || (status.configured && (status.ops === null || status.ops.includes('convert')))
  return convert.source.upload && accepted && reachable
}

/** Forecasts the input of `chooseModelFormat` (core/unity/format.ts) for the finished chain. */
function deliveryForecast(
  request: GenerateJobRequest | ModelOpJobRequest,
  validated: readonly CloudRequest[],
  source: AssetVersion | null,
  catalog: Model3dProviderCatalog,
  status: ProviderConfigStatus | null,
  others: readonly Converter[] = []
): FormatFacts {
  const convert = catalog.opCaps.convert
  // Tripo delivers quads as FBX only
  const quadFormats = (convert?.quadFormats ?? []).filter(deliverable)
  const quadFormat: SidecarModelFormat = quadFormats.length > 0 && !quadFormats.includes('glb') ? (quadFormats[0] ?? 'glb') : 'glb'

  let kind: AssetKind = source?.kind ?? 'static'
  let primary: SidecarModelFormat = source?.modelFormat ?? 'glb'
  let extra: SidecarModelFormat[] = source !== null ? source.files.filter((f) => f.role === 'model_export').map((f) => f.format).filter(deliverable) : []
  let lastModelOp: CloudOp | null = null
  for (const step of validated) {
    switch (step.op) {
      case 'text_to_3d':
      case 'image_to_3d':
      case 'multiview_to_3d':
        kind = 'static'
        primary = step.params.topology === 'quad' ? quadFormat : 'glb'
        extra = []
        lastModelOp = step.op
        break
      case 'remesh':
        primary = step.topology === 'quad' ? quadFormat : 'glb'
        extra = []
        lastModelOp = step.op
        break
      case 'texture':
      case 'segment':
        extra = []
        lastModelOp = step.op
        break
      case 'rig':
        kind = kind === 'animated' ? 'animated' : 'rigged'
        primary = step.outFormat
        extra = []
        lastModelOp = step.op
        break
      case 'animate':
        kind = 'animated'
        if (step.withGeometry) primary = step.outFormat
        extra = []
        lastModelOp = step.op
        break
      case 'convert':
        if (deliverable(step.format) && step.format !== primary) extra = [...extra, step.format]
        break
    }
  }
  // local post-processing makes a new version of a GLB primary only
  const processedLocally = request.postprocess !== null && primary === 'glb'
  if (processedLocally) extra = []

  const available: SidecarModelFormat[] = [...new Set([primary, ...extra])]
  if (kind === 'static' && available.includes('glb') && !available.includes('obj')) available.push('obj')

  // the provider that made it first, then the others (upload only)
  let converter: Model3dProviderId | null = null
  if (!available.includes('fbx')) {
    let own = convertsUploadToFbx({ catalog, status }, kind, primary)
    if (!own && convert !== undefined && catalog.ops.includes('convert')) {
      const formats = kind === 'static' ? convert.formats : convert.riggedFormats
      // a version made locally has no task to chain from
      const chained = convert.source.task && !processedLocally && lastModelOp !== null && convert.source.taskOps.includes(lastModelOp)
      const reachable = status === null || (status.configured && (status.ops === null || status.ops.includes('convert')))
      own = formats.includes('fbx') && chained && reachable
    }
    converter = own ? request.provider : (others.find((other) => convertsUploadToFbx(other, kind, primary))?.catalog.id ?? null)
  }
  return { kind, available, canCloudConvertToFbx: converter !== null, cloudConvertCredits: null, cloudConvertProvider: converter, materialSourceGlb: null }
}

const FORMAT_CHOICE_LABELS: Record<FormatChoice, LocalizedText> = {
  'install-gltfast': { zh: '安装 glTFast', en: 'install glTFast', ja: 'glTFast をインストール' },
  'cloud-fbx': { zh: '云端转为 FBX', en: 'convert to FBX in the cloud', ja: 'クラウドで FBX に変換' },
  'local-obj': { zh: '本地导出 OBJ', en: 'export an OBJ locally', ja: 'ローカルで OBJ をエクスポート' },
  'glb-generic': { zh: '按 GLB 发送（Generic 骨架）', en: 'send the GLB (Generic rig)', ja: 'GLB のまま送信（Generic スケルトン）' }
}

/** PF-ACC-05: usable Unity project that can import the expected format. A missing plugin or closed editor informs. */
async function engineRow(
  request: GenerateJobRequest | ModelOpJobRequest,
  forecast: FormatFacts,
  deps: Pick<RunDeps, 'unity' | 'log'>
): Promise<PreflightCheck> {
  if (request.deliver === null) return ruleCheck('PF-ACC-05', 'skipped')
  let project = null
  try {
    project = await deps.unity.inspectProject(request.deliver.projectPath)
  } catch (thrown) {
    deps.log.warn('preflight: project inspection failed', { kind: toAppError(thrown).kind })
  }
  if (project === null) {
    return ruleCheck('PF-ACC-05', 'fail', {
      detail: text('所选文件夹不是可用的 Unity 项目，生成后无法发送', 'The selected folder is not a usable Unity project, so the result cannot be sent', '選んだフォルダーは使える Unity プロジェクトではないため、生成後に送信できません'),
      autoFix: TO_ENGINE
    })
  }
  if (!project.supported) {
    const problem = project.problems[0] ?? text('此项目的 Unity 编辑器版本不受支持', "This project's Unity editor version is not supported", 'このプロジェクトの Unity エディターのバージョンはサポートされていません')
    return ruleCheck('PF-ACC-05', 'fail', { detail: problem, autoFix: TO_ENGINE })
  }
  const preference: DeliveryFormat = request.deliver.options.format !== 'auto' ? request.deliver.options.format : project.prefs.format
  const decision = chooseModelFormat(forecast, project, preference)
  if (decision.action === 'ask') {
    const options = decision.options.map((choice) => FORMAT_CHOICE_LABELS[choice])
    return ruleCheck('PF-ACC-05', 'fail', {
      detail: text(
        `${decision.reason.zh}：生成完成后，任务将在「发送到 Unity」步骤暂停，等待选择发送方式（${options.map((o) => o.zh).join(' / ')}）`,
        `${decision.reason.en}: after generating, the task pauses at “Send to Unity” and asks how to send (${options.map((o) => o.en).join(' / ')})`,
        `${decision.reason.ja}：生成が完了すると、タスクは「Unity に送信」で一時停止し、送信方法の選択を待ちます（${options.map((o) => o.ja).join(' / ')}）`
      ),
      autoFix: TO_ENGINE
    })
  }
  if (!project.plugin.installed) {
    return ruleCheck('PF-ACC-05', 'fail', {
      severity: 'info',
      detail: text('此项目未安装模匠插件，仅写入文件，不创建预制体、LOD 和碰撞体', 'The Modelwright plugin is not installed in this project: only files are written, without a prefab, LODs or collider', 'このプロジェクトには Modelwright プラグインがインストールされていないため、ファイルの書き込みのみ行い、プレハブ、LOD、コライダーは作成されません'),
      autoFix: TO_ENGINE
    })
  }
  if (project.connectedEditorId === null) {
    return ruleCheck('PF-ACC-05', 'fail', {
      severity: 'info',
      detail: text('Unity 编辑器未连接，文件将在下次打开或刷新此项目时导入', 'The Unity editor is not connected: the files are imported the next time the project opens or refreshes', 'Unity エディターが接続されていません。ファイルは次にプロジェクトを開くか更新したときにインポートされます')
    })
  }
  if (project.renderPipeline === 'custom') {
    return ruleCheck('PF-ACC-05', 'fail', {
      severity: 'info',
      detail: text('此项目使用自定义渲染管线，材质可能需要手动调整', 'This project uses a custom render pipeline; materials may need manual adjustment', 'このプロジェクトはカスタムレンダーパイプラインを使っているため、マテリアルの手動調整が必要になる場合があります')
    })
  }
  return ruleCheck('PF-ACC-05', 'pass')
}

/** Failing block rows and the rights statement. Other warnings are confirmed in the UI. */
function submitBlockers(report: PreflightReport): PreflightCheck[] {
  return report.checks.filter((c) => c.status === 'fail' && (c.severity === 'block' || c.id === 'PF-ACC-04'))
}

export function submitFailure(evaluation: Evaluation): AppFailure | null {
  const failing = submitBlockers(evaluation.report)
  if (failing.length === 0) return null
  const lines = failing.map((c) => c.detail ?? c.label)
  const summary = joinTexts(lines)
  return new AppFailure(
    appError(evaluation.authFailure ? 'auth' : 'validation', `Pre-flight failed: ${summary.en}`, {
      messageZh: `预检未通过：${summary.zh}`,
      messageJa: `事前チェックを通過していません：${summary.ja}`,
      details: { checks: failing.map((c) => c.id) }
    })
  )
}
