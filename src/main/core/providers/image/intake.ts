import { AppFailure, appError } from '@shared/common'
import type { FileBytes } from '@shared/ipc/contract'
import { isPrivateHost } from '@shared/hosts'
import type { FetchLike } from '../../../net/types'
import { hostOf } from '../llm/shared/http'
import { SNIFFED_MIME, sniffImage } from './shared/sniff'
import type { SniffedImage } from './shared/sniff'

const FETCH_REMOTE_MAX_BYTES = 30 * 1024 * 1024
const FETCH_REMOTE_TIMEOUT_MS = 30_000

const DECODABLE: ReadonlySet<SniffedImage> = new Set(['png', 'jpeg', 'webp', 'bmp', 'gif', 'avif'])

function exportFirst(what: string): AppFailure {
  return new AppFailure(
    appError('unsupported', `${what} images are not supported: export the picture as PNG or JPG first`, { messageZh: `不支持 ${what} 图片，请先导出为 PNG 或 JPG`, messageJa: `${what} 画像には対応していません。PNG か JPG に書き出してからお試しください。` })
  )
}

function notAnImage(): AppFailure {
  return new AppFailure(
    appError('validation', 'The link is not a supported image file (PNG, JPG, WebP, BMP, GIF or AVIF)', {
      messageZh: '该链接不是受支持的图片文件（PNG、JPG、WebP、BMP、GIF、AVIF）',
      messageJa: 'このリンクは対応している画像ファイルではありません（PNG、JPG、WebP、BMP、GIF、AVIF）'
    })
  )
}

function tooLarge(bytes: number): AppFailure {
  const mb = (n: number): string => (n / (1024 * 1024)).toFixed(0)
  return new AppFailure(
    appError('validation', `The image is ${mb(bytes)} MB; the limit is ${mb(FETCH_REMOTE_MAX_BYTES)} MB. Make the image smaller first.`, {
      messageZh: `该图片为 ${mb(bytes)} MB，超过 ${mb(FETCH_REMOTE_MAX_BYTES)} MB 的上限，请先缩小图片`,
      messageJa: `この画像は ${mb(bytes)} MB で、上限の ${mb(FETCH_REMOTE_MAX_BYTES)} MB を超えています。画像を小さくしてからお試しください。`
    })
  )
}

function decodableMime(bytes: Uint8Array): string {
  const kind = sniffImage(bytes)
  if (kind === null) throw notAnImage()
  if (!DECODABLE.has(kind)) throw exportFirst(kind.toUpperCase())
  return SNIFFED_MIME[kind]
}

function checkRemoteImageUrl(raw: string): URL {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new AppFailure(appError('validation', 'The URL is not valid', { messageZh: '网址无效', messageJa: '有効な URL ではありません' }))
  }
  if (url.protocol !== 'https:') {
    throw new AppFailure(appError('validation', 'Only https:// image links can be fetched', { messageZh: '只能获取 https:// 开头的图片链接', messageJa: 'https:// で始まる画像リンクのみ取得できます' }))
  }
  if (url.username.length > 0 || url.password.length > 0 || isPrivateHost(url.hostname)) {
    throw new AppFailure(appError('validation', 'This image link cannot be fetched', { messageZh: '无法获取该图片链接', messageJa: 'この画像リンクは取得できません' }))
  }
  return url
}

function remoteName(url: URL, mime: string): string {
  let stem = 'image'
  try {
    const last = decodeURIComponent(url.pathname.split('/').pop() ?? '')
    stem = last.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 80) || 'image'
  } catch {
    // invalid percent-encoding: keep the generic stem
  }
  const ext = mime === 'image/jpeg' ? 'jpg' : mime.replace('image/', '')
  return `${stem}.${ext}`
}

/**
 * Redirect answer to a request sent with `redirect: 'error'`. Chromium: "Attempted to redirect, but redirect policy
 * was 'error'"; Node: "unexpected redirect".
 */
export function isRedirectRefusal(thrown: unknown): boolean {
  let current: unknown = thrown
  for (let depth = 0; depth < 4 && current instanceof Error; depth++) {
    // an AppFailure's text names the host, which may contain the word
    if (!(current instanceof AppFailure) && /redirect/i.test(current.message)) return true
    current = current.cause
  }
  return false
}

