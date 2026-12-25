import path from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { VersionId } from '@shared/common'
import { resolveVersion } from '@main/core/unity/assets'
import type { Library } from '@main/core/library/types'
import { cleanupTempDirs, tempDir, write } from './fixtures'

afterAll(cleanupTempDirs)

const materialSource = async (versions: Array<{ op: string; files: Array<[role: string, name: string]> }>): Promise<string | null> => {
  const root = tempDir('assets')
  const rows = versions.map(({ op, files }, index) => ({
    id: `v${index}`,
    assetId: 'a',
    parentId: index + 1 < versions.length ? `v${index + 1}` : null,
    op,
    files: files.map(([role, name]) => {
      write(path.join(root, name), 'x')
      return { role, format: name.split('.').pop(), path: name, label: null }
    }),
    pipeline: null,
    preset: null
  }))
  const library = { getVersion: (id: string) => rows.find((row) => row.id === id) ?? null, getAsset: () => ({ id: 'a' }), abs: (file: string) => path.join(root, file) }
  const source = (await resolveVersion(library as unknown as Library, 'v0' as VersionId)).materialSourceGlb
  return source === null ? null : path.basename(source)
}

it('takes no materials from an attached motion file', async () => {
  expect(await materialSource([{ op: 'import', files: [['model', 'hero.fbx'], ['animation', 'soldier.glb']] }])).toBeNull()
  expect(await materialSource([{ op: 'rig', files: [['model', 'hero.fbx'], ['animation', 'soldier.glb']] }, { op: 'generate', files: [['model', 'base.glb']] }])).toBe('base.glb')
})

it('takes the materials of an animated FBX from its GLB twin', async () => {
  expect(await materialSource([{ op: 'animate', files: [['model', 'run.fbx'], ['animation', 'run.glb']] }, { op: 'rig', files: [['model', 'rig.fbx']] }])).toBe('run.glb')
})
