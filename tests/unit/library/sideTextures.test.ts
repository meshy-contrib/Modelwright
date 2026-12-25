import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fbxPictureRefs, locateReference, mtlPictureRefs, objMaterialLibraries, stageModelSides } from '@main/core/library/sideTextures'

/** Filler length of the timing cases and the time allowed per call. */
const FILLER = 200_000
const BOUND_MS = 1000

function timed<T>(run: () => T): { value: T; ms: number } {
  const start = performance.now()
  const value = run()
  return { value, ms: performance.now() - start }
}

function textFbx(objects: string): Uint8Array {
  return new TextEncoder().encode(`; FBX 7.4.0 project file\nFBXHeaderExtension:  {\n\tFBXHeaderVersion: 1003\n\tFBXVersion: 7400\n}\nObjects:  {\n${objects}}\n`)
}

/** Video record as exporters write it: the properties block, then `lines`. */
function video(name: string, lines: string[]): string {
  const body = lines.map((line) => `\t\t${line}\n`).join('')
  return `\tVideo: 2577426576, "Video::${name}", "Clip" {\n\t\tType: "Clip"\n\t\tProperties70:  {\n\t\t\tP: "Path", "KString", "XRefUrl", "", "C:/maps/${name}.png"\n\t\t}\n\t\tUseMipMap: 0\n${body}\t}\n`
}

function plainVideo(name: string, lines: string[]): string {
  return `\tVideo: 2577426576, "Video::${name}", "Clip" {\n\t\tType: "Clip"\n${lines.map((line) => `\t\t${line}\n`).join('')}\t}\n`
}

function texture(name: string): string {
  return `\tTexture: 2577426832, "Texture::${name}", "" {\n\t\tType: "TextureVideoClip"\n\t\tMedia: "Video::${name}"\n\t\tFileName: "C:/maps/${name}-texture.png"\n\t\tRelativeFilename: "${name}-texture.png"\n\t}\n`
}

describe('text FBX pictures', () => {
  it('finds file names after a Properties70 block', () => {
    const fbx = textFbx(video('Diffuse', ['Filename: "C:/maps/diffuse.png"', 'RelativeFilename: "maps/diffuse.png"']))
    expect(fbxPictureRefs(fbx)).toEqual(['maps/diffuse.png'])
  })

  it('lists external pictures once, preferring relative names', () => {
    const fbx = textFbx(
      [
        video('Wood', ['Filename: "D:\\work\\wood.png"', 'RelativeFilename: "textures\\wood.png"']),
        video('Stone', ['Filename: "D:\\work\\stone.png"']),
        video('InsideAgain', ['Filename: "inside.png"', 'RelativeFilename: "inside.png"']),
        video('Inside', ['Filename: "inside.png"', 'RelativeFilename: "inside.png"', 'Content: , "iVBORw0KGgoAAAANSUhEUgAA"']),
        video('WoodAgain', ['Filename: "D:\\work\\wood.png"', 'RelativeFilename: "textures\\wood.png"']),
        video('{Odd}', ['Filename: "C:/maps/}odd{.png"', 'RelativeFilename: "}odd{.png"'])
      ].join('')
    )
    expect(fbxPictureRefs(fbx)).toEqual(['textures\\wood.png', 'D:\\work\\stone.png', '}odd{.png'])
  })

  it('reads UTF-8 names and falls back to Latin-1', () => {
    expect(fbxPictureRefs(textFbx(video('A', ['RelativeFilename: "贴图.png"'])))).toEqual(['贴图.png'])
    const latin1 = Buffer.from(new TextDecoder().decode(textFbx(video('A', ['RelativeFilename: "Möbel.png"']))), 'latin1')
    expect(fbxPictureRefs(latin1)).toEqual(['Möbel.png'])
  })

  it('ignores Texture records', () => {
    expect(fbxPictureRefs(textFbx(texture('A') + texture('B')))).toEqual([])
    expect(fbxPictureRefs(textFbx(texture('A') + video('A', ['RelativeFilename: "a.png"']) + texture('B')))).toEqual(['a.png'])
  })

  it('reads unclosed records in linear time', () => {
    const cases: Record<string, string> = {
      'one open record and blank lines': `Video: {${'\n'.repeat(FILLER)}`,
      'records that open and never close': 'Video: {\n'.repeat(FILLER / 10),
      'keywords without a block': 'Video: \n'.repeat(FILLER / 10),
      'keywords on one line': 'Video:'.repeat(FILLER / 6),
      'blocks inside blocks': `Video: {${'{'.repeat(FILLER)}`
    }
    for (const [what, tail] of Object.entries(cases)) {
      const fbx = new TextEncoder().encode(`FBXHeaderExtension: {}\n${tail}`)
      const { value, ms } = timed(() => fbxPictureRefs(fbx))
      expect(value, what).toEqual([])
      expect(ms, what).toBeLessThan(BOUND_MS)
    }
  })

  it('reads long runs of blanks in linear time', () => {
    const blanks = ' '.repeat(FILLER)
    for (const line of [`Content:${blanks}x`, `Content:${blanks},${blanks}x`, `RelativeFilename:${blanks}x`, `Filename:${blanks}x`]) {
      const fbx = textFbx(`\tVideo: 1, "Video::A", "Clip" {\n\t\t${line}\n\t\tRelativeFilename: "a.png"\n\t}\n`)
      const { value, ms } = timed(() => fbxPictureRefs(fbx))
      expect(value, line.slice(0, 20)).toEqual(['a.png'])
      expect(ms, line.slice(0, 20)).toBeLessThan(BOUND_MS)
    }
  })
})