function timedOut(thrown: unknown): boolean {
  return thrown instanceof Error && (thrown.name === 'TimeoutError' || thrown.name === 'AbortError')
}

export async function fetchRemoteImage(rawUrl: string, sessionFetch: FetchLike): Promise<FileBytes> {
  const url = checkRemoteImageUrl(rawUrl)
  const host = hostOf(url.toString())
  const stalled = (cause: unknown): AppFailure =>
    new AppFailure(appError('timeout', `The image server at ${host} did not answer in time. Try again later.`, { messageZh: '图片所在的服务器响应超时，请稍后再试', messageJa: '画像のあるサーバーからの応答がタイムアウトしました。しばらくしてからもう一度お試しください。' }), { cause })

  let response: Response
  try {
    response = await sessionFetch(url.toString(), {
      method: 'GET',
      headers: { accept: 'image/*' },
      redirect: 'error',
      signal: AbortSignal.timeout(FETCH_REMOTE_TIMEOUT_MS)
    })
  } catch (thrown) {
    if (isRedirectRefusal(thrown)) {
      throw new AppFailure(
        appError('validation', 'This link redirects to another address. Open the image itself in the browser and drag that, or save it and drop the file.', {
          messageZh: '该链接会跳转到其他地址，无法直接获取。请在浏览器中打开图片本身后拖入，或先保存到本地再拖入文件。',
          messageJa: 'このリンクは別のアドレスに転送されるため、直接取得できません。ブラウザーで画像そのものを開いてからドラッグするか、いったん保存してファイルをドロップしてください。'
        }),
        { cause: thrown }
      )
    }
    if (thrown instanceof AppFailure) throw thrown
    if (timedOut(thrown)) throw stalled(thrown)
    throw new AppFailure(appError('network', `Could not fetch the image from ${host}. Check the network or proxy settings.`, { messageZh: '无法下载该图片，请检查网络或代理设置', messageJa: '画像をダウンロードできません。ネットワークまたはプロキシの設定を確認してください。' }), {
      cause: thrown
    })
  }
  if (!response.ok) {
    throw new AppFailure(
      appError(response.status === 404 ? 'not_found' : 'provider', `The image server answered HTTP ${response.status}`, {
        messageZh: `图片所在的服务器返回了 HTTP ${response.status}`,
        messageJa: `画像のあるサーバーが HTTP ${response.status} を返しました`,
        retryable: response.status >= 500
      })
    )
  }
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > FETCH_REMOTE_MAX_BYTES) throw tooLarge(declared)
  const type = response.headers.get('content-type')
  // some CDNs label images as octet-stream
  if (type !== null && /^(text|application\/(json|xml|javascript|xhtml))/i.test(type.trim())) throw notAnImage()

  // Content-Length can be absent or wrong, so count while reading
  const chunks: Uint8Array[] = []
  let total = 0
  if (response.body) {
    const reader = response.body.getReader()
    for (;;) {
      let chunk: Awaited<ReturnType<typeof reader.read>>
      try {
        chunk = await reader.read()
      } catch (thrown) {
        // the timeout also covers the body and surfaces as a raw DOMException
        if (thrown instanceof AppFailure) throw thrown
        if (timedOut(thrown)) throw stalled(thrown)
        throw new AppFailure(appError('network', `The download from ${host} was interrupted. Check the network or proxy settings and try again.`, { messageZh: '图片下载中断，请检查网络或代理设置后重试', messageJa: '画像のダウンロードが中断されました。ネットワークまたはプロキシの設定を確認してからもう一度お試しください。' }), {
          cause: thrown
        })
      }
      if (chunk.done) break
      total += chunk.value.byteLength
      if (total > FETCH_REMOTE_MAX_BYTES) {
        void reader.cancel().catch(() => undefined)
        throw tooLarge(total)
      }
      chunks.push(chunk.value)
    }
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  const mime = decodableMime(bytes)
  return { name: remoteName(url, mime), mime, bytes }
}
