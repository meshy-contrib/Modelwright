import { createHash } from 'node:crypto'
import type { ReadMetaGuid, UnityGuid } from './types'

/** The same in every project, so references survive a new delivery. `copyKey` separates duplicates. */
export const unityGuid: UnityGuid = (assetId, role, copyKey = '') => {
  const hex = createHash('md5').update(['modelwright', assetId, copyKey, role].join('\u0000')).digest('hex')
  // all zeros means "no asset" in Unity
  return /^0+$/.test(hex) ? hex.slice(0, 31) + '1' : hex
}

export const readMetaGuid: ReadMetaGuid = (metaText) => {
  const m = /^guid:\s*(\S+)\s*$/m.exec(metaText)
  if (m === null || m[1] === undefined) return null
  return /^[0-9a-f]{32}$/.test(m[1]) ? { kind: 'hex', guid: m[1] } : { kind: 'opaque', token: m[1] }
}
