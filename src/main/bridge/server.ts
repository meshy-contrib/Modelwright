// Loopback bridge server. The editor plugin is the client: it registers, long-polls for commands and posts acks.
// Commands are delivered at least once: pending ones go out again when an editor re-registers after a domain
// reload, and the plugin de-duplicates on the command id.

import { randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { AddressInfo } from 'node:net'
import { AppFailure, appError, isRecord, toAppError } from '@shared/common'
import type { AppError } from '@shared/common'
import {
  BRIDGE_DISCOVERY_FILE,
  BRIDGE_HOST,
  BRIDGE_POLL_MAX_SEC,
  BRIDGE_POLL_TIMEOUT_SEC,
  BRIDGE_PROTOCOL,
  BRIDGE_STATUS,
  ackRequestSchema,
  byeRequestSchema,
  deliveryRequestSchema,
  isTerminalAck,
  registerRequestSchema,
  stateRequestSchema
} from '@shared/bridge/protocol'
import type { AckRequest, BridgeCommand, DiscoveryFile, PollResponse, RegisterRequest, RegisterResponse } from '@shared/bridge/protocol'
import type { BridgeStatus, ConnectedEditor } from '@shared/domain/engine'
import { isBusyError } from '../core/library/fsx'
import { removeWithRetry, renameWithRetry } from '../core/unity/fs-retry'
import { canonicalProjectPath, physicalProjectKey } from '../core/unity/paths'
import { compareVersions } from '../core/unity/version'
import type { BridgeServer, BridgeServerDeps, BridgeServerEvents, SendCommandOptions, BridgeImportLedger } from './types'

/** On top of the poll window. */
const LIVENESS_GRACE_MS = 20_000
const PENDING_GRACE_MS = 180_000
const SWEEP_INTERVAL_MS = 5_000
const COMMAND_TIMEOUT_MS = 10 * 60_000
const MAX_BODY_BYTES = 1_000_000
const REMEMBERED_COMMANDS = 512

interface Pending {
  command: BridgeCommand
  sent: boolean
  /** handed out at least once, survives a re-registration */
  handed: boolean
  suspended: boolean
  timeoutMs: number
  timer: NodeJS.Timeout | null
  /** Armed until the editor makes another request after the poll that fetched the command. */
  pickupTimer: NodeJS.Timeout | null
  resolve: (ack: AckRequest) => void
  reject: (error: AppFailure) => void
}

interface Slot {
  editor: ConnectedEditor
  key: string
  pending: Map<string, Pending>
  waiter: http.ServerResponse | null
  waiterTimer: NodeJS.Timeout | null
  lastSeenMs: number
}

interface EditorWaiter {
  key: string
  predicate: (editor: ConnectedEditor) => boolean
  resolve: (editor: ConnectedEditor) => void
  reject: (error: AppFailure) => void
  timer: NodeJS.Timeout
}

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    throw new HttpError(400, 'malformed URL')
  }
}

function sceneName(value: string): string {
  const base = value.replace(/\\/g, '/').split('/').pop() ?? ''
  return base.replace(/\.unity$/i, '')
}

function listen(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (e: Error): void => {
      server.off('listening', onListening)
      reject(e)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve((server.address() as AddressInfo).port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    // loopback only: no Windows Firewall prompt
    server.listen(port, BRIDGE_HOST)
  })
}

export class LoopbackBridgeServer implements BridgeServer {
  private readonly deps: BridgeServerDeps
  private readonly discoveryFile: string
  private server: http.Server | null = null
  private port: number | null = null
  private token = ''
  private error: AppError | null = null
  private starting: Promise<number> | null = null
  private sweepTimer: NodeJS.Timeout | null = null
  private readonly slots = new Map<string, Slot>()
  private readonly editorWaiters = new Set<EditorWaiter>()
  private readonly commandDeliveries = new Map<string, string>()
  private readonly listeners: { [E in keyof BridgeServerEvents]: Set<BridgeServerEvents[E]> } = {
    editorConnected: new Set(),
    editorDisconnected: new Set(),
    editorState: new Set(),
    ack: new Set(),
    status: new Set()
  }

  constructor(deps: BridgeServerDeps) {
    this.deps = deps
    this.discoveryFile = path.join(deps.discoveryDir, BRIDGE_DISCOVERY_FILE)
  }

  // lifecycle

