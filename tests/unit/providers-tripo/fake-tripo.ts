// In-process fake of the Tripo OpenAPI V3 as a `fetch` function: `{ code, data }` envelope, Bearer auth per region,
// bare-UUID task ids, result URLs re-signed on every task read, older ones answer 403.

import { randomUUID } from 'node:crypto'
import type { FetchLike } from '@main/net/types'

export const CN_HOST = 'openapi.tripo3d.com'
export const GLOBAL_HOST = 'openapi.tripo3d.ai'
export const CDN_HOST = 'openapi.cdn.tripo3d.com'

export type FakeRegion = 'cn' | 'global'

export interface RecordedRequest {
  method: string
  url: string
  host: string
  /** Without the `/v3` prefix on API hosts. */
  path: string
  query: URLSearchParams
  headers: Record<string, string>
  json: Record<string, unknown> | null
  form: FormData | null
  signal: AbortSignal | null
}

export interface FakeTask {
  task_id: string
  type: string
  status: string
  progress?: number
  input?: Record<string, unknown>
  /** `{sig}` in a URL is replaced with a fresh signature on every read. */
  output?: Record<string, unknown>
  credits_consumed?: number
  created_at?: string
  completed_at?: string
  error_code?: number
  error_message?: string
  /** A task is visible to its region and key only. */
  region: FakeRegion
  files: Record<string, Uint8Array>
  sig: number
}

/** `created` = the task is created all the same, the ambiguous 5xx case. */
export type CreateBehaviour = { status: number; code?: number; message?: string; created?: boolean }

const TYPE_BY_PATH: Record<string, string> = {
  '/generation/text-to-model': 'text_to_model',
  '/generation/image-to-model': 'image_to_model',
  '/generation/multiview-to-model': 'multiview_to_model',
  '/models/texture': 'texture_model',
  '/models/convert': 'convert_model',
  '/mesh/decimate': 'highpoly_to_lowpoly',
  '/mesh/segment': 'mesh_segmentation',
  '/animations/rig-check': 'animate_prerigcheck',
  '/animations/rig': 'animate_rig',
  '/animations/retarget': 'animate_retarget'
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-tripo-trace-id': `trace-${randomUUID()}` } })
}

function ok(data: unknown): Response {
  return json(200, { code: 0, status: 'success', data })
}

function fail(status: number, code: number, message: string): Response {
  return json(status, { code, status: 'error', message, suggestion: 'fake', request_id: `req_${code}` })
}

export class FakeTripo {
  /** null = the region rejects every key */
  keys: Record<FakeRegion, string | null> = { cn: 'tsk_cn_test', global: null }
  unreachable: Partial<Record<FakeRegion, unknown>> = {}
  balance = { balance: 1234.5, frozen: 20 }
  tasks = new Map<string, FakeTask>()
  /** Tokens of `POST /files`, in order. */
  uploads: Array<{ token: string; bytes: number }> = []
  requests: RecordedRequest[] = []
  listShape: 'map' | 'array' | 'bare' = 'map'
  /** Next creation POSTs in order, empty = ok. */
  createQueue: CreateBehaviour[] = []
  listQueue: Array<{ status: number; code: number; message: string }> = []
  cdnQueue: number[] = []
  /** Rows of `GET /account/usage`, newest first. */
  usage: Array<Record<string, unknown>> = []
  now: () => number = () => Date.now()

  readonly fetch: FetchLike = async (input, init) => this.handle(String(input), init ?? {})

  /** e.g. `calls('POST', '/tasks/list')` */
  calls(method: string, path?: string): RecordedRequest[] {
    return this.requests.filter((r) => r.method === method && (path === undefined || r.path === path))
  }

  creations(): RecordedRequest[] {
    return this.requests.filter((r) => r.method === 'POST' && r.path in TYPE_BY_PATH)
  }

  addTask(task: Partial<FakeTask> & { type: string }): FakeTask {
    const full: FakeTask = {
      task_id: randomUUID(),
      status: 'queued',
      region: 'cn',
      files: {},
      sig: 0,
      created_at: new Date(this.now()).toISOString(),
      ...task
    }
    this.tasks.set(full.task_id, full)
    return full
  }

  cdnUrl(taskId: string, file: string): string {
    return `https://${CDN_HOST}/${taskId}/${file}?sig={sig}`
  }

  /** `outputKeys`: output field -> file name. */
  succeed(taskId: string, files: Record<string, Uint8Array>, outputKeys: Record<string, string | string[]>, extra: Partial<FakeTask> = {}): void {
    const task = this.tasks.get(taskId)
    if (!task) throw new Error(`no fake task ${taskId}`)
    const output: Record<string, unknown> = { ...(extra.output ?? {}) }
    for (const [key, file] of Object.entries(outputKeys)) {
      output[key] = Array.isArray(file) ? file.map((f) => this.cdnUrl(taskId, f)) : this.cdnUrl(taskId, file)
    }
    Object.assign(task, { status: 'success', progress: 100, credits_consumed: 30, completed_at: new Date(this.now()).toISOString(), ...extra, output, files })
  }

