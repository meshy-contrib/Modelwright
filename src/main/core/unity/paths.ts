import fs from 'node:fs'
import path from 'node:path'
import { AppFailure, appError } from '@shared/common'

export function toPosix(p: string): string {
  return p.replace(/\\/g, '/')
}

/** Platform separators, upper-case drive letter, no trailing separator. No disk access. */
export function normalizeProjectPath(p: string): string {
  const abs = path.resolve(p)
  return /^[a-z]:/.test(abs) ? abs.charAt(0).toUpperCase() + abs.slice(1) : abs
}

/** Adds the letter case on disk. Junctions, `subst` drives and 8.3 names stay as given, as Unity reports them. */
export async function canonicalProjectPath(p: string): Promise<string> {
  const abs = normalizeProjectPath(p)
  try {
    const real = normalizeProjectPath(await fs.promises.realpath(abs))
    if (real.toLowerCase() === abs.toLowerCase()) return real
  } catch {
    // not there or not readable
  }
  return abs
}

/** Ignores case and separators. Stored in the DB column `project_key`. */
export function projectKey(p: string): string {
  let abs = toPosix(path.resolve(p))
  if (abs.length > 3 && abs.endsWith('/')) abs = abs.slice(0, -1)
  return abs.toLowerCase()
}

/** Key of the real folder behind a junction, `subst` drive or 8.3 name. Falls back to `projectKey`. */
export function physicalProjectKey(p: string): string {
  try {
    return projectKey(fs.realpathSync.native(path.resolve(p)))
  } catch {
    return projectKey(p)
  }
}

export function sameProject(a: string, b: string): boolean {
  return projectKey(a) === projectKey(b)
}

// Win32 device names, with any extension ("NUL.txt" is the null device)
const DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

/** Null when `rel` leaves `Assets/` or has a folder name that Windows refuses. */
export function normalizeAssetsRelative(rel: string): string | null {
  const p = toPosix(rel.trim()).replace(/\/+$/, '')
  if (p !== 'Assets' && !p.startsWith('Assets/')) return null
  for (const segment of p.split('/')) {
    if (!isSafeFileName(segment)) return null
    // Unity does not import .x and x~, Windows drops a dot or space at the end
    if (segment.startsWith('.') || /[ .~]$/.test(segment)) return null
    if (DEVICE_NAME.test((segment.split('.')[0] ?? '').trimEnd())) return null
  }
  return p
}

/** An import folder as typed or pasted: in quotes, as a full path into the project, or without `Assets/`. */
export function importRootFrom(input: string, projectPath: string): string | null {
  const pasted = toPosix(input.trim().replace(/^"(.*)"$/, '$1'))
  const root = `${toPosix(projectPath)}/`
  const inProject = pasted.toLowerCase().startsWith(root.toLowerCase())
  const rel = (inProject ? pasted.slice(root.length) : pasted).replace(/^[/](?![/])/, '')
  if (/^assets(?:[/]|$)/i.test(rel)) return normalizeAssetsRelative(`Assets${rel.slice('Assets'.length)}`)
  return inProject ? null : normalizeAssetsRelative(`Assets/${rel}`)
}

export function isSafeFileName(name: string): boolean {
  if (name.length === 0 || name.length > 200) return false
  if (name === '.' || name === '..') return false
  if (/[/\\:*?"<>|]/.test(name)) return false
  for (let i = 0; i < name.length; i++) if (name.charCodeAt(i) < 0x20) return false
  return true
}

export function assertSafeFileName(name: string): void {
  if (!isSafeFileName(name)) {
    throw new AppFailure(
      appError('validation', `Invalid file name in this delivery: ${JSON.stringify(name)}`, { messageZh: `要发送的文件名不合法：${name}`, messageJa: `送信するファイルの名前が正しくありません：${name}` })
    )
  }
}
