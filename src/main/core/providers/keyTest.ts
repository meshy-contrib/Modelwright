// Results and texts shared by the key tests.

import { detailsOf, errorText, toAppError } from '@shared/common'
import type { AppError, ErrorKind, LocalizedText } from '@shared/common'
import type { SecretSlot, SecretTestResult } from '@shared/domain/settings'

export const KEY_WORKS: LocalizedText = { zh: '密钥可用', en: 'The key works', ja: 'キーは使用できます' }

/** For endpoints marked `keyOptional` (local runtimes). */
export const KEYLESS_OK: LocalizedText = { zh: '接口连接正常，无需密钥', en: 'The endpoint works and needs no key', ja: 'エンドポイントに接続できました。API キーは不要です' }

/** `failure` null = the key works. */
export function keyTestResult(slot: SecretSlot, failure: SecretTestResult['failure'], message: LocalizedText, latencyMs: number | null): SecretTestResult {
  return { slot, ok: failure === null, failure, message, region: null, balance: null, latencyMs }
}

/** Result of a key test that the service answered with an HTTP error. */
export function refusedKeyTest(slot: SecretSlot, kind: ErrorKind, facts: { status: number; message: string | null }, latencyMs: number): SecretTestResult {
  const { status, message: said } = facts
  const zh = said === null ? '' : `：${said}`
  const rest = said === null ? '' : `: ${said}`
  if (kind === 'auth') {
    return keyTestResult(slot, 'auth', { zh: `密钥被拒绝（HTTP ${status}）${zh}`, en: `The key was rejected (HTTP ${status})${rest}`, ja: `キーが拒否されました（HTTP ${status}）${rest}` }, latencyMs)
  }
  if (kind === 'insufficient_credits') {
    return keyTestResult(slot, 'insufficient_credits', { zh: `密钥有效，但账户余额不足${zh}`, en: `The key is valid but the account has no balance${rest}`, ja: `キーは有効ですが、アカウントの残高が不足しています${rest}` }, latencyMs)
  }
  return keyTestResult(slot, 'other', { zh: `接口返回 HTTP ${status}${zh}`, en: `The endpoint answered HTTP ${status}${rest}`, ja: `エンドポイントが HTTP ${status} を返しました${rest}` }, latencyMs)
}

/** Result of a key test that threw. */
export function brokenKeyTest(slot: SecretSlot, thrown: unknown, service: LocalizedText, latencyMs: number | null = null): SecretTestResult {
  const error = toAppError(thrown)
  const failure = error.kind === 'network' || error.kind === 'timeout' ? 'network' : error.kind === 'auth' || error.kind === 'insufficient_credits' ? error.kind : 'other'
  return keyTestResult(slot, failure, unreachableMessage(error, service), latencyMs)
}

const startsLatin = (text: string): boolean => /^[\x21-\x7e]/.test(text)
const endsLatin = (text: string): boolean => /[\x21-\x7e]$/.test(text)
const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** Errors of the net layer name the host already and keep their text, like errors of other kinds. */
export function unreachableMessage(error: AppError, service: LocalizedText): LocalizedText {
  if ((error.kind !== 'network' && error.kind !== 'timeout') || typeof detailsOf(error)['host'] === 'string') return errorText(error)
  if (error.kind === 'timeout') {
    return {
      en: `${capitalised(service.en)} did not answer in time: check the network or the proxy settings`,
      ja: `${service.ja} から時間内に応答がありませんでした。ネットワークまたはプロキシの設定を確認してください`,
      zh: `${service.zh}${endsLatin(service.zh) ? ' ' : ''}响应超时，请检查网络或代理设置`
    }
  }
  return {
    en: `${capitalised(service.en)} could not be reached: check the network or the proxy settings`,
    ja: `${service.ja} に接続できません。ネットワークまたはプロキシの設定を確認してください`,
    zh: `无法连接${startsLatin(service.zh) ? ' ' : ''}${service.zh}，请检查网络或代理设置`
  }
}
