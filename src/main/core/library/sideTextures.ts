// Material files and pictures an OBJ or FBX refers to outside itself: `mtllib` files with their pictures, and FBX Video
// objects without embedded content (`RelativeFilename`, else `Filename`), as in three's FBXLoader.
// A reference is resolved in the model's folder, else by file name there: exporters often write absolute paths.

import { isUtf8 } from 'node:buffer'
import { createReadStream, createWriteStream } from 'node:fs'
import { copyFile, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Duplex } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { Locale } from '@shared/common'
import { decodeText, referenceFileName } from '@shared/domain/asset'
import { isInside } from '@main/pathInside'
import { classifySideUri, lookUpSideFile } from '../mesh/sideFiles'
import { relativeInside } from './paths'

const SIDE_MAX_BYTES = 256 * 1024 * 1024
const MTL_MAX_BYTES = 16 * 1024 * 1024
const MAX_REFERENCES = 512
const REFERENCE_MAX_CHARS = 1024
const PICTURE_EXTENSIONS: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.gif', '.tga', '.tif', '.tiff', '.dds', '.ktx2', '.exr', '.hdr', '.psd', '.avif'])
const MATERIAL_EXTENSIONS: ReadonlySet<string> = new Set(['.mtl'])

/** `real` is the resolved file, links and short names differ from the written name. */
function isOfKind(real: string, storedName: string, extensions: ReadonlySet<string>): boolean {
  return extensions.has(path.extname(real).toLowerCase()) && extensions.has(path.extname(storedName).toLowerCase())
}

export interface MtlPictureRef {
  slot: string | null
  ref: string
  line: number
  start: number
  end: number
}

const MTL_SLOTS: Record<string, string | null> = {
  map_kd: 'baseColor',
  map_ka: 'ambient',
  map_ks: 'specular',
  map_ns: 'roughness',
  map_d: 'mask',
  map_bump: 'normal',
  bump: 'normal',
  norm: 'normal',
  map_ke: 'emission',
  map_pr: 'roughness',
  map_pm: 'metallic',
  map_ps: 'sheen',
  disp: 'displacement',
  decal: 'decal',
  refl: 'reflection'
}

/** Option → number of values (`-o`, `-s`, `-t` take one to three). */
const MTL_OPTIONS: Record<string, number> = { '-blendu': 1, '-blendv': 1, '-boost': 1, '-mm': 2, '-o': 3, '-s': 3, '-t': 3, '-texres': 1, '-clamp': 1, '-bm': 1, '-imfchan': 1, '-type': 1, '-cc': 1 }
const VARIABLE = new Set(['-o', '-s', '-t'])

/** The file name is the rest of the line after the options and may hold spaces. */
export function mtlPictureRefs(text: string): MtlPictureRef[] {
  const out: MtlPictureRef[] = []
  const lines = text.split(/\r\n|\r|\n/)
  lines.forEach((raw, line) => {
    const statement = /^\s*(\S+)/.exec(raw)
    if (statement === null) return
    const keyword = statement[1]!.toLowerCase()
    if (!(keyword in MTL_SLOTS)) return
    const token = /\S+/g
    token.lastIndex = statement.index + statement[0].length
    let found: RegExpExecArray | null
    let start = -1
    for (;;) {
      found = token.exec(raw)
      if (found === null) break
      const word = found[0].toLowerCase()
      const takes = MTL_OPTIONS[word]
      if (takes === undefined) {
        start = found.index
        break
      }
      for (let k = 0; k < takes; k++) {
        const value = token.exec(raw)
        if (value === null) break
        // optional second and third numbers of -o / -s / -t
        if (VARIABLE.has(word) && k > 0 && !/^[-+]?(\d+(\.\d*)?|\.\d+)(e[-+]?\d+)?$/i.test(value[0])) {
          token.lastIndex = value.index
          break
        }
      }
    }
    if (start < 0) return
    const ref = raw.slice(start).trim()
    if (ref.length === 0) return
    out.push({ slot: MTL_SLOTS[keyword] ?? null, ref, line, start, end: start + ref.length })
  })
  return out.slice(0, MAX_REFERENCES)
}

