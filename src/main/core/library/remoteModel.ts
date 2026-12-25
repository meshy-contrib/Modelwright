// TokenHub (混元生3D) has no upload endpoint, its mesh actions read the model from a URL.
// An imported link is kept with the SHA-256 of its file and checked again before use.

import { createHash } from 'node:crypto'
import { AppFailure, appError } from '@shared/common'
import { isPrivateHost } from '@shared/hosts'
import type { FetchLike } from '../../net/types'
import { isRedirectRefusal } from '../providers/image/intake'
import { invalid } from './errors'

const REMOTE_MODEL_FORMATS = ['glb', 'fbx'] as const
export type RemoteModelFormat = (typeof REMOTE_MODEL_FORMATS)[number]

/** App limit. Meshy reads up to 400 MB from a link, Tripo 150 MB, TokenHub's rig action 60 MB. */
const REMOTE_MODEL_MAX_BYTES = 400 * 1024 * 1024
const REMOTE_MODEL_TIMEOUT_MS = 180_000

export interface RemoteModel {
  url: string
  format: RemoteModelFormat
  name: string
  bytes: Uint8Array
  sha256: string
}

/** https, public host, no credentials. Throws `validation`. */
export function checkRemoteModelUrl(raw: string): { url: URL; format: RemoteModelFormat } {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw invalid('The URL is not valid', '网址无效', '有効な URL ではありません')
  }
  if (url.protocol !== 'https:') throw invalid('Only https:// model links can be imported', '只能从 https:// 开头的链接导入模型', 'インポートできるのは https:// で始まるモデルのリンクのみです')
  if (url.username.length > 0 || url.password.length > 0 || isPrivateHost(url.hostname)) {
    throw invalid('This link cannot be fetched (credentials in the URL or a private address)', '无法获取该链接（包含账号密码，或指向内网地址）', 'このリンクは取得できません（リンクにアカウント情報が含まれているか、内部ネットワークのアドレスです）')
  }
  const last = url.pathname.split('/').pop() ?? ''
  const ext = /\.([A-Za-z0-9]{1,5})$/.exec(last)?.[1]?.toLowerCase() ?? ''
  const format = REMOTE_MODEL_FORMATS.find((f) => f === ext)
  if (format === undefined) {
    throw invalid(
      `A link import takes .glb or .fbx files (this link names ".${ext || '?'}")`,
      `从链接导入仅支持 .glb 或 .fbx 文件（该链接为「.${ext || '?'}」）`,
      `リンクからインポートできるのは .glb または .fbx ファイルのみです（このリンクは「.${ext || '?'}」です）`
    )
  }
  return { url, format }
}

function nameOf(url: URL, format: RemoteModelFormat): string {
  let stem = 'model'
  try {
    const last = decodeURIComponent(url.pathname.split('/').pop() ?? '')
    stem = last.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 80) || 'model'
  } catch {
    // invalid percent-encoding, keep the generic stem
  }
  return `${stem}.${format}`
}

