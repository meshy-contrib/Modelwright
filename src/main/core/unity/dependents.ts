// Counts prefabs and scenes that use the plugin's scripts; they show "Missing Script" after an uninstall.
// Unity writes `m_Script: {fileID: 11500000, guid: <guid of the .cs.meta>, type: 3}` in text-serialized files.
// Binary files (Asset Serialization other than Force Text) count as unreadable.

import fs from 'node:fs'
import path from 'node:path'
import type { PluginDependents } from '@shared/domain/engine'

const MAX_FILES = 20_000
const MAX_FILE_BYTES = 16 * 1024 * 1024
const MAX_MS = 5_000

export async function runtimeScriptGuids(pluginDir: string): Promise<Set<string>> {
  const dir = path.join(pluginDir, 'Runtime')
  const guids = new Set<string>()
  const entries = await fs.promises.readdir(dir).catch(() => [] as string[])
  for (const name of entries) {
    if (!name.endsWith('.cs.meta')) continue
    const text = await fs.promises.readFile(path.join(dir, name), 'utf8').catch(() => '')
    const match = /^guid:\s*([0-9a-f]{32})\s*$/m.exec(text)
    if (match?.[1] !== undefined) guids.add(match[1])
  }
  return guids
}

export async function countPluginDependents(projectPath: string, guids: ReadonlySet<string>): Promise<PluginDependents> {
  const result: PluginDependents = { prefabs: 0, scenes: 0, unreadable: 0, complete: true }
  if (guids.size === 0) return result
  const needles = [...guids].map((guid) => `guid: ${guid}`)
  const started = Date.now()
  let files = 0
  const root = path.join(projectPath, 'Assets')
  const queue = [root]
  while (queue.length > 0) {
    const dir = queue.shift() as string
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch (thrown) {
      if (!(dir === root && (thrown as NodeJS.ErrnoException).code === 'ENOENT')) result.complete = false
      continue
    }
    for (const entry of entries) {
      if (Date.now() - started > MAX_MS || files >= MAX_FILES) {
        result.complete = false
        return result
      }
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        queue.push(full)
        continue
      }
      const ext = path.extname(entry.name).toLowerCase()
      if (ext !== '.prefab' && ext !== '.unity') continue
      files++
      const stat = await fs.promises.stat(full).catch(() => null)
      if (stat === null || stat.size > MAX_FILE_BYTES) {
        result.unreadable++
        continue
      }
      const text = await fs.promises.readFile(full, 'latin1').catch(() => null)
      if (text === null) {
        result.unreadable++
        continue
      }
      if (!text.startsWith('%YAML')) {
        result.unreadable++
        continue
      }
      if (needles.some((needle) => text.includes(needle))) {
        if (ext === '.prefab') result.prefabs++
        else result.scenes++
      }
    }
  }
  return result
}
