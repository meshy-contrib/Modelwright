// Rejects an FBX whose keys make three's FBXLoader resample without end: it puts one sample per 180 degrees between two
// rotation keys. `KeyTime` and `KeyValueFloat` are read as FBXLoader reads them, every curve counts as a rotation.
import { unzlibSync } from 'fflate'
import type { LocalizedText } from '@shared/common'
import { isBinaryFbx } from './fbxPolygons'
import { ViewerError } from './types'

const SPLIT_DEGREES = 180
/** Per file. FBXLoader holds all samples in memory at once. */
const MAX_SPLIT_SAMPLES = 1_000_000

const TIMES = 'KeyTime'
const VALUES = 'KeyValueFloat'
const CURVE_NODE = 'AnimationCurve'

type Refusal = 'value' | 'span' | 'unreadable'

const REFUSALS: Record<Refusal, LocalizedText> = {
  value: {
    zh: 'FBX 文件的动画关键帧包含无效数值。',
    en: 'The FBX file has an animation key that is not a valid number.',
    ja: 'FBX ファイルのアニメーションのキーに無効な数値が含まれています。'
  },
  span: {
    zh: 'FBX 文件的动画关键帧之间相差过大。',
    en: 'The animation keys of the FBX file are too far apart.',
    ja: 'FBX ファイルのアニメーションのキーの差が大きすぎます。'
  },
  unreadable: {
    zh: '无法读取 FBX 文件的动画数据。',
    en: 'The animation data of the FBX file could not be read.',
    ja: 'FBX ファイルのアニメーションデータを読み取れません。'
  }
}

class Refused extends Error {
  readonly reason: Refusal

  constructor(reason: Refusal) {
    super(reason)
    this.reason = reason
  }
}

interface Tally {
  samples: number
}

function checkKeys(node: string, keys: ArrayLike<number | string>, tally: Tally): void {
  let previous = Number.NaN
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (typeof key !== 'number' || !Number.isFinite(key)) throw new Refused('value')
    if (node !== VALUES) continue
    const span = Math.abs(key - previous)
    if (span >= SPLIT_DEGREES) {
      tally.samples += span / SPLIT_DEGREES
      if (!(tally.samples <= MAX_SPLIT_SAMPLES)) throw new Refused('span')
    }
    previous = key
  }
}

// binary

const BINARY_VERSION_OFFSET = 23
/** FBXLoader does not read older files. */
const BINARY_MIN_VERSION = 6400
/** From this version on a node record has 64-bit offsets and counts. */
const BINARY_WIDE_VERSION = 7500
/** End of a binary file without nodes: 160 bytes plus padding to 16. */
const BINARY_FOOTER_BYTES = 160 + 16
/** A name can start with a byte-order mark, which the decoder drops. */
const BOM_BYTES = 3

/** Bytes per element by the type letter of an array property (b c d f i l). */
const ARRAY_ELEMENT_BYTES: Record<number, number> = { 0x62: 1, 0x63: 1, 0x64: 8, 0x66: 4, 0x69: 4, 0x6c: 8 }

function scanBinary(buffer: ArrayBuffer, tally: Tally): void {
  const view = new DataView(buffer)
  const bytes = new Uint8Array(buffer)
  const size = buffer.byteLength
  const decoder = new TextDecoder()
  const version = view.getUint32(BINARY_VERSION_OFFSET, true)
  if (version < BINARY_MIN_VERSION) return
  const wide = version >= BINARY_WIDE_VERSION
  let offset = BINARY_VERSION_OFFSET + 4

  const word = (): number => {
    const low = view.getUint32(offset, true)
    if (!wide) {
      offset += 4
      return low
    }
    const high = view.getUint32(offset + 4, true)
    offset += 8
    return high * 0x100000000 + low
  }

  const keyArrayName = (length: number): string | null => {
    const start = offset
    offset += length
    if (offset > size) throw new RangeError('FBX: node name past the end of the file')
    let end = start
    while (end < offset && bytes[end] !== 0) end++
    if (end - start < TIMES.length || end - start > VALUES.length + BOM_BYTES) return null
    const name = decoder.decode(bytes.subarray(start, end))
    return name === TIMES || name === VALUES ? name : null
  }

  const property = (keys: string | null): void => {
    const type = view.getUint8(offset++)
    switch (type) {
      case 0x43: // C
        offset += 1
        return
      case 0x59: // Y
        offset += 2
        return
      case 0x46: // F
      case 0x49: // I
        offset += 4
        return
      case 0x44: // D
      case 0x4c: // L
        offset += 8
        return
      case 0x52: // R
        offset += 4 + view.getUint32(offset, true)
        return
      case 0x53: // S
        offset += 4 + view.getUint32(offset, true)
        if (offset > size) throw new RangeError('FBX: string past the end of the file')
        return
    }
    const width = ARRAY_ELEMENT_BYTES[type]
    if (width === undefined) throw new Error(`FBX: unknown property type 0x${type.toString(16)}`)
    const length = view.getUint32(offset, true)
    const encoding = view.getUint32(offset + 4, true)
    const stored = view.getUint32(offset + 8, true)
    const start = offset + 12
    // encoding 0 is a raw array, whose length ignores `stored`; any other is deflated
    offset = start + (encoding === 0 ? length * width : stored)
    if (keys === null || width === 1 || length === 0) return
    // times stored as integers are always finite
    const floats = type === 0x64 || type === 0x66
    if (keys === TIMES && !floats) return
    let data: Uint8Array
    if (encoding === 0) {
      if (offset > size) throw new RangeError('FBX: array past the end of the file')
      data = bytes.slice(start, offset)
    } else {
      // inflate the stated number of elements, as FBXLoader does
      data = unzlibSync(bytes.subarray(start, offset), { out: new Uint8Array(length * width) })
      if (data.byteLength < length * width) throw new RangeError('FBX: array shorter than it says')
    }
    if (type === 0x64) checkKeys(keys, new Float64Array(data.buffer, 0, length), tally)
    else if (type === 0x66) checkKeys(keys, new Float32Array(data.buffer, 0, length), tally)
    else if (type === 0x69) checkKeys(keys, new Int32Array(data.buffer, 0, length), tally)
    else checkKeys(keys, Float64Array.from(new BigInt64Array(data.buffer, 0, length), Number), tally)
  }

  const node = (): boolean => {
    const end = word()
    const propertyCount = word()
    word()
    const keys = keyArrayName(view.getUint8(offset++))
    if (end === 0) return false
    for (let i = 0; i < propertyCount; i++) property(keys)
    let children = 0
    while (end > offset) if (node()) children++
    if (keys !== null && children > 0) throw new Refused('unreadable')
    return true
  }

  const atFooter = (): boolean =>
    size % 16 === 0 ? ((offset + BINARY_FOOTER_BYTES) & ~0xf) >= size : offset + BINARY_FOOTER_BYTES >= size
  while (!atFooter()) node()
}

