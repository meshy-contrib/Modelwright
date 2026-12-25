// GLB / glTF (Draco, KTX2, meshopt), FBX and OBJ, from a URL or from bytes. What the Content-Security-Policy needs:
//   script-src   'wasm-unsafe-eval'       Draco / Basis / meshopt compile WebAssembly
//   worker-src   blob:                    DRACOLoader and KTX2Loader start their workers from blob: URLs
//   connect-src  m3d-asset: blob: data:   GLTFLoader fetches embedded textures and base64 payloads
//   img-src      m3d-asset: blob: data:   FBX / OBJ textures load through <img>
import * as THREE from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import type { GLTF, GLTFParser } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { TGALoader } from 'three/addons/loaders/TGALoader.js'
import { decodeText, referenceFileName } from '@shared/domain/asset'
import { shownImageOf } from '@shared/mesh/glbImagePatch'
import type { GltfTextureLike } from '@shared/mesh/glbImagePatch'
import { acceptFileSpeeds } from './clipSpeed'
import { collectMaterialTextures, disposeObjectTree, disposeTexture } from './dispose'
import { checkFbxAnimationCurves } from './fbxCurves'
import { extractFbxPolygons, isBinaryFbx } from './fbxPolygons'
import { clipsOnTakes } from './fbxTakes'
import type { FbxPolygonData } from './fbxPolygons'
import type { PolygonWorkerReply } from './fbxPolygons.worker'
import { ViewerError } from './types'
import type { LoadOptions, LoadProgress, ModelFormat, ModelSource } from './types'

export interface LoadedModel {
  root: THREE.Group
  animations: THREE.AnimationClip[]
  format: ModelFormat
  fileBytes: number
  fbxPolygons: FbxPolygonData | null
  failedResources: string[]
}

// decoders

// rejects at import where WebAssembly is blocked; GLTFLoader awaits `ready` again when a file needs it
MeshoptDecoder.ready.catch(() => undefined)

const DECODER_START_TIMEOUT_MS = 10_000
const DECODER_RETRY_AFTER_MS = 30_000
const NO_ANSWER = `${DECODER_START_TIMEOUT_MS / 1000} 秒内没有响应`

/** One triangle as a Draco 2.2 bitstream (sequential encoding, raw float positions), 61 bytes. */
const DRACO_PROBE = 'RFJBQ08CAgEAAAABAwEAAQIBAQAJAwAAAAAAAAAAAAAAAAAAAAAAgD8AAAAAAAAAAAAAAAAAAIA/AAAAAA=='
/** 4 x 4 UASTC texture in a KTX2 container (one block), 176 bytes. Runs the Basis transcoder. */
const KTX2_PROBE =
  'q0tUWCAyMLsNChoKAAAAAAEAAAAEAAAABAAAAAAAAAAAAAAAAQAAAAEAAAAAAAAAaAAAACwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACgAAAAAAAAABAAAAAAAAAAEAAAAAAAAAAsAAAAAAAAAAIAKACmAQIAAwMAABAAAAAAAAAAAAB/AAAAAAAAAAAA/////wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA='

interface DecoderState {
  ready: Promise<void>
  failedAt: number | null
}

let sharedDraco: DRACOLoader | null = null
let sharedKtx2: KTX2Loader | null = null
let dracoState: DecoderState | null = null
let ktx2State: DecoderState | null = null

function base64ToBuffer(text: string): ArrayBuffer {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes.buffer
}

function decoderBaseUrl(): string {
  const documentUrl = typeof document !== 'undefined' ? document.baseURI : globalThis.location.href
  return new URL(`${import.meta.env.BASE_URL}vendor/`, documentUrl).href
}

function getDracoLoader(): DRACOLoader {
  if (!sharedDraco) {
    sharedDraco = new DRACOLoader()
    sharedDraco.setDecoderPath(`${decoderBaseUrl()}draco/`)
    sharedDraco.setWorkerLimit(2)
  }
  return sharedDraco
}

/** One instance for all renderers, `detectSupport` reads the GPU's texture formats only. */
function getKtx2Loader(renderer: THREE.WebGLRenderer): KTX2Loader {
  if (!sharedKtx2) {
    sharedKtx2 = new KTX2Loader()
    sharedKtx2.setTranscoderPath(`${decoderBaseUrl()}basis/`)
    sharedKtx2.detectSupport(renderer)
  }
  return sharedKtx2
}