export function objMaterialLibraries(text: string): string[] {
  const out: string[] = []
  for (const match of text.matchAll(/^[ \t]*mtllib[ \t]+(.*)$/gim)) {
    const names = match[1]!.trimEnd()
    if (names.length === 0) continue
    if (!out.includes(names)) out.push(names)
    if (out.length >= MAX_REFERENCES) break
  }
  return out
}

/** For a line that is not one existing name. */
function splitLibraries(line: string): string[] {
  return line.split(/\s+/).filter((name) => name.length > 0)
}

// FBX

const FBX_MAGIC = 'Kaydara FBX Binary  \0'

function binaryFbxPictures(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const version = view.getUint32(23, true)
  const wide = version >= 7500
  const header = wide ? 25 : 13
  const latin = new TextDecoder('latin1')
  const utf8 = new TextDecoder()
  interface Node { name: string; propsAt: number; props: number; childrenAt: number; end: number }
  const nodeAt = (offset: number): Node | null => {
    if (offset + header > bytes.byteLength) return null
    const end = wide ? Number(view.getBigUint64(offset, true)) : view.getUint32(offset, true)
    if (end === 0) return null
    const props = wide ? Number(view.getBigUint64(offset + 8, true)) : view.getUint32(offset + 4, true)
    const listLength = wide ? Number(view.getBigUint64(offset + 16, true)) : view.getUint32(offset + 8, true)
    const nameLength = bytes[offset + header - 1] ?? 0
    const propsAt = offset + header + nameLength
    if (end > bytes.byteLength || end <= offset || propsAt + listLength > end) return null
    return { name: latin.decode(bytes.subarray(offset + header, propsAt)), propsAt, props, childrenAt: propsAt + listLength, end }
  }
  const childrenOf = (from: number, to: number): Node[] => {
    const out: Node[] = []
    let at = from
    while (at < to) {
      const node = nodeAt(at)
      if (node === null || node.end > to) break
      out.push(node)
      at = node.end
    }
    return out
  }
  const firstBlob = (node: Node): { type: string; bytes: Uint8Array } | null => {
    if (node.props < 1) return null
    const type = String.fromCharCode(bytes[node.propsAt] ?? 0)
    if (type !== 'S' && type !== 'R') return null
    const length = view.getUint32(node.propsAt + 1, true)
    const start = node.propsAt + 5
    return start + length <= node.end ? { type, bytes: bytes.subarray(start, start + length) } : null
  }
  const pictures: string[] = []
  // several Video objects can share a picture, one of them holds it
  const embeddedNames = new Set<string>()
  const top = childrenOf(27, bytes.byteLength)
  for (const objects of top.filter((node) => node.name === 'Objects')) {
    for (const video of childrenOf(objects.childrenAt, objects.end)) {
      if (video.name !== 'Video') continue
      let relative = ''
      let absolute = ''
      let embedded = false
      for (const child of childrenOf(video.childrenAt, video.end)) {
        const blob = firstBlob(child)
        if (blob === null) continue
        if (child.name === 'RelativeFilename' && blob.type === 'S') relative = utf8.decode(blob.bytes)
        else if ((child.name === 'Filename' || child.name === 'FileName') && blob.type === 'S') absolute = utf8.decode(blob.bytes)
        else if (child.name === 'Content' && blob.bytes.byteLength > 0) embedded = true
      }
      const name = relative || absolute
      if (embedded) embeddedNames.add(name)
      else if (name.length > 0 && !pictures.includes(name) && pictures.length < MAX_REFERENCES) pictures.push(name)
    }
  }
  return pictures.filter((name) => !embeddedNames.has(name))
}

const VIDEO_KEYWORD = 'Video:'
const QUOTE = 0x22
const BRACE_OPEN = 0x7b
const BRACE_CLOSE = 0x7d
const LINE_FEED = 0x0a
const CARRIAGE_RETURN = 0x0d

function opensLine(text: string, at: number): boolean {
  let i = at - 1
  while (i >= 0 && (text.charCodeAt(i) === 0x20 || text.charCodeAt(i) === 0x09)) i--
  return i < 0 || text.charCodeAt(i) === LINE_FEED || text.charCodeAt(i) === CARRIAGE_RETURN
}

