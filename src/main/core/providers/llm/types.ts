import type { z } from 'zod'
import type { Clock, Logger } from '@shared/common'
import type { LlmProviderCatalog, LlmProviderId } from '@shared/domain/provider'
import type { LlmSettings, SecretTestResult } from '@shared/domain/settings'
import type { FetchLike } from '../../../net/types'
import type { SecretReader } from '../../../secrets/types'

export interface LlmContext {
  fetch: FetchLike
  secrets: SecretReader
  settings: LlmSettings
  log: Logger
  signal: AbortSignal
  clock: Clock
}

/** Callers downscale to at most 1568 px on the long edge. */
export interface LlmImage {
  mime: 'image/png' | 'image/jpeg' | 'image/webp'
  data: Uint8Array
}

/** Images come before text. */
export type LlmContentPart = { type: 'text'; text: string } | { type: 'image'; image: LlmImage }

export interface LlmStructuredRequest<T> {
  /** null = the provider's configured default */
  model: string | null
  system: string
  user: LlmContentPart[]
  /** Limited to the strict subset of shared/json-schema.ts. */
  schema: z.ZodType<T>
  /** `[a-z0-9_]+` */
  schemaName: string
  /** Budget of the visible JSON answer; adapters add headroom for models that reason first. */
  maxOutputTokens: number
  effort: 'low' | 'medium' | 'high'
}

export interface LlmStructuredResponse<T> {
  data: T
  model: string
  via: 'json_schema' | 'json_object' | 'text'
  repaired: boolean
}

export interface LlmProvider {
  readonly id: LlmProviderId
  catalog(): LlmProviderCatalog
  supportsVision(ctx: LlmContext, model: string | null): boolean
  structured<T>(request: LlmStructuredRequest<T>, ctx: LlmContext): Promise<LlmStructuredResponse<T>>
  testKey(ctx: LlmContext): Promise<SecretTestResult>
}
