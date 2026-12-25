// Codes from the ErrorCode enum published by tripo-cli.

import { AppFailure, appError } from '@shared/common'
import type { AppError, ErrorKind, ProviderErrorInfo } from '@shared/common'

interface CodeInfo {
  kind: ErrorKind
  retryable: boolean
  zh: string
  en: string
  ja: string
}

const CODES: Record<number, CodeInfo> = {
  2: { kind: 'auth', retryable: false, zh: 'Tripo 认证失败：API 密钥缺失、无效，或与所选区域不匹配', en: 'Tripo authentication failed: the API key is missing, invalid or belongs to the other region', ja: 'Tripo の認証に失敗しました。API キーがないか無効、または選択したリージョンと一致していません' },
  1000: { kind: 'provider', retryable: true, zh: 'Tripo 服务端出现未知错误，请稍后重试', en: 'Tripo reported an unknown server error. Retry later', ja: 'Tripo のサーバーで不明なエラーが発生しました。しばらくしてからもう一度お試しください' },
  1001: { kind: 'provider', retryable: false, zh: 'Tripo 服务端出现严重错误，请将请求编号提供给 Tripo 客服', en: 'Tripo reported a fatal server error. Send the request ID to Tripo support', ja: 'Tripo のサーバーで重大なエラーが発生しました。リクエスト番号を Tripo のサポートに伝えてください' },
  1002: { kind: 'auth', retryable: false, zh: 'Tripo 认证失败：API 密钥无效，或与所选区域不匹配', en: 'Tripo authentication failed: invalid key or wrong region', ja: 'Tripo の認証に失敗しました。API キーが無効か、選択したリージョンと一致していません' },
  1003: { kind: 'invalid_input', retryable: false, zh: '请求格式不被 Tripo 接受', en: 'Tripo rejected the request format', ja: 'リクエストの形式が Tripo に受け付けられませんでした' },
  1004: { kind: 'invalid_input', retryable: false, zh: 'Tripo 判定参数无效', en: 'Tripo rejected one or more parameters', ja: 'Tripo がパラメーターを無効と判定しました' },
  1005: { kind: 'auth', retryable: false, zh: '当前密钥无权访问该资源', en: 'This key is not allowed to access the resource', ja: 'この API キーにはそのリソースへのアクセス権がありません' },
  1007: { kind: 'rate_limited', retryable: true, zh: '请求过于频繁，已被 Tripo 限速', en: 'Tripo rate limit exceeded', ja: 'リクエストが多すぎるため、Tripo に制限されました' },
  2000: { kind: 'concurrency_limited', retryable: true, zh: 'Tripo 并发任务数已达上限，稍后将自动重新排队', en: 'Tripo concurrency limit reached; the task will be queued again', ja: 'Tripo の同時実行タスク数が上限に達しました。しばらくして自動的に再度キューに入ります' },
  2001: { kind: 'not_found', retryable: false, zh: 'Tripo 找不到该任务，请使用创建该任务的密钥和区域', en: 'Tripo cannot find the task. Use the key and region that created it', ja: 'Tripo でこのタスクが見つかりません。作成時と同じ API キーとリージョンを使ってください' },
  2002: { kind: 'invalid_input', retryable: false, zh: 'Tripo 不支持该任务类型或参数', en: 'Tripo does not support this task type or parameter', ja: 'Tripo はこのタスクの種類またはパラメーターに対応していません' },
  2003: { kind: 'invalid_input', retryable: false, zh: '输入文件为空，或链接无法访问', en: 'The input file is empty or its URL cannot be reached', ja: '入力ファイルが空か、リンクにアクセスできません' },
  2004: { kind: 'invalid_input', retryable: false, zh: 'Tripo 不支持该文件类型', en: 'Tripo does not support this file type', ja: 'Tripo はこのファイル形式に対応していません' },
  2005: { kind: 'invalid_input', retryable: false, zh: '草稿任务尚未成功', en: 'The draft task has not succeeded', ja: 'ドラフトタスクがまだ成功していません' },
  // 2006: wrong type of upstream task, or its files are past the 7-day retention (told apart by the message)
  2006: { kind: 'invalid_input', retryable: false, zh: '源任务不能用于这一步，或其结果已超过 Tripo 的 7 天保留期', en: 'The source task cannot be used for this step, or its result is past Tripo’s 7-day retention', ja: '元のタスクはこのステップでは使えないか、その結果が Tripo の 7 日間の保存期間を過ぎています' },
  2007: { kind: 'invalid_input', retryable: false, zh: '源任务尚未成功', en: 'The source task has not succeeded', ja: '元のタスクがまだ成功していません' },
  2008: { kind: 'content_policy', retryable: false, zh: '输入内容违反了 Tripo 的内容政策，请更换提示词或图片', en: 'The input violates Tripo’s content policy; change the prompt or image', ja: '入力内容が Tripo のコンテンツポリシーに違反しています。プロンプトまたは画像を変更してください' },
  2009: { kind: 'invalid_input', retryable: false, zh: '提示词包含不被接受的字符（例如表情符号）', en: 'The prompt contains characters Tripo does not accept (emoji, for instance)', ja: 'プロンプトに使用できない文字（絵文字など）が含まれています' },
  2010: { kind: 'insufficient_credits', retryable: false, zh: 'Tripo 积分不足，请充值后重试', en: 'Not enough Tripo credits; top up and try again', ja: 'Tripo のクレジットが不足しています。チャージしてからもう一度お試しください' },
  2011: { kind: 'invalid_input', retryable: false, zh: '绑骨预检的输入任务没有模型', en: 'The rig pre-check input has no model', ja: 'リギングの事前チェックの入力タスクにモデルがありません' },
  2012: { kind: 'invalid_input', retryable: false, zh: '动画只接受绑骨任务的结果', en: 'Animation only accepts the result of a rig task', ja: 'アニメーションにはリギングタスクの結果のみ使用できます' },
  2013: { kind: 'invalid_input', retryable: false, zh: '任务优先级无效', en: 'Invalid task priority', ja: 'タスクの優先度が無効です' },
  2014: { kind: 'provider', retryable: false, zh: 'Tripo 内容审核出错，请将请求编号提供给 Tripo 客服', en: 'Tripo’s content check failed. Send the request ID to Tripo support', ja: 'Tripo のコンテンツ審査でエラーが発生しました。リクエスト番号を Tripo のサポートに伝えてください' },
  2015: { kind: 'invalid_input', retryable: false, zh: '该模型版本已被 Tripo 弃用', en: 'This model version has been deprecated by Tripo', ja: 'このモデルバージョンは Tripo で廃止されました' },
  2016: { kind: 'invalid_input', retryable: false, zh: '该请求类型已被 Tripo 弃用', en: 'This request type has been deprecated by Tripo', ja: 'このリクエストの種類は Tripo で廃止されました' },
  2017: { kind: 'invalid_input', retryable: false, zh: '模型版本取值无效', en: 'Invalid model version', ja: 'モデルバージョンの値が無効です' },
  2018: { kind: 'invalid_input', retryable: false, zh: '模型过于复杂，无法重拓扑，请降低面数后重试', en: 'The model is too complex to remesh; lower the face limit and try again', ja: 'モデルが複雑すぎてリトポロジーできません。ポリゴン数を下げてからもう一度お試しください' },
  2019: { kind: 'expired', retryable: false, zh: '上传的文件在 Tripo 端已失效，重试任务时将自动重新上传', en: 'The uploaded file is no longer available at Tripo; a retry uploads it again', ja: 'アップロードしたファイルが Tripo 側で無効になりました。タスクを再試行すると自動的に再アップロードされます' },
  2020: { kind: 'invalid_input', retryable: false, zh: '图片链接无效或无法公开访问', en: 'The image URL is invalid or not public', ja: '画像のリンクが無効か、公開アクセスできません' },
  2021: { kind: 'invalid_input', retryable: false, zh: '模型文件超过 150 MB', en: 'The model file exceeds 150 MB', ja: 'モデルファイルが 150 MB を超えています' },
  2022: { kind: 'invalid_input', retryable: false, zh: '图片超过 20 MB', en: 'The image exceeds 20 MB', ja: '画像が 20 MB を超えています' },
  4001: { kind: 'provider', retryable: false, zh: 'Tripo 接口不存在', en: 'The Tripo endpoint does not exist', ja: 'Tripo のエンドポイントが存在しません' }
}

