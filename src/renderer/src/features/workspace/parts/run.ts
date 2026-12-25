// 拆件建模, step two: draws one sheet and checks it. The attempt is stored in the plan before the billed request goes out,
// its request id leads back to the ledger row. A failed request keeps the previous result, an open one stays for 继续处理.
import { AppFailure, appError } from '@shared/common'
import { partSheetCheckOptions } from '@shared/data/parts'
import type { ImageId } from '@shared/common'
import type { ConceptEditRequest, ConceptImageResult, ImageTaskRecord, InputImage } from '@shared/domain/image'
import { knownTaskId } from '@shared/domain/image'
import type { PartEntry, PartSheet, PartsPlan, SheetKind } from '@shared/domain/parts'
import type { Model3dProviderId } from '@shared/domain/provider'
import { splitSheetForParts } from '@/features/imageprep/pipeline'
import { invoke } from '@/ipc/client'
import { isErrorKind } from '@/lib/errors'
import { characterDeleted, updatePlan } from './planWrites'
import { adviceOf, advanceSheet, partSheetRequest, sheetRequestId, trialOf } from './sheets'
import type { ConceptModel, PartSheetRequestOutcome, PartSheetRequestProblem } from './sheets'

/** `running` = an attempt is open, `changed` = plan, note or service differ from the confirmed request. */
export type SheetDrawProblem = PartSheetRequestProblem | 'running' | 'part_off' | 'changed'

export const PROBLEM_TEXT: Record<SheetDrawProblem, { zh: string; en: string; ja: string }> = {
  no_provider: { zh: '尚未配置概念图服务。请在「设置 → 概念图与提示词 → 概念图服务」中选择服务并填写密钥。', en: 'No concept image service is configured. Choose one and enter its key in Settings → Images & prompts → Concept images.', ja: 'コンセプト画像サービスが設定されていません。「設定 → 画像とプロンプト → コンセプト画像サービス」で選択し、API キーを入力してください。' },
  no_ratio: { zh: '当前概念图模型不支持 4:1 的四视图，请更换为支持 4:1 的模型（例如 Tripo 图像的 Banana 2）。', en: 'The current concept image model cannot draw 4:1 four-view sheets. Switch to one that can, for example Banana 2 from Tripo images.', ja: '現在のコンセプト画像モデルは 4:1 の四面図を描けません。4:1 に対応したモデル（例：Tripo 画像の Banana 2）に切り替えてください。' },
  no_refs_allowed: { zh: '当前概念图模型不支持参考图，请更换为支持参考图的模型。', en: 'The current concept image model takes no reference image. Switch to one that does.', ja: '現在のコンセプト画像モデルは参考画像に対応していません。対応したモデルに切り替えてください。' },
  no_reference: { zh: '未找到生成此模型所用的图片。请先用图片或设定图生成一个版本。', en: 'The picture this model was made from was not found. Generate a version from a picture or a turnaround sheet first.', ja: 'このモデルの生成に使った画像が見つかりません。先に画像か設定画からバージョンを生成してください。' },
  prompt_too_long: { zh: '部件图的指令超出此模型的长度上限，请缩短备注。', en: 'The instruction for this sheet is too long for the model. Shorten the note.', ja: 'パーツ画像の指示がこのモデルの長さの上限を超えています。メモを短くしてください。' },
  running: { zh: '此图上一次绘制尚未结束。请等待完成，或点击「继续处理」。', en: 'This sheet is still being drawn. Wait for it, or press “Continue”.', ja: 'この画像の前回の描画がまだ終わっていません。完了を待つか、「続きを処理」を押してください。' },
  part_off: { zh: '此部件已在部件清单中关闭，未发送请求。', en: 'This part is turned off in the parts list. Nothing was sent.', ja: 'このパーツはパーツ一覧でオフになっています。リクエストは送信していません。' },
  changed: { zh: '方案、备注或概念图服务已更改，未发送请求。请重新点击并确认。', en: 'The plan, the note or the concept image service has changed. Nothing was sent. Click again to confirm.', ja: 'プラン、メモ、またはコンセプト画像サービスが変更されたため、リクエストは送信していません。もう一度押して確認してください。' }
}

/** `partId` comes from the same plan. */
function partIn(plan: PartsPlan, partId: string): PartEntry {
  return plan.parts.find((entry) => entry.spec.id === partId)!
}

