// Official Unity CLI (`unity`, beta as of 2026-11), read-only: `projects list` and `editors -i`. The Hub installs it
// only after the user agreed, so it may be absent.

import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { toHint } from './hub'
import type { HubProjectHint } from './hub'

export interface CliEditor {
  version: string
  exe: string
}

export interface UnityCli {
  projects(): Promise<HubProjectHint[]>
  editors(): Promise<CliEditor[]>
}

const TIMEOUT_MS = 4_000
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024

export function findUnityCli(): string | null {
  const appData = process.env['APPDATA'] ?? path.join(os.homedir(), 'AppData', 'Roaming')
  const localAppData = process.env['LOCALAPPDATA'] ?? path.join(os.homedir(), 'AppData', 'Local')
  const candidates: string[] = []
  try {
    const recorded = JSON.parse(fs.readFileSync(path.join(appData, 'UnityHub', 'cli-install.json'), 'utf8')) as { path?: unknown }
    if (typeof recorded.path === 'string' && path.isAbsolute(recorded.path)) candidates.push(recorded.path)
  } catch {
    // no record
  }
  candidates.push(path.join(localAppData, 'Unity', 'bin', 'unity.exe'))
  for (const candidate of candidates) {
    try {
      if (fs.statSync(candidate).isFile()) return candidate
    } catch {
      // not there
    }
  }
  return null
}

const run = (exe: string, args: readonly string[]): Promise<string | null> =>
  new Promise((resolve) => {
    execFile(
      exe,
      [...args, '--json', '--non-interactive', '--no-banner'],
      {
        timeout: TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: MAX_OUTPUT_BYTES,
        encoding: 'utf8',
        env: { ...process.env, UNITY_NO_BANNER: '1', UNITY_NON_INTERACTIVE: '1', NO_COLOR: '1' }
      },
      (error, stdout) => resolve(error ? null : stdout)
    )
  })

const envelope = z.looseObject({ success: z.boolean().optional(), data: z.unknown() })
const editorRow = z.looseObject({ version: z.string(), location: z.string() })

function dataOf(stdout: string | null): unknown {
  if (stdout === null) return null
  try {
    const parsed = envelope.safeParse(JSON.parse(stdout))
    return parsed.success && parsed.data.success !== false ? parsed.data.data : null
  } catch {
    return null
  }
}

export function createUnityCli(exe: string): UnityCli {
  return {
    async projects() {
      const data = dataOf(await run(exe, ['projects', 'list', '--all']))
      if (!Array.isArray(data)) return []
      return data.flatMap((entry) => toHint(null, entry) ?? [])
    },
    async editors() {
      const data = dataOf(await run(exe, ['editors', '--installed']))
      if (!Array.isArray(data)) return []
      return data.flatMap((entry) => {
        const row = editorRow.safeParse(entry)
        if (!row.success || !path.isAbsolute(row.data.location)) return []
        return [{ version: row.data.version, exe: row.data.location }]
      })
    }
  }
}
