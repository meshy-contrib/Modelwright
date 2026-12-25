import * as THREE from 'three'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { disposeObjectTree } from '@/viewer/dispose'
import { loadModel, sideFileByName } from '@/viewer/loaders'

const noGpu = { extensions: { has: () => false }, capabilities: {} } as unknown as THREE.WebGLRenderer
const BASE = 'm3d-asset://lib/assets/a1/v1/'
const encoder = new TextEncoder()
const bytes = (text: string): ArrayBuffer => encoder.encode(text).buffer as ArrayBuffer

/** Serves `files` like the asset protocol: a missing file is 204 with `?ifPresent`, else 404. Records the requests. */
function serve(files: Record<string, string | Uint8Array<ArrayBuffer>>): string[] {
  const asked: string[] = []
  vi.stubGlobal('fetch', async (request: string | Request) => {
    const url = typeof request === 'string' ? request : request.url
    const [plain = url, query = ''] = url.split('?')
    asked.push(plain)
    const name = plain.startsWith(BASE) ? decodeURIComponent(plain.slice(BASE.length)) : null
    const body = name === null ? undefined : files[name]
    if (body !== undefined) return new Response(typeof body === 'string' ? encoder.encode(body) : body)
    return new Response(null, { status: query === 'ifPresent' ? 204 : 404 })
  })
  return asked
}
afterEach(() => vi.unstubAllGlobals())

const TOWER = [
  'mtllib lighthouse.mtl',
  'v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'v 0 1 0', 'v 0 2 0', 'v 1 2 0',
  'o Base', 'usemtl Blue', 'f 1 2 3', 'f 1 3 4',
  'o Tower', 'usemtl Red', 'f 4 3 6', 'f 4 6 5'
].join('\n')
const MTL = 'newmtl Blue\nKd 0.1 0.2 0.9\n\nnewmtl Red\nKd 0.9 0.1 0.1\n'

function materialsOf(root: THREE.Object3D): Map<string, THREE.MeshStandardMaterial> {
  const out = new Map<string, THREE.MeshStandardMaterial>()
  root.traverse((object) => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) out.set(mesh.name, m as THREE.MeshStandardMaterial)
  })
  return out
}

const srgb = (r: number, g: number, b: number): number => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace).getHex()

