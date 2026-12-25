// One invoke channel: `ipcRenderer.invoke('m3d:invoke', channel, payload)` → `Result<res>`. Errors travel in the
// envelope because Electron's serialisation drops their fields.

import { appError, messageOf, toAppError, valueAt } from '@shared/common'
import type { AppError, LocalizedText, Logger, Result } from '@shared/common'
import { NAMING_PART_PATTERN } from '@shared/domain/settings'
import { IPC_INVOKE } from '@shared/ipc/contract'
import type { InvokeChannel, IpcRes } from '@shared/ipc/contract'
import { ipcSchemas } from '@shared/ipc/schemas'
import { scrubAppError, scrubSecretsDeep } from '../secrets/scrub'
import type { IpcHandler, Services } from '../services'

export interface SenderFrameLike {
  readonly url: string
  readonly parent: object | null
}

export interface InvokeEventLike {
  readonly sender: { readonly id: number }
  /** null when the frame navigated away or was destroyed after sending */
  readonly senderFrame: SenderFrameLike | null
}

export interface IpcMainLike {
  handle(channel: string, listener: (event: InvokeEventLike, ...args: unknown[]) => Promise<unknown>): void
  removeHandler(channel: string): void
}

export type IpcHandlerTable = { [C in InvokeChannel]: IpcHandler<C> }

export interface IpcRouterDeps {
  ipcMain: IpcMainLike
  services: Services
  handlers: Partial<IpcHandlerTable>
  isTrustedSender: (frame: SenderFrameLike | null) => boolean
  log: Logger
  /** Development: checks that results survive structured cloning, at the cost of one more copy. */
  checkResults?: boolean
}

function isInvokeChannel(value: unknown): value is InvokeChannel {
  return typeof value === 'string' && Object.hasOwn(ipcSchemas, value)
}

/** Compares URL prefixes: Node's parser reports the origin of a non-http scheme as "null". */
export function createSenderGuard(options: { appOrigin: string; devServerUrl: string | null }): (frame: SenderFrameLike | null) => boolean {
  const origins = [options.appOrigin]
  if (options.devServerUrl) origins.push(new URL(options.devServerUrl).origin)
  return (frame) => {
    if (!frame || frame.parent !== null) return false
    const url = frame.url
    return origins.some((origin) => url === origin || url.startsWith(`${origin}/`))
  }
}

/** Scrubs secrets, an error text of a proxy or provider may quote one. */
function fail(error: AppError): Result<never> {
  return { ok: false, error: scrubAppError(error) }
}

// Validation messages, built from the zod issue and the schema without quoting the payload.

export interface RequestIssue {
  /** `value`, `proxy.port`, `requests[1].op`, '' = the payload itself */
  path: string
  code: string
  message: string
  messageZh: string
  messageJa: string
}

export interface ZodIssueLike {
  readonly code?: string
  readonly path: ReadonlyArray<PropertyKey>
  readonly message: string
  readonly expected?: unknown
  readonly origin?: unknown
  readonly minimum?: unknown
  readonly maximum?: unknown
  readonly inclusive?: unknown
  readonly pattern?: unknown
  readonly values?: unknown
  readonly options?: unknown
}

const MAX_ISSUES = 20
const MAX_CHOICES = 8

/** Record keys come from the caller, so only short plain names are shown. */
const PLAIN_SEGMENT = /^[A-Za-z0-9_.:-]{1,31}$/

function pathText(path: ReadonlyArray<PropertyKey>): string {
  let out = ''
  for (const segment of path) {
    if (typeof segment === 'number') out += `[${segment}]`
    else {
      const name = typeof segment === 'string' && PLAIN_SEGMENT.test(segment) ? segment : '…'
      out += out === '' ? name : `.${name}`
    }
  }
  return out
}

const TYPE_TEXT: Record<string, LocalizedText> = {
  string: { zh: '应为文本', en: 'must be text', ja: 'テキストである必要があります' },
  number: { zh: '应为数字', en: 'must be a number', ja: '数値である必要があります' },
  int: { zh: '应为整数', en: 'must be a whole number', ja: '整数である必要があります' },
  boolean: { zh: '应为 true 或 false', en: 'must be true or false', ja: 'true または false である必要があります' },
  array: { zh: '应为列表', en: 'must be a list', ja: 'リストである必要があります' },
  object: { zh: '应为对象', en: 'must be an object', ja: 'オブジェクトである必要があります' },
  record: { zh: '应为对象', en: 'must be an object', ja: 'オブジェクトである必要があります' },
  null: { zh: '应为空值（null）', en: 'must be null', ja: '空値（null）である必要があります' },
  Uint8Array: { zh: '应为二进制数据', en: 'must be binary data', ja: 'バイナリデータである必要があります' }
}

