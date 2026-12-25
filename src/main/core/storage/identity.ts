// Tells from its contents whether a folder is the app's data folder (rule: settings/paths.ts `dataFolderKind`).

import { closeSync, openSync, readFileSync, readSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { dataFolderKind } from '@main/settings/paths'
import type { DataFolderIdentity, DataFolderKind } from '@main/settings/paths'

const SETTINGS_IDENTITY_MAX_BYTES = 4 * 1024 * 1024
/** The first table's definition is in the first page of the database. */
const DATABASE_HEAD_BYTES = 64 * 1024

function readDataFolderIdentity(dir: string): DataFolderIdentity {
  let settings: unknown = undefined
  try {
    const file = path.join(dir, 'data', 'settings.json')
    const size = statSync(file).size
    if (size <= SETTINGS_IDENTITY_MAX_BYTES) settings = JSON.parse(readFileSync(file, 'utf8')) as unknown
  } catch {
    // missing or unreadable
  }
  let databaseHead: Uint8Array | null = null
  try {
    const fd = openSync(path.join(dir, 'data', 'modelwright.db'), 'r')
    try {
      const head = Buffer.alloc(DATABASE_HEAD_BYTES)
      databaseHead = head.subarray(0, readSync(fd, head, 0, head.length, 0))
    } finally {
      closeSync(fd)
    }
  } catch {
    // missing or unreadable
  }
  return { settings, databaseHead }
}

export function dataFolderOnDisk(dir: string): { kind: DataFolderKind; entries: string[] } {
  let entries: string[] = []
  try {
    entries = readdirSync(dir)
  } catch {
    // missing, or no folder
  }
  return { kind: dataFolderKind(entries, readDataFolderIdentity(dir)), entries }
}