function sheetIn(plan: PartsPlan, partId: string, kind: SheetKind): PartSheet {
  return partIn(plan, partId).sheets[kind]
}

function refusal(problem: SheetDrawProblem): AppFailure {
  const text = PROBLEM_TEXT[problem]
  return new AppFailure(appError('validation', text.en, { messageZh: text.zh, messageJa: text.ja, details: { problem } }))
}

export interface PrepareSheetInput {
  plan: PartsPlan
  partId: string
  kind: SheetKind
  locale: 'zh' | 'en'
  model: ConceptModel | null
  /** What the user typed, null = the note from the checks. */
  note: string | null
}

export interface PreparedSheet {
  partId: string
  kind: SheetKind
  attempt: number
  request: ConceptEditRequest
  /** The note in the prompt: the user's, or what fits of the one from the checks. */
  note: string | null
}

export function prepareSheet(input: PrepareSheetInput): { ok: true; prepared: PreparedSheet } | { ok: false; problem: SheetDrawProblem } {
  const { plan } = input
  const part = partIn(plan, input.partId)
  if (!part.enabled) return { ok: false, problem: 'part_off' }
  const sheet = part.sheets[input.kind]
  if (trialOf(sheet) !== null) return { ok: false, problem: 'running' }
  const attempt = sheet.attempt + 1
  const build = (note: string | null): PartSheetRequestOutcome => partSheetRequest({ plan, part, kind: input.kind, attempt, locale: input.locale, model: input.model, note })
  let note = input.note ?? sheet.note
  let built = build(note)
  if (input.note === null) {
    // the note comes from the checks: as many of its sentences as the prompt limit allows
    const failed = sheet.checks.filter((check) => check.level === 'fail')
    for (let count = Math.max(failed.length - 1, 0); count >= 0 && !built.ok && built.problem === 'prompt_too_long'; count--) {
      note = adviceOf(failed.slice(0, count), input.locale)
      built = build(note)
    }
  }
  if (!built.ok) return { ok: false, problem: built.problem }
  return { ok: true, prepared: { partId: input.partId, kind: input.kind, attempt, request: built.request, note } }
}

export interface DrawSheetInput extends Pick<PrepareSheetInput, 'plan' | 'locale' | 'model' | 'note'> {
  provider: Model3dProviderId
  /** The confirmed request, sent as is. */
  prepared: PreparedSheet
}

function stillOpen(record: ImageTaskRecord | null): boolean {
  return record !== null && record.open
}

/** Throws when the request was not sent or failed. null = the character was deleted, or the plan discarded or replaced. */
export async function drawSheet(input: DrawSheetInput): Promise<PartsPlan | null> {
  const { plan, locale } = input
  const { partId, kind, attempt, request } = input.prepared
  if (await characterDeleted(plan.assetId)) return null

  let mine = false
  let stale = false
  const registered = await updatePlan(plan.assetId, plan.id, (latest) => {
    const sheet = sheetIn(latest, partId, kind)
    if (trialOf(sheet) !== null || sheet.attempt !== attempt - 1) return latest
    const fresh = prepareSheet({ plan: latest, partId, kind, locale, model: input.model, note: input.note })
    if (!fresh.ok || JSON.stringify(fresh.prepared.request) !== JSON.stringify(request)) {
      stale = true
      return latest
    }
    const next = advanceSheet(latest, partId, kind, { type: 'drawing', attempt }, locale)
    mine = next !== latest
    return next
  })
  if (registered === null) return null
  if (stale) throw refusal('changed')
  if (!mine) {
    throw new AppFailure(appError('validation', 'This sheet has changed. Nothing was sent. Click again.', { messageZh: '此图的状态已变化，未发送请求。请重新点击。', messageJa: 'この画像の状態が変わったため、リクエストは送信していません。もう一度押してください。' }))
  }

  let picture: InputImage | undefined
  try {
    const result = await invoke('images:generate', request)
    picture = result.images[0]
    if (picture === undefined) throw new AppFailure(appError('provider', 'The concept image service returned no picture.', { messageZh: '概念图服务未返回图片。', messageJa: 'コンセプト画像サービスから画像が返されませんでした。' }))
  } catch (thrown) {
    // failed in the ledger, or no row there: drop the attempt
    const found = await invoke('images:task', { requestId: request.requestId }).catch(() => null)
    if (found !== null && !found.active && !stillOpen(found.record)) {
      await updatePlan(plan.assetId, plan.id, (latest) => advanceSheet(latest, partId, kind, { type: 'failed', attempt }, locale)).catch(() => undefined)
    }
    throw thrown
  }
  const drawn = await updatePlan(plan.assetId, plan.id, (latest) => advanceSheet(latest, partId, kind, { type: 'drawn', attempt, imageId: picture.id }, locale))
  if (drawn === null) return null
  if (trialOf(sheetIn(drawn, partId, kind))?.attempt !== attempt) return drawn

  return checkTrial({ plan: drawn, partId, kind, locale, provider: input.provider })
}

