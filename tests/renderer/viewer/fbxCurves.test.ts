// FBXLoader adds a sample per 180 degrees between two rotation keys, without a limit.
import { zlibSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { disposeObjectTree } from '@/viewer/dispose'
import { checkFbxAnimationCurves } from '@/viewer/fbxCurves'
import { loadModel } from '@/viewer/loaders'
import { ViewerError } from '@/viewer/types'

const TICK = 46186158000
const encoder = new TextEncoder()

const list = (name: string, keys: Array<number | string>): string[] => [`\t\t${name}: *${keys.length} {`, `\t\t\ta: ${keys.join(',')}`, '\t\t}']

/** Text FBX 7.4 with one bone and an X rotation curve made of the `curve` lines. */
function textFbx(curve: string[], moreObjects: string[] = []): ArrayBuffer {
  const text = [
    '; FBX 7.4.0 project file',
    'FBXHeaderExtension:  {',
    '\tFBXVersion: 7400',
    '}',
    'Objects:  {',
    '\tModel: 12, "Model::Hips", "LimbNode" {',
    '\t\tVersion: 232',
    '\t}',
    '\tAnimationStack: 21, "AnimStack::Turn", "" {',
    '\t}',
    '\tAnimationLayer: 22, "AnimLayer::BaseLayer", "" {',
    '\t}',
    '\tAnimationCurveNode: 23, "AnimCurveNode::R", "" {',
    '\t}',
    '\tAnimationCurve: 24, "AnimCurve::", "" {',
    '\t\tKeyVer: 4008',
    ...curve,
    '\t}',
    ...moreObjects,
    '}',
    'Connections:  {',
    '\tC: "OO",12,0',
    '\tC: "OO",22,21',
    '\tC: "OO",23,22',
    '\tC: "OP",23,12,"Lcl Rotation"',
    '\tC: "OP",24,23,"d|X"',
    '}'
  ].join('\n')
  return encoder.encode(text).buffer as ArrayBuffer
}

const turn = (values: Array<number | string>, times: Array<number | string> = values.map((_, i) => i * TICK)): ArrayBuffer =>
  textFbx([...list('KeyTime', times), ...list('KeyValueFloat', values)])

/** id (L), number (D), string (S) or an array of doubles, floats or 64-bit integers */
type Property = bigint | number | string | { type: 'd' | 'f' | 'l'; values: number[]; deflate?: boolean }
interface Node {
  name: string
  properties?: Property[]
  children?: Node[]
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

function encodeProperty(property: Property): Uint8Array {
  if (typeof property === 'bigint' || typeof property === 'number') {
    const out = new Uint8Array(9)
    const view = new DataView(out.buffer)
    out[0] = (typeof property === 'bigint' ? 'L' : 'D').charCodeAt(0)
    if (typeof property === 'bigint') view.setBigInt64(1, property, true)
    else view.setFloat64(1, property, true)
    return out
  }
  if (typeof property === 'string') {
    const text = encoder.encode(property)
    const out = new Uint8Array(5 + text.length)
    out[0] = 'S'.charCodeAt(0)
    new DataView(out.buffer).setUint32(1, text.length, true)
    out.set(text, 5)
    return out
  }
  const typed = property.type === 'd' ? new Float64Array(property.values) : property.type === 'f' ? new Float32Array(property.values) : new BigInt64Array(property.values.map(BigInt))
  const raw = new Uint8Array(typed.buffer)
  const stored = property.deflate === true ? zlibSync(raw) : raw
  const out = new Uint8Array(13 + stored.length)
  const view = new DataView(out.buffer)
  out[0] = property.type.charCodeAt(0)
  view.setUint32(1, property.values.length, true)
  view.setUint32(5, property.deflate === true ? 1 : 0, true)
  view.setUint32(9, stored.length, true)
  out.set(stored, 13)
  return out
}

/** Node record of a 7.4 file (32-bit offsets); a list of children ends with an empty record. */
function encodeNode(node: Node, start: number): Uint8Array {
  const name = encoder.encode(node.name)
  const properties = join((node.properties ?? []).map(encodeProperty))
  let end = start + 13 + name.length + properties.length
  const children: Uint8Array[] = []
  for (const child of node.children ?? []) {
    const bytes = encodeNode(child, end)
    children.push(bytes)
    end += bytes.length
  }
  if (children.length > 0) {
    children.push(new Uint8Array(13))
    end += 13
  }
  const head = new Uint8Array(13)
  const view = new DataView(head.buffer)
  view.setUint32(0, end, true)
  view.setUint32(4, (node.properties ?? []).length, true)
  view.setUint32(8, properties.length, true)
  head[12] = name.length
  return join([head, name, properties, ...children])
}

function binaryFile(nodes: Node[]): ArrayBuffer {
  const head = new Uint8Array(27)
  head.set(encoder.encode('Kaydara FBX Binary  \u0000'))
  head[21] = 0x1a
  new DataView(head.buffer).setUint32(23, 7400, true)
  const parts: Uint8Array[] = [head]
  let at = head.length
  for (const node of nodes) {
    const bytes = encodeNode(node, at)
    parts.push(bytes)
    at += bytes.length
  }
  // the empty record after the last node, then the footer
  parts.push(new Uint8Array(13 + 160 + 16))
  return join(parts).buffer as ArrayBuffer
}

const named = (name: string, kind: string): string => `${name}\u0000\u0001${kind}`

/** Same scene as a binary file; `values` is the KeyValueFloat array or a whole node. */
function binaryFbx(values: number[] | Node, array: { type?: 'd' | 'f' | 'l'; deflate?: boolean } = {}, times?: Node): ArrayBuffer {
  const count = Array.isArray(values) ? values.length : 2
  const keyTime: Node = times ?? { name: 'KeyTime', properties: [{ type: 'l', values: Array.from({ length: count }, (_, i) => i * TICK) }] }
  const keyValues: Node = Array.isArray(values) ? { name: 'KeyValueFloat', properties: [{ type: array.type ?? 'f', values, ...(array.deflate === true ? { deflate: true } : {}) }] } : values
  return binaryFile([
    {
      name: 'Objects',
      children: [
        { name: 'Model', properties: [12n, named('Hips', 'Model'), 'LimbNode'] },
        { name: 'AnimationStack', properties: [21n, named('Turn', 'AnimStack'), ''] },
        { name: 'AnimationLayer', properties: [22n, named('BaseLayer', 'AnimLayer'), ''] },
        { name: 'AnimationCurveNode', properties: [23n, named('R', 'AnimCurveNode'), ''] },
        { name: 'AnimationCurve', properties: [24n, named('', 'AnimCurve'), ''], children: [keyTime, keyValues] }
      ]
    },
    {
      name: 'Connections',
      children: [
        { name: 'C', properties: ['OO', 12n, 0n] },
        { name: 'C', properties: ['OO', 22n, 21n] },
        { name: 'C', properties: ['OO', 23n, 22n] },
        { name: 'C', properties: ['OP', 23n, 12n, 'Lcl Rotation'] },
        { name: 'C', properties: ['OP', 24n, 23n, 'd|X'] }
      ]
    }
  ])
}

function refusal(buffer: ArrayBuffer): string | null {
  try {
    checkFbxAnimationCurves(buffer)
    return null
  } catch (thrown) {
    if (!(thrown instanceof ViewerError)) throw thrown
    expect(thrown.code).toBe('parse')
    return thrown.text.en
  }
}

async function rotationKeys(buffer: ArrayBuffer): Promise<{ times: number[]; values: number[] }> {
  const loaded = await loadModel(buffer, {} as never, { format: 'fbx' })
  const track = loaded.animations[0]?.tracks.find((candidate) => candidate.name === 'Hips.quaternion')
  const keys = { times: [...(track?.times ?? [])], values: [...(track?.values ?? [])] }
  disposeObjectTree(loaded.root)
  return keys
}

const TOO_FAR = /too far apart/
const NOT_A_NUMBER = /not a valid number/
const UNREADABLE = /could not be read/

describe('FBX animation curves', () => {
  it('rejects rotation keys that are too far apart', () => {
    expect(refusal(turn([0, 1e12]))).toMatch(TOO_FAR)
    expect(refusal(binaryFbx([0, 1e12]))).toMatch(TOO_FAR)
    expect(refusal(binaryFbx([0, 1e12], { type: 'd', deflate: true }))).toMatch(TOO_FAR)
    expect(refusal(binaryFbx([0, 1e12], { type: 'l' }))).toMatch(TOO_FAR)
  })

  it('rejects keys that are not finite numbers', () => {
    expect(refusal(turn([0, '1e999']))).toMatch(NOT_A_NUMBER)
    expect(refusal(turn([0, '-Infinity', 0]))).toMatch(NOT_A_NUMBER)
    expect(refusal(binaryFbx([0, Number.POSITIVE_INFINITY]))).toMatch(NOT_A_NUMBER)
    expect(refusal(binaryFbx([0, Number.NaN, 0], { type: 'd', deflate: true }))).toMatch(NOT_A_NUMBER)
    // with such a time FBXLoader samples the other axes at the rest rotation
    expect(refusal(turn([0, 0, 0], [0, 'nan', TICK]))).toMatch(NOT_A_NUMBER)
  })

  it('makes loadModel fail with a parse error', async () => {
    await expect(loadModel(turn([0, 3.6e8]), {} as never, { format: 'fbx' })).rejects.toMatchObject({ name: 'ViewerError', code: 'parse' })
    await expect(loadModel(binaryFbx([0, 3.6e8]), {} as never, { format: 'fbx' })).rejects.toMatchObject({ name: 'ViewerError', code: 'parse' })
  })

  it('loads keys a quarter turn apart', async () => {
    const quarter = Math.SQRT1_2
    for (const file of [turn([0, 90]), binaryFbx([0, 90]), binaryFbx([0, 90], { type: 'd', deflate: true })]) {
      expect(refusal(file)).toBeNull()
      const keys = await rotationKeys(file)
      expect(keys.times).toEqual([0, 1])
      expect(keys.values[4]).toBeCloseTo(quarter, 5)
      expect(keys.values[7]).toBeCloseTo(quarter, 5)
    }
  })

  it('loads keys two turns apart', async () => {
    const keys = await rotationKeys(turn([0, 720]))
    expect(keys.times).toHaveLength(5)
    expect(keys.times[4]).toBeCloseTo(0.75, 5)
  })

  it('limits the samples of all curves to one million', () => {
    expect(refusal(turn([0, 180 * 1_000_000]))).toBeNull()
    expect(refusal(turn([0, 180 * 1_000_001]))).toMatch(TOO_FAR)
    const swing = (count: number): number[] => Array.from({ length: count }, (_, i) => (i % 2) * 100_000)
    expect(refusal(turn(swing(1001)))).toBeNull()
    expect(refusal(turn(swing(2001)))).toMatch(TOO_FAR)
    expect(refusal(binaryFbx(swing(2001), { deflate: true }))).toMatch(TOO_FAR)
    const half = [0, 1e8]
    const second = ['\tAnimationCurve: 25, "AnimCurve::", "" {', ...list('KeyTime', [0, TICK]), ...list('KeyValueFloat', half), '\t}']
    expect(refusal(turn(half))).toBeNull()
    expect(refusal(textFbx([...list('KeyTime', [0, TICK]), ...list('KeyValueFloat', half)], second))).toMatch(TOO_FAR)
    expect(refusal(turn(Array.from({ length: 5000 }, (_, i) => i * 179)))).toBeNull()
  })

  it('reads text lists like FBXLoader', () => {
    const times = list('KeyTime', [0, TICK])
    expect(refusal(textFbx([...times, '\t\tKeyValueFloat: *1 {', '\t\t\ta: 0,1e12', '\t\t}']))).toMatch(TOO_FAR)
    // lines at column 0 continue the list: `0,1` + `e12` = 0 and 1e12
    expect(refusal(textFbx([...times, '\t\tKeyValueFloat: *2 {', '\t\t\ta: 0,1', 'e12', '\t\t}']))).toMatch(TOO_FAR)
    expect(refusal(textFbx([...times, '\t\tKeyValueFloat: *3 {', '\t\t\ta: 0,', '90,', '1e12', '\t\t}']))).toMatch(TOO_FAR)
    const windows = new TextDecoder().decode(turn([0, 1e12])).replaceAll('\n', '\r\n')
    expect(refusal(encoder.encode(windows).buffer as ArrayBuffer)).toMatch(TOO_FAR)
    expect(refusal(encoder.encode(new TextDecoder().decode(turn([0, 90])).replaceAll('\n', '\r\n')).buffer as ArrayBuffer)).toBeNull()
  })

  it('accepts an empty key list', async () => {
    const empty = textFbx(['\t\tKeyTime: *0 {', '\t\t\ta: ', '\t\t}', '\t\tKeyValueFloat: *0 {', '\t\t\ta: ', '\t\t}'])
    expect(refusal(empty)).toBeNull()
    const loaded = await loadModel(empty, {} as never, { format: 'fbx' })
    expect(loaded.root.getObjectByName('Hips')).toBeDefined()
    disposeObjectTree(loaded.root)
    expect(refusal(binaryFbx([]))).toBeNull()
  })

  it('rejects key arrays in an unknown shape', () => {
    const times = list('KeyTime', [0, TICK])
    // keys in a child node or in numbered properties
    expect(refusal(binaryFbx({ name: 'KeyValueFloat', children: [{ name: 'a', properties: [{ type: 'd', values: [0, 1e12] }] }] }))).toMatch(UNREADABLE)
    expect(refusal(textFbx([...times, '\t\tKeyValueFloat: *2 {', '\t\t\t0: 0', '\t\t\t1: 1e12', '\t\t}']))).toMatch(UNREADABLE)
    expect(refusal(textFbx([...times, '\t\tKeyValueFloat: *2 {', '\t\t\ta: 0,90 {', '\t\t\t}', '\t\t}']))).toMatch(UNREADABLE)
    expect(refusal(textFbx([...times, '\t\tKeyValueFloat: *2 {', '\t\t\ta: 0,1e12,', '\t\t}']))).toMatch(UNREADABLE)
  })

  it('rejects unreadable curves and passes files without curves', async () => {
    const indexOf = (bytes: Uint8Array, text: string): number => {
      const word = encoder.encode(text)
      return bytes.findIndex((_, i) => word.every((byte, k) => bytes[i + k] === byte))
    }
    const whole = new Uint8Array(binaryFbx([0, 90]))
    const cut = whole.slice(0, indexOf(whole, 'KeyValueFloat') + 13 + 6).buffer as ArrayBuffer
    expect(refusal(cut)).toMatch(UNREADABLE)
    // more elements declared than the deflated bytes hold (the count follows the type letter)
    const lying = new Uint8Array(binaryFbx([0, 90], { type: 'd', deflate: true }))
    new DataView(lying.buffer).setUint32(indexOf(lying, 'KeyValueFloat') + 13 + 1, 3, true)
    expect(refusal(lying.buffer as ArrayBuffer)).toMatch(UNREADABLE)

    // unknown property type (the letter is 5 bytes before the string)
    const broken = new Uint8Array(binaryFile([{ name: 'Objects', children: [{ name: 'Model', properties: [12n, named('Hips', 'Model'), 'LimbNode'] }] }]))
    broken[indexOf(broken, 'LimbNode') - 5] = 'z'.charCodeAt(0)
    expect(refusal(broken.buffer as ArrayBuffer)).toBeNull()
    await expect(loadModel(broken.buffer as ArrayBuffer, {} as never, { format: 'fbx' })).rejects.toMatchObject({ name: 'ViewerError', code: 'parse' })
  })
})