// text: a list is the `a:` line plus the lines that follow at column 0

/** As in FBXLoader: text while the last line ends with a comma, numbers after that. */
type TextList = string | Array<number | string> | undefined

interface LinePatterns {
  begin: RegExp
  property: RegExp
  end: RegExp
}

function patternsFor(indent: number): LinePatterns {
  return {
    begin: new RegExp(`^\\t{${indent + 1}}(\\w+):(.*)\\{`),
    property: new RegExp(`^\\t{${indent + 1}}(\\w+):[\\s\\t\\r\\n](.*)`),
    end: new RegExp(`^\\t{${indent}}\\}`)
  }
}

const COMMENT_LINE = /^[\s\t]*;/
const BLANK_LINE = /^[\s\t]*$/
const CONTINUED_LINE = /^[^\s\t}]/
const KEY_ARRAY_LINE = /^\t*(?:KeyTime|KeyValueFloat):.*\{/

const numberList = (list: string): number[] => list.split(',').map((piece) => parseFloat(piece))

function scanText(text: string, tally: Tally): void {
  const nodeLine = /(?:^|[\r\n])(\t*)(KeyTime|KeyValueFloat):.*\{/g
  const lineBreak = /[\r\n]+/g
  const patterns = new Map<number, LinePatterns>()
  for (let found = nodeLine.exec(text); found !== null; found = nodeLine.exec(text)) {
    const indent = (found[1] ?? '').length
    const at = patterns.get(indent) ?? patternsFor(indent)
    patterns.set(indent, at)
    let list: TextList
    lineBreak.lastIndex = nodeLine.lastIndex
    let next = lineBreak.exec(text)
    while (next !== null) {
      const start = next.index + next[0].length
      next = lineBreak.exec(text)
      const end = next === null ? text.length : next.index
      const line = text.slice(start, end)
      if (COMMENT_LINE.test(line) || BLANK_LINE.test(line)) continue
      if (KEY_ARRAY_LINE.test(line) || at.begin.test(line)) throw new Refused('unreadable')
      const property = at.property.exec(line)
      if (property !== null) {
        if (property[1] !== 'a') throw new Refused('unreadable')
        const value = (property[2] ?? '').replace(/^"/, '').replace(/"$/, '').trim()
        if (Array.isArray(list)) list.push(value)
        else list = value
        if (!value.endsWith(',')) list = numberList(value)
      } else if (at.end.test(line)) {
        nodeLine.lastIndex = end
        break
      } else if (CONTINUED_LINE.test(line)) {
        list = (Array.isArray(list) ? list.join(',') : String(list)) + line
        if (!line.endsWith(',')) list = numberList(list)
      }
    }
    if (list === undefined) continue
    if (typeof list === 'string') throw new Refused('unreadable')
    // an empty list reads as one NaN
    if (list.length === 1 && Number.isNaN(list[0])) continue
    checkKeys(found[2] ?? '', list, tally)
  }
}

// entry point

function containsAscii(bytes: Uint8Array, word: string): boolean {
  const first = word.charCodeAt(0)
  const last = bytes.length - word.length
  for (let at = bytes.indexOf(first); at >= 0 && at <= last; at = bytes.indexOf(first, at + 1)) {
    let same = 1
    while (same < word.length && bytes[at + same] === word.charCodeAt(same)) same++
    if (same === word.length) return true
  }
  return false
}

/** Call it before `FBXLoader.parse`. Also throws for a file with curves that cannot be read here. */
export function checkFbxAnimationCurves(buffer: ArrayBuffer): void {
  const bytes = new Uint8Array(buffer)
  const tally: Tally = { samples: 0 }
  try {
    if (isBinaryFbx(buffer)) scanBinary(buffer, tally)
    else scanText(new TextDecoder().decode(bytes), tally)
  } catch (cause) {
    if (cause instanceof Refused) throw new ViewerError('parse', REFUSALS[cause.reason], { cause })
    if (containsAscii(bytes, CURVE_NODE)) throw new ViewerError('parse', REFUSALS.unreadable, { cause })
  }
}
