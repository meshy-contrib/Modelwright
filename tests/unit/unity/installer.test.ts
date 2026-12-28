import fs from 'node:fs'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { installBridgePlugin, uninstallBridgePlugin } from '@main/core/unity/installer'
import { cleanupTempDirs, createBundledPlugin, createProject, fakePluginFingerprint, installFakePlugin, listFiles, tempDir, write } from './fixtures'

const RETRY = { attempts: 2, delayMs: 5 }
const SHIPPED = { '0.1.35': fakePluginFingerprint('0.1.35') }

function setup(): { project: string; bundled: string; installed: string } {
  const root = tempDir('installer')
  const project = createProject(root, 'Game', { version: '6000.0.30f1' })
  return { project, bundled: createBundledPlugin(root, '0.9.0'), installed: path.join(project, 'Packages', 'com.modelwright.bridge') }
}

afterAll(cleanupTempDirs)

describe('installBridgePlugin', () => {
  it('copies the package and skips a second install', async () => {
    const { project, bundled, installed } = setup()
    expect(await installBridgePlugin(project, bundled, RETRY)).toMatchObject({ action: 'installed', to: '0.9.0' })
    expect(listFiles(installed)).toEqual(listFiles(bundled))
    expect(await installBridgePlugin(project, bundled, RETRY)).toMatchObject({ action: 'up-to-date' })
  })

  it('upgrades a released version automatically', async () => {
    const { project, bundled, installed } = setup()
    installFakePlugin(project, '0.1.35')
    expect(await installBridgePlugin(project, bundled, RETRY, 'auto', SHIPPED)).toMatchObject({ from: '0.1.35', to: '0.9.0' })
    expect(listFiles(installed)).toEqual(listFiles(bundled))
  })

  it('keeps a changed package and backs it up on request', async () => {
    const { project, bundled, installed } = setup()
    installFakePlugin(project, '0.1.35')
    write(path.join(installed, 'Editor', 'Old.cs'), '// edited in this project\n')
    await expect(installBridgePlugin(project, bundled, RETRY, 'auto', SHIPPED)).rejects.toThrow()
    expect(fs.readFileSync(path.join(installed, 'Editor', 'Old.cs'), 'utf8')).toBe('// edited in this project\n')

    const result = await installBridgePlugin(project, bundled, RETRY, 'manual', SHIPPED)
    expect(result.to).toBe('0.9.0')
    expect(fs.readFileSync(path.join(project, result.backup!, 'Editor', 'Old.cs'), 'utf8')).toBe('// edited in this project\n')
  })

  it('replaces a leftover folder without package.json', async () => {
    const { project, bundled, installed } = setup()
    write(path.join(installed, 'Editor', 'Old.cs'), '// leftover\n')
    const result = await installBridgePlugin(project, bundled, RETRY, 'auto', SHIPPED)
    expect(listFiles(installed)).toEqual(listFiles(bundled))
    expect(listFiles(path.join(project, result.backup!))).toEqual(['Editor/Old.cs'])
  })

  it('keeps a package without a readable version', async () => {
    const { project, bundled, installed } = setup()
    write(path.join(installed, 'package.json'), '{ "name": "com.modelwright.bridge" }\n')
    await expect(installBridgePlugin(project, bundled, RETRY, 'auto', SHIPPED)).rejects.toMatchObject({ error: { details: { kept: 'unverified' } } })
    expect(listFiles(installed)).toEqual(['package.json'])
  })

  it('restores missing files', async () => {
    const { project, bundled, installed } = setup()
    await installBridgePlugin(project, bundled, RETRY)
    fs.rmSync(path.join(installed, 'Editor', 'Core', 'BridgeClient.cs'))
    await installBridgePlugin(project, bundled, RETRY, 'auto', SHIPPED)
    expect(listFiles(installed)).toEqual(listFiles(bundled))
  })

  it('keeps a newer package', async () => {
    const { project, bundled, installed } = setup()
    installFakePlugin(project, '1.0.0')
    await expect(installBridgePlugin(project, bundled, RETRY, 'manual', SHIPPED)).rejects.toThrow()
    expect(JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'))).toMatchObject({ version: '1.0.0' })
  })
})

describe('uninstallBridgePlugin', () => {
  it('removes the package and reports when there is none', async () => {
    const { project, bundled, installed } = setup()
    await installBridgePlugin(project, bundled, RETRY)
    expect(await uninstallBridgePlugin(project, RETRY, bundled, SHIPPED)).toEqual({ action: 'removed', from: '0.9.0', to: null })
    expect(fs.existsSync(installed)).toBe(false)
    expect(fs.existsSync(path.join(project, 'Library', 'Modelwright'))).toBe(false)
    expect(await uninstallBridgePlugin(project, RETRY, bundled, SHIPPED)).toMatchObject({ action: 'not-installed' })
  })

  it('removes a released version without a backup', async () => {
    const { project, bundled, installed } = setup()
    installFakePlugin(project, '0.1.35')
    expect(await uninstallBridgePlugin(project, RETRY, bundled, SHIPPED)).toEqual({ action: 'removed', from: '0.1.35', to: null })
    expect(fs.existsSync(installed)).toBe(false)
  })

  it('keeps a changed package as a backup', async () => {
    const { project, bundled, installed } = setup()
    await installBridgePlugin(project, bundled, RETRY)
    write(path.join(installed, 'Editor', 'Mine.cs'), '// added in this project\n')
    const result = await uninstallBridgePlugin(project, RETRY, bundled, SHIPPED)
    expect(result).toMatchObject({ action: 'removed', from: '0.9.0' })
    expect(fs.existsSync(installed)).toBe(false)
    expect(result.backup).toMatch(/^Library\/Modelwright\/bridge-backup-/)
    expect(fs.readFileSync(path.join(project, result.backup!, 'Editor', 'Mine.cs'), 'utf8')).toBe('// added in this project\n')
  })

  it('fails when the plugin line cannot be removed from the manifest', async () => {
    const { project } = setup()
    write(path.join(project, 'Packages', 'manifest.json'), '{ "dependencies": { "com.modelwright.bridge": "file:C:/plugin", } }')
    await expect(uninstallBridgePlugin(project, RETRY)).rejects.toMatchObject({ error: { kind: 'io' } })
  })
})