function openingBrace(text: string, from: number): number {
  let quoted = false
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === LINE_FEED || c === CARRIAGE_RETURN) return -1
    if (c === QUOTE) quoted = !quoted
    else if (!quoted && c === BRACE_OPEN) return i
  }
  return -1
}

function closingBrace(text: string, open: number): number {
  let depth = 0
  let quoted = false
  for (let i = open; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === QUOTE) quoted = !quoted
    else if (quoted) continue
    else if (c === BRACE_OPEN) depth++
    else if (c === BRACE_CLOSE && --depth === 0) return i
  }
  return -1
}

function asciiFbxPictures(text: string): string[] {
  const pictures: string[] = []
  const embeddedNames = new Set<string>()
  // walk each Video record to its closing brace (`Properties70` stands before the file names)
  let at = text.indexOf(VIDEO_KEYWORD)
  while (at !== -1 && pictures.length < MAX_REFERENCES) {
    let next = at + VIDEO_KEYWORD.length
    const open = opensLine(text, at) ? openingBrace(text, next) : -1
    if (open !== -1) {
      const close = closingBrace(text, open)
      if (close === -1) break
      const body = text.slice(open + 1, close)
      const relative = /RelativeFilename:\s*"([^"]*)"/.exec(body)?.[1] ?? ''
      const absolute = /File[Nn]ame:\s*"([^"]*)"/.exec(body)?.[1] ?? ''
      const embedded = /Content:\s*(?:,\s*)?"[^"]+"/.test(body)
      const name = relative || absolute
      if (embedded) embeddedNames.add(name)
      else if (name.length > 0 && !pictures.includes(name)) pictures.push(name)
      next = close + 1
    }
    at = text.indexOf(VIDEO_KEYWORD, next)
  }
  return pictures.filter((name) => !embeddedNames.has(name))
}

export function fbxPictureRefs(bytes: Uint8Array): string[] {
  if (bytes.byteLength > 27 && new TextDecoder('latin1').decode(bytes.subarray(0, 21)) === FBX_MAGIC) {
    try {
      return binaryFbxPictures(bytes)
    } catch {
      return []
    }
  }
  return asciiFbxPictures(decodeText(bytes))
}

// resolving references

/** Resolved against `baseDir`, else by file name in `modelDir`. null when missing, outside or too large. */
export async function locateReference(ref: string, baseDir: string, modelDir: string): Promise<string | null> {
  if (ref.length > REFERENCE_MAX_CHARS) return null
  const tries: Array<{ dir: string; relative: string }> = []
  const written = classifySideUri(ref.replace(/\\/g, '/'))
  if (written.kind === 'file') {
    const relative = relativeInside(modelDir, path.resolve(baseDir, ...written.relative.split('/')))
    if (relative !== null && relative !== '') tries.push({ dir: modelDir, relative })
  }
  const name = referenceFileName(ref)
  if (name.length > 0 && classifySideUri(name).kind === 'file') tries.push({ dir: modelDir, relative: name })
  for (const attempt of tries) {
    const found = await lookUpSideFile(attempt.dir, attempt.relative)
    if (found.status === 'ok' && found.bytes <= SIDE_MAX_BYTES) return found.realPath
  }
  return null
}

async function insideFile(file: string, modelDir: string): Promise<string | null> {
  try {
    const [folder, target] = await Promise.all([realpath(modelDir), realpath(file)])
    if (!isInside(folder, target)) return null
    const info = await stat(target)
    return info.isFile() && info.size <= SIDE_MAX_BYTES ? target : null
  } catch {
    return null
  }
}

/** UTF-8, else Latin-1 (keeps the bytes when written back). */
export async function readSideText(file: string): Promise<{ text: string; encoding: 'utf8' | 'latin1' }> {
  const bytes = await readFile(file)
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes), encoding: 'utf8' }
  } catch {
    // `TextDecoder('latin1')` is windows-1252
    return { text: bytes.toString('latin1'), encoding: 'latin1' }
  }
}

