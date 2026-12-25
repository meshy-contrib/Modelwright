import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { newId } from '@shared/common'
import { extensionOf, isSafeSegment, relativeInside, resolveInside, safeFileStem, splitRelative } from '@main/core/library/paths'
import type { CommitVersionInput } from '@main/core/library/types'
import type { Harness } from './helpers'
import { addVersion, createHarness, failureKind, listFiles, NO_FLAGS } from './helpers'

const exists = (p: string): Promise<boolean> =>
  stat(p).then(
    () => true,
    () => false
  )

const ESCAPES = [
  '..',
  '../outside.txt',
  '..\\outside.txt',
  'assets/../../outside.txt',
  'assets\\..\\..\\outside.txt',
  'assets/ast_x/../../../outside.txt',
  './../outside.txt',
  '/etc/passwd',
  '\\Windows\\win.ini',
  '\\\\server\\share\\file.glb',
  '//server/share/file.glb',
  'C:\\Windows\\win.ini',
  'c:/Windows/win.ini',
  'C:outside.txt',
  'assets/model.glb:hidden-stream',
  'assets/NUL',
  'assets/con.glb',
  'assets/COM1',
  'assets/lpt9.txt',
  'assets/a\0b.glb',
  'assets/trailing-dot.',
  'assets/trailing-space ',
  'assets/what?.glb',
  'assets/star*.glb',
  'assets/quote".glb',
  'assets/pipe|x.glb',
  'assets/<angle>.glb',
  'assets/tab\tname.glb'
]

describe('path rules', () => {
  const root = path.resolve('some', 'library root')

  it('resolves relative paths with either separator', () => {
    expect(splitRelative('assets/ast_1/ver_1/Rock.glb')).toEqual(['assets', 'ast_1', 'ver_1', 'Rock.glb'])
    expect(splitRelative('assets\\ast_1\\textures\\石头 BaseColor.png')).toEqual(['assets', 'ast_1', 'textures', '石头 BaseColor.png'])
    expect(splitRelative('a//b/./c/')).toEqual(['a', 'b', 'c'])
    expect(splitRelative('')).toEqual([])
    expect(splitRelative('.trash/x')).toEqual(['.trash', 'x'])
    expect(resolveInside(root, 'inputs/img_1.png')).toBe(path.join(root, 'inputs', 'img_1.png'))
    expect(resolveInside(root, '')).toBe(root)
    expect(resolveInside(root, 'a..b/c...d')).toBe(path.join(root, 'a..b', 'c...d'))
  })

  it('rejects paths that escape the root or use reserved names', async () => {
    for (const attempt of ESCAPES) {
      expect(await failureKind(() => resolveInside(root, attempt)), JSON.stringify(attempt)).toBe('validation')
    }
    expect(await failureKind(() => resolveInside(root, 42 as unknown as string))).toBe('validation')
  })

  it('returns a forward-slash path inside the root or null', () => {
    expect(relativeInside(root, path.join(root, 'assets', 'ast_1', 'Rock.glb'))).toBe('assets/ast_1/Rock.glb')
    expect(relativeInside(root, root)).toBe('')
    expect(relativeInside(root, root + path.sep)).toBe('')
    expect(relativeInside(root, path.dirname(root))).toBeNull()
    expect(relativeInside(root, path.join(root, '..', 'elsewhere', 'x'))).toBeNull()
    expect(relativeInside(root, root + '-backup' + path.sep + 'x.glb')).toBeNull()
    expect(relativeInside(root, 'relative/x.glb')).toBeNull()
    expect(relativeInside(root, '')).toBeNull()
    expect(relativeInside(root, path.join(root, 'a\0b'))).toBeNull()
    if (process.platform === 'win32') {
      // NTFS is case-insensitive
      expect(relativeInside(root, path.join(root.toUpperCase(), 'inputs', 'a.png'))).toBe('inputs/a.png')
      expect(relativeInside(root, 'Z:\\somewhere\\else.glb')).toBeNull()
    }
  })

  it('checks segments, file stems and extensions', async () => {
    expect(isSafeSegment('Rock_BaseColor.png')).toBe(true)
    expect(isSafeSegment('长满青苔的石头 (2).glb')).toBe(true)
    expect(isSafeSegment('.trash')).toBe(true)
    for (const bad of ['', '.', '..', 'a/b', 'a\\b', 'a:b', 'NUL', 'nul.txt', 'x.', 'x ', 'a*b']) {
      expect(isSafeSegment(bad), JSON.stringify(bad)).toBe(false)
    }
    expect(safeFileStem('  my model v2  ')).toBe('my model v2')
    for (const bad of ['a/b', 'a\\b', '..', '', 'AUX', 'x'.repeat(121)]) {
      expect(await failureKind(() => safeFileStem(bad)), JSON.stringify(bad)).toBe('validation')
    }
    expect(extensionOf('Rock.GLB')).toBe('glb')
    expect(extensionOf('textures/a.b/Rock.tar.PNG')).toBe('png')
    expect(extensionOf('textures\\Rock.Jpeg')).toBe('jpeg')
    expect(extensionOf('no-extension')).toBe('')
  })
})