describe('binary FBX pictures', () => {
  it('skips records that reach past their parent', () => {
    // heads of Video records that all claim to end with the file, each containing the ones after it
    const count = 20_000
    const headBytes = 13
    const objectsBytes = headBytes + 'Objects'.length
    const videoBytes = headBytes + 'Video'.length
    const fileHeader = Buffer.alloc(27)
    fileHeader.write('Kaydara FBX Binary  ', 0, 'latin1')
    fileHeader[21] = 0x1a
    fileHeader.writeUInt32LE(7400, 23)
    const length = fileHeader.length + count * (objectsBytes + videoBytes) + headBytes
    const head = (end: number, name: string): Buffer => {
      const bytes = Buffer.alloc(headBytes + name.length)
      bytes.writeUInt32LE(end, 0)
      bytes[12] = name.length
      bytes.write(name, headBytes, 'latin1')
      return bytes
    }
    const parts: Buffer[] = [fileHeader]
    for (let k = 0; k < count; k++) {
      const at = fileHeader.length + k * (objectsBytes + videoBytes)
      parts.push(head(at + objectsBytes + videoBytes, 'Objects'), head(length, 'Video'))
    }
    const fbx = new Uint8Array(Buffer.concat([...parts, Buffer.alloc(headBytes)]))
    expect(fbx.byteLength).toBe(length)
    const { value, ms } = timed(() => fbxPictureRefs(fbx))
    expect(value).toEqual([])
    expect(ms).toBeLessThan(BOUND_MS)
  })
})

describe('OBJ material libraries', () => {
  it('reads mtllib names and trims trailing blanks', () => {
    const obj = ['mtllib a.mtl  \t \r', 'mtllib My Materials.mtl', 'MTLLIB a.mtl', '  mtllib\t b.mtl c.mtl', 'mtllib   ', 'mtllib', 'mtllibx.mtl', '# mtllib no.mtl', 'v 0 0 0'].join('\n')
    expect(objMaterialLibraries(obj)).toEqual(['a.mtl', 'My Materials.mtl', 'b.mtl c.mtl'])
  })

  it('reads a very long line in linear time', () => {
    const blanks = ' '.repeat(FILLER)
    const inside = timed(() => objMaterialLibraries(`mtllib a${blanks}b`))
    expect(inside.value).toEqual([`a${blanks}b`])
    expect(inside.ms).toBeLessThan(BOUND_MS)
    const after = timed(() => objMaterialLibraries(`mtllib a.mtl${blanks}\nmtllib${blanks}\n${blanks}mtllib b.mtl\n${blanks}x`))
    expect(after.value).toEqual(['a.mtl', 'b.mtl'])
    expect(after.ms).toBeLessThan(BOUND_MS)
  })

  it('caps the number of mtllib names at 512', () => {
    const lines = Array.from({ length: FILLER }, (_, k) => `mtllib m${k}.mtl`).join('\r')
    const { value, ms } = timed(() => objMaterialLibraries(lines))
    expect(value).toHaveLength(512)
    expect(value.slice(0, 2)).toEqual(['m0.mtl', 'm1.mtl'])
    expect(ms).toBeLessThan(BOUND_MS)
  })
})