describe('OBJ materials', () => {
  it('applies the Kd colours of the MTL file', async () => {
    const asked = serve({ 'lighthouse.mtl': MTL })
    const loaded = await loadModel(bytes(TOWER), noGpu, { format: 'obj', resourcePath: BASE })
    const materials = materialsOf(loaded.root)
    expect(materials.get('Base')?.color.getHex()).toBe(srgb(0.1, 0.2, 0.9))
    expect(materials.get('Tower')?.color.getHex()).toBe(srgb(0.9, 0.1, 0.1))
    expect(materials.get('Base')?.isMeshStandardMaterial).toBe(true)
    expect(loaded.failedResources).toEqual([])
    expect(asked).toEqual([`${BASE}lighthouse.mtl`])
    disposeObjectTree(loaded.root)
  })

  it('keeps material names apart when they are not UTF-8', async () => {
    const gbk = (text: string): Uint8Array<ArrayBuffer> => Uint8Array.from([...text].flatMap((c) => (c === '红' ? [0xba, 0xec] : c === '蓝' ? [0xc0, 0xb6] : [c.charCodeAt(0)])))
    const chinese = (text: string): Uint8Array<ArrayBuffer> => gbk(text.replaceAll('Blue', '蓝').replaceAll('Red', '红'))
    serve({ 'lighthouse.mtl': chinese(MTL) })
    const loaded = await loadModel(chinese(TOWER).buffer, noGpu, { format: 'obj', resourcePath: BASE })
    const materials = materialsOf(loaded.root)
    expect(materials.get('Base')?.color.getHex()).toBe(srgb(0.1, 0.2, 0.9))
    expect(materials.get('Tower')?.color.getHex()).toBe(srgb(0.9, 0.1, 0.1))
    disposeObjectTree(loaded.root)
  })

  it('finds the MTL by file name and reports a missing one', async () => {
    serve({ 'lighthouse.mtl': MTL })
    const loaded = await loadModel(bytes(TOWER.replace('mtllib lighthouse.mtl', 'mtllib materials\\lighthouse.mtl')), noGpu, { format: 'obj', resourcePath: BASE })
    expect(materialsOf(loaded.root).get('Tower')?.color.getHex()).toBe(srgb(0.9, 0.1, 0.1))
    disposeObjectTree(loaded.root)

    serve({})
    const missing = await loadModel(bytes(TOWER), noGpu, { format: 'obj', resourcePath: BASE })
    expect(missing.failedResources).toEqual(['lighthouse.mtl'])
    expect(materialsOf(missing.root).get('Tower')?.color.getHex()).toBe(0xffffff)
    disposeObjectTree(missing.root)
  })

  it('shows a TGA picture with an unused alpha channel and reports a broken one', async () => {
    const tga = Uint8Array.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1, 0, 32, 0, 1, 2, 3, 0, 4, 5, 6, 0])
    vi.stubGlobal('ProgressEvent', Event)
    vi.stubGlobal('ImageData', class { constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {} })
    vi.stubGlobal('createImageBitmap', async (image: ImageData) => ({ pixels: [...image.data], close: () => undefined }))
    serve({ 'lighthouse.mtl': 'newmtl Blue\nmap_Kd cloth tile.tga\n\nnewmtl Red\nmap_Kd maps\\broken.tga\n', 'cloth tile.tga': tga, 'broken.tga': 'no picture' })
    const loaded = await loadModel(bytes(TOWER), noGpu, { format: 'obj', resourcePath: BASE })
    expect(materialsOf(loaded.root).get('Base')?.map?.image).toMatchObject({ pixels: [3, 2, 1, 255, 6, 5, 4, 255] })
    expect(materialsOf(loaded.root).get('Tower')?.map).toBeNull()
    expect(loaded.failedResources).toEqual(['broken.tga'])
    disposeObjectTree(loaded.root)
  })

  it('ignores a mtllib line without a name', async () => {
    const asked = serve({})
    const loaded = await loadModel(bytes(['mtllib   \t ', 'v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'f 1 2 3'].join('\n')), noGpu, { format: 'obj', resourcePath: BASE })
    expect(asked).toEqual([])
    expect(loaded.failedResources).toEqual([])
    disposeObjectTree(loaded.root)
  })

  it('reads two MTL names with a long run of blanks between them', async () => {
    serve({ 'blue.mtl': 'newmtl Blue\nKd 0.1 0.2 0.9\n', 'red.mtl': 'newmtl Red\nKd 0.9 0.1 0.1\n' })
    const blanks = ' '.repeat(100_000) + '\t'.repeat(100_000)
    const obj = TOWER.replace('mtllib lighthouse.mtl', `mtllib blue.mtl${blanks}red.mtl${blanks}`)
    const loaded = await loadModel(bytes(obj), noGpu, { format: 'obj', resourcePath: BASE })
    const materials = materialsOf(loaded.root)
    expect(materials.get('Base')?.color.getHex()).toBe(srgb(0.1, 0.2, 0.9))
    expect(materials.get('Tower')?.color.getHex()).toBe(srgb(0.9, 0.1, 0.1))
    expect(loaded.failedResources).toEqual([])
    disposeObjectTree(loaded.root)
  })

  it('keeps vertex colours with and without an MTL', async () => {
    serve({ 'lighthouse.mtl': MTL })
    const coloured = ['v 0 0 0 1 0 0', 'v 1 0 0 0 1 0', 'v 1 1 0 0 0 1', 'f 1 2 3'].join('\n')
    const vertex = await loadModel(bytes(coloured), noGpu, { format: 'obj', resourcePath: BASE })
    const [only] = [...materialsOf(vertex.root).values()]
    expect(only?.vertexColors).toBe(true)
    disposeObjectTree(vertex.root)

    const plain = await loadModel(bytes(['v 0 0 0', 'v 1 0 0', 'v 1 1 0', 'f 1 2 3'].join('\n')), noGpu, { format: 'obj', resourcePath: BASE })
    expect([...materialsOf(plain.root).values()][0]?.color.getHex()).toBe(0xffffff)
    expect(plain.failedResources).toEqual([])
    disposeObjectTree(plain.root)

    const both = await loadModel(bytes(`mtllib lighthouse.mtl\n${coloured}\nusemtl Red\nf 1 2 3`), noGpu, { format: 'obj', resourcePath: BASE })
    const red = [...materialsOf(both.root).values()][0]
    expect(red?.color.getHex()).toBe(srgb(0.9, 0.1, 0.1))
    expect(red?.vertexColors).toBe(true)
    disposeObjectTree(both.root)
  })
})

describe('sideFileByName', () => {
  const modify = sideFileByName(BASE)
  it('reduces a path to the file name next to the model', () => {
    expect(modify(`${BASE}textures\\wood grain.png`)).toBe(`${BASE}wood%20grain.png`)
    expect(modify(`${BASE}C:\\Users\\artist\\maps\\quadrants.png`)).toBe(`${BASE}quadrants.png`)
    expect(modify(`${BASE}../../maps/quadrants.png`)).toBe(`${BASE}quadrants.png`)
    expect(modify(`${BASE}quadrants.png`)).toBe(`${BASE}quadrants.png`)
    expect(modify(`${BASE}Map #1.png`)).toBe(`${BASE}Map%20%231.png`)
    expect(modify('blob:m3d-app://app/123')).toBe('blob:m3d-app://app/123')
    expect(modify('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA')
  })
})