/** Searched in the bytes, an OBJ can be too large for a string. */
function mtllibLines(buffer: Buffer): Buffer {
  const out: Buffer[] = []
  let at = buffer.indexOf('mtllib')
  while (at !== -1 && out.length < MAX_REFERENCES) {
    let lineStart = at
    while (lineStart > 0 && (buffer[lineStart - 1] === 0x20 || buffer[lineStart - 1] === 0x09)) lineStart--
    const atLineStart = lineStart === 0 || buffer[lineStart - 1] === 0x0a || buffer[lineStart - 1] === 0x0d
    let end = buffer.indexOf(0x0a, at)
    if (end === -1) end = buffer.byteLength
    if (atLineStart) out.push(buffer.subarray(at, end + 1))
    at = buffer.indexOf('mtllib', end)
  }
  return Buffer.concat(out)
}

/** Tried in this order, the likeliest for the interface language first. */
const OLDER_ENCODINGS: Record<Locale, readonly string[]> = {
  'zh-CN': ['gb18030', 'shift_jis', 'latin1'],
  ja: ['shift_jis', 'gb18030', 'latin1'],
  en: ['latin1', 'gb18030', 'shift_jis']
}

/**
 * Encoding of the texts of a model that are not UTF-8: the first that fits and in which most of the files they name exist.
 * `locate` reads the texts in an encoding and tells for each name whether its file was found.
 */
async function encodingByFiles(language: Locale, locate: (older: string) => Promise<boolean[]>): Promise<string> {
  let best = 'latin1'
  let most = -1
  for (const older of OLDER_ENCODINGS[language]) {
    let located: boolean[]
    try {
      located = await locate(older)
    } catch {
      continue // the text does not fit
    }
    const found = located.filter(Boolean).length
    if (found > most) {
      best = older
      most = found
    }
    if (found === located.length) break
  }
  return best
}

const RESERVED = new Set(['thumb.webp', 'turntable.webp', 'task.json', 'pipeline.modelwright.json', 'motions.json'])

interface MaterialLibrary {
  real: string
  name: string
  dir: string
}

export interface StagedSide {
  abs: string
  role: 'texture' | 'other'
  label: string | null
}

/**
 * Copies the side files of an OBJ or FBX next to the staged model, by file name. Of two FBX pictures with one name
 * the first is kept. A clashing MTL gets a new name (`Cloth_2.mtl`), the OBJ's `mtllib` lines follow.
 * `missing`: names of the pictures and material files that were not found.
 */
