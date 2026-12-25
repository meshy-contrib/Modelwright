// 重试 of a failed job and its cost. Main reads the failed task again on `jobs:retry` and may refuse with
// `validation` + `PF-ACC-03`; the cost dialog opens then.

import { detailsOf, isRecord } from '@shared/common'
import type { JobId } from '@shared/common'
import { retryNeedsConfirmation, retrySpend, spendAhead } from '@shared/domain/job'
import type { Job } from '@shared/domain/job'
import type { PreflightAcks } from '@shared/domain/preflight'
import type { CostEstimate, CostUnit } from '@shared/domain/provider'
import { invoke, isIpcError } from '@/ipc/client'
import { focusStep } from './model'

export interface RetryQuote {
  billed: boolean
  amount: number
  unit: CostUnit
  estimate: CostEstimate | null
}

function quoteOf(provider: string, billed: boolean, amount: number, unit: CostUnit): RetryQuote {
  const estimate: CostEstimate | null = billed && amount > 0 ? { provider, unit, amount, min: amount, max: amount, money: null, lines: [], basis: 'list_price' } : null
  return { billed, amount: estimate === null ? 0 : amount, unit, estimate }
}

export function retryQuote(job: Job): RetryQuote {
  const spend = retrySpend(job)
  return quoteOf(job.provider ?? '', spend.stepIds.length > 0, spend.amount, job.cost.estimate?.unit ?? 'credits')
}

/** Cost of the cloud steps and stages not ordered yet, null when there is none. */
export function nextStepsCost(job: Job): CostEstimate | null {
  return quoteOf(job.provider ?? '', true, spendAhead(job).amount, job.cost.estimate?.unit ?? 'credits').estimate
}

/** Cost of 重新提交: the stage without an answer, or the whole step of a lost task. */
export function resubmitCost(job: Job): CostEstimate | null {
  const cost = focusStep(job)?.cost
  const amount = (job.attention?.type === 'task_lost' ? null : cost?.ahead) ?? cost?.estimated ?? 0
  return quoteOf(job.provider ?? '', true, amount, job.cost.estimate?.unit ?? 'credits').estimate
}

/** Jobs of a batch share a provider, and with it the unit. */
export function retryQuoteOf(jobs: readonly Job[]): RetryQuote {
  const quotes = jobs.map(retryQuote)
  const first = quotes.find((quote) => quote.estimate !== null) ?? quotes[0]
  const billed = quotes.some((quote) => quote.billed)
  const amount = quotes.reduce((sum, quote) => sum + quote.amount, 0)
  return quoteOf(jobs.find((job) => job.provider !== null)?.provider ?? '', billed, amount, first?.unit ?? 'credits')
}

/** Same rule as a new submission, applied to the sum: above the limit, or priced in money. */
export function retryAsksFirst(quote: RetryQuote, confirmCostAboveCredits: number): boolean {
  return quote.billed && retryNeedsConfirmation({ stepIds: ['*'], amount: quote.amount }, quote.unit, confirmCostAboveCredits)
}

export function retryAcks(quote: RetryQuote): PreflightAcks {
  return { costAmount: quote.amount, contentRights: false }
}

export type RetryOutcome =
  | { status: 'retried' }
  | { status: 'needs_confirmation'; amount: number | null }

/** Amount of a refusal that names PF-ACC-03 alone, else null. */
function costRefusal(thrown: unknown): { amount: number | null } | null {
  if (!isIpcError(thrown, 'validation')) return null
  const { checks, retry } = detailsOf(thrown.error)
  if (!Array.isArray(checks) || checks.length === 0 || !checks.every((id) => id === 'PF-ACC-03')) return null
  const amount = isRecord(retry) ? retry['amount'] : null
  return { amount: typeof amount === 'number' && Number.isFinite(amount) ? amount : null }
}

/** `acks` null = cost not confirmed. */
export async function sendRetry(jobId: JobId, acks: PreflightAcks | null): Promise<RetryOutcome> {
  try {
    await invoke('jobs:retry', acks === null ? { jobId } : { jobId, acks })
    return { status: 'retried' }
  } catch (thrown) {
    const refusal = costRefusal(thrown)
    if (refusal === null) throw thrown
    return { status: 'needs_confirmation', amount: refusal.amount }
  }
}