  private view(task: FakeTask): Record<string, unknown> {
    task.sig += 1
    const sign = (value: unknown): unknown => {
      if (typeof value === 'string') return value.replace('{sig}', String(task.sig))
      if (Array.isArray(value)) return value.map(sign)
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sign(v)]))
      return value
    }
    const { region: _region, files: _files, sig: _sig, ...wire } = task
    return { ...wire, output: sign(task.output ?? {}) }
  }

  private record(url: string, init: RequestInit): RecordedRequest {
    const u = new URL(url)
    const headers: Record<string, string> = {}
    new Headers(init.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })
    let parsed: Record<string, unknown> | null = null
    if (typeof init.body === 'string') {
      try {
        parsed = JSON.parse(init.body) as Record<string, unknown>
      } catch {
        parsed = null
      }
    }
    const api = u.host === CN_HOST || u.host === GLOBAL_HOST
    const request: RecordedRequest = {
      method: (init.method ?? 'GET').toUpperCase(),
      url,
      host: u.host,
      path: api ? u.pathname.replace(/^\/v3/, '') : u.pathname,
      query: u.searchParams,
      headers,
      json: parsed,
      form: init.body instanceof FormData ? init.body : null,
      signal: init.signal ?? null
    }
    this.requests.push(request)
    return request
  }

  private async handle(url: string, init: RequestInit): Promise<Response> {
    const req = this.record(url, init)
    if (req.signal?.aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' })

    if (req.host === CDN_HOST) return this.cdn(req)

    const region: FakeRegion | null = req.host === CN_HOST ? 'cn' : req.host === GLOBAL_HOST ? 'global' : null
    if (region === null) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } })
    if (region in this.unreachable) throw this.unreachable[region]

    const key = this.keys[region]
    if (key === null || req.headers['authorization'] !== `Bearer ${key}`) {
      return fail(401, 2, 'Authentication required')
    }

    if (req.method === 'GET' && req.path === '/account/balance') return ok(this.balance)
    if (req.method === 'GET' && req.path === '/account/usage') {
      const limit = Number(req.query.get('limit') ?? 50)
      const offset = Number(req.query.get('offset') ?? 0)
      return ok(this.usage.slice(offset, offset + limit))
    }
    if (req.method === 'POST' && req.path === '/files') {
      const file = req.form?.get('file')
      if (!(file instanceof Blob)) return fail(400, 1003, 'multipart field "file" missing')
      const token = `file_${randomUUID()}`
      this.uploads.push({ token, bytes: file.size })
      return ok({ file_token: token })
    }
    if (req.method === 'POST' && req.path === '/tasks/list') return this.list(req, region)
    if (req.method === 'GET' && req.path.startsWith('/tasks/')) {
      const task = this.tasks.get(decodeURIComponent(req.path.slice('/tasks/'.length)))
      if (!task || task.region !== region) return fail(404, 2001, 'Task not found')
      return ok(this.view(task))
    }
    if (req.method === 'POST' && req.path in TYPE_BY_PATH) return this.create(req, region)
    return fail(404, 4001, 'Route does not exist')
  }

  private create(req: RecordedRequest, region: FakeRegion): Response {
    const behaviour = this.createQueue.shift()
    const make = (): FakeTask => this.addTask({ type: TYPE_BY_PATH[req.path] as string, region, input: req.json ?? {} })
    if (behaviour) {
      if (behaviour.created) make()
      return fail(behaviour.status, behaviour.code ?? 1000, behaviour.message ?? 'fake failure')
    }
    const task = make()
    return ok({ task_id: task.task_id, type: task.type, status: 'queued' })
  }

  private list(req: RecordedRequest, region: FakeRegion): Response {
    const behaviour = this.listQueue.shift()
    if (behaviour) return fail(behaviour.status, behaviour.code, behaviour.message)
    const ids = Array.isArray(req.json?.['task_ids']) ? (req.json['task_ids'] as string[]) : []
    if (ids.length > 100) return fail(400, 1004, 'too many task ids')
    const found: Record<string, unknown> = {}
    const missed: string[] = []
    for (const id of ids) {
      const task = this.tasks.get(id)
      if (task && task.region === region) found[id] = this.view(task)
      else missed.push(id)
    }
    if (this.listShape === 'map') return ok({ tasks: found, missed })
    if (this.listShape === 'array') return ok({ tasks: Object.values(found) })
    return ok(Object.values(found))
  }

  private cdn(req: RecordedRequest): Response {
    if (req.headers['authorization'] !== undefined) return new Response('the API key was sent to the CDN', { status: 400 })
    const forced = this.cdnQueue.shift()
    if (forced !== undefined) return new Response('denied', { status: forced })
    const [, taskId, file] = req.path.split('/')
    const task = taskId ? this.tasks.get(taskId) : undefined
    const bytes = task && file ? task.files[file] : undefined
    if (!task || !bytes) return new Response('not found', { status: 404 })
    if (req.query.get('sig') !== String(task.sig)) return new Response('signature expired', { status: 403 })
    return new Response(Buffer.from(bytes), { status: 200, headers: { 'content-type': 'application/octet-stream' } })
  }
}