export interface CheckTrialInput {
  plan: PartsPlan
  partId: string
  kind: SheetKind
  locale: 'zh' | 'en'
  provider: Model3dProviderId
  /** Aborts the local split and checks. */
  signal?: AbortSignal
}

async function checkTrial(input: CheckTrialInput): Promise<PartsPlan | null> {
  const { plan, partId, kind, locale } = input
  const part = partIn(plan, partId)
  const trial = trialOf(part.sheets[kind])
  if (trial === null || trial.imageId === null) throw new AppFailure(appError('validation', 'This sheet has no picture waiting to be checked.', { messageZh: '此图没有待检查的图片。', messageJa: 'チェック待ちの画像がありません。' }))
  const { images } = await invoke('images:get', { ids: [trial.imageId] })
  const image = images[0]
  if (image === undefined) throw new AppFailure(appError('not_found', 'The picture of this sheet is no longer in the library.', { messageZh: '此图的图片已不在资产库中。', messageJa: 'この画像はもうライブラリにありません。' }))
  const split = await splitSheetForParts(image, input.provider, partSheetCheckOptions(part.spec, kind), { signal: input.signal })
  return updatePlan(plan.assetId, plan.id, (latest) => advanceSheet(latest, partId, kind, { type: 'checked', attempt: trial.attempt, views: split.views, checks: split.checks }, locale))
}

export async function recheckSheet(input: CheckTrialInput): Promise<PartsPlan | null> {
  const { plan, partId, kind, locale } = input
  const part = partIn(plan, partId)
  const sheet = part.sheets[kind]
  const trial = trialOf(sheet)
  if (trial !== null && trial.imageId !== null) return checkTrial(input)
  if (trial !== null) throw refusal('running')
  if (sheet.imageId === null) throw new AppFailure(appError('validation', 'This sheet has not been drawn yet, so there is no picture to check.', { messageZh: '此图尚未绘制，没有可重新检查的图片。', messageJa: 'まだ描画されていないため、チェックし直す画像がありません。' }))
  const { images } = await invoke('images:get', { ids: [sheet.imageId] })
  const image = images[0]
  if (image === undefined) throw new AppFailure(appError('not_found', 'The picture of this sheet is no longer in the library.', { messageZh: '此图的图片已不在资产库中。', messageJa: 'この画像はもうライブラリにありません。' }))
  const split = await splitSheetForParts(image, input.provider, partSheetCheckOptions(part.spec, kind), { signal: input.signal })
  return updatePlan(plan.assetId, plan.id, (latest) => {
    if (sheetIn(latest, partId, kind).imageId !== sheet.imageId) return latest
    return advanceSheet(latest, partId, kind, { type: 'rechecked', views: split.views, checks: split.checks }, locale)
  })
}

// 继续处理: an attempt left open

/**
 * How `resumeSheet` settled an open attempt:
 * - `checked`: the picture was already stored
 * - `picked_up`: the picture came from the ledger or the provider
 * - `active`: main is still on it
 * - `failed`, `not_sent`: attempt closed
 * - `unknown`: sent, outcome not recoverable, attempt closed
 * - `retry_later`: attempt stays open, see `error`
 */
export type ResumeOutcome = 'checked' | 'picked_up' | 'active' | 'failed' | 'not_sent' | 'unknown' | 'retry_later' | 'nothing'

export const RESUME_CHANGED: ReadonlySet<ResumeOutcome> = new Set(['checked', 'picked_up', 'failed', 'not_sent', 'unknown'])