const POOL_FULL_RETRY_MS = 10_000

export interface TripoErrorFacts {
  httpStatus: number
  /** null = not a Tripo envelope. */
  code: number | null
  message: string | null
  requestId: string | null
  retryAfterMs?: number
}

function info(facts: TripoErrorFacts): ProviderErrorInfo {
  return {
    provider: 'tripo',
    code: facts.code === null ? null : String(facts.code),
    httpStatus: facts.httpStatus,
    requestId: facts.requestId,
    message: facts.message
  }
}

export function tripoApiError(facts: TripoErrorFacts): AppError {
  const known = facts.code === null ? undefined : CODES[facts.code]
  const suffix = facts.message ? `: ${facts.message}` : ''
  const provider = info(facts)
  const build = (kind: ErrorKind, en: string, zh: string, ja: string, retryable: boolean, retryAfterMs?: number): AppError =>
    appError(kind, `${en}${suffix}`, { messageZh: zh, messageJa: ja, retryable, provider, ...(retryAfterMs === undefined ? {} : { retryAfterMs }) })

  // V3 sends code 2 with a 401, some deployments 1002
  if (facts.httpStatus === 401) {
    const auth = CODES[1002] as CodeInfo
    return build('auth', auth.en, auth.zh, auth.ja, false)
  }
  if (facts.httpStatus === 429) {
    if (facts.code === 2000) {
      const pool = CODES[2000] as CodeInfo
      return build('concurrency_limited', pool.en, pool.zh, pool.ja, true, facts.retryAfterMs ?? POOL_FULL_RETRY_MS)
    }
    const rate = CODES[1007] as CodeInfo
    return build('rate_limited', rate.en, rate.zh, rate.ja, true, facts.retryAfterMs)
  }
  // 1004 naming a file or token is an expired upload token, like 2019
  if (facts.code === 1004 && /file|token/i.test(facts.message ?? '')) {
    const dead = CODES[2019] as CodeInfo
    return build(dead.kind, dead.en, dead.zh, dead.ja, false)
  }
  if (facts.code === 2006 && /expire/i.test(facts.message ?? '')) {
    return build(
      'expired',
      'The result files of the source task are past Tripo’s 7-day retention and cannot be used for this step',
      '源任务的结果文件已超过 Tripo 的 7 天保留期，无法用于这一步',
      '元のタスクの結果ファイルは Tripo の 7 日間の保存期間を過ぎたため、このステップでは使えません',
      false
    )
  }
  if (known) return build(known.kind, known.en, known.zh, known.ja, known.retryable, facts.retryAfterMs)
  if (facts.httpStatus === 403) return build('auth', 'Tripo refused the request (HTTP 403)', 'Tripo 拒绝了该请求（HTTP 403）', 'Tripo がこのリクエストを拒否しました（HTTP 403）', false)
  if (facts.httpStatus === 404) return build('not_found', 'Tripo answered "not found" (HTTP 404)', 'Tripo 返回「未找到」（HTTP 404）', 'Tripo が「見つかりません」と応答しました（HTTP 404）', false)
  if (facts.httpStatus >= 500) {
    return build('provider', `Tripo server error (HTTP ${facts.httpStatus}). Retry later`, `Tripo 服务端错误（HTTP ${facts.httpStatus}），请稍后重试`, `Tripo のサーバーエラーです（HTTP ${facts.httpStatus}）。しばらくしてからもう一度お試しください`, true, facts.retryAfterMs)
  }
  if (facts.httpStatus >= 400) {
    return build('invalid_input', `Tripo rejected the request (HTTP ${facts.httpStatus})`, `Tripo 拒绝了该请求（HTTP ${facts.httpStatus}）`, `Tripo がこのリクエストを拒否しました（HTTP ${facts.httpStatus}）`, false)
  }
  return build('provider', `Tripo sent an unreadable answer (HTTP ${facts.httpStatus})`, `Tripo 返回了无法识别的响应（HTTP ${facts.httpStatus}）`, `Tripo から認識できない応答が返されました（HTTP ${facts.httpStatus}）`, false)
}