/** DRACOLoader and KTX2Loader have no error path for a worker that cannot start: decode a tiny file first. */
function probeDecoder(label: string, decode: (done: () => void, fail: (reason: unknown) => void) => void, kill: () => void): DecoderState {
  const state: DecoderState = { ready: Promise.resolve(), failedAt: null }
  state.ready = new Promise<void>((resolve, reject) => {
    let settled = false
    const fail = (reason: unknown): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      state.failedAt = performance.now()
      kill()
      const detail = reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : ((reason as { error?: string } | null)?.error ?? '')
      const seconds = DECODER_START_TIMEOUT_MS / 1000
      const detailEn = reason === NO_ANSWER ? `no answer within ${seconds} s` : detail
      const detailJa = reason === NO_ANSWER ? `${seconds} 秒以内に応答なし` : detail
      reject(
        new ViewerError(
          'parse',
          {
            zh: `${label} 解码器无法启动${detail ? `（${detail}）` : ''}。请重启模匠，如仍失败请重新安装。`,
            en: `The ${label} decoder could not start${detailEn ? ` (${detailEn})` : ''}. Restart Modelwright. If it still fails, reinstall it.`,
            ja: `${label} デコーダーを起動できませんでした${detailJa ? `（${detailJa}）` : ''}。Modelwright を再起動してください。解決しない場合は再インストールしてください。`
          },
          { cause: reason }
        )
      )
    }
    const timer = setTimeout(() => fail(NO_ANSWER), DECODER_START_TIMEOUT_MS)
    try {
      decode(() => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve()
      }, fail)
    } catch (error) {
      fail(error)
    }
  })
  state.ready.catch(() => undefined)
  return state
}

function reusable(state: DecoderState | null): state is DecoderState {
  return state !== null && (state.failedAt === null || performance.now() - state.failedAt < DECODER_RETRY_AFTER_MS)
}

function ensureDracoDecoder(): Promise<void> {
  if (!reusable(dracoState)) {
    const loader = getDracoLoader()
    dracoState = probeDecoder(
      'Draco',
      (done, fail) => {
        loader.parse(
          base64ToBuffer(DRACO_PROBE),
          (geometry) => {
            geometry.dispose()
            done()
          },
          fail
        )
      },
      () => {
        loader.dispose()
        if (sharedDraco === loader) sharedDraco = null
      }
    )
  }
  return dracoState.ready
}

function ensureKtx2Decoder(renderer: THREE.WebGLRenderer): Promise<void> {
  if (!reusable(ktx2State)) {
    const loader = getKtx2Loader(renderer)
    ktx2State = probeDecoder(
      'KTX2 / Basis',
      (done, fail) => {
        loader.parse(
          base64ToBuffer(KTX2_PROBE),
          (texture) => {
            texture.dispose()
            done()
          },
          fail
        )
      },
      () => {
        loader.dispose()
        if (sharedKtx2 === loader) sharedKtx2 = null
      }
    )
  }
  return ktx2State.ready
}

// format detection

