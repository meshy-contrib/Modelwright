// In-process fake of Hunyuan 3D on TokenHub as a `fetch` function: one host per region and a key that is valid on its
// own site only; `GET /models`, `POST /api/3d/submit` and `POST /api/3d/query` with the model id in the body. A refusal
// is a non-2xx answer with an `error` object; a failed or unknown job is HTTP 200 with `status: "failed"`. Result links
// point at the object store and are served here too.

import { strToU8 } from 'fflate'
import { fbxBytes, glbBytes, pngBytes, zipBytes } from '../providers-tripo/helpers'

export const CN = 'https://tokenhub.tencentmaas.com/v1'
export const GLOBAL = 'https://tokenhub-intl.tencentmaas.com/v1'
const STORE = 'https://hunyuan-prod-1258344699.cos.ap-guangzhou.tencentcos.cn'
const HOSTS: Record<string, 'cn' | 'global'> = { 'tokenhub.tencentmaas.com': 'cn', 'tokenhub-intl.tencentmaas.com': 'global' }
const MODELS = ['hy-3d-3.1', 'hy-3d-rigging']

export interface RecordedRequest {
  region: 'cn' | 'global' | 'store'
  url: string
  action: 'models' | 'submit' | 'query' | 'file'
  /** `model` of a submit or query body. */
  model: string
  headers: Record<string, string>
  body: Record<string, unknown>
}

export interface FakeJob {
  id: string
  model: string
  body: Record<string, unknown>
  status: string
  errorCode: string
  errorMessage: string
}

type Forced = { status: number; body: unknown } | { throws: unknown }

function reply(status: number, body: unknown): Response {
  return new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

export class FakeHunyuan {
  readonly requests: RecordedRequest[] = []
  readonly jobs = new Map<string, FakeJob>()
  apiKey = 'sk-test-tokenhub-cn-00000000001'
  /** Made on the international site: refused on the China site. */
  globalKey = 'sk-test-tokenhub-intl-0000000002'
  /** Switched on in the console; a model that is not is refused with 401006. */
  readonly enabled = new Set<string>(MODELS)
  /** Answers to the next creations, in place of the real ones. */
  forcedSubmits: Forced[] = []
  now = Date.UTC(2026, 9, 9, 9, 0, 0)
  /** Files of the object store, by the ending of their name. */
  readonly files = new Map<string, Uint8Array>([
    ['.glb', glbBytes()],
    ['.fbx', fbxBytes()],
    ['.png', pngBytes()],
    ['.zip', zipBytes({ 'model.obj': strToU8('# obj\nmtllib material.mtl\nv 0 0 0\n'), 'material.mtl': strToU8('newmtl m\nmap_Kd texture.png\n'), 'texture.png': pngBytes() })]
  ])
  private counter = 0

  calls(action: RecordedRequest['action']): RecordedRequest[] {
    return this.requests.filter((request) => request.action === action)
  }

  set(id: string, patch: Partial<FakeJob>): void {
    const job = this.jobs.get(id)
    if (job === undefined) throw new Error(`fake: no job ${id}`)
    Object.assign(job, patch)
  }

  private refuse(status: number, code: string, message: string, messageZh: string, type = 'invalid_request_error'): Response {
    return reply(status, { error: { code, type, message, message_zh: messageZh, source: 'tokenhub', request_id: 'req-0001' } })
  }

  readonly fetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input))
    const headers: Record<string, string> = {}
    new Headers(init?.headers).forEach((value, key) => {
      headers[key.toLowerCase()] = value
    })
    if (url.origin === STORE) {
      this.requests.push({ region: 'store', url: url.toString(), action: 'file', model: '', headers, body: {} })
      const bytes = [...this.files].find(([ending]) => url.pathname.endsWith(ending))?.[1]
      return bytes === undefined ? new Response(null, { status: 404 }) : new Response(Buffer.from(bytes), { status: 200 })
    }
    const region = HOSTS[url.host]
    if (region === undefined) return new Response(null, { status: 404 })
    const body = typeof init?.body === 'string' && init.body.length > 0 ? (JSON.parse(init.body) as Record<string, unknown>) : {}
    const path = url.pathname.replace(/^\/v1(?=\/)/, '')
    const action = path === '/models' ? 'models' : path === '/api/3d/submit' ? 'submit' : 'query'
    const model = typeof body.model === 'string' ? body.model : ''
    this.requests.push({ region, url: url.toString(), action, model, headers, body })
    if (init?.signal?.aborted === true) throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })

    const forced = action === 'submit' ? this.forcedSubmits.shift() : undefined
    if (forced !== undefined) {
      if ('throws' in forced) throw forced.throws
      return reply(forced.status, forced.body)
    }
    if (headers.authorization !== `Bearer ${region === 'global' ? this.globalKey : this.apiKey}`) return this.refuse(401, '401001', 'Invalid API key', 'API Key 无效或不属于当前站点', 'authentication_error')
    if (action === 'models') return reply(200, { object: 'list', data: MODELS.map((id) => ({ id, object: 'model', owned_by: 'tencent' })) })
    if (action === 'query') return this.query(model, String(body.id ?? ''))
    if (!this.enabled.has(model)) return this.refuse(401, '401006', `service ${model} not enabled`, '该模型尚未开通，请在启用管理中领取免费额度或开通后付费')
    return this.create(model, body)
  }

  /** Creates the job the way the service does, whatever is answered afterwards. */
  create(model: string, body: Record<string, unknown>): Response {
    this.counter += 1
    const id = `13572372333116${String(this.counter).padStart(5, '0')}`
    this.jobs.set(id, { id, model, body, status: 'queued', errorCode: '', errorMessage: '' })
    return reply(200, { id, object: '3d.job', model, status: 'queued', request_id: 'req-0002', created_at: Math.floor(this.now / 1000) })
  }

  private query(model: string, id: string): Response {
    const job = this.jobs.get(id)
    if (job === undefined || job.model !== model) {
      return reply(200, { id, object: '3d.job', model, status: 'failed', request_id: 'req-0003', error: { code: 'FailedOperation.JobNotFound', type: 'failed_operation', message: 'job not found', message_zh: '任务不存在或已过期' } })
    }
    const base: Record<string, unknown> = { id: job.id, object: '3d.job', model: job.model, status: job.status, request_id: 'req-0004', created_at: Math.floor(this.now / 1000) }
    if (job.status === 'failed') base.error = { code: job.errorCode, type: 'failed_operation', message: job.errorMessage, message_zh: job.errorMessage }
    if (job.status !== 'completed') return reply(200, base)
    const link = (name: string): string => `${STORE}/3d/output/${job.id}/${name}?q-sign-algorithm=sha1&q-ak=AKIDcos&q-signature=s1gn4tur3`
    const preview = link('preview.png')
    base.completed_at = Math.floor(this.now / 1000)
    base.data =
      job.model === 'hy-3d-rigging'
        ? [{ type: 'fbx', url: link('rigged.fbx'), preview_image_url: '' }]
        : [
            // the OBJ comes as an archive; a white model has the GLB only
            ...(job.body.generate_type === 'Geometry' ? [] : [{ type: 'obj', url: link('model_obj.zip'), preview_image_url: preview }]),
            { type: 'glb', url: link('model.glb'), preview_image_url: preview }
          ]
    return reply(200, base)
  }
}
