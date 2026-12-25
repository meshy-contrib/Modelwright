// Searches a chosen folder and the folders below it for Unity projects, limited in depth, folders and time.

import fs from 'node:fs'
import path from 'node:path'
import { canonicalProjectPath } from './paths'
import { explainNotAProject, isUnityProject } from './project'

export interface FolderSearch {
  found: string[]
  /** false = stopped at a limit, or a folder could not be read */
  complete: boolean
  /** Project that contains the chosen folder, then the only entry of `found`. */
  insideProject: string | null
}

export interface SearchLimits {
  maxDepth: number
  maxFolders: number
  maxMs: number
}

const DEFAULT_SEARCH_LIMITS: SearchLimits = { maxDepth: 5, maxFolders: 4_000, maxMs: 5_000 }

const SKIPPED = new Set([
  'library',
  'temp',
  'logs',
  'obj',
  'build',
  'builds',
  'usersettings',
  'node_modules',
  '$recycle.bin',
  'system volume information',
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata'
])

export async function searchFolderForProjects(root: string, limits: SearchLimits = DEFAULT_SEARCH_LIMITS, now: () => number = Date.now): Promise<FolderSearch> {
  const start = path.resolve(root)
  if (await isUnityProject(start)) return { found: [await canonicalProjectPath(start)], complete: true, insideProject: null }
  const explained = await explainNotAProject(start)
  if (explained.enclosingProject !== null) return { found: [explained.enclosingProject], complete: true, insideProject: explained.enclosingProject }

  const began = now()
  const found: string[] = []
  let complete = true
  let stopped = false
  let folders = 0
  let queue: string[] = [start]
  for (let depth = 0; queue.length > 0; depth++) {
    const next: string[] = []
    for (const dir of queue) {
      stopped = now() - began > limits.maxMs || folders >= limits.maxFolders
      if (stopped) break
      folders++
      let entries: fs.Dirent[]
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true })
      } catch {
        complete = false
        continue
      }
      for (const entry of entries) {
        stopped = now() - began > limits.maxMs
        if (stopped) break
        // links can lead in a circle
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue
        const name = entry.name.toLowerCase()
        if (name.startsWith('.') || SKIPPED.has(name)) continue
        const child = path.join(dir, entry.name)
        if (await isUnityProject(child)) {
          found.push(await canonicalProjectPath(child))
          continue
        }
        if (depth + 1 >= limits.maxDepth) {
          complete = false
          continue
        }
        next.push(child)
      }
    }
    if (stopped) break
    queue = next
  }
  return { found, complete: complete && !stopped, insideProject: null }
}