export async function stageModelSides(sourcePath: string, format: 'obj' | 'fbx', stagingDir: string, modelStem: string, language: Locale): Promise<{ sides: StagedSide[]; missing: string[] }> {
  const modelDir = path.dirname(sourcePath)
  const out: StagedSide[] = []
  const missing = new Set<string>()
  const noteMissing = (ref: string, extensions = PICTURE_EXTENSIONS): void => {
    const name = referenceFileName(ref)
    if (ref.length <= REFERENCE_MAX_CHARS && extensions.has(path.extname(name).toLowerCase())) missing.add(name)
  }
  /** Lower-cased stored name → real source path. */
  const taken = new Map<string, string>([...RESERVED].map((name) => [name, '']))
  taken.set(`${modelStem}.${format}`.toLowerCase(), sourcePath)
  /** `wanted`, else the next free `<stem>_<n>` if allowed. null = none free. */
  const claim = (real: string, wanted: string, renameAllowed: boolean): { name: string; fresh: boolean } | null => {
    const ext = path.extname(wanted)
    const stem = wanted.slice(0, wanted.length - ext.length)
    for (let n = 1; n < 1000; n++) {
      const name = n === 1 ? wanted : `${stem}_${n}${ext}`
      const owner = taken.get(name.toLowerCase())
      if (owner === real) return { name, fresh: false }
      if (owner === undefined) {
        taken.set(name.toLowerCase(), real)
        return { name, fresh: true }
      }
      if (!renameAllowed) return null
    }
    return null
  }
  const stagedPictures = new Map<string, string>() // real path → stored name
  const stagePicture = async (real: string, ref: string, slot: string | null, renameAllowed: boolean): Promise<string | null> => {
    const known = stagedPictures.get(real)
    if (known !== undefined) return known
    const wanted = referenceFileName(ref)
    if (!isOfKind(real, wanted, PICTURE_EXTENSIONS)) return null
    const claimed = claim(real, wanted, renameAllowed)
    if (claimed === null) return null
    try {
      await copyFile(real, path.join(stagingDir, claimed.name))
    } catch {
      taken.delete(claimed.name.toLowerCase())
      return null
    }
    stagedPictures.set(real, claimed.name)
    out.push({ abs: path.join(stagingDir, claimed.name), role: 'texture', label: slot })
    return claimed.name
  }

  if (format === 'fbx') {
    for (const ref of fbxPictureRefs(new Uint8Array(await readFile(sourcePath)))) {
      const real = await locateReference(ref, modelDir, modelDir)
      if (real === null) noteMissing(ref)
      else await stagePicture(real, ref, null, false)
    }
    return { sides: out, missing: [...missing] }
  }

  // OBJ: the material files it names, else its own. Pictures are relative to `dir`.
  const model = path.join(stagingDir, `${modelStem}.${format}`)
  const objBytes = await readFile(sourcePath)
  const utf8 = isUtf8(objBytes)
  const bom = objBytes.subarray(0, 3).equals(Buffer.from('\ufeff'))
  const libraryLines = mtllibLines(bom ? objBytes.subarray(3) : objBytes)
  const writtenDir = (ref: string): string => {
    const written = classifySideUri(ref.replace(/\\/g, '/'))
    return written.kind === 'file' ? path.dirname(path.resolve(modelDir, ...written.relative.split('/'))) : modelDir
  }
  const findLibraries = async (older: string): Promise<{ libraries: MaterialLibrary[]; references: Array<{ written: string; real: string }>; unfound: string[]; own: string | null }> => {
    const libraries: MaterialLibrary[] = []
    const references: Array<{ written: string; real: string }> = []
    const unfound: string[] = []
    for (const line of objMaterialLibraries(new TextDecoder(utf8 ? 'utf-8' : older, { fatal: true }).decode(libraryLines))) {
      const whole = await locateReference(line, modelDir, modelDir)
      const names = whole !== null ? [line] : splitLibraries(line)
      const before = references.length
      for (const name of names) {
        const real = whole ?? (await locateReference(name, modelDir, modelDir))
        if (real === null) continue
        references.push({ written: name, real })
        if (!libraries.some((l) => l.real === real)) libraries.push({ real, name: referenceFileName(name), dir: writtenDir(name) })
      }
      if (references.length === before) unfound.push(line)
    }
    const own = libraries.length === 0 ? await insideFile(`${sourcePath.slice(0, sourcePath.length - path.extname(sourcePath).length)}.mtl`, modelDir) : null
    if (own !== null) {
      libraries.push({ real: own, name: `${modelStem}.mtl`, dir: modelDir })
      references.push(...unfound.map((written) => ({ written, real: own })))
    }
    return { libraries, references, unfound, own }
  }
  const readLibrary = async (library: MaterialLibrary): Promise<Buffer | null> => {
    if (!isOfKind(library.real, library.name, MATERIAL_EXTENSIONS)) return null
    if ((await stat(library.real)).size > MTL_MAX_BYTES) return null
    return readFile(library.real).catch(() => null)
  }
  const older = await encodingByFiles(language, async (tried) => {
    const { libraries, unfound, own } = await findLibraries(tried)
    const located = unfound.map(() => false)
    for (const library of libraries) {
      const bytes = await readLibrary(library)
      if (bytes === null) continue
      located.push(own === null)
      for (const { ref } of mtlPictureRefs(decodeText(bytes, tried))) located.push((await locateReference(ref, library.dir, modelDir)) !== null)
    }
    return located
  })
  // the copies in the library are UTF-8 without a BOM
  if (!utf8 || bom) await pipeline(createReadStream(sourcePath), Duplex.fromWeb(new TextDecoderStream(utf8 ? 'utf-8' : older)), createWriteStream(model))
  const { libraries, references, unfound, own } = await findLibraries(older)
  if (own === null) for (const line of unfound) noteMissing(line, MATERIAL_EXTENSIONS)
  const storedLibraries = new Map<string, string>()
  for (const library of libraries) {
    const bytes = await readLibrary(library)
    if (bytes === null) continue
    const claimed = claim(library.real, library.name, true)
    if (claimed === null || !claimed.fresh) continue
    const stored = claimed.name
    const text = decodeText(bytes, older)
    const lines = text.split(/(\r\n|\r|\n)/) // separators kept at odd indices
    const edits = new Map<number, Array<{ start: number; end: number; name: string }>>()
    for (const ref of mtlPictureRefs(text)) {
      const real = await locateReference(ref.ref, library.dir, modelDir)
      if (real === null) {
        noteMissing(ref.ref)
        continue
      }
      const name = await stagePicture(real, ref.ref, ref.slot, true)
      if (name === null || name === ref.ref) continue
      const list = edits.get(ref.line) ?? []
      list.push({ start: ref.start, end: ref.end, name })
      edits.set(ref.line, list)
    }
    for (const [line, list] of edits) {
      let value = lines[line * 2] ?? ''
      for (const edit of list.sort((a, b) => b.start - a.start)) value = value.slice(0, edit.start) + edit.name + value.slice(edit.end)
      lines[line * 2] = value
    }
    const target = path.join(stagingDir, stored)
    await writeFile(target, lines.join(''))
    out.push({ abs: target, role: 'other', label: 'mtl' })
    storedLibraries.set(library.real, stored)
  }
  const writtenKey = (written: string): string => written.replace(/\\/g, '/').toLowerCase()
  const storedAs = new Map<string, string>()
  let renamed = false
  for (const reference of references) {
    const stored = storedLibraries.get(reference.real)
    if (stored === undefined) continue
    storedAs.set(writtenKey(reference.written), stored)
    if (stored.toLowerCase() !== referenceFileName(reference.written).toLowerCase()) renamed = true
  }
  if (renamed && (await stat(model).then((info) => info.isFile(), () => false))) {
    const rewritten = `${model}.mtllib.part`
    try {
      await copyObjRenamingLibraries(model, rewritten, (written) => storedAs.get(writtenKey(written)))
      await rename(rewritten, model)
    } finally {
      await unlink(rewritten).catch(() => undefined)
    }
  }
  return { sides: out, missing: [...missing] }
}