function extensionOf(url: string): string {
  const clean = url.split(/[?#]/)[0] ?? ''
  const dot = clean.lastIndexOf('.')
  return dot >= 0 ? clean.slice(dot + 1).toLowerCase() : ''
}

function formatFromExtension(ext: string): ModelFormat | null {
  return ext === 'glb' || ext === 'gltf' || ext === 'fbx' || ext === 'obj' ? ext : null
}

export function detectModelFormat(buffer: ArrayBuffer, nameOrUrl?: string): ModelFormat | null {
  const bytes = new Uint8Array(buffer, 0, Math.min(buffer.byteLength, 2048))
  if (bytes.length >= 4 && bytes[0] === 0x67 && bytes[1] === 0x6c && bytes[2] === 0x54 && bytes[3] === 0x46) return 'glb' // "glTF"
  if (isBinaryFbx(buffer)) return 'fbx'
  const head = new TextDecoder().decode(bytes)
  if (/^\uFEFF?\s*\{/.test(head)) return 'gltf'
  if (/^\s*;\s*FBX|FBXHeaderExtension/.test(head)) return 'fbx'
  const byName = nameOrUrl ? formatFromExtension(extensionOf(nameOrUrl)) : null
  if (byName) return byName
  if (/^(?:#[^\n]*\n|\s)*(?:v|vn|vt|o|g|mtllib|usemtl|f)\s/.test(head)) return 'obj'
  return null
}

function gltfJsonText(buffer: ArrayBuffer, format: ModelFormat): string {
  if (format === 'gltf') return new TextDecoder().decode(buffer)
  if (buffer.byteLength < 20) return ''
  const view = new DataView(buffer)
  if (view.getUint32(16, true) !== 0x4e4f534a) return '' // "JSON"
  const length = Math.min(view.getUint32(12, true), buffer.byteLength - 20)
  return new TextDecoder().decode(new Uint8Array(buffer, 20, length))
}

// download

function abortError(): ViewerError {
  return new ViewerError('aborted', { zh: '模型加载已取消', en: 'Model loading was canceled', ja: 'モデルの読み込みをキャンセルしました' })
}

/** Rejects (`aborted`) as soon as the signal fires, even when `work` hangs. A late result goes to `discard`. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined, discard?: (late: T) => void): Promise<T> {
  if (!signal) return work
  return new Promise<T>((resolve, reject) => {
    let aborted = signal.aborted
    const onAbort = (): void => {
      aborted = true
      reject(abortError())
    }
    if (aborted) reject(abortError())
    else signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        if (aborted) discard?.(value)
        else resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        if (!aborted) reject(error)
      }
    )
  })
}

async function fetchBytes(url: string, signal: AbortSignal | undefined, onProgress: ((p: LoadProgress) => void) | undefined): Promise<ArrayBuffer> {
  let response: Response
  try {
    response = await fetch(url, signal ? { signal } : undefined)
  } catch (cause) {
    if (signal?.aborted) throw abortError()
    throw unreadable(url, cause)
  }
  if (!response.ok) throw unreadable(url, new Error(`HTTP ${response.status}`))
  const length = Number(response.headers.get('content-length'))
  const total = Number.isFinite(length) && length > 0 ? length : null
  const body = response.body
  try {
    if (!body) return await response.arrayBuffer()
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let received = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      received += value.byteLength
      onProgress?.({ fraction: total ? Math.min(received / total, 1) * 0.9 : null })
    }
    const out = new Uint8Array(received)
    let offset = 0
    for (const chunk of chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return out.buffer
  } catch (cause) {
    if (signal?.aborted) throw abortError()
    throw new ViewerError('network', { zh: `模型文件读取中断：${resourceName(url)}`, en: `Reading the model file was interrupted: ${resourceName(url)}`, ja: `モデルファイルの読み取りが中断されました：${resourceName(url)}` }, { cause })
  }
}

function unreadable(url: string, cause: unknown): ViewerError {
  const name = resourceName(url)
  return new ViewerError('network', { zh: `无法读取模型文件 ${name}，文件可能已被移动或删除。`, en: `The model file ${name} cannot be read. It may have been moved or deleted.`, ja: `モデルファイル ${name} を読み取れません。移動または削除された可能性があります。` }, { cause })
}

function resourceName(url: string): string {
  if (url.startsWith('blob:')) return '(embedded image)'
  if (url.startsWith('data:')) return '(data: URI)'
  const clean = url.split(/[?#]/)[0] ?? url
  const tail = clean.slice(clean.lastIndexOf('/') + 1)
  try {
    return decodeURIComponent(tail) || url
  } catch {
    return tail || url
  }
}

// post-processing shared by the loaders

type LegacyMaterial = THREE.MeshPhongMaterial | THREE.MeshLambertMaterial

function isLegacyMaterial(m: THREE.Material): m is LegacyMaterial {
  return (m as THREE.MeshPhongMaterial).isMeshPhongMaterial === true || (m as THREE.MeshLambertMaterial).isMeshLambertMaterial === true
}

/** Phong / Lambert -> standard, for image-based lighting. Roughness from shininess with Blender's mapping. */
function toStandardMaterial(source: LegacyMaterial): THREE.MeshStandardMaterial {
  const phong = source as THREE.MeshPhongMaterial
  const shininess = phong.isMeshPhongMaterial ? phong.shininess : 10
  const target = new THREE.MeshStandardMaterial({
    name: source.name,
    color: source.color,
    map: source.map,
    opacity: source.opacity,
    transparent: source.transparent,
    alphaTest: source.alphaTest,
    alphaMap: source.alphaMap,
    side: source.side,
    vertexColors: source.vertexColors,
    emissive: source.emissive,
    emissiveMap: source.emissiveMap,
    emissiveIntensity: source.emissiveIntensity,
    normalMap: source.normalMap,
    bumpMap: source.bumpMap,
    bumpScale: source.bumpScale,
    aoMap: source.aoMap,
    aoMapIntensity: source.aoMapIntensity,
    flatShading: source.flatShading,
    depthWrite: source.depthWrite,
    depthTest: source.depthTest,
    visible: source.visible,
    metalness: 0,
    roughness: THREE.MathUtils.clamp(1 - Math.sqrt(Math.max(shininess, 0) / 100), 0.08, 1)
  })
  target.normalScale.copy(source.normalScale)
  target.userData = { ...source.userData }
  // specular / environment maps have no slot in the PBR material and are released
  const kept = new Set<THREE.Texture>()
  collectMaterialTextures(target, kept)
  const all = new Set<THREE.Texture>()
  collectMaterialTextures(source, all)
  for (const t of all) if (!kept.has(t)) disposeTexture(t)
  source.dispose()
  return target
}

function finalizeLegacyScene(scene: THREE.Object3D): void {
  const converted = new Map<THREE.Material, THREE.Material>()
  const convert = (m: THREE.Material): THREE.Material => {
    if (!isLegacyMaterial(m)) return m
    let out = converted.get(m)
    if (!out) {
      out = toStandardMaterial(m)
      converted.set(m, out)
    }
    return out
  }
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    if (!mesh.geometry.getAttribute('normal')) mesh.geometry.computeVertexNormals()
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(convert) : convert(mesh.material)
  })
}

function dropBrokenTextures(scene: THREE.Object3D): void {
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const record = material as unknown as Record<string, unknown>
      for (const key of Object.keys(record)) {
        const value = record[key] as THREE.Texture | null | undefined
        if (value && value.isTexture === true && !value.image && !(value as THREE.CompressedTexture).isCompressedTexture) {
          record[key] = null
          value.dispose()
          material.needsUpdate = true
        }
      }
    }
  })
}