  start(preferredPort: number): Promise<number> {
    if (this.server !== null && this.port !== null) return Promise.resolve(this.port)
    if (this.starting === null) {
      this.starting = this.doStart(preferredPort).finally(() => {
        this.starting = null
      })
    }
    return this.starting
  }

  private async doStart(preferredPort: number): Promise<number> {
    const create = (): http.Server => {
      const s = http.createServer((req, res) => {
        void this.handle(req, res)
      })
      s.keepAliveTimeout = 60_000
      return s
    }
    const wanted = Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort < 65536 ? preferredPort : 0
    let server = create()
    let port: number
    let listening = false
    try {
      try {
        port = await listen(server, wanted)
      } catch (first) {
        if (wanted === 0) throw first
        this.deps.log.warn('bridge: preferred port unavailable, falling back to a free port', {
          port: wanted,
          reason: first instanceof Error ? first.message : String(first)
        })
        server = create()
        port = await listen(server, 0)
      }
      listening = true
      this.token = randomBytes(24).toString('hex')
      await this.writeDiscovery(port)
    } catch (e) {
      await new Promise<void>((resolve) => {
        if (server.listening) server.close(() => resolve())
        else resolve()
      })
      this.error = appError('io', listening && isBusyError(e) ? `The engine bridge could not start: ${this.discoveryFile} is in use by another program or cannot be written. Press “Restart bridge” on the Engine page later.` : `The engine bridge could not start: ${e instanceof Error ? e.message : String(e)}`, {
        messageZh:
          listening && isBusyError(e)
            ? `引擎桥接服务启动失败：${this.discoveryFile} 被其他程序占用或无法写入，请稍后在「引擎」页点击「重启桥接」`
            : '引擎桥接服务启动失败',
        messageJa: listening && isBusyError(e) ? `エンジンブリッジを起動できませんでした。${this.discoveryFile} がほかのプログラムで使用中か、書き込みできません。しばらくしてから「エンジン」ページで「ブリッジを再起動」を押してください。` : 'エンジンブリッジを起動できませんでした',
        retryable: true
      })
      this.emit('status', this.status())
      throw new AppFailure(this.error, { cause: e })
    }

    this.server = server
    this.port = port
    this.error = null
    this.sweepTimer = setInterval(() => this.dropSilentEditors(), SWEEP_INTERVAL_MS)
    this.sweepTimer.unref()
    this.deps.log.info('bridge: listening', { port, discoveryFile: this.discoveryFile })
    this.emit('status', this.status())
    return port
  }

