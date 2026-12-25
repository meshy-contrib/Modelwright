import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { newId } from '@shared/common'
import { eraseAll } from '@main/core/storage'
import type { StorageDeps } from '@main/core/storage'
import { tempDirs } from './helpers'

const LOCKED = 'declarative_performance_observer.db'
const taken: string[] = vi.hoisted(() => [])

vi.mock('@main/fsRemove', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/fsRemove')>()
  return {
    ...actual,
    removeTree: async (...args: Parameters<typeof actual.removeTree>) => {
      taken.push(args[0])
      if (path.basename(args[0]) === LOCKED) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
      return actual.removeTree(...args)
    }
  }
})

const dirs = tempDirs('m3d-erase-')

afterEach(() => {
  taken.length = 0
  dirs.cleanup()
})

function install(): StorageDeps {
  const root = dirs.make()
  const file = (...parts: string[]): void => {
    const target = path.join(root, ...parts)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, 'x')
  }
  file('profile', 'data', 'secrets.json')
  file('profile', 'logs', 'main.log')
  file('profile', 'temp', 'scratch.bin')
  file('profile', LOCKED)
  file('profile', 'Local Storage', 'leveldb', 'CURRENT')
  file('library', 'assets', newId('ast'), 'model.glb')
  mkdirSync(path.join(root, 'home'))
  const userData = path.join(root, 'profile')
  return {
    paths: {
      userData,
      data: path.join(userData, 'data'),
      logs: path.join(userData, 'logs'),
      temp: path.join(userData, 'temp'),
      resources: path.join(root, 'resources'),
      unityPlugin: path.join(root, 'resources', 'plugin'),
      defaultLibraryRoot: path.join(root, 'library')
    },
    libraryRoot: () => path.join(root, 'library'),
    bridgeDir: path.join(root, 'bridge'),
    homedir: () => path.join(root, 'home'),
    tmpdir: () => path.join(root, 'tmp')
  }
}

describe('erasing all data', () => {
  it('removes everything else when one profile entry is in use', async () => {
    const deps = install()
    const result = await eraseAll(deps)
    expect(readdirSync(deps.paths.userData)).toEqual([LOCKED])
    expect(existsSync(deps.libraryRoot())).toBe(false)
    expect(result.failed).toEqual([path.join(deps.paths.userData, LOCKED)])
  })

  it('removes the keys before the library', async () => {
    const deps = install()
    await eraseAll(deps)
    expect(taken[0]).toBe(deps.paths.data)
    expect(taken.findIndex((target) => target.startsWith(deps.libraryRoot()))).toBeGreaterThan(0)
  })

  it('removes a half-written key file of an isolated run', async () => {
    const deps = { ...install(), isolated: true }
    const { data } = deps.paths
    writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ schemaVersion: 1, libraryRoot: deps.libraryRoot() }))
    writeFileSync(path.join(data, 'secrets.json.4711.my1ylhm5.tmp'), 'x')
    await eraseAll(deps)
    expect(existsSync(data)).toBe(false)
  })
})