/** Meshes can be children of a light or camera node. */
function hideLightsAndCameras(scene: THREE.Object3D): void {
  scene.traverse((object) => {
    if ((object as THREE.Light).isLight !== true && (object as THREE.Camera).isCamera !== true) return
    if (object.getObjectByProperty('isMesh', true) === undefined) object.visible = false
    else object.layers.disableAll()
  })
}

/** Metres per unit. UnitScaleFactor = centimetres per unit; absent = centimetres, the FBX default. */
function resolveFbxScale(unitScaleFactor: number | undefined): number {
  const factor = typeof unitScaleFactor === 'number' && Number.isFinite(unitScaleFactor) && unitScaleFactor > 0 ? unitScaleFactor : 1
  return factor / 100
}

interface ManagerTracker {
  settled: () => Promise<void>
  failed: string[]
}

function trackManager(manager: THREE.LoadingManager): ManagerTracker {
  let started = false
  let resolve: (() => void) | null = null
  let finished = false
  const failed: string[] = []
  manager.onStart = () => {
    started = true
    finished = false
  }
  manager.onLoad = () => {
    finished = true
    resolve?.()
  }
  manager.onError = (url) => {
    failed.push(url)
  }
  return {
    failed,
    settled: () =>
      new Promise<void>((done) => {
        if (!started || finished) done()
        else resolve = done
      })
  }
}

interface GltfTextureDef {
  name?: string
  sampler?: number
  source?: number
  extensions?: Record<string, { source?: number } | undefined>
}
interface GltfImageDef {
  name?: string
  uri?: string
  bufferView?: number
}