  /** Atomic: the plugin may read `bridge.json` at any moment. */
  private async writeDiscovery(port: number): Promise<void> {
    const body: DiscoveryFile = {
      protocol: BRIDGE_PROTOCOL,
      base_url: `http://${BRIDGE_HOST}:${port}`,
      port,
      token: this.token,
      pid: process.pid,
      app_version: this.deps.host.appVersion,
      started_at: new Date(this.deps.clock.now()).toISOString()
    }
    // the file holds the bearer token (Windows ignores the modes)
    await fs.promises.mkdir(path.dirname(this.discoveryFile), { recursive: true, mode: 0o700 })
    const tmp = `${this.discoveryFile}.${process.pid}.tmp`
    await fs.promises.writeFile(tmp, JSON.stringify(body, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    try {
      // an editor reading the old file or an antivirus scan blocks the replace for a moment (EPERM, EBUSY, EACCES)
      await renameWithRetry(tmp, this.discoveryFile)
    } catch (e) {
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined)
      throw e
    }
  }

  private async removeDiscovery(): Promise<void> {
    try {
      const json: unknown = JSON.parse(await fs.promises.readFile(this.discoveryFile, 'utf8'))
      if (isRecord(json) && typeof json['token'] === 'string' && json['token'] !== this.token) return
    } catch {
      // missing or unreadable
    }
    await removeWithRetry(this.discoveryFile, { attempts: 5, delayMs: 100 }).catch(() => undefined)
    await fs.promises.rmdir(path.dirname(this.discoveryFile)).catch(() => undefined)
  }

  async stop(): Promise<void> {
    if (this.starting !== null) await this.starting.catch(() => undefined)
    if (this.sweepTimer !== null) clearInterval(this.sweepTimer)
    this.sweepTimer = null

    const stopped = (): AppFailure =>
      new AppFailure(appError('cancelled', 'The engine bridge has stopped', { messageZh: '引擎桥接服务已停止', messageJa: 'エンジンブリッジは停止しました', details: { reason: 'stopped' } }))
    for (const slot of [...this.slots.values()]) {
      this.releaseWaiter(slot)
      this.rejectPending(slot, stopped)
      this.slots.delete(slot.editor.editorId)
      this.emit('editorDisconnected', { ...slot.editor }, 'stopped')
    }
    for (const waiter of [...this.editorWaiters]) {
      clearTimeout(waiter.timer)
      this.editorWaiters.delete(waiter)
      waiter.reject(stopped())
    }

    const server = this.server
    const wasRunning = server !== null
    this.server = null
    this.port = null
    if (server !== null) {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      // keep-alive sockets hold close() open
      server.closeAllConnections()
      await closed
      await this.removeDiscovery()
    }
    if (wasRunning) {
      this.deps.log.info('bridge: stopped')
      this.emit('status', this.status())
    }
  }

  status(): BridgeStatus {
    const running = this.server !== null && this.port !== null
    return { running, port: running ? this.port : null, error: running ? null : this.error }
  }

  // queries

  editors(): ConnectedEditor[] {
    return [...this.slots.values()].map((s) => ({ ...s.editor }))
  }

  findEditorForProject(projectPath: string): ConnectedEditor | null {
    const slot = this.slotForProject(physicalProjectKey(projectPath))
    return slot === null ? null : { ...slot.editor }
  }

  pendingImports(projectPath: string): Array<{ commandId: string; deliveryId: string; manifestPath: string; handed: boolean; editorId: string }> {
    const key = physicalProjectKey(projectPath)
    const out: Array<{ commandId: string; deliveryId: string; manifestPath: string; handed: boolean; editorId: string }> = []
    for (const slot of this.slots.values()) {
      if (slot.key !== key) continue
      for (const pending of slot.pending.values()) {
        if (pending.command.type !== 'import') continue
        out.push({ commandId: pending.command.id, deliveryId: pending.command.deliveryId ?? '', manifestPath: pending.command.manifestPath ?? '', handed: pending.handed, editorId: slot.editor.editorId })
      }
    }
    return out
  }

  suspend(commandId: string): boolean {
    for (const slot of this.slots.values()) {
      const pending = slot.pending.get(commandId)
      if (pending === undefined) continue
      if (pending.handed) return false
      pending.suspended = true
      return true
    }
    return false
  }

  resume(commandId: string): void {
    for (const slot of this.slots.values()) {
      const pending = slot.pending.get(commandId)
      if (pending === undefined) continue
      pending.suspended = false
      this.flush(slot)
      return
    }
  }

  withdraw(commandId: string, reason: 'withdrawn' | 'folder_unsure' = 'withdrawn'): boolean {
    for (const slot of this.slots.values()) {
      const pending = slot.pending.get(commandId)
      if (pending === undefined) continue
      if (pending.handed) return false
      this.disarm(pending)
      slot.pending.delete(commandId)
      pending.reject(new AppFailure(appError('cancelled', 'The import was canceled: a later send replaced the files', { messageZh: '本次导入已取消：文件已被后续发送替换', messageJa: 'あとの送信でファイルが置き換えられたため、このインポートは取り消されました', details: { commandId, reason } })))
      return true
    }
    return false
  }

  useImportLedger(ledger: BridgeImportLedger | null): void {
    this.importLedger = ledger
  }

  private importLedger: BridgeImportLedger | null = null

  private slotForProject(key: string): Slot | null {
    let best: Slot | null = null
    for (const slot of this.slots.values()) {
      if (slot.key !== key) continue
      if (best === null || slot.lastSeenMs > best.lastSeenMs) best = slot
    }
    return best
  }

  on<E extends keyof BridgeServerEvents>(event: E, listener: BridgeServerEvents[E]): () => void {
    const set = this.listeners[event] as Set<BridgeServerEvents[E]>
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  private emit<E extends keyof BridgeServerEvents>(event: E, ...args: Parameters<BridgeServerEvents[E]>): void {
    for (const listener of [...this.listeners[event]]) {
      try {
        ;(listener as (...a: Parameters<BridgeServerEvents[E]>) => void)(...args)
      } catch (e) {
        this.deps.log.error(`bridge: ${event} listener failed`, toAppError(e))
      }
    }
  }

  // commands

  sendCommand(
    editorId: string,
    command: Omit<BridgeCommand, 'id'>,
    timeoutMs: number = COMMAND_TIMEOUT_MS,
    options: SendCommandOptions = {}
  ): Promise<AckRequest> {
    const slot = this.slots.get(editorId)
    if (slot === undefined) {
      return Promise.reject(new AppFailure(appError('not_found', 'The Unity editor is not connected', { messageZh: 'Unity 编辑器未连接', messageJa: 'Unity エディターが接続されていません' })))
    }
    const full: BridgeCommand = { ...command, id: 'cmd_' + randomBytes(8).toString('hex') }
    return new Promise<AckRequest>((resolve, reject) => {
      const pending: Pending = { command: full, sent: false, handed: false, suspended: false, timeoutMs, timer: null, pickupTimer: null, resolve, reject }
      slot.pending.set(full.id, pending)
      this.rememberCommand(full.id, full.deliveryId ?? '')
      this.armTimeout(pending)
      if (options.pickupTimeoutMs !== undefined) this.armPickup(pending, options.pickupTimeoutMs)
      this.flush(slot)
    })
  }

  /**
   * An open long-poll of a killed editor still looks alive for a moment. A command counts as taken at the editor's
   * next request after it was handed out (see `touch`).
   */
  private armPickup(pending: Pending, pickupTimeoutMs: number): void {
    pending.pickupTimer = setTimeout(() => {
      pending.pickupTimer = null
      let held = false
      for (const slot of this.slots.values()) {
        if (slot.pending.get(pending.command.id) !== pending) continue
        slot.pending.delete(pending.command.id)
        held = true
      }
      if (!held) return
      if (pending.timer !== null) clearTimeout(pending.timer)
      pending.timer = null
      pending.reject(
        new AppFailure(
          appError('timeout', 'The Unity editor is not responding', {
            messageZh: 'Unity 编辑器无响应',
            messageJa: 'Unity エディターから応答がありません',
            details: { commandId: pending.command.id, reason: 'not_picked_up' }
          })
        )
      )
    }, pickupTimeoutMs)
    pending.pickupTimer.unref()
  }

  private armTimeout(pending: Pending): void {
    if (pending.timer !== null) clearTimeout(pending.timer)
    pending.timer = setTimeout(() => {
      this.disarm(pending)
      for (const slot of this.slots.values()) {
        if (slot.pending.get(pending.command.id) === pending) slot.pending.delete(pending.command.id)
      }
      pending.reject(
        new AppFailure(
          appError('timeout', 'The Unity editor did not answer in time', {
            messageZh: '等待 Unity 编辑器响应超时',
            messageJa: 'Unity エディターからの応答がタイムアウトしました',
            details: { commandId: pending.command.id }
          })
        )
      )
    }, pending.timeoutMs)
    pending.timer.unref()
  }

  private rememberCommand(commandId: string, deliveryId: string): void {
    this.commandDeliveries.delete(commandId)
    this.commandDeliveries.set(commandId, deliveryId)
    while (this.commandDeliveries.size > REMEMBERED_COMMANDS) {
      const oldest = this.commandDeliveries.keys().next()
      if (oldest.done === true) break
      this.commandDeliveries.delete(oldest.value)
    }
  }

  private rejectPending(slot: Slot, error: (pending: Pending) => AppFailure): void {
    for (const pending of slot.pending.values()) {
      this.disarm(pending)
      pending.reject(error(pending))
    }
    slot.pending.clear()
  }

  private disarm(pending: Pending): void {
    if (pending.timer !== null) clearTimeout(pending.timer)
    if (pending.pickupTimer !== null) clearTimeout(pending.pickupTimer)
    pending.timer = null
    pending.pickupTimer = null
  }

  waitForEditor(projectPath: string, predicate: (editor: ConnectedEditor) => boolean, timeoutMs: number): Promise<ConnectedEditor> {
    const key = physicalProjectKey(projectPath)
    const current = this.slotForProject(key)
    if (current !== null && predicate({ ...current.editor })) return Promise.resolve({ ...current.editor })
    return new Promise<ConnectedEditor>((resolve, reject) => {
      const waiter: EditorWaiter = {
        key,
        predicate,
        resolve,
        reject,
        timer: setTimeout(() => {
          this.editorWaiters.delete(waiter)
          reject(new AppFailure(appError('timeout', 'The Unity editor did not connect in time', { messageZh: '等待 Unity 编辑器连接超时', messageJa: 'Unity エディターの接続を待っている間にタイムアウトしました' })))
        }, timeoutMs)
      }
      waiter.timer.unref()
      this.editorWaiters.add(waiter)
    })
  }

  private settleEditorWaiters(slot: Slot): void {
    for (const waiter of [...this.editorWaiters]) {
      if (waiter.key !== slot.key || !waiter.predicate({ ...slot.editor })) continue
      clearTimeout(waiter.timer)
      this.editorWaiters.delete(waiter)
      waiter.resolve({ ...slot.editor })
    }
  }

  // HTTP

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    try {
      const port = this.port
      if (port === null) throw new HttpError(503, 'bridge is not running')

      // browsers send Origin on cross-site requests, the plugin does not; a foreign Host means DNS rebinding
      const host = (req.headers.host ?? '').toLowerCase()
      if (req.headers.origin !== undefined || (host !== `${BRIDGE_HOST}:${port}` && host !== `localhost:${port}`)) {
        throw new HttpError(BRIDGE_STATUS.forbidden, 'forbidden')
      }
      if (!this.authorized(req.headers.authorization)) throw new HttpError(BRIDGE_STATUS.unauthorized, 'unauthorized')

      const url = new URL(req.url ?? '/', `http://${BRIDGE_HOST}:${port}`)
      const seg = url.pathname
        .split('/')
        .filter((s) => s.length > 0)
        .map(safeDecode)
      const method = req.method ?? 'GET'
      if (seg[0] !== 'v1') throw new HttpError(404, 'not found')

      if (seg[1] === 'editors') {
        if (method === 'POST' && seg[2] === 'register' && seg.length === 3) {
          await this.register(await this.readJson(req), res)
          return
        }
        const editorId = seg[2]
        const action = seg[3]
        if (editorId !== undefined && action !== undefined && seg.length === 4) {
          const slot = this.slots.get(editorId)
          // the plugin registers again on 410
          if (slot === undefined) throw new HttpError(BRIDGE_STATUS.gone, 'unknown editor: register again')
          this.touch(slot)
          if (method === 'GET' && action === 'poll') {
            this.poll(slot, url.searchParams.get('wait'), res)
            return
          }
          if (method === 'POST' && action === 'ack') {
            this.ack(slot, await this.readJson(req), res)
            return
          }
          if (method === 'POST' && action === 'state') {
            this.state(slot, await this.readJson(req), res)
            return
          }
          if (method === 'POST' && action === 'bye') {
            this.bye(slot, await this.readJson(req).catch(() => ({})), res)
            return
          }
        }
        throw new HttpError(404, 'not found')
      }

      if (seg[1] === 'library') {
        if (method === 'GET' && seg.length === 2) {
          await this.library(url, res)
          return
        }
        const assetId = seg[2]
        if (method === 'GET' && assetId !== undefined && seg[3] === 'thumbnail' && seg.length === 4) {
          const png = await this.deps.host.readThumbnailPng(assetId)
          if (png === null) throw new HttpError(404, 'no thumbnail')
          res.writeHead(200, { 'Content-Type': 'image/png', 'Content-Length': png.byteLength, 'Cache-Control': 'no-store' })
          res.end(png)
          return
        }
        throw new HttpError(404, 'not found')
      }

      if (seg[1] === 'deliveries' && method === 'POST' && seg.length === 2) {
        await this.deliveries(await this.readJson(req), res)
        return
      }
      throw new HttpError(404, 'not found')
    } catch (e) {
      if (e instanceof HttpError) {
        this.sendJson(res, e.status, { error: e.message })
        return
      }
      const error = toAppError(e)
      this.deps.log.warn('bridge: request failed', { url: req.url, error })
      this.sendJson(res, error.kind === 'not_found' ? 404 : 500, { error: error.message })
    }
  }

  private authorized(header: string | undefined): boolean {
    if (header === undefined || this.token.length === 0) return false
    const given = Buffer.from(header, 'utf8')
    const expected = Buffer.from(`Bearer ${this.token}`, 'utf8')
    return given.length === expected.length && timingSafeEqual(given, expected)
  }

  private touch(slot: Slot): void {
    slot.lastSeenMs = this.deps.clock.now()
    for (const pending of slot.pending.values()) {
      if (!pending.sent || pending.pickupTimer === null) continue
      clearTimeout(pending.pickupTimer)
      pending.pickupTimer = null
    }
  }

  private readJson(req: http.IncomingMessage): Promise<unknown> {
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return Promise.reject(new HttpError(413, 'body too large'))
    return new Promise<unknown>((resolve, reject) => {
      const chunks: Buffer[] = []
      let size = 0
      let done = false
      const onData = (chunk: Buffer): void => {
        size += chunk.length
        if (size > MAX_BODY_BYTES) {
          done = true
          req.off('data', onData)
          // drain: the client may still be sending
          req.resume()
          reject(new HttpError(413, 'body too large'))
          return
        }
        chunks.push(chunk)
      }
      req.on('data', onData)
      req.on('end', () => {
        if (done) return
        done = true
        if (chunks.length === 0) {
          resolve({})
          return
        }
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          reject(new HttpError(400, 'invalid JSON'))
        }
      })
      req.on('error', (e) => {
        if (done) return
        done = true
        reject(new HttpError(400, e.message))
      })
      req.on('close', () => {
        if (done) return
        done = true
        reject(new HttpError(400, 'request aborted'))
      })
    })
  }