export async function fetchRemoteModel(raw: string, fetch: FetchLike, signal?: AbortSignal, maxBytes = REMOTE_MODEL_MAX_BYTES): Promise<RemoteModel> {
  const { url, format } = checkRemoteModelUrl(raw)
  const host = url.hostname
  const timeout = AbortSignal.timeout(REMOTE_MODEL_TIMEOUT_MS)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  const tooLarge = (): AppFailure =>
    new AppFailure(
      appError('invalid_input', `The model file behind this link is over the limit of ${Math.round(maxBytes / 1024 / 1024)} MB`, {
        messageZh: `链接中的模型文件超过 ${Math.round(maxBytes / 1024 / 1024)} MB 上限`,
        messageJa: `リンク先のモデルファイルが、上限の ${Math.round(maxBytes / 1024 / 1024)} MB を超えています`
      })
    )
  const interrupted = (cause: unknown): AppFailure => {
    if (cause instanceof AppFailure) return cause
    if (signal?.aborted) return new AppFailure(appError('cancelled', 'Canceled', { messageZh: '已取消', messageJa: 'キャンセルしました' }), { cause })
    if (timeout.aborted) return new AppFailure(appError('timeout', `${host} did not deliver the model in time. Try again later.`, { messageZh: '模型所在的服务器响应超时，请稍后再试', messageJa: 'モデルのあるサーバーからの応答がタイムアウトしました。しばらくしてからもう一度お試しください。', retryable: true }), { cause })
    return new AppFailure(appError('network', `Could not download the model from ${host}. Check the network or proxy settings.`, { messageZh: '无法从该链接下载模型，请检查网络或代理设置', messageJa: 'このリンクからモデルをダウンロードできませんでした。ネットワークまたはプロキシの設定を確認してください。', retryable: true }), { cause })
  }

  let response: Response
  try {
    response = await fetch(url.toString(), { method: 'GET', redirect: 'error', signal: combined })
  } catch (thrown) {
    if (isRedirectRefusal(thrown)) {
      throw new AppFailure(
        appError('validation', 'This link redirects to another address; use the address of the file itself', {
          messageZh: '该链接会跳转到其他地址，请使用文件本身的直链',
          messageJa: 'このリンクは別のアドレスに転送されます。ファイル自体の直接リンクを使ってください。'
        }),
        { cause: thrown }
      )
    }
    throw interrupted(thrown)
  }
  if (!response.ok) {
    throw new AppFailure(
      appError(response.status === 404 ? 'not_found' : 'provider', `${host} answered HTTP ${response.status}`, {
        messageZh: `模型所在的服务器返回了 HTTP ${response.status}`,
        messageJa: `モデルのあるサーバーが HTTP ${response.status} を返しました`,
        retryable: response.status >= 500
      })
    )
  }
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) throw tooLarge()
  const type = response.headers.get('content-type')
  if (type !== null && /^(text\/html|application\/(json|xml|xhtml))/i.test(type.trim())) {
    throw invalid('The link answers with a web page, not a model file', '该链接返回的是网页，不是模型文件', 'このリンクが返したのは Web ページで、モデルファイルではありません')
  }

  const hash = createHash('sha256')
  const chunks: Uint8Array[] = []
  let total = 0
  if (response.body) {
    const reader = response.body.getReader()
    for (;;) {
      let chunk: Awaited<ReturnType<typeof reader.read>>
      try {
        chunk = await reader.read()
      } catch (thrown) {
        throw interrupted(thrown)
      }
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > maxBytes) {
        void reader.cancel().catch(() => undefined)
        throw tooLarge()
      }
      hash.update(chunk.value)
      chunks.push(chunk.value)
    }
  }
  if (total === 0) throw invalid('The link delivered an empty file', '该链接下载的文件为空', 'このリンクからダウンロードしたのは空のファイルでした')
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  if (format === 'glb' && !(bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46)) {
    throw invalid('The link does not deliver a GLB file', '从该链接下载的不是 GLB 文件', 'このリンクからダウンロードしたのは GLB ファイルではありません')
  }
  return { url: url.toString(), format, name: nameOf(url, format), bytes, sha256: hash.digest('hex') }
}

export async function verifyRemoteModel(raw: string, expectedSha256: string, fetch: FetchLike, signal?: AbortSignal): Promise<RemoteModel> {
  const remote = await fetchRemoteModel(raw, fetch, signal)
  if (remote.sha256 !== expectedSha256.toLowerCase()) {
    throw new AppFailure(
      appError('validation', 'The file behind this link changed after the import, so it cannot be used for this version. Import it from the link again.', {
        messageZh: '该链接中的文件在导入后已发生变化，无法用于此版本。请重新从链接导入。',
        messageJa: 'リンク先のファイルがインポート後に変更されたため、このバージョンには使えません。もう一度リンクからインポートしてください。'
      })
    )
  }
  return remote
}