const PATTERN_TEXT: ReadonlyMap<string, LocalizedText> = new Map([
  [String(/^https?:\/\//i), { zh: '必须以 http:// 或 https:// 开头', en: 'must start with http:// or https://', ja: 'http:// または https:// で始める必要があります' }],
  [String(/^https:\/\//i), { zh: '必须以 https:// 开头', en: 'must start with https://', ja: 'https:// で始める必要があります' }],
  [String(NAMING_PART_PATTERN), { zh: '只能包含英文字母、数字、下划线、点和连字符', en: 'may only contain ASCII letters, digits, "_", "." and "-"', ja: '使えるのは半角英字、数字、「_」、「.」、「-」のみです' }],
  // asset slug (`toSlug` in @shared/common)
  [String(/^[A-Za-z][A-Za-z0-9]{0,47}$/), { zh: '必须以英文字母开头，只能包含英文字母和数字，最多 48 个字符', en: 'must start with a letter and contain only ASCII letters and digits, at most 48 characters', ja: '英字で始め、半角英数字のみ、最大 48 文字にしてください' }]
])

const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function choiceText(values: unknown): LocalizedText | null {
  if (!Array.isArray(values) || values.length === 0) return null
  const names = values.filter((v): v is string | number | boolean => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean').map(String)
  if (names.length !== values.length) return null
  const only = names[0]
  if (names.length === 1 && only !== undefined) return { zh: `必须是 ${only}`, en: `must be ${only}`, ja: `${only} である必要があります` }
  const shown = names.slice(0, MAX_CHOICES)
  const more = names.length > shown.length
  return { zh: `不是可选的值（可选：${shown.join('、')}${more ? '…' : ''}）`, en: `must be one of: ${shown.join(', ')}${more ? ', …' : ''}`, ja: `選択できない値です（選択肢：${shown.join('、')}${more ? '…' : ''}）` }
}

function sizeText(issue: ZodIssueLike, big: boolean): LocalizedText {
  const bound = num(big ? issue.maximum : issue.minimum)
  const inclusive = issue.inclusive !== false
  if (bound === null) return big ? { zh: '超出了上限', en: 'is above the limit', ja: '上限を超えています' } : { zh: '低于下限', en: 'is below the limit', ja: '下限を下回っています' }
  switch (issue.origin) {
    case 'string':
      if (big) return { zh: `不能超过 ${bound} 个字符`, en: `must be at most ${bound} characters`, ja: `${bound} 文字以内にしてください` }
      return bound <= 1 ? { zh: '不能为空', en: 'must not be empty', ja: '空にできません' } : { zh: `至少需要 ${bound} 个字符`, en: `must be at least ${bound} characters`, ja: `${bound} 文字以上にしてください` }
    case 'array':
      if (big) return { zh: `不能超过 ${bound} 项`, en: `must have at most ${bound} item${bound === 1 ? '' : 's'}`, ja: `${bound} 件以内にしてください` }
      return { zh: `至少需要 ${bound} 项`, en: `must have at least ${bound} item${bound === 1 ? '' : 's'}`, ja: `${bound} 件以上にしてください` }
    default:
      if (big) return inclusive ? { zh: `不能大于 ${bound}`, en: `must be at most ${bound}`, ja: `${bound} 以下にしてください` } : { zh: `必须小于 ${bound}`, en: `must be less than ${bound}`, ja: `${bound} 未満にしてください` }
      return inclusive ? { zh: `不能小于 ${bound}`, en: `must be at least ${bound}`, ja: `${bound} 以上にしてください` } : { zh: `必须大于 ${bound}`, en: `must be greater than ${bound}`, ja: `${bound} より大きくしてください` }
  }
}

function reasonOf(issue: ZodIssueLike, payload: unknown): LocalizedText {
  const root = issue.path.length === 0
  switch (issue.code) {
    case 'invalid_type': {
      const expected = typeof issue.expected === 'string' ? issue.expected : ''
      if (expected === 'void' || expected === 'undefined' || expected === 'never') return { zh: '此请求不带参数', en: 'this request takes no payload', ja: 'このリクエストにはパラメーターがありません' }
      const type = (Object.hasOwn(TYPE_TEXT, expected) ? TYPE_TEXT[expected] : undefined) ?? { zh: '类型不正确', en: 'has the wrong type', ja: '型が正しくありません' }
      if (root) return { zh: `请求内容${type.zh}`, en: `the payload ${type.en}`, ja: `リクエストの内容は${type.ja}` }
      if (valueAt(payload, issue.path) === undefined) return { zh: '未提供', en: 'is required', ja: '指定されていません' }
      return type
    }
    case 'too_big':
      return sizeText(issue, true)
    case 'too_small':
      return sizeText(issue, false)
    case 'invalid_format': {
      const known = typeof issue.pattern === 'string' ? PATTERN_TEXT.get(issue.pattern) : undefined
      return known ?? { zh: '格式不正确', en: 'has an invalid format', ja: '形式が正しくありません' }
    }
    case 'invalid_value':
      return choiceText(issue.values) ?? { zh: '不是可选的值', en: 'is not one of the accepted values', ja: '選択できない値です' }
    case 'invalid_union':
      // zod lists the variants when the discriminator is unknown
      return choiceText(issue.options) ?? { zh: '不是可接受的取值', en: 'is not an accepted value', ja: '受け付けられない値です' }
    case 'invalid_key':
      return { zh: '含有无效的条目', en: 'has an invalid entry', ja: '無効な項目が含まれています' }
    default: {
      const id = /^expected a ([a-z]{2,8})_ id$/.exec(issue.message)
      if (id?.[1]) return { zh: `不是有效的编号（应以 ${id[1]}_ 开头）`, en: `is not a valid id (expected ${id[1]}_…)`, ja: `有効な ID ではありません（${id[1]}_ で始まる必要があります）` }
      return { zh: '取值无效', en: 'is not valid', ja: '値が無効です' }
    }
  }
}

function describeIssue(issue: ZodIssueLike, payload: unknown): RequestIssue {
  const reason = reasonOf(issue, payload)
  const code = typeof issue.code === 'string' ? issue.code : 'custom'
  if (issue.path.length === 0 && code !== 'invalid_type') return { path: '', code, message: `the payload ${reason.en}`, messageZh: `请求内容${reason.zh}`, messageJa: `リクエストの内容は${reason.ja}` }
  return { path: pathText(issue.path), code, message: reason.en, messageZh: reason.zh, messageJa: reason.ja }
}

function invalidRequest(channel: string, zodIssues: ReadonlyArray<ZodIssueLike>, payload: unknown): AppError {
  const issues = zodIssues.slice(0, MAX_ISSUES).map((issue) => describeIssue(issue, payload))
  const first = issues[0]!
  const more = zodIssues.length - 1
  const en = first.path === '' ? first.message : `${first.path} ${first.message}`
  const zh = first.path === '' ? first.messageZh : `参数 ${first.path} ${first.messageZh}`
  const ja = first.path === '' ? first.messageJa : `パラメーター ${first.path} は${first.messageJa}`
  return appError('validation', `Invalid request for ${channel}: ${en}${more > 0 ? ` (and ${more} more problem${more === 1 ? '' : 's'})` : ''}`, {
    messageZh: `${zh}${more > 0 ? `；另有 ${more} 处问题` : ''}`,
    messageJa: `${ja}${more > 0 ? `（ほか ${more} 件）` : ''}`,
    details: { channel, issues: issues.map((issue) => ({ ...issue })) }
  })
}

/** Always resolves with an envelope: a rejection reaches the renderer without kind and message fields. */
export async function dispatchIpc(deps: IpcRouterDeps, event: InvokeEventLike, channel: unknown, payload: unknown): Promise<Result<unknown>> {
  try {
    let frame: SenderFrameLike | null = null
    try {
      frame = event.senderFrame
    } catch {
      // reading the frame of a destroyed WebContents throws
    }
    if (!deps.isTrustedSender(frame)) {
      deps.log.warn('ipc call from an untrusted frame rejected', { channel: typeof channel === 'string' ? channel.slice(0, 64) : typeof channel })
      return fail(appError('validation', 'The request was rejected: it came from an untrusted source', { messageZh: '请求来源不受信任，已拒绝', messageJa: '信頼できない送信元からのリクエストのため、拒否しました' }))
    }
    if (!isInvokeChannel(channel)) {
      return fail(appError('validation', `Unknown request: ${typeof channel === 'string' ? channel.slice(0, 64) : typeof channel}`, { messageZh: '无法识别此请求', messageJa: 'このリクエストを認識できません' }))
    }
    return await run(deps, channel, payload, event.sender.id)
  } catch (thrown) {
    const error = toAppError(thrown)
    deps.log.error('ipc dispatch failed', { channel: String(channel).slice(0, 64), message: error.message })
    return fail(error)
  }
}

async function run<C extends InvokeChannel>(deps: IpcRouterDeps, channel: C, payload: unknown, senderId: number): Promise<Result<IpcRes<C>>> {
  const handler = deps.handlers[channel]
  if (!handler) return fail(appError('unsupported', `No handler is registered for ${channel}`))
  const parsed = ipcSchemas[channel].safeParse(payload)
  if (!parsed.success) {
    return fail(invalidRequest(channel, parsed.error.issues, payload))
  }
  let data: IpcRes<C>
  try {
    data = await handler(parsed.data, deps.services, { senderId })
  } catch (thrown) {
    const error = toAppError(thrown)
    if (error.kind === 'internal') {
      deps.log.error(`ipc ${channel} failed`, { message: error.message, stack: thrown instanceof Error ? thrown.stack : undefined })
    } else if (error.kind !== 'cancelled') {
      deps.log.warn(`ipc ${channel} failed`, { kind: error.kind, message: error.message, ...(error.provider === undefined ? {} : { provider: error.provider }) })
    }
    return fail(error)
  }
  if (deps.checkResults) {
    try {
      structuredClone(data)
    } catch (thrown) {
      deps.log.error(`ipc ${channel} returned a value that cannot be sent to the renderer`, { message: messageOf(thrown) })
      return fail(appError('internal', `The result of ${channel} cannot be sent to the window`))
    }
  }
  return { ok: true, data: scrubSecretsDeep(data) }
}

export function installIpcRouter(deps: IpcRouterDeps): () => void {
  deps.ipcMain.handle(IPC_INVOKE, (event, channel, payload) => dispatchIpc(deps, event, channel, payload))
  return () => deps.ipcMain.removeHandler(IPC_INVOKE)
}
