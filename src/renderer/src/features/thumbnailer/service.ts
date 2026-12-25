// Thumbnail service: LOD0 without colliders, a 512² still and, if asked, a turntable, one model at a time. The version
// in work is kept in localStorage; if it is still there at the next start, it crashed the window and is skipped.

import type { VersionId } from '@shared/common'
import type { ThumbnailRequest } from '@shared/ipc/contract'
import { invoke, on } from '@/ipc/client'
import { asAppError } from '@/lib/errors'
import { readStored, writeStored } from '@/lib/storage'
import { logToMain } from '@/stores'
import { ThumbnailRenderer, ViewerError } from '@/viewer'
import type { ModelStats } from '@/viewer'
import { factsFromStats } from './facts'
import { TurntableRenderer } from './turntable'

/** Load limit per model. */
const TIMEOUT_MS = 60_000
/** Idle time before both WebGL contexts are released. */
const IDLE_RELEASE_MS = 20_000
const RENDERING_KEY = 'modelwright.thumbnailer.rendering'
/** localStorage key of the versions that crashed the window (JSON array of ids, oldest first). */
const SKIPPED_KEY = 'modelwright.thumbnailer.skipped'
const SKIPPED_MAX = 500
const WINDOW_ENDED = 'The window stopped while this model was rendered; it is not rendered again'

function readRendering(): string | null {
  try {
    return window.localStorage.getItem(RENDERING_KEY)
  } catch {
    return null
  }
}

function writeRendering(versionId: VersionId | null): void {
  try {
    if (versionId === null) window.localStorage.removeItem(RENDERING_KEY)
    else window.localStorage.setItem(RENDERING_KEY, versionId)
  } catch {
    // storage unavailable
  }
}

function readSkipped(): Set<string> {
  const stored = readStored(SKIPPED_KEY)
  return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [])
}

function describe(thrown: unknown): string {
  if (thrown instanceof ViewerError) return `${thrown.code}: ${thrown.message}${thrown.cause instanceof Error ? ` (${thrown.cause.message})` : ''}`
  if (thrown instanceof Error) return thrown.message || thrown.name
  return String(thrown)
}

