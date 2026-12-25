import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import type { EditorVersion } from '@shared/domain/engine'
import { findEditorExecutable, hubInstallDirs } from '@main/core/unity/launch'
import { cleanupTempDirs, tempDir, write } from './fixtures'

afterAll(() => cleanupTempDirs())

const V = { raw: '6000.6.4f1', major: 6000, minor: 6, patch: 4, type: 'f', build: 1, china: false, revision: null, tuanjieVersion: null, flavor: 'unity' } as unknown as EditorVersion

function editorAt(dir: string, version = V.raw): string {
  const exe = path.join(dir, version, 'Editor', 'Unity.exe')
  write(exe, 'MZ')
  return exe
}

describe('findEditorExecutable', () => {
  it('ignores an unknown program named by the project', async () => {
    const root = tempDir('launch-a')
    const installed = editorAt(path.join(root, 'Hub', 'Editor'))
    const planted = path.join(root, 'project', 'tools', 'Unity.exe')
    write(planted, 'MZ')
    const exe = await findEditorExecutable(V, { lastUsed: { exe: planted, version: V.raw }, cliEditors: async () => [], installDirs: [path.join(root, 'Hub', 'Editor')] })
    expect(exe).toBe(installed)
  })

  it('returns null when no editor is installed', async () => {
    const root = tempDir('launch-b')
    const planted = path.join(root, 'Downloads', 'Unity.exe')
    write(planted, 'MZ')
    expect(await findEditorExecutable(V, { lastUsed: { exe: planted, version: V.raw }, cliEditors: async () => [], installDirs: [path.join(root, 'none')] })).toBeNull()
  })

  it('prefers the install the project was last opened with', async () => {
    const root = tempDir('launch-c')
    const first = editorAt(path.join(root, 'Hub', 'Editor'))
    const second = editorAt(path.join(root, 'Editors'))
    const search = { cliEditors: async () => [{ version: V.raw, exe: second }] as never, installDirs: [path.join(root, 'Hub', 'Editor')] }
    expect(await findEditorExecutable(V, { ...search, lastUsed: null })).toBe(second)
    expect(await findEditorExecutable(V, { ...search, lastUsed: { exe: first.toUpperCase(), version: V.raw } })).toBe(first)
  })

  it('ignores other editor versions', async () => {
    const root = tempDir('launch-d')
    editorAt(path.join(root, 'Hub', 'Editor'), '6000.6.5f1')
    expect(await findEditorExecutable(V, { lastUsed: null, cliEditors: async () => [], installDirs: [path.join(root, 'Hub', 'Editor')] })).toBeNull()
  })

  it('searches the install folder set in Unity Hub', async () => {
    const root = tempDir('launch-e')
    const hubConfig = path.join(root, 'UnityHub')
    const custom = path.join(root, 'E', 'UnityEditors')
    fs.mkdirSync(hubConfig, { recursive: true })
    fs.writeFileSync(path.join(hubConfig, 'secondaryInstallPath.json'), JSON.stringify(custom))
    const exe = editorAt(custom)
    const dirs = hubInstallDirs([hubConfig, path.join(root, 'missing')])
    expect(dirs).toEqual([custom])
    expect(await findEditorExecutable(V, { lastUsed: null, cliEditors: async () => [], installDirs: dirs })).toBe(exe)
    fs.writeFileSync(path.join(hubConfig, 'secondaryInstallPath.json'), JSON.stringify('..\\x'))
    expect(hubInstallDirs([hubConfig])).toEqual([])
  })
})
