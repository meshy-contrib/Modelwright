// Extra parameters of a request: provider options without a form field.

import { text } from '@shared/common'
import type { JsonObject, LocalizedText } from '@shared/common'
import type { ExtraParamSpec, ExtraParams } from '@shared/domain/provider'
import type { IssueLog } from './issues'

/** `specs` are those of the action, `reserved` the wire keys that form fields set. */
export function checkExtraParams(service: LocalizedText, specs: readonly ExtraParamSpec[], reserved: readonly string[], extra: ExtraParams, path: string, log: IssueLog): void {
  for (const [key, value] of Object.entries(extra)) {
    const at = `${path}.${key}`
    if (reserved.includes(key)) {
      log.note('extra_duplicates_field', at, 'block', text(`「${key}」已由表单参数控制，不能放入附加参数。`, `"${key}" is set by a form field and cannot be an extra parameter.`, `「${key}」はフォームのパラメーターで制御されているため、追加パラメーターには指定できません。`))
      continue
    }
    const spec = specs.find((e) => e.key === key)
    if (spec === undefined) {
      const zh = `「${key}」不是${/^[a-z]/i.test(service.zh) ? ' ' : ''}${service.zh} 的已知附加参数，将原样发送，可能会被拒绝。`
      log.note('extra_unknown', at, 'warn', text(zh, `"${key}" is not a known ${service.en} extra; it is sent as is and may be rejected.`, `「${key}」は ${service.ja} の既知の追加パラメーターにありません。そのまま送信されますが、拒否される場合があります。`))
      continue
    }
    if (value === null) continue
    const { range } = spec
    const values = spec.values ?? []
    const valid =
      spec.type === 'enum'
        ? typeof value === 'string' && values.includes(value)
        : typeof value === spec.type && (range === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= range.min && value <= range.max))
    if (valid) continue
    const allowed = spec.type === 'enum' ? values.join(' / ') : range === undefined ? spec.type : `${range.min}–${range.max}`
    log.note('extra_invalid_value', at, 'block', text(`「${key}」的取值无效，应为：${allowed}。`, `Invalid value for "${key}"; expected ${allowed}.`, `「${key}」の値が無効です。指定できる値：${allowed}。`))
  }
}

/** Adds the extras to the request body; null means "not set". */
export function withExtras(body: JsonObject, extra: ExtraParams, accept: (key: string) => boolean = () => true): JsonObject {
  for (const [key, value] of Object.entries(extra)) if (value !== null && accept(key)) body[key] = value
  return body
}