/** Returns the function that stops the service. */
export function startThumbnailService({ initialRequestDelayMs = 1500 }: { initialRequestDelayMs?: number } = {}): () => void {
  const stills = new ThumbnailRenderer()
  const turntables = new TurntableRenderer()
  const queue = new Map<VersionId, ThumbnailRequest>()
  let active: { request: ThumbnailRequest; abort: AbortController } | null = null
  let stopped = false
  let pumping = false
  let idleTimer: ReturnType<typeof setTimeout> | null = null
  let breath: { timer: ReturnType<typeof setTimeout>; done: () => void } | null = null

  const note = (message: string): void => {
    console.warn(`[thumbnailer] ${message}`)
    logToMain('warn', 'thumbnailer', message)
  }

  /** Pause between renders, for input and painting. */
  const breathe = (): Promise<void> =>
    new Promise((resolve) => {
      const done = (): void => {
        breath = null
        resolve()
      }
      breath = { timer: setTimeout(done, 30), done }
    })

  const reportFailure = async (request: ThumbnailRequest, thrown: unknown): Promise<void> => {
    const message = describe(thrown)
    note(`could not render ${request.versionId} (${request.format}): ${message}`)
    try {
      await invoke('library:thumbnailFailed', { versionId: request.versionId, message: message.slice(0, 2000) })
    } catch (failure) {
      // not_found: the version was deleted meanwhile
      if (asAppError(failure).kind !== 'not_found') note(`could not report the failed thumbnail of ${request.versionId}: ${describe(failure)}`)
    }
  }

  const skipped = readSkipped()

  const refuse = (versionId: VersionId): void => {
    invoke('library:thumbnailFailed', { versionId, message: WINDOW_ENDED }).catch((failure: unknown) => {
      if (asAppError(failure).kind !== 'not_found') note(`could not report the skipped thumbnail of ${versionId}: ${describe(failure)}`)
    })
  }

  const interrupted = readRendering()
  if (interrupted !== null) {
    writeRendering(null)
    skipped.add(interrupted)
    writeStored(SKIPPED_KEY, [...skipped].slice(-SKIPPED_MAX))
    note(`the window stopped while rendering ${interrupted}, skipping it`)
    refuse(interrupted as VersionId)
  }

  const renderOne = async (request: ThumbnailRequest, signal: AbortSignal): Promise<void> => {
    const seen: { stats: ModelStats | null } = { stats: null }
    let thumbnail: Uint8Array
    try {
      thumbnail = await stills.render(request.modelUrl, {
        size: request.size,
        format: request.format,
        signal,
        timeoutMs: TIMEOUT_MS,
        onStats: (stats) => {
          seen.stats = stats
        }
      })
    } catch (thrown) {
      if (!stopped) await reportFailure(request, thrown)
      return
    }
    if (stopped) return

    let turntable: Uint8Array | null = null
    if (request.turntable) {
      try {
        turntable = await turntables.render(request.modelUrl, { format: request.format, signal, timeoutMs: TIMEOUT_MS })
      } catch (thrown) {
        if (!stopped) note(`no turntable for ${request.versionId}: ${describe(thrown)}`)
      }
    }
    if (stopped) return

    try {
      await invoke('library:setThumbnail', {
        versionId: request.versionId,
        thumbnail,
        turntable,
        facts: request.wantFacts && seen.stats !== null ? factsFromStats(seen.stats) : null
      })
    } catch (thrown) {
      if (asAppError(thrown).kind === 'not_found') return
      note(`could not store the thumbnail of ${request.versionId}: ${describe(thrown)}`)
    }
  }

  const pump = async (): Promise<void> => {
    if (pumping) return
    pumping = true
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = null
    while (!stopped) {
      const next = queue.entries().next()
      if (next.done === true) break
      const [versionId, request] = next.value
      queue.delete(versionId)
      active = { request, abort: new AbortController() }
      writeRendering(versionId)
      await renderOne(request, active.abort.signal)
      // after a stop the entry may belong to a newer service
      if (!stopped) writeRendering(null)
      active = null
      if (!stopped) await breathe()
    }
    pumping = false
    if (stopped) return
    idleTimer = setTimeout(() => {
      idleTimer = null
      stills.dispose()
      turntables.dispose()
    }, IDLE_RELEASE_MS)
  }

  const enqueue = (request: ThumbnailRequest): void => {
    if (stopped) return
    if (skipped.has(request.versionId)) {
      refuse(request.versionId)
      return
    }
    if (
      active !== null &&
      active.request.versionId === request.versionId &&
      (active.request.turntable || !request.turntable) &&
      (active.request.wantFacts || !request.wantFacts)
    ) {
      return
    }
    const waiting = queue.get(request.versionId)
    queue.set(
      request.versionId,
      waiting === undefined ? request : { ...request, turntable: waiting.turntable || request.turntable, wantFacts: waiting.wantFacts || request.wantFacts }
    )
    void pump()
  }

  // quit or reload during a render is no crash
  const onPageHide = (): void => writeRendering(null)
  window.addEventListener('pagehide', onPageHide)

  const stopListening = on('library:thumbnailNeeded', enqueue)
  let initialRequest: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    initialRequest = null
    invoke('library:requestThumbnails', { versionIds: null }).catch((thrown: unknown) => {
      note(`could not ask for the missing thumbnails: ${describe(thrown)}`)
    })
  }, initialRequestDelayMs)

  return () => {
    if (stopped) return
    stopped = true
    stopListening()
    window.removeEventListener('pagehide', onPageHide)
    writeRendering(null)
    if (initialRequest !== null) clearTimeout(initialRequest)
    initialRequest = null
    if (idleTimer !== null) clearTimeout(idleTimer)
    idleTimer = null
    if (breath !== null) {
      clearTimeout(breath.timer)
      breath.done()
    }
    queue.clear()
    active?.abort.abort()
    stills.dispose()
    turntables.dispose()
  }
}