/** GLTFLoader swallows texture failures, but its texture cache keeps an entry that resolves to `null`. */
async function failedGltfTextures(parser: GLTFParser): Promise<string[]> {
  const json = parser.json as { textures?: GltfTextureDef[]; images?: GltfImageDef[] }
  const cache = (parser as unknown as { textureCache?: Record<string, Promise<THREE.Texture | null> | undefined> }).textureCache
  if (!cache || !json.textures || !json.images) return []
  const failed = new Set<string>()
  for (const [index, texture] of json.textures.entries()) {
    const sources = [texture.source, ...Object.values(texture.extensions ?? {}).map((e) => e?.source)]
    for (const source of sources) {
      const image = source === undefined ? undefined : json.images[source]
      if (!image) continue
      const pending = cache[`${String(image.uri || image.bufferView)}:${String(texture.sampler)}`] // GLTFLoader's key
      if (!pending || (await pending) !== null) continue
      failed.add(texture.name || image.name || (image.uri && !image.uri.startsWith('data:') ? resourceName(image.uri) : `image ${source} (texture ${index})`))
    }
  }
  return [...failed]
}

/** The blob: URLs `work` created, which FBXLoader does not revoke. `work` has to be synchronous. */
function captureObjectUrls<T>(work: () => T): { value: T; urls: string[] } {
  const urls: string[] = []
  const original = URL.createObjectURL
  URL.createObjectURL = (object: Blob | MediaSource): string => {
    const url = original.call(URL, object)
    urls.push(url)
    return url
  }
  try {
    return { value: work(), urls }
  } catch (error) {
    for (const url of urls) URL.revokeObjectURL(url)
    throw error
  } finally {
    URL.createObjectURL = original
  }
}

const YIELD_BEFORE_SYNC_PARSE_BYTES = 512 * 1024

/** After the next presented frame, or 50 ms when no frames are produced (hidden window). */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const fallback = setTimeout(resolve, 50)
    requestAnimationFrame(() => {
      clearTimeout(fallback)
      setTimeout(resolve, 0)
    })
  })
}

