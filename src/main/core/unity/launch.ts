// Opens a project in the editor version it needs. EditorInstance.json travels with the project, so its path only
// picks among the editors found on this machine.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { EditorVersion } from '@shared/domain/engine'
import { sameProject } from './paths'
import type { CliEditor } from './unityCli'

export interface EditorSearch {
  lastUsed: { exe: string; version: string | null } | null
  cliEditors: () => Promise<CliEditor[]>
  /** Each holds `<version>\Editor\Unity.exe`. */
  installDirs: readonly string[]
}

/** Default Hub folders of Unity and Tuanjie. */
export function defaultInstallDirs(): string[] {
  const programFiles = process.env['ProgramFiles'] ?? 'C:\\Program Files'
  return [path.join(programFiles, 'Unity', 'Hub', 'Editor'), path.join(programFiles, 'Tuanjie', 'Hub', 'Editor')]
}

function isFile(p: string): boolean {
  try {
    return fs.statSync(p).isFile()
  } catch {
    return false
  }
}

export async function findEditorExecutable(version: EditorVersion, search: EditorSearch): Promise<string | null> {
  const want = version.raw
  const exeName = version.flavor === 'tuanjie' ? 'Tuanjie.exe' : 'Unity.exe'
  const found: string[] = []
  for (const editor of await search.cliEditors().catch(() => [])) if (editor.version === want && isFile(editor.exe)) found.push(editor.exe)
  for (const dir of search.installDirs) {
    const candidate = path.join(dir, want, 'Editor', exeName)
    if (isFile(candidate)) found.push(candidate)
  }
  const last = search.lastUsed
  if (last !== null && last.version === want) {
    const known = found.find((exe) => sameProject(exe, last.exe))
    if (known !== undefined) return known
  }
  return found[0] ?? null
}

/** Install folder chosen in Unity Hub (`secondaryInstallPath.json`, a JSON string). */
export function hubInstallDirs(hubConfigDirs: readonly string[]): string[] {
  const out: string[] = []
  for (const dir of hubConfigDirs) {
    try {
      const value: unknown = JSON.parse(fs.readFileSync(path.join(dir, 'secondaryInstallPath.json'), 'utf8'))
      if (typeof value === 'string' && value.length > 0 && path.isAbsolute(value)) out.push(value)
    } catch {
      // not set
    }
  }
  return out
}

/** `executablePath` of the Hub's `hubInfo.json`, else the default place. */
export function findUnityHub(hubConfigDirs: readonly string[]): string | null {
  const candidates: string[] = []
  for (const dir of hubConfigDirs) {
    try {
      const info = JSON.parse(fs.readFileSync(path.join(dir, 'hubInfo.json'), 'utf8')) as { executablePath?: unknown }
      if (typeof info.executablePath === 'string' && path.isAbsolute(info.executablePath)) candidates.push(info.executablePath)
    } catch {
      // not recorded here
    }
  }
  if (hubConfigDirs.length > 0) candidates.push(path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Unity Hub', 'Unity Hub.exe'))
  return candidates.find(isFile) ?? null
}

export function openUnityHub(exe: string): boolean {
  try {
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', windowsHide: false })
    child.once('error', () => undefined)
    child.unref()
    return true
  } catch {
    return false
  }
}

/** `exited`: exit code, null = killed by a signal. */
export interface LaunchedEditor {
  exited: Promise<number | null>
}

/** Detached, stays open when the app quits. A failed start resolves `exited` with -1. */
export function launchEditor(exe: string, projectPath: string, env: Record<string, string>): LaunchedEditor {
  let resolveExit: (code: number | null) => void = () => undefined
  const exited = new Promise<number | null>((resolve) => {
    resolveExit = resolve
  })
  try {
    const child = spawn(exe, ['-projectPath', projectPath], { detached: true, stdio: 'ignore', windowsHide: false, env: { ...process.env, ...env } })
    child.once('error', () => resolveExit(-1))
    child.once('exit', (code) => resolveExit(code))
    child.unref()
    return { exited }
  } catch {
    resolveExit(-1)
    return { exited }
  }
}
