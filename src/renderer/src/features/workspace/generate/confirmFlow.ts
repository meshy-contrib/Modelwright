// Runs a confirmed submission, re-checking after each await that the input is still the confirmed one.
import type { GenerateJobRequest, ModelOpJobRequest } from '@shared/domain/job'
import type { PreflightReport } from '@shared/domain/preflight'

/** Same form as the draft's `inputKeyOf`, null = no picture input. */
function requestInputKey(request: GenerateJobRequest | ModelOpJobRequest): string | null {
  if (request.kind !== 'generate') return null
  const input = request.input
  if (input.mode === 'image') return `image:${input.imageId}`
  if (input.mode === 'multiview') {
    const ids = Object.entries(input.views)
      .filter(([, id]) => id !== undefined)
      .map(([slot, id]) => `${slot}=${id}`)
      .sort()
    return ids.length === 0 ? null : `views:${ids.join(',')}`
  }
  return null
}

export interface ConfirmFlowDeps {
  pendingInputKey: string | null
  inputKeyNow: () => string | null
  preparing: () => boolean
  remember: (() => Promise<unknown>) | null
  evaluate: () => Promise<PreflightReport | null>
  send: (report: PreflightReport) => Promise<void>
}

/** 'stale' = the input changed since the question, 'nothing' = no request could be composed. */
export async function runConfirmed(deps: ConfirmFlowDeps): Promise<'sent' | 'stale' | 'preparing' | 'nothing'> {
  const stale = (): boolean => deps.pendingInputKey !== deps.inputKeyNow()
  if (deps.preparing()) return 'preparing'
  if (stale()) return 'stale'
  if (deps.remember !== null) await deps.remember()
  if (deps.preparing()) return 'preparing'
  if (stale()) return 'stale'
  const report = await deps.evaluate()
  if (report === null) return 'nothing'
  if (deps.preparing()) return 'preparing'
  if (stale()) return 'stale'
  if (requestInputKey(report.fixedRequest) !== deps.pendingInputKey) return 'stale'
  await deps.send(report)
  return 'sent'
}
