import type { ImageAutofixId, ImageFinding } from '@shared/domain/image'
import type { PrepFixId } from './types'

/** `crop-reframe` and `reencode` are missing here: every preparation does both. */
const WORKER_FIXES: readonly ImageAutofixId[] = ['keep-largest', 'remove-islands', 'auto-levels', 'harden-bottom-edge', 'use-flood', 'split-sheet', 'mirror']

/** `upscale` clears the size finding, `res.subject_low` stays. */
export function fixOf(finding: ImageFinding, state: { upscaled: boolean }): PrepFixId | null {
  if (finding.id === 'res.below_min') return state.upscaled ? null : 'upscale'
  const fix = finding.autofix
  return fix !== null && WORKER_FIXES.includes(fix) ? (fix as PrepFixId) : null
}

export function isWorkerFix(fix: ImageAutofixId): fix is Exclude<PrepFixId, 'upscale'> {
  return WORKER_FIXES.includes(fix)
}

const SEVERITY_RANK = { block: 0, warn: 1, info: 2 } as const

export function sortFindings(findings: readonly ImageFinding[]): ImageFinding[] {
  return [...findings].sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity])
}

export function worstSeverity(findings: readonly ImageFinding[]): ImageFinding['severity'] | null {
  let worst: ImageFinding['severity'] | null = null
  for (const finding of findings) {
    if (worst === null || SEVERITY_RANK[finding.severity] < SEVERITY_RANK[worst]) worst = finding.severity
  }
  return worst
}
