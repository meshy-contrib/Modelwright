import * as realFs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { configureUserData } from '@main/bootstrap/paths'
import { tempDirs } from './helpers'

const state = vi.hoisted(() => ({
  exe: '',
  packaged: true,
  setPaths: [] as Array<[string, string]>,
  /** Folder where creating a file fails, like write-protected media. */
  refusesFiles: null as string | null
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged(): boolean {
      return state.packaged
    },
    getPath: (name: string): string => {
      if (name === 'exe') return state.exe
      throw new Error(`no path for ${name}`)
    },
    setPath: (name: string, value: string) => void state.setPaths.push([name, value])
  }
}))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const nodePath = await import('node:path')
  const openSync = ((file: unknown, ...rest: unknown[]) => {
    if (typeof file === 'string' && state.refusesFiles !== null && nodePath.dirname(nodePath.resolve(file)) === nodePath.resolve(state.refusesFiles)) {
      throw Object.assign(new Error(`EROFS: read-only file system, open '${file}'`), { code: 'EROFS' })
    }
    return (actual.openSync as (...args: unknown[]) => number)(file, ...rest)
  }) as typeof actual.openSync
  return { ...actual, openSync, default: { ...actual, openSync } }
})

const dirs = tempDirs('m3d-userdata-')
const ENV_NAMES = ['M3D_USER_DATA', 'PORTABLE_EXECUTABLE_DIR'] as const
const savedEnv = new Map<string, string | undefined>()
const DEFAULT = { dir: null, portable: false, selfContained: false, reason: 'default' }

beforeEach(() => {
  for (const name of ENV_NAMES) {
    savedEnv.set(name, process.env[name])
    delete process.env[name]
  }
  state.packaged = true
  state.setPaths.length = 0
  state.refusesFiles = null
})

afterEach(() => {
  for (const name of ENV_NAMES) {
    const value = savedEnv.get(name)
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  dirs.cleanup()
})

function portableExe(): { stick: string; data: string } {
  const stick = dirs.make()
  state.exe = path.join(dirs.make(), 'Modelwright.exe')
  process.env['PORTABLE_EXECUTABLE_DIR'] = stick
  return { stick, data: path.join(stick, 'Modelwright-Data') }
}

describe('configureUserData', () => {
  it('uses the folder next to the portable exe', () => {
    const { data } = portableExe()
    expect(configureUserData()).toEqual({ dir: data, portable: true, selfContained: true, reason: 'portable-exe', failure: null })
    expect(state.setPaths).toEqual([['userData', data]])
    expect(realFs.readdirSync(data)).toEqual([])
  })

  it('falls back when the portable folder is not writable', () => {
    const { data } = portableExe()
    realFs.mkdirSync(data)
    state.refusesFiles = data
    const setup = configureUserData()
    expect(setup).toMatchObject(DEFAULT)
    expect(setup.failure).toMatchObject({ dir: data, reason: 'portable-exe' })
    expect((setup.failure?.error as NodeJS.ErrnoException).code).toBe('EROFS')
    expect(state.setPaths).toEqual([])
  })

  it('falls back when the data folder of a zip copy is not writable', () => {
    const folder = dirs.make()
    state.exe = path.join(folder, 'Modelwright.exe')
    realFs.writeFileSync(path.join(folder, 'portable.flag'), '')
    const data = path.join(folder, 'data')
    realFs.mkdirSync(data)
    state.refusesFiles = data
    const setup = configureUserData()
    expect(setup).toMatchObject(DEFAULT)
    expect(setup.failure).toMatchObject({ dir: data, reason: 'portable-flag' })
    expect(state.setPaths).toEqual([])
  })

  it('keeps an installed copy on the per-user folder', () => {
    const { stick, data } = portableExe()
    realFs.writeFileSync(path.join(path.dirname(state.exe), 'Uninstall Modelwright.exe'), '')
    expect(configureUserData()).toEqual({ ...DEFAULT, failure: null })
    expect(state.setPaths).toEqual([])
    expect(realFs.existsSync(data)).toBe(false)
    expect(realFs.readdirSync(stick)).toEqual([])
  })

  it('ignores PORTABLE_EXECUTABLE_DIR in a development run', () => {
    const { data } = portableExe()
    state.packaged = false
    expect(configureUserData()).toEqual({ ...DEFAULT, failure: null })
    expect(state.setPaths).toEqual([])
    expect(realFs.existsSync(data)).toBe(false)
  })
})
