// 不是设定图, per prepared picture, in localStorage: findings are measured again and not stored with the picture.

import type { ImageId } from '@shared/common'
import type { ImageFinding } from '@shared/domain/image'
import { readStored, writeStored } from '@/lib/storage'

const KEY = 'modelwright.sheetDismissed'
const MAX = 200

function read(): string[] {
  const stored = readStored(KEY)
  return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : []
}

export function isSheetDismissed(imageId: ImageId): boolean {
  return read().includes(imageId)
}

export function dismissSheet(imageId: ImageId): void {
  const ids = read().filter((id) => id !== imageId)
  ids.push(imageId)
  writeStored(KEY, ids.slice(-MAX))
}

export function withoutDismissedSheet(imageId: ImageId, findings: ImageFinding[]): ImageFinding[] {
  if (!findings.some((finding) => finding.id === 'input.looks_like_sheet') || !isSheetDismissed(imageId)) return findings
  return findings.filter((finding) => finding.id !== 'input.looks_like_sheet')
}