/** After 7 days a task query still says `success`, with `files_expired: true` and `output: null`. */
export function tripoFilesExpiredError(taskId: string | null): AppError {
  return appError('expired', 'The result files are past Tripo’s 7-day retention and cannot be downloaded. Check the Tripo console for charges.', {
    messageZh: '结果文件已超过 Tripo 的 7 天保留期，无法下载。扣费情况请以 Tripo 控制台为准。',
    messageJa: '結果ファイルは Tripo の 7 日間の保存期間を過ぎたため、ダウンロードできません。課金の状況は Tripo のコンソールで確認してください。',
    retryable: false,
    provider: { provider: 'tripo', code: null, httpStatus: null, requestId: null, message: 'files_expired' },
    ...(taskId === null ? {} : { details: { taskId } })
  })
}

/** Rate limit (1007) or full task pool (2000): Tripo created nothing. */
export function creationDeclined(status: number, code: number | null): boolean {
  return status === 429 || (status === 503 && (code === 1007 || code === 2000))
}

/** Other 5xx, 408, 425 and code 1000 may have created a task. */
export function creationUncertain(status: number, code: number | null): boolean {
  return !creationDeclined(status, code) && (status >= 500 || status === 408 || status === 425 || code === 1000)
}

export function tripoApiFailure(facts: TripoErrorFacts): AppFailure {
  return new AppFailure(tripoApiError(facts))
}

