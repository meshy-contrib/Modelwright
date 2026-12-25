import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, expect, it } from 'vitest'
import { clearScratch, measureAll, sweepLeftoversAtStart } from '@main/core/storage'
import type { StorageDeps } from '@main/core/storage'
import { tempDirs } from './helpers'

const dirs = tempDirs('m3d-storage-')
afterEach(() => dirs.cleanup())

function fill(file: string, bytes: number): void {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, Buffer.alloc(bytes))
}

/** The portable layout: the library is inside the data folder. */
function portable(): StorageDeps {
  const userData = dirs.make()
  fill(path.join(userData, 'Library', 'assets', 'model.glb'), 500)
  fill(path.join(userData, 'temp', 'scratch.bin'), 300)
  fill(path.join(userData, 'Cache', 'index'), 20)
  return {
    paths: {
      userData,
      data: path.join(userData, 'data'),
      logs: path.join(userData, 'logs'),
      temp: path.join(userData, 'temp'),
      resources: path.join(userData, 'resources'),
      unityPlugin: path.join(userData, 'resources', 'plugin'),
      defaultLibraryRoot: path.join(userData, 'Library')
    },
    libraryRoot: () => path.join(userData, 'Library'),
    isolated: true
  }
}

it('counts a library inside the data folder once', async () => {
  const bytes = Object.fromEntries((await measureAll(portable())).map((place) => [place.key, place.bytes]))
  expect(bytes).toEqual({ library: 500, data: 0, logs: 0, temp: 300, profile: 20 })
})

it('reports the cleared bytes when the browser cache grows meanwhile', async () => {
  const deps = portable()
  const clearCache = async (): Promise<void> => fill(path.join(deps.paths.userData, 'Cache', 'data_0'), 5000)
  expect(await clearScratch(deps, clearCache)).toEqual({ freedBytes: 300 })
})

it('removes the download folder of the old updater at start', async () => {
  const cache = path.join(dirs.make(), 'modelwright-updater')
  fill(path.join(cache, 'pending', 'setup.exe'), 100)
  await sweepLeftoversAtStart({ ...portable(), oldUpdateCache: cache })
  expect(existsSync(cache)).toBe(false)
})