  private sendJson(res: http.ServerResponse, status: number, value: unknown): void {
    if (res.writableEnded || res.destroyed) return
    const text = JSON.stringify(value)
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(text),
      'Cache-Control': 'no-store'
    })
    res.end(text)
  }

  private sendEmpty(res: http.ServerResponse, status: number): void {
    if (res.writableEnded || res.destroyed) return
    res.writeHead(status, { 'Cache-Control': 'no-store' })
    res.end()
  }

  // routes

  private async register(body: unknown, res: http.ServerResponse): Promise<void> {
    if (isRecord(body) && typeof body['protocol'] === 'number' && body['protocol'] !== BRIDGE_PROTOCOL) {
      this.sendJson(res, BRIDGE_STATUS.upgradeRequired, {
        error: `protocol ${body['protocol']} is not supported, this app speaks protocol ${BRIDGE_PROTOCOL}`,
        protocol: BRIDGE_PROTOCOL
      })
      return
    }
    const parsed = registerRequestSchema.safeParse(body)
    if (!parsed.success) throw new HttpError(400, `invalid register request: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`)
    const reg = parsed.data
    const projectPath = await canonicalProjectPath(reg.projectPath)
    if (this.server === null) throw new HttpError(503, 'bridge is not running')
    const now = this.deps.clock.now()
    const key = physicalProjectKey(reg.projectPath)

    let slot = [...this.slots.values()].find((s) => s.editor.sessionId === reg.sessionId) ?? null
    if (slot !== null) {
      this.releaseWaiter(slot)
      slot.key = key
      slot.editor = { ...this.editorFrom(reg, projectPath, slot.editor.editorId, slot.editor.connectedAt), activeScene: slot.editor.activeScene }
      slot.lastSeenMs = now
      for (const pending of slot.pending.values()) pending.sent = false
    } else {
      const editorId = 'ed_' + randomBytes(8).toString('hex')
      slot = { editor: this.editorFrom(reg, projectPath, editorId, new Date(now).toISOString()), key, pending: new Map(), waiter: null, waiterTimer: null, lastSeenMs: now }
      // one editor per project: a new session inherits the pending commands of the old one
      for (const old of [...this.slots.values()]) {
        if (old.key !== key) continue
        this.releaseWaiter(old)
        for (const [id, pending] of old.pending) {
          if (pending.handed && pending.command.type === 'import') {
            this.disarm(pending)
            pending.reject(new AppFailure(appError('cancelled', 'The Unity editor that was importing has disconnected', { messageZh: '正在导入的 Unity 编辑器已断开连接', messageJa: 'インポート中の Unity エディターとの接続が切れました', details: { commandId: id, reason: 'silent' } })))
            continue
          }
          pending.sent = false
          slot.pending.set(id, pending)
        }
        old.pending.clear()
        this.slots.delete(old.editor.editorId)
        this.emit('editorDisconnected', { ...old.editor }, 'replaced')
      }
      this.slots.set(editorId, slot)
    }

    const reply: RegisterResponse = {
      editorId: slot.editor.editorId,
      pollTimeoutSec: BRIDGE_POLL_TIMEOUT_SEC,
      appVersion: this.deps.host.appVersion,
      minPluginVersion: this.deps.host.minPluginVersion,
      latestPluginVersion: this.deps.host.bundledPluginVersion
    }
    this.sendJson(res, 200, reply)
    this.deps.log.info('bridge: editor registered', {
      editorId: slot.editor.editorId,
      project: slot.editor.projectPath,
      unity: slot.editor.unityVersion,
      plugin: slot.editor.pluginVersion
    })
    this.emit('editorConnected', { ...slot.editor })
    this.settleEditorWaiters(slot)
  }

  private editorFrom(reg: RegisterRequest, projectPath: string, editorId: string, connectedAt: string): ConnectedEditor {
    const folderName = path.basename(projectPath)
    return {
      editorId,
      sessionId: reg.sessionId,
      projectPath,
      projectName: reg.projectName.length > 0 && reg.projectName.toLowerCase() !== folderName.toLowerCase() ? reg.projectName : folderName,
      unityVersion: reg.unityVersion,
      isTuanjie: reg.isTuanjie,
      renderPipeline: reg.renderPipeline,
      colorSpace: reg.colorSpace,
      buildTarget: reg.buildTarget,
      pluginVersion: reg.pluginVersion,
      pid: reg.pid,
      gltfImporter: reg.gltfImporter,
      gltfImporterVersion: reg.gltfImporterVersion,
      importRoot: reg.importRoot,
      maxTextureSize: reg.maxTextureSize,
      state: reg.state,
      activeScene: '',
      connectedAt,
      needsUpgrade: compareVersions(reg.pluginVersion, this.deps.host.minPluginVersion) < 0
    }
  }

  private poll(slot: Slot, waitParam: string | null, res: http.ServerResponse): void {
    this.releaseWaiter(slot)
    const requested = waitParam === null || waitParam.length === 0 ? Number.NaN : Number(waitParam)
    const waitSec = Number.isFinite(requested) ? Math.min(Math.max(requested, 0), BRIDGE_POLL_MAX_SEC) : BRIDGE_POLL_TIMEOUT_SEC

    slot.waiter = res
    if (this.flush(slot)) return
    if (waitSec <= 0) {
      slot.waiter = null
      this.sendEmpty(res, BRIDGE_STATUS.noCommands)
      return
    }
    slot.waiterTimer = setTimeout(() => this.releaseWaiter(slot), waitSec * 1000)
    res.on('close', () => {
      if (slot.waiter !== res) return
      if (slot.waiterTimer !== null) clearTimeout(slot.waiterTimer)
      slot.waiter = null
      slot.waiterTimer = null
      slot.lastSeenMs = this.deps.clock.now()
    })
  }

  private flush(slot: Slot): boolean {
    const res = slot.waiter
    if (res === null) return false
    const unsent: Pending[] = []
    for (const pending of slot.pending.values()) {
      if (pending.sent || pending.suspended) continue
      if (pending.command.type === 'import' && this.importLedger !== null) {
        try {
          this.importLedger.handing(pending.command, { ...slot.editor })
        } catch (e) {
          this.deps.log.error('bridge: import command not recorded, stays queued', toAppError(e))
          continue
        }
      }
      unsent.push(pending)
    }
    if (unsent.length === 0) return false
    for (const pending of unsent) {
      pending.sent = true
      pending.handed = true
    }
    if (slot.waiterTimer !== null) clearTimeout(slot.waiterTimer)
    slot.waiter = null
    slot.waiterTimer = null
    slot.lastSeenMs = this.deps.clock.now()
    const reply: PollResponse = { commands: unsent.map((p) => p.command) }
    this.sendJson(res, 200, reply)
    return true
  }

  private releaseWaiter(slot: Slot): void {
    if (slot.waiterTimer !== null) clearTimeout(slot.waiterTimer)
    const res = slot.waiter
    slot.waiter = null
    slot.waiterTimer = null
    if (res !== null) {
      slot.lastSeenMs = this.deps.clock.now()
      this.sendEmpty(res, BRIDGE_STATUS.noCommands)
    }
  }

  private ack(slot: Slot, body: unknown, res: http.ServerResponse): void {
    const parsed = ackRequestSchema.safeParse(body)
    if (!parsed.success) throw new HttpError(400, `invalid ack: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`)
    const ack = parsed.data
    if (ack.deliveryId.length === 0) ack.deliveryId = this.commandDeliveries.get(ack.commandId) ?? ''
    // stored before the reply: the plugin clears its list on this answer
    if (isTerminalAck(ack.status) && this.importLedger !== null) {
      try {
        this.importLedger.answered(ack, { ...slot.editor })
      } catch (e) {
        this.deps.log.error('bridge: answer not stored', toAppError(e))
        this.sendJson(res, 503, { error: 'the answer could not be stored' })
        return
      }
    }

    const pending = slot.pending.get(ack.commandId)
    if (pending !== undefined) {
      if (isTerminalAck(ack.status)) {
        this.disarm(pending)
        slot.pending.delete(ack.commandId)
        pending.resolve(ack)
      } else {
        if (pending.timer !== null) clearTimeout(pending.timer)
        pending.timer = null
      }
    }
    // duplicate and late acks get 200 as well
    this.sendJson(res, 200, { ok: true })
    this.emit('ack', { ...slot.editor }, ack)
  }

  private state(slot: Slot, body: unknown, res: http.ServerResponse): void {
    const parsed = stateRequestSchema.safeParse(body)
    if (!parsed.success) throw new HttpError(400, `invalid state: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`)
    const s = parsed.data
    slot.editor = {
      ...slot.editor,
      state: s.state,
      activeScene: sceneName(s.activeScene),
      gltfImporter: s.gltfImporter,
      gltfImporterVersion: s.gltfImporterVersion,
      renderPipeline: s.renderPipeline
    }
    this.sendJson(res, 200, { ok: true })
    this.emit('editorState', { ...slot.editor })
    this.settleEditorWaiters(slot)
  }

  /** Sent on `EditorApplication.quitting`. A domain reload does not send it. */
  private bye(slot: Slot, body: unknown, res: http.ServerResponse): void {
    const parsed = byeRequestSchema.safeParse(body)
    this.sendJson(res, 200, { ok: true })
    this.deps.log.info('bridge: editor closed', {
      editorId: slot.editor.editorId,
      project: slot.editor.projectPath,
      reason: parsed.success ? parsed.data.reason : 'quit'
    })
    this.drop(slot, 'quit')
  }

  private async library(url: URL, res: http.ServerResponse): Promise<void> {
    const integer = (name: string, fallback: number, min: number, max: number): number => {
      const raw = url.searchParams.get(name)
      const n = raw === null || raw.length === 0 ? fallback : Number(raw)
      return Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), min), max) : fallback
    }
    const editorId = url.searchParams.get('editorId')
    let editor: ConnectedEditor | null = null
    if (editorId !== null && editorId.length > 0) editor = this.slots.get(editorId)?.editor ?? null
    else if (this.slots.size === 1) editor = [...this.slots.values()][0]?.editor ?? null
    const page = await this.deps.host.listLibrary(
      url.searchParams.get('q') ?? '',
      integer('offset', 0, 0, Number.MAX_SAFE_INTEGER),
      integer('limit', 100, 1, 200),
      editor === null ? null : { ...editor }
    )
    this.sendJson(res, 200, page)
  }

  private async deliveries(body: unknown, res: http.ServerResponse): Promise<void> {
    const parsed = deliveryRequestSchema.safeParse(body)
    if (!parsed.success) throw new HttpError(400, `invalid delivery request: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`)
    const slot = this.slots.get(parsed.data.editorId)
    if (slot === undefined) throw new HttpError(BRIDGE_STATUS.gone, 'unknown editor: register again')
    this.touch(slot)
    await this.deps.host.requestDelivery({ ...slot.editor }, parsed.data.assetId, parsed.data.placeInScene)
    this.sendJson(res, BRIDGE_STATUS.accepted, { accepted: true })
  }

  // liveness

  /** An editor with pending commands has `PENDING_GRACE_MS` to register again after a domain reload. */
  private dropSilentEditors(): void {
    const now = this.deps.clock.now()
    for (const slot of [...this.slots.values()]) {
      if (slot.waiter !== null) continue
      const silentMs = now - slot.lastSeenMs
      if (silentMs < BRIDGE_POLL_TIMEOUT_SEC * 1000 + LIVENESS_GRACE_MS) continue
      if (slot.pending.size > 0 && silentMs < PENDING_GRACE_MS) continue
      this.deps.log.info('bridge: editor timed out', { editorId: slot.editor.editorId, project: slot.editor.projectPath })
      this.drop(slot, 'silent')
    }
  }

  private drop(slot: Slot, reason: 'quit' | 'silent'): void {
    if (this.slots.get(slot.editor.editorId) !== slot) return
    this.releaseWaiter(slot)
    this.slots.delete(slot.editor.editorId)
    this.rejectPending(
      slot,
      (pending) =>
        new AppFailure(
          reason === 'quit'
            ? appError('cancelled', 'The Unity editor was closed', { messageZh: 'Unity 编辑器已关闭', messageJa: 'Unity エディターが閉じられました', details: { reason, handed: pending.handed } })
            : appError('cancelled', 'The Unity editor disconnected', { messageZh: 'Unity 编辑器已断开连接', messageJa: 'Unity エディターとの接続が切れました', details: { reason, handed: pending.handed } })
        )
    )
    this.emit('editorDisconnected', { ...slot.editor }, reason)
  }
}
