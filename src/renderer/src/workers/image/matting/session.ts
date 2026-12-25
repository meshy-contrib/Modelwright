// onnxruntime-web session of the bundled u2netp model, created on first use: WebGPU, then WASM.
// Static import: Vite's default worker format cannot code-split.

import * as ort from 'onnxruntime-web/webgpu'
import { PrepFailure } from '../errors'
import { progress, throwIfCancelled } from '../job'
import { MATTING } from '../thresholds'

type Ep = 'webgpu' | 'wasm'

const MAX_THREADS = 4

const state = {
  modelUrl: '',
  webgpu: false,
  model: null as Uint8Array | null,
  session: null as ort.InferenceSession | null,
  ep: null as Ep | null
}

function unavailable(detail: string): PrepFailure {
  return new PrepFailure(
    'matting_unavailable',
    { zh: '抠图模型加载失败，请改用纯色背景抠图或手动涂抹', en: 'Could not load the matting model. Use the plain background remover or the brush instead', ja: '切り抜きモデルを読み込めませんでした。単色背景の切り抜きか、手動で塗る方法をお使いください' },
    detail
  )
}

async function dropSession(): Promise<void> {
  const s = state.session
  state.session = null
  state.ep = null
  if (s) {
    try {
      await s.release()
    } catch {
      // already gone
    }
  }
}

/** The first message to a worker. */
export async function initMatting(cfg: { ortBaseUrl: string; modelUrl: string }): Promise<void> {
  state.modelUrl = cfg.modelUrl
  // more than one thread needs SharedArrayBuffer (cross-origin isolation)
  const isolated = (self as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated === true
  ort.env.wasm.numThreads = isolated ? Math.max(1, Math.min(MAX_THREADS, navigator.hardwareConcurrency || 1)) : 1
  ort.env.wasm.wasmPaths = cfg.ortBaseUrl
  ort.env.wasm.proxy = false // incompatible with WebGPU
  ort.env.logLevel = 'error'
  try {
    const gpu = (navigator as Navigator & { gpu?: GPU }).gpu
    state.webgpu = !!gpu && (await gpu.requestAdapter()) !== null
  } catch {
    state.webgpu = false
  }
}

async function loadModel(url: string): Promise<Uint8Array> {
  let res: Response
  try {
    res = await fetch(url)
  } catch (e) {
    throw unavailable(`fetch ${url}: ${String(e)}`)
  }
  if (!res.ok || !res.body) throw unavailable(`fetch ${url}: HTTP ${res.status}`)
  const total = Number(res.headers.get('Content-Length')) || 0
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.byteLength
    progress('model', total > 0 ? Math.min(1, received / total) : null)
    throwIfCancelled()
  }
  const bytes = new Uint8Array(received)
  let o = 0
  for (const c of chunks) {
    bytes.set(c, o)
    o += c.byteLength
  }
  return bytes
}

async function runOnce(session: ort.InferenceSession, input: Float32Array): Promise<Float32Array> {
  const S = MATTING.inputSize
  const tensor = new ort.Tensor('float32', input, [1, 3, S, S])
  const outputs = await session.run({ [session.inputNames[0]!]: tensor })
  const first = outputs[session.outputNames[0]!]
  if (!first) throw new Error('model returned no output')
  const data = (await first.getData()) as Float32Array
  // on WASM `data` is a view into the runtime's heap
  const out = data.slice(0, S * S)
  for (const name of session.outputNames) outputs[name]?.dispose()
  tensor.dispose()
  return out
}

async function createOn(ep: Ep, model: Uint8Array): Promise<ort.InferenceSession> {
  // ORT may take ownership of the buffer, a fallback session needs the model again
  const session = await ort.InferenceSession.create(model.slice(), { executionProviders: [ep], graphOptimizationLevel: 'all' })
  // warm-up: compiles the shaders and tests the backend
  try {
    await runOnce(session, new Float32Array(3 * MATTING.inputSize * MATTING.inputSize))
  } catch (e) {
    await session.release().catch(() => undefined)
    throw e
  }
  return session
}

async function ensureSession(): Promise<void> {
  if (state.session) return
  if (!state.model) state.model = await loadModel(state.modelUrl)
  throwIfCancelled()
  progress('session', null)
  const errors: string[] = []
  for (const ep of state.webgpu ? (['webgpu', 'wasm'] as const) : (['wasm'] as const)) {
    try {
      state.session = await createOn(ep, state.model)
      state.ep = ep
      return
    } catch (e) {
      errors.push(`${ep}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  throw unavailable(errors.join('; '))
}

/** NCHW input, returns the first output plane (320 × 320 floats). */
export async function infer(input: Float32Array): Promise<Float32Array> {
  await ensureSession()
  throwIfCancelled()
  try {
    return await runOnce(state.session!, input)
  } catch (e) {
    // the WebGPU device can be lost (driver reset, GPU switch): retry once on WASM
    if (state.ep !== 'webgpu') {
      await dropSession()
      throw unavailable(e instanceof Error ? e.message : String(e))
    }
    await dropSession()
    try {
      state.session = await createOn('wasm', state.model!)
      state.ep = 'wasm'
      return await runOnce(state.session, input)
    } catch (e2) {
      await dropSession()
      throw unavailable(e2 instanceof Error ? e2.message : String(e2))
    }
  }
}