function nextTask(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

// FBX polygon topology (off the main thread for large files)

const POLYGON_WORKER_MIN_BYTES = 1024 * 1024

function extractPolygonsInWorker(buffer: ArrayBuffer, signal: AbortSignal | undefined): Promise<FbxPolygonData> {
  return new Promise<FbxPolygonData>((resolve, reject) => {
    const worker = new Worker(new URL('./fbxPolygons.worker.ts', import.meta.url), { type: 'module' })
    const finish = (settle: () => void): void => {
      worker.terminate()
      signal?.removeEventListener('abort', onAbort)
      settle()
    }
    const onAbort = (): void => finish(() => reject(abortError()))
    worker.onmessage = (event: MessageEvent<PolygonWorkerReply>) => {
      const reply = event.data
      finish(() => (reply.ok ? resolve(reply.data) : reject(new Error(reply.message))))
    }
    worker.onerror = (event) => finish(() => reject(new Error(event.message)))
    signal?.addEventListener('abort', onAbort, { once: true })
    worker.postMessage(buffer) // structured clone: FBXLoader needs the bytes at the same time
  })
}

async function readFbxPolygons(buffer: ArrayBuffer, signal: AbortSignal | undefined): Promise<FbxPolygonData | null> {
  try {
    return buffer.byteLength >= POLYGON_WORKER_MIN_BYTES ? await extractPolygonsInWorker(buffer, signal) : extractFbxPolygons(buffer)
  } catch (cause) {
    if (!(cause instanceof ViewerError && cause.code === 'aborted')) {
      console.warn('[viewer] FBX polygons not readable, using the triangle wireframe', cause)
    }
    return null
  }
}

// FBX / OBJ side files (pictures, material files)

/** As ImageBitmap: GLTFExporter and the canvas tools cannot draw the DataTexture of TGALoader. */
class TgaPictureLoader extends THREE.Loader<THREE.Texture> {
  override load(url: string, onLoad?: (texture: THREE.Texture) => void, _onProgress?: unknown, onError?: (error: unknown) => void): THREE.Texture {
    const texture = new THREE.Texture()
    texture.flipY = false // no effect on an ImageBitmap, flipped below
    // FBXLoader unsets the path for an embedded picture
    const file = `${this.path ?? ''}${url}`
    this.manager.itemStart(file)
    new TGALoader(this.manager)
      .loadAsync(file)
      .then(({ image }) => {
        const pixels = new Uint8ClampedArray(image.data as Uint8Array)
        // some programs leave an unused alpha channel at 0, a canvas then draws black
        if (pixels.every((value, i) => i % 4 !== 3 || value === 0)) for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255
        return createImageBitmap(new ImageData(pixels, image.width, image.height), { imageOrientation: 'flipY', premultiplyAlpha: 'none' })
      })
      .then((bitmap) => {
        texture.image = bitmap
        texture.needsUpdate = true
        onLoad?.(texture)
      })
      .catch((error: unknown) => {
        this.manager.itemError(this.manager.resolveURL(file))
        onError?.(error)
      })
      .finally(() => this.manager.itemEnd(file))
    return texture
  }
}

/** A reference (`../maps/wood #1.png`) is loaded by its file name from `resourcePath`. */
export function sideFileByName(resourcePath: string): (url: string) => string {
  return (url) => {
    if (!url.startsWith(resourcePath)) return url
    const ref = url.slice(resourcePath.length)
    if (/^(data|blob):/i.test(ref)) return url
    const name = referenceFileName(ref)
    return name.length === 0 ? url : resourcePath + encodeURIComponent(name)
  }
}

/** From the `mtllib` files, else the material file with the model's name. `missing` = named but not there. */
async function objMaterials(
  text: string,
  resourcePath: string,
  modelUrl: string | null,
  manager: THREE.LoadingManager,
  signal: AbortSignal | undefined
): Promise<{ creator: MTLLoader.MaterialCreator | null; missing: string[] } | null> {
  // the library protocol answers 204 for a missing optional file
  const fetchText = async (name: string): Promise<string | null> => {
    try {
      const response = await fetch(`${resourcePath}${encodeURIComponent(name)}?ifPresent`, signal === undefined ? {} : { signal })
      return response.status === 200 ? decodeText(await response.arrayBuffer()) : null
    } catch (error) {
      if (signal?.aborted) throw abortError()
      void error
      return null
    }
  }
  const lines = [...new Set([...text.matchAll(/^[ \t]*mtllib[ \t]+(.*)$/gm)].map((match) => match[1]!.trimEnd()).filter((line) => line.length > 0))]
  const texts: string[] = []
  const missing: string[] = []
  for (const line of lines) {
    const whole = await fetchText(referenceFileName(line))
    if (whole !== null) {
      texts.push(whole)
      continue
    }
    const parts = line.split(/\s+/).filter((part) => part.length > 0)
    if (parts.length <= 1) {
      missing.push(referenceFileName(line))
      continue
    }
    for (const part of parts) {
      const one = await fetchText(referenceFileName(part))
      if (one !== null) texts.push(one)
      else missing.push(referenceFileName(part))
    }
  }
  if (lines.length === 0 && modelUrl !== null) {
    let stem = ''
    try {
      stem = decodeURIComponent((modelUrl.split(/[?#]/)[0] ?? '').split('/').pop() ?? '').replace(/\.[^.]*$/, '')
    } catch {
      stem = ''
    }
    const own = stem.length > 0 ? await fetchText(`${stem}.mtl`) : null
    if (own !== null) texts.push(own)
  }
  if (texts.length === 0) return missing.length > 0 ? { creator: null, missing } : null
  const creator = new MTLLoader(manager).setResourcePath(resourcePath).parse(texts.join('\n'), resourcePath)
  creator.preload()
  return { creator, missing }
}

/** OBJLoader ignores vertex colours on MTL materials: turn them on, on a copy of the material. */
function keepVertexColours(scene: THREE.Object3D): void {
  const copies = new Map<THREE.Material, THREE.Material>()
  scene.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh || mesh.geometry.getAttribute('color') === undefined) return
    const withColours = (m: THREE.Material): THREE.Material => {
      if (m.vertexColors) return m
      let copy = copies.get(m)
      if (copy === undefined) {
        copy = m.clone()
        copy.vertexColors = true
        copies.set(m, copy)
      }
      return copy
    }
    mesh.material = Array.isArray(mesh.material) ? mesh.material.map(withColours) : withColours(mesh.material)
  })
}

// entry point

/**
 * The model comes in a group scaled to metres; release it with `disposeObjectTree(model.root)`.
 * Rejects with a ViewerError: `aborted`, `network`, `unsupported`, `parse` or `timeout`.
 */
export async function loadModel(source: ModelSource, renderer: THREE.WebGLRenderer, options: LoadOptions = {}): Promise<LoadedModel> {
  const timeoutMs = options.timeoutMs ?? 0
  if (!(timeoutMs > 0)) return loadModelUntilAborted(source, renderer, options, options.signal)
  const watchdog = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    watchdog.abort()
  }, timeoutMs)
  try {
    return await loadModelUntilAborted(source, renderer, options, options.signal ? AbortSignal.any([options.signal, watchdog.signal]) : watchdog.signal)
  } catch (error) {
    if (timedOut && !options.signal?.aborted) {
      const seconds = Math.round(timeoutMs / 1000)
      throw new ViewerError('timeout', { zh: `模型加载超时（${seconds} 秒）`, en: `Loading the model timed out (${seconds} s)`, ja: `モデルの読み込みがタイムアウトしました（${seconds} 秒）` }, { cause: error })
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

// GLTFLoader prints this for every texture of a cancelled load; dropped while such a load winds down
const CANCELLED_TEXTURE_MESSAGE = "THREE.GLTFLoader: Couldn't load texture"
const WIND_DOWN_MS = 5000
let windingDown = 0
let consoleFiltered = false

function quietWhileWindingDown(settled: Promise<void>): void {
  if (!consoleFiltered) {
    consoleFiltered = true
    const original = console.error
    console.error = (...args: unknown[]): void => {
      if (windingDown > 0 && typeof args[0] === 'string' && args[0].startsWith(CANCELLED_TEXTURE_MESSAGE)) return
      original.apply(console, args)
    }
  }
  windingDown++
  let ended = false
  const end = (): void => {
    if (ended) return
    ended = true
    clearTimeout(timer)
    // the rejections that print the message arrive as microtasks after the manager settled
    setTimeout(() => windingDown--, 0)
  }
  const timer = setTimeout(end, WIND_DOWN_MS)
  void settled.then(end, end)
}

/** 局部修色: image index on textures, material index on materials. WebP / KTX2 / AVIF win over the PNG fallback. */
function tagGltfImages(gltf: GLTF): void {
  const textures = (gltf.parser.json as { textures?: GltfTextureLike[] }).textures ?? []
  for (const [object, reference] of gltf.parser.associations) {
    // the clone of three's default material is listed in associations with an undefined value
    if (reference === undefined || reference === null) continue
    const refs = reference as { textures?: number; materials?: number }
    if ((object as THREE.Texture).isTexture === true && typeof refs.textures === 'number') {
      const source = shownImageOf(textures[refs.textures])
      if (typeof source === 'number') (object as THREE.Texture).userData.gltfImage = source
    } else if ((object as THREE.Material).isMaterial === true && typeof refs.materials === 'number') {
      ;(object as THREE.Material).userData.gltfMaterial = refs.materials
    }
  }
}

async function loadModelUntilAborted(source: ModelSource, renderer: THREE.WebGLRenderer, options: LoadOptions, signal: AbortSignal | undefined): Promise<LoadedModel> {
  const { onProgress } = options
  if (signal?.aborted) throw abortError()

  const fromUrl = typeof source === 'string'
  const buffer = fromUrl ? await fetchBytes(source, signal, onProgress) : source
  if (signal?.aborted) throw abortError()

  const format = options.format ?? detectModelFormat(buffer, fromUrl ? source : undefined)
  if (!format) throw new ViewerError('unsupported', { zh: '无法识别模型格式（支持 GLB / glTF / FBX / OBJ）', en: 'Unknown model format (supported: GLB / glTF / FBX / OBJ)', ja: 'モデルの形式を認識できません（GLB / glTF / FBX / OBJ に対応）' })
  const resourcePath = options.resourcePath ?? (fromUrl ? THREE.LoaderUtils.extractUrlBase(source) : '')
  onProgress?.({ fraction: 0.9 })

  const manager = new THREE.LoadingManager()
  manager.addHandler(/\.tga$/i, new TgaPictureLoader(manager))
  const tracker = trackManager(manager)
  const onAbort = (): void => {
    quietWhileWindingDown(tracker.settled())
    manager.abort()
  }
  signal?.addEventListener('abort', onAbort, { once: true })

  let scene: THREE.Object3D | null = null
  let animations: THREE.AnimationClip[] = []
  let unitScale = 1 // file units to metres
  let fbxPolygons: FbxPolygonData | null = null
  let failedResources: string[] = []
  try {
    if (format === 'glb' || format === 'gltf') {
      const json = gltfJsonText(buffer, format)
      // GLTFLoader hangs on a decoder that cannot start
      if (json.includes('KHR_draco_mesh_compression')) await untilAborted(ensureDracoDecoder(), signal)
      if (json.includes('KHR_texture_basisu')) await untilAborted(ensureKtx2Decoder(renderer), signal)
      const loader = new GLTFLoader(manager)
      loader.setDRACOLoader(getDracoLoader())
      loader.setKTX2Loader(getKtx2Loader(renderer))
      loader.setMeshoptDecoder(MeshoptDecoder)
      const gltf = await untilAborted<GLTF>(loader.parseAsync(buffer, resourcePath), signal, (late) => {
        for (const s of late.scenes) disposeObjectTree(s)
      })
      scene = gltf.scene ?? gltf.scenes[0] ?? new THREE.Group()
      animations = gltf.animations
      tagGltfImages(gltf)
      acceptFileSpeeds(animations)
      failedResources = await failedGltfTextures(gltf.parser)
    } else if (format === 'fbx') {
      const large = buffer.byteLength >= YIELD_BEFORE_SYNC_PARSE_BYTES
      if (large) {
        await nextPaint()
        if (signal?.aborted) throw abortError()
      }
      if (resourcePath !== '') manager.setURLModifier(sideFileByName(resourcePath))
      // FBXLoader resamples rotation keys without a limit
      checkFbxAnimationCurves(buffer)
      const polygons = readFbxPolygons(buffer, signal) // in a worker while FBXLoader parses here
      const { value: group, urls } = captureObjectUrls(() => new FBXLoader(manager).parse(buffer, resourcePath))
      scene = group
      animations = group.animations
      try {
        await untilAborted(tracker.settled(), signal) // FBX textures load after parse() returns
        if (large) await untilAborted(nextTask(), signal)
      } finally {
        for (const url of urls) URL.revokeObjectURL(url)
      }
      dropBrokenTextures(group)
      finalizeLegacyScene(group)
      unitScale = resolveFbxScale(group.userData.unitScaleFactor as number | undefined)
      fbxPolygons = await untilAborted(polygons, signal)
      if (fbxPolygons !== null) {
        animations = clipsOnTakes(animations, fbxPolygons.animationStacks)
        group.animations = animations
      }
      failedResources = [...new Set(tracker.failed.map(resourceName))]
    } else {
      if (buffer.byteLength >= YIELD_BEFORE_SYNC_PARSE_BYTES) {
        await nextPaint()
        if (signal?.aborted) throw abortError()
      }
      const text = decodeText(buffer)
      if (resourcePath !== '') manager.setURLModifier(sideFileByName(resourcePath))
      const materials = resourcePath === '' ? null : await untilAborted(objMaterials(text, resourcePath, fromUrl ? source : null, manager, signal), signal)
      const loader = new OBJLoader(manager)
      if (materials?.creator) loader.setMaterials(materials.creator)
      const group = loader.parse(text)
      scene = group
      if (materials !== null) {
        if (materials.creator !== null) keepVertexColours(group)
        await untilAborted(tracker.settled(), signal)
        dropBrokenTextures(group)
        failedResources = [...new Set([...materials.missing, ...tracker.failed.map(resourceName)])]
      }
      finalizeLegacyScene(group)
    }
  } catch (cause) {
    if (scene) disposeObjectTree(scene)
    if (signal?.aborted) throw abortError()
    if (cause instanceof ViewerError) throw cause
    const kind = format.toUpperCase()
    throw new ViewerError('parse', { zh: `${kind} 文件已损坏，或格式不受支持。`, en: `The ${kind} file is damaged or its format is not supported.`, ja: `${kind} ファイルが壊れているか、対応していない形式です。` }, { cause })
  } finally {
    signal?.removeEventListener('abort', onAbort)
  }

  if (signal?.aborted) {
    disposeObjectTree(scene)
    throw abortError()
  }
  if (failedResources.length > 0) {
    console.warn(`[viewer] ${failedResources.length} texture(s) could not be loaded: ${failedResources.join(', ')}`)
  }

  hideLightsAndCameras(scene)
  const root = new THREE.Group()
  root.name = 'm3d-model'
  root.add(scene)
  root.scale.setScalar(unitScale)
  root.updateMatrixWorld(true)
  onProgress?.({ fraction: 1 })
  return { root, animations, format, fileBytes: buffer.byteLength, fbxPolygons, failedResources }
}