export function trialRequestId(plan: PartsPlan, partId: string, kind: SheetKind): string | null {
  const trial = trialOf(sheetIn(plan, partId, kind))
  return trial === null ? null : sheetRequestId(plan.id, partId, kind, trial.attempt)
}

/** Error kind `cancelled` (app stopped, 放弃). The provider's outcome is unknown, Tripo has no cancel endpoint. */
function givenUp(row: Pick<ImageTaskRecord, 'status' | 'error'>): boolean {
  return row.status === 'failed' && row.error?.kind === 'cancelled'
}

export async function resumeSheet(input: CheckTrialInput): Promise<{ outcome: ResumeOutcome; plan: PartsPlan | null; error?: unknown }> {
  const { plan, partId, kind, locale } = input
  const trial = trialOf(sheetIn(plan, partId, kind))
  if (trial === null) return { outcome: 'nothing', plan }
  if (trial.imageId !== null) return { outcome: 'checked', plan: await checkTrial(input) }

  const requestId = sheetRequestId(plan.id, partId, kind, trial.attempt)
  const close = (): Promise<PartsPlan | null> =>
    updatePlan(plan.assetId, plan.id, (latest) => advanceSheet(latest, partId, kind, { type: 'failed', attempt: trial.attempt }, locale))
  const take = async (imageId: ImageId): Promise<PartsPlan | null> => {
    const drawn = await updatePlan(plan.assetId, plan.id, (latest) => advanceSheet(latest, partId, kind, { type: 'drawn', attempt: trial.attempt, imageId }, locale))
    if (drawn === null || trialOf(sheetIn(drawn, partId, kind))?.imageId !== imageId) return drawn
    return checkTrial({ ...input, plan: drawn })
  }

  let found: { record: ImageTaskRecord | null; active: boolean }
  try {
    found = await invoke('images:task', { requestId })
  } catch (thrown) {
    return { outcome: 'retry_later', plan, error: thrown }
  }
  const { record, active } = found
  if (active) return { outcome: 'active', plan }
  if (record === null) return { outcome: 'not_sent', plan: await close() }
  const stored = record.imageIds[0]
  if (record.status === 'succeeded' && stored !== undefined) return { outcome: 'picked_up', plan: await take(stored) }
  if (givenUp(record)) return { outcome: 'unknown', plan: await close() }
  if (record.status === 'failed' || (record.status === 'succeeded' && stored === undefined)) return { outcome: 'failed', plan: await close() }
  if (knownTaskId(record) === null) return { outcome: 'unknown', plan: await close() }
  let resumed: ConceptImageResult
  try {
    resumed = await invoke('images:resume', { requestId })
  } catch (thrown) {
    // read the row again: a lost wait or a broken download leaves it open, `unsupported` ends as unknown
    const after = await invoke('images:task', { requestId }).catch(() => null)
    if (after === null) return { outcome: 'retry_later', plan, error: thrown }
    if (after.active) return { outcome: 'active', plan }
    const row = after.record
    const picture = row?.imageIds[0]
    if (row !== null && row.status === 'succeeded' && picture !== undefined) return { outcome: 'picked_up', plan: await take(picture) }
    if (row !== null && givenUp(row)) return { outcome: 'unknown', plan: await close() }
    if (row !== null && !row.open) return { outcome: 'failed', plan: await close() }
    if (isErrorKind(thrown, 'unsupported')) return { outcome: 'unknown', plan: await close() }
    return { outcome: 'retry_later', plan, error: thrown }
  }
  const picture = resumed.images[0]
  if (picture === undefined) return { outcome: 'unknown', plan: await close() }
  return { outcome: 'picked_up', plan: await take(picture.id) }
}

/** 停止等待: closes an open attempt and keeps the current result. The request may still be billed. */
export async function abandonTrial(input: { plan: PartsPlan; partId: string; kind: SheetKind; locale: 'zh' | 'en' }): Promise<PartsPlan | null> {
  const { plan } = input
  const trial = trialOf(sheetIn(plan, input.partId, input.kind))
  if (trial === null) return plan
  const requestId = sheetRequestId(plan.id, input.partId, input.kind, trial.attempt)
  const found = await invoke('images:task', { requestId }).catch(() => null)
  if (found?.active === true) throw refusal('running')
  return updatePlan(plan.assetId, plan.id, (latest) => advanceSheet(latest, input.partId, input.kind, { type: 'failed', attempt: trial.attempt }, input.locale))
}
