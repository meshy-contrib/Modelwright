// All cloud HTTP goes through `Net`. Chromium's stack honours the system proxy and the OS certificate store, Node's
// global `fetch` does not.

import type { NetProbeResult } from '@shared/ipc/contract'
import type { ProxySettings } from '@shared/domain/settings'

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>

export type TransferRetryReason = 'timeout' | 'server' | 'network'

export interface TransferRetry {
  attempt: number
  maxAttempts: number
  host: string
  /** `server` = an HTTP error status, `network` = failed or cut off. */
  reason: TransferRetryReason
  httpStatus: number | null
}

export interface TransferProgress {
  done: number
  /** null = unknown length */
  total: number | null
  retrying?: TransferRetry | null
}

export interface DownloadOptions {
  url: string
  /** Absolute. Written to `<dest>.part` and renamed on success. */
  dest: string
  signal?: AbortSignal
  /** Called on 401, 403 and 404 for a fresh signed URL, once per attempt. */
  refreshUrl?: () => Promise<string>
  onProgress?: (p: TransferProgress) => void
  /** Decoded bytes over all attempts. Default `DOWNLOAD_MAX_BYTES`. */
  maxBytes?: number
  plainHttpHosts?: readonly string[]
  /** Local or private origins a result link may point at. Not given = no check. */
  privateOrigins?: readonly string[]
}

export interface DownloadResult {
  path: string
  bytes: number
  sha256: string
  urlExtension: string | null
}

export interface Net {
  /** Throws `AppFailure` `network` or `timeout`. HTTP error statuses are returned. */
  readonly fetch: FetchLike
  /** For billed requests: a fresh connection, which Chromium does not replay. Offline = `details.sent: false`. */
  readonly fetchOnce: FetchLike
  /** For a request that carries a key: until the returned function is called, a redirect from `url` to another host is not followed. */
  keepOnHost(url: string): () => void
  /** Throws `AppFailure` (`network`, `timeout`, `expired` for a dead signed URL, `io`, `cancelled`). */
  download(options: DownloadOptions): Promise<DownloadResult>
  applyProxy(proxy: ProxySettings, password: string | null, directHosts?: readonly string[]): Promise<void>
  /** Chromium's decision, e.g. "DIRECT" or "PROXY 127.0.0.1:7890". */
  resolveProxy(url: string): Promise<string>
  probe(url: string, timeoutMs?: number): Promise<NetProbeResult>
}