/**
 * Error of a task that ended `failed` / `banned` / `expired`. As a task `error_code`, 2008 is a moderation
 * rejection and 2018 a queue timeout.
 */
export function tripoTaskError(status: string, code: number | null, message: string | null): AppError {
  const provider: ProviderErrorInfo = { provider: 'tripo', code: code === null ? null : String(code), httpStatus: null, requestId: null, message }
  if (status === 'banned' || code === 2008) {
    return appError('content_policy', 'Tripo rejected the input under its content policy; change the prompt or the image. Check the Tripo console for charges.', {
      messageZh: '输入内容未通过 Tripo 的内容审核，请修改提示词或参考图。扣费情况请以 Tripo 控制台为准。',
      messageJa: '入力内容が Tripo のコンテンツ審査を通過しませんでした。プロンプトまたは参考画像を修正してください。課金の状況は Tripo のコンソールで確認してください。',
      provider
    })
  }
  if (status === 'expired' || code === 2018) {
    return appError('expired', 'The Tripo task expired (queue timeout or past the result retention). Submit it again. Check the Tripo console for charges.', {
      messageZh: 'Tripo 任务已过期（排队超时或超过结果保留期），请重新提交。扣费情况请以 Tripo 控制台为准。',
      messageJa: 'Tripo のタスクの期限が切れました（キューでのタイムアウト、または結果の保存期間切れ）。もう一度送信してください。課金の状況は Tripo のコンソールで確認してください。',
      retryable: true,
      provider
    })
  }
  const known = code === null ? undefined : CODES[code]
  const suffix = message ? `: ${message}` : ''
  if (known) return appError(known.kind, `${known.en}${suffix}`, { messageZh: known.zh, messageJa: known.ja, retryable: false, provider })
  return appError('provider', `The Tripo task failed. Try again. Check the Tripo console for charges${suffix}`, {
    messageZh: 'Tripo 任务失败，请重试。扣费情况请以 Tripo 控制台为准。',
    messageJa: 'Tripo のタスクが失敗しました。もう一度お試しください。課金の状況は Tripo のコンソールで確認してください。',
    retryable: false,
    provider
  })
}