describe('MTL pictures', () => {
  it('skips map options before the file name', () => {
    const mtl = ['map_Kd -o 0 1. .5 wood.png', 'map_Ks -s 1.5 2e3 gloss map.png', 'bump -bm 0.5 -t 1 1.2.3 normal.png', 'map_d -o 1 +2 -3.5E-2 mask.png'].join('\n')
    expect(mtlPictureRefs(mtl).map((ref) => ref.ref)).toEqual(['wood.png', 'gloss map.png', '1.2.3 normal.png', 'mask.png'])
  })

  it('reads a very long word after an option in linear time', () => {
    const digits = '1'.repeat(FILLER)
    const { value, ms } = timed(() => mtlPictureRefs(`newmtl A\nmap_Kd -o 1 ${digits}x wood.png\n`))
    expect(value.map((ref) => ref.ref)).toEqual([`${digits}x wood.png`])
    expect(ms).toBeLessThan(BOUND_MS)
  })
})

describe('stageModelSides', () => {
  let base: string
  let cases = 0
  const folders = (files: Record<string, string>): { model: string; staging: string } => {
    const model = path.join(base, `model-${++cases}`)
    const staging = path.join(base, `staging-${cases}`)
    mkdirSync(model)
    mkdirSync(staging)
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(model, name)), { recursive: true })
      writeFileSync(path.join(model, name), content)
    }
    return { model, staging }
  }

  beforeAll(() => {
    base = mkdtempSync(path.join(tmpdir(), 'm3d-side-textures-'))
  })

  afterAll(() => {
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })

  it('stages only picture files for an FBX', async () => {
    const named = ['photo.png', 'Shot.JPG', 'notes.txt', 'id_rsa', 'photo.png.zip', 'sub/keys.db', 'sub/bark.tga']
    const fbx = textFbx(named.map((name, k) => plainVideo(`V${k}`, [`Filename: "C:/elsewhere/${name}"`, `RelativeFilename: "${name}"`])).join(''))
    const { model, staging } = folders({ ...Object.fromEntries(named.map((name) => [name, `content of ${name}`])) })
    writeFileSync(path.join(model, 'Crate.fbx'), fbx)
    const { sides } = await stageModelSides(path.join(model, 'Crate.fbx'), 'fbx', staging, 'Crate', 'zh-CN')
    expect(sides.map((side) => `${side.role}:${path.basename(side.abs)}`).sort()).toEqual(['texture:Shot.JPG', 'texture:bark.tga', 'texture:photo.png'])
    expect(readdirSync(staging).sort()).toEqual(['Shot.JPG', 'bark.tga', 'photo.png'])
  })

  it('skips a symlink to a file of another type', async (context) => {
    const { model, staging } = folders({ 'notes.txt': 'not a picture', 'photo.png': 'a picture' })
    try {
      symlinkSync(path.join(model, 'notes.txt'), path.join(model, 'cover.png'), 'file')
    } catch {
      // no right to create file links on this account
      context.skip()
    }
    writeFileSync(path.join(model, 'Crate.fbx'), textFbx(plainVideo('A', ['RelativeFilename: "cover.png"']) + plainVideo('B', ['RelativeFilename: "photo.png"'])))
    await stageModelSides(path.join(model, 'Crate.fbx'), 'fbx', staging, 'Crate', 'zh-CN')
    expect(readdirSync(staging)).toEqual(['photo.png'])
  })

  it('skips the 8.3 short name of a file of another type', async (context) => {
    // 8.3 short name: PHOTOG~1.PNG for photograph.pngx
    const { model, staging } = folders({ 'photograph.pngx': 'not a picture', 'photo.png': 'a picture' })
    if (!existsSync(path.join(model, 'PHOTOG~1.PNG'))) context.skip()
    writeFileSync(path.join(model, 'Crate.fbx'), textFbx(plainVideo('A', ['RelativeFilename: "PHOTOG~1.PNG"']) + plainVideo('B', ['RelativeFilename: "photo.png"'])))
    await stageModelSides(path.join(model, 'Crate.fbx'), 'fbx', staging, 'Crate', 'zh-CN')
    expect(readdirSync(staging)).toEqual(['photo.png'])
  })

  it('stages the MTL file and its pictures for an OBJ', async () => {
    const quad = 'v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n'
    const mtl = 'newmtl Wood\nKd 1 1 1\nmap_Kd wood.png\nmap_Ks notes.txt\nbump keys.db\nmap_d masks/mask.bmp\n'
    const { model, staging } = folders({
      'chair.obj': `mtllib notes.txt\nmtllib wood.mtl\nmtllib keys.db\n${quad}`,
      'wood.mtl': mtl,
      'notes.txt': 'newmtl Secret\nmap_Kd wood.png\n',
      'keys.db': 'newmtl Keys\n',
      'wood.png': 'a picture',
      'masks/mask.bmp': 'a picture'
    })
    const { sides } = await stageModelSides(path.join(model, 'chair.obj'), 'obj', staging, 'Chair', 'zh-CN')
    expect(sides.map((side) => `${side.role}:${path.basename(side.abs)}:${side.label ?? ''}`).sort()).toEqual(['other:wood.mtl:mtl', 'texture:mask.bmp:mask', 'texture:wood.png:baseColor'])
    expect(readdirSync(staging).sort()).toEqual(['mask.bmp', 'wood.mtl', 'wood.png'])
    expect(readFileSync(path.join(staging, 'wood.mtl'), 'utf8')).toBe('newmtl Wood\nKd 1 1 1\nmap_Kd wood.png\nmap_Ks notes.txt\nbump keys.db\nmap_d mask.bmp\n')
  })

  it('finds side files of any encoding and stores the texts as UTF-8', async () => {
    const pillar = {
      gb18030: { name: '石柱 材质', bytes: [0xca, 0xaf, 0xd6, 0xf9, 0x20, 0xb2, 0xc4, 0xd6, 0xca] },
      shift_jis: { name: '石柱 材質', bytes: [0x90, 0xce, 0x92, 0x8c, 0x20, 0x8d, 0xde, 0x8e, 0xbf] },
      latin1: { name: 'Möbel é', bytes: [0x4d, 0xf6, 0x62, 0x65, 0x6c, 0x20, 0xe9] }
    }
    for (const { name, bytes } of Object.values(pillar)) {
      const { model, staging } = folders({ [`tex/${name}.png`]: 'a picture' })
      const written = (text: string): Buffer => Buffer.concat(text.split('*').flatMap((part, k) => (k === 0 ? [Buffer.from(part)] : [Buffer.from(bytes), Buffer.from(part)])))
      writeFileSync(path.join(model, 'pillar.obj'), written('mtllib *.mtl\nusemtl *\nv 0 0 0\n'))
      writeFileSync(path.join(model, `${name}.mtl`), written('newmtl *\nmap_Kd tex\\*.png\n'))
      const { missing } = await stageModelSides(path.join(model, 'pillar.obj'), 'obj', staging, 'Pillar', 'zh-CN')
      expect(missing).toEqual([])
      expect(readdirSync(staging).sort()).toEqual(['Pillar.obj', `${name}.mtl`, `${name}.png`].sort())
      expect(readFileSync(path.join(staging, 'Pillar.obj'), 'utf8')).toBe(`mtllib ${name}.mtl\nusemtl ${name}\nv 0 0 0\n`)
      expect(readFileSync(path.join(staging, `${name}.mtl`), 'utf8')).toBe(`newmtl ${name}\nmap_Kd ${name}.png\n`)
    }
  })

  it('reads names by the interface language when the file names do not tell', async () => {
    const material = Buffer.from([0x83, 0x7d, 0x83, 0x65, 0x83, 0x8a, 0x83, 0x41, 0x83, 0x8b]) // マテリアル in Shift_JIS, also valid GB18030
    const { model, staging } = folders({ 'box.mtl': '' })
    writeFileSync(path.join(model, 'box.obj'), Buffer.concat([Buffer.from('mtllib box.mtl\nusemtl '), material, Buffer.from('\nv 0 0 0\n')]))
    writeFileSync(path.join(model, 'box.mtl'), Buffer.concat([Buffer.from('newmtl '), material, Buffer.from('\n')]))
    await stageModelSides(path.join(model, 'box.obj'), 'obj', staging, 'Box', 'ja')
    expect(readFileSync(path.join(staging, 'Box.obj'), 'utf8')).toBe('mtllib box.mtl\nusemtl マテリアル\nv 0 0 0\n')
    expect(readFileSync(path.join(staging, 'box.mtl'), 'utf8')).toBe('newmtl マテリアル\n')
  })

  it('stores an OBJ and its MTL without their byte order mark', async () => {
    const { model, staging } = folders({ 'lamp.obj': '\ufeffmtllib glass.mtl\nv 0 0 0\n', 'glass.mtl': '\ufeffnewmtl Glass\n' })
    await stageModelSides(path.join(model, 'lamp.obj'), 'obj', staging, 'Lamp', 'zh-CN')
    expect(readFileSync(path.join(staging, 'Lamp.obj'), 'utf8')).toBe('mtllib glass.mtl\nv 0 0 0\n')
    expect(readFileSync(path.join(staging, 'glass.mtl'), 'utf8')).toBe('newmtl Glass\n')
  })

  it('names a missing MTL file unless the OBJ has one of its own name', async () => {
    const { model, staging } = folders({ 'lamp.obj': 'mtllib parts/old stone.mtl\nmtllib C:\\work\\glow.mtl\nv 0 0 0\n' })
    expect(await stageModelSides(path.join(model, 'lamp.obj'), 'obj', staging, 'Lamp', 'zh-CN')).toEqual({ sides: [], missing: ['old stone.mtl', 'glow.mtl'] })
    writeFileSync(path.join(model, 'lamp.mtl'), 'newmtl Stone\n')
    const { missing } = await stageModelSides(path.join(model, 'lamp.obj'), 'obj', staging, 'Lamp', 'zh-CN')
    expect(missing).toEqual([])
  })

  it('points a renamed OBJ to the MTL of its own name', async () => {
    const { model, staging } = folders({ 'lamp.obj': 'mtllib untitled.mtl\nv 0 0 0\n', 'lamp.mtl': 'newmtl Glass\n' })
    copyFileSync(path.join(model, 'lamp.obj'), path.join(staging, 'Lamp.obj'))
    await stageModelSides(path.join(model, 'lamp.obj'), 'obj', staging, 'Lamp', 'zh-CN')
    expect(readFileSync(path.join(staging, 'Lamp.obj'), 'utf8')).toBe('mtllib Lamp.mtl\nv 0 0 0\n')
    expect(readFileSync(path.join(staging, 'Lamp.mtl'), 'utf8')).toBe('newmtl Glass\n')
  })

  it('skips a material library without the mtl extension', async () => {
    const { model, staging } = folders({ 'chair.obj': 'mtllib notes.txt\nv 0 0 0\n', 'notes.txt': 'newmtl A\nmap_Kd wood.png\n', 'wood.png': 'a picture' })
    expect(await stageModelSides(path.join(model, 'chair.obj'), 'obj', staging, 'Chair', 'zh-CN')).toEqual({ sides: [], missing: [] })
    expect(readdirSync(staging)).toEqual([])
  })

  it('skips references longer than a path', async () => {
    const { model, staging } = folders({ 'a.png': 'a picture' })
    expect(await locateReference('a.png', model, model)).not.toBeNull()
    const long = `a${' '.repeat(FILLER)}b`
    const start = performance.now()
    expect(await locateReference(long, model, model)).toBeNull()
    expect(await locateReference(`a${'.'.repeat(FILLER)}b.png`, model, model)).toBeNull()
    writeFileSync(path.join(model, 'chair.obj'), `mtllib ${long}\nv 0 0 0\n`)
    expect(await stageModelSides(path.join(model, 'chair.obj'), 'obj', staging, 'Chair', 'zh-CN')).toEqual({ sides: [], missing: [] })
    writeFileSync(path.join(model, 'Crate.fbx'), textFbx(plainVideo('A', [`RelativeFilename: "${long}.png"`])))
    expect(await stageModelSides(path.join(model, 'Crate.fbx'), 'fbx', staging, 'Crate', 'zh-CN')).toEqual({ sides: [], missing: [] })
    expect(performance.now() - start).toBeLessThan(BOUND_MS)
  })
})