describe('library path safety', () => {
  let h: Harness
  let outside: string
  beforeEach(async () => {
    h = await createHarness()
    outside = path.join(h.base, 'outside.txt')
    await writeFile(outside, 'precious')
  })
  afterEach(() => h.dispose())

  const commitInput = (staged: CommitVersionInput['staged'], name: string): CommitVersionInput => ({
    staged,
    asset: { name: 'X', slug: 'X', category: 'prop', assetType: null, tags: [], origin: 'import', provider: null, prompt: null, batchId: null },
    parentId: null,
    op: 'import',
    jobId: null,
    provenance: null,
    recipe: { kind: 'import', fileName: 'x' },
    prompt: null,
    inputImageIds: [],
    preset: null,
    files: [{ role: 'model', name, label: null }],
    kind: 'static',
    flags: NO_FLAGS,
    stats: null,
    quality: null,
    pipeline: null,
    makeCurrent: true
  })

  it('keeps abs and rel inside the root', async () => {
    const root = h.libraryRoot()
    expect(h.library.abs('assets/a/b.glb')).toBe(path.join(root, 'assets', 'a', 'b.glb'))
    expect(h.library.rel(path.join(root, 'inputs', 'i.png'))).toBe('inputs/i.png')
    expect(h.library.rel(outside)).toBeNull()
    for (const attempt of ESCAPES) {
      expect(await failureKind(() => h.library.abs(attempt)), JSON.stringify(attempt)).toBe('validation')
    }
    const abs = h.library.abs('assets/x/y/模型.glb')
    expect(h.library.rel(abs)).toBe('assets/x/y/模型.glb')
  })

  it('commitVersion rejects files outside the staged directory', async () => {
    const staged = await h.library.beginVersion(null)
    await writeFile(path.join(staged.dir, 'model.glb'), 'ok')
    await writeFile(path.join(h.base, 'evil.glb'), 'evil')
    await writeFile(path.join(path.dirname(staged.dir), 'sibling.glb'), 'sibling')
    const attempts = [
      '../sibling.glb',
      '..\\sibling.glb',
      'sub/../../sibling.glb',
      path.join(h.base, 'evil.glb'),
      path.join(h.base, 'evil.glb').replace(/\\/g, '/'),
      '../../../../evil.glb',
      'model.glb:stream',
      ''
    ]
    for (const name of attempts) {
      expect(await failureKind(() => h.library.commitVersion(commitInput(staged, name))), JSON.stringify(name)).toBe('validation')
    }
    expect(h.library.facets().total).toBe(0)
    expect(h.db.all('SELECT * FROM files')).toEqual([])
    const version = await h.library.commitVersion(commitInput(staged, 'model.glb'))
    expect(version.files.map((f) => f.path)).toEqual([`assets/${staged.assetId}/${staged.versionId}/model.glb`])
  })

  it('leaves a forged staged directory untouched', async () => {
    const victim = path.join(h.base, 'victim')
    await mkdir(victim, { recursive: true })
    await writeFile(path.join(victim, 'model.glb'), 'do not delete or register')

    const forged = { assetId: newId('ast'), versionId: newId('ver'), newAsset: true, dir: victim }
    await h.library.abortVersion(forged)
    expect(await readFile(path.join(victim, 'model.glb'), 'utf8')).toBe('do not delete or register')
    expect(await failureKind(() => h.library.commitVersion(commitInput(forged, 'model.glb')))).toBe('validation')

    const real = await h.library.beginVersion(null)
    await writeFile(path.join(real.dir, 'model.glb'), 'real')
    await h.library.abortVersion({ ...real, dir: victim })
    expect(await exists(path.join(victim, 'model.glb'))).toBe(true)
    expect(await exists(real.dir)).toBe(false)
  })

  it('protects outside files from a tampered database path', async () => {
    const version = await addVersion(h, { name: 'Tampered', files: [{ name: 'model.glb', role: 'model' }, { name: 't.png', role: 'texture' }] })
    const bytes = new Uint8Array(await readFile('tests/fixtures/images/low-res.png'))
    const view = Buffer.from(bytes)
    const image = await h.library.storeImage({
      kind: 'source',
      bytes,
      mime: 'image/png',
      width: view.readUInt32BE(16),
      height: view.readUInt32BE(20),
      hasAlpha: false,
      origin: { type: 'clipboard' },
      prep: null
    })
    h.db.run('UPDATE images SET path = ? WHERE id = ?', '../outside.txt', image.id)
    h.db.run("UPDATE files SET path = ? WHERE version_id = ? AND role = 'model'", '../outside.txt', version.id)

    expect(await h.library.deleteImages([image.id])).toEqual({ deleted: [image.id], kept: [] })
    expect(await readFile(outside, 'utf8')).toBe('precious')

    const dest = path.join(h.base, 'exports')
    const result = await h.library.export({
      versionIds: [version.id],
      format: 'original',
      fileName: null,
      units: 'm',
      upAxis: 'y',
      destDir: dest,
      folderPerAsset: false,
      includeTextures: false,
      includeThumbnail: false
    })
    expect(result.files).toEqual([])
    expect(result.failed.map((f) => f.error.kind)).toEqual(['validation'])
    expect(await listFiles(dest)).toEqual([])
    expect(await readFile(outside, 'utf8')).toBe('precious')
  })
})