/**
 * `rename` returning undefined keeps the name. A line is tried as one name with spaces first.
 * Streamed.
 */
export async function copyObjRenamingLibraries(src: string, dest: string, rename: (written: string) => string | undefined): Promise<void> {
  const renameLine = (line: Buffer): Buffer => {
    let i = 0
    while (i < line.length && (line[i] === 0x20 || line[i] === 0x09)) i++
    if (line.subarray(i, i + 6).toString('latin1') !== 'mtllib' || (line[i + 6] !== 0x20 && line[i + 6] !== 0x09)) return line
    let encoding: 'utf8' | 'latin1' = 'utf8'
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(line)
    } catch {
      encoding = 'latin1'
      text = line.toString('latin1')
    }
    const ending = /\r?\n$/.exec(text)?.[0] ?? ''
    const head = text.slice(0, i + 6)
    const body = text.slice(i + 6, text.length - ending.length)
    const whole = body.trim()
    const wholeName = /\s/.test(whole) ? rename(whole) : undefined
    // function replacement: `$` in a name is literal
    const names = wholeName !== undefined ? body.replace(whole, () => wholeName) : body.replace(/\S+/g, (token) => rename(token) ?? token)
    return names === body ? line : Buffer.from(head + names + ending, encoding)
  }
  await pipeline(
    createReadStream(src),
    async function* (source: AsyncIterable<Buffer>) {
      let carry = Buffer.alloc(0)
      for await (const chunk of source) {
        const data = carry.length === 0 ? chunk : Buffer.concat([carry, chunk])
        const lines: Buffer[] = []
        let start = 0
        for (let end = data.indexOf(0x0a, start); end !== -1; end = data.indexOf(0x0a, start)) {
          lines.push(renameLine(data.subarray(start, end + 1)))
          start = end + 1
        }
        carry = Buffer.from(data.subarray(start))
        if (lines.length > 0) yield Buffer.concat(lines)
      }
      if (carry.length > 0) yield renameLine(carry)
    },
    createWriteStream(dest, { flags: 'wx' })
  )
}
