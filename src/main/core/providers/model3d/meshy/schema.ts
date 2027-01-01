// Unknown fields pass through, an optional field of the wrong type reads as absent.

import { z } from 'zod'
import type { JsonObject } from '@shared/common'
import { MESHY_FAMILIES } from './wire'

const optionalString = z.string().nullish().catch(undefined)
const optionalNumber = z.number().nullish().catch(undefined)
const urlMap = z.record(z.string(), z.unknown()).nullish().catch(undefined)

export const modelOutputFields = {
  model_urls: urlMap,
  texture_urls: z.array(z.record(z.string(), z.unknown())).nullish().catch(undefined),
  thumbnail_url: optionalString,
  alpha_thumbnail_url: optionalString,
  thumbnail_urls: urlMap
}

const taskId = z.string().min(1)
export const createResponseSchema = z.union([
  z.object({ id: taskId }).transform(({ id }) => id),
  z.object({ result: taskId }).transform(({ result }) => result)
])

export const errorBodySchema = z.looseObject({ type: optionalString, code: optionalString, message: optionalString })

/** `type` is always present, `code` only when there is detail. */
const taskErrorSchema = z.looseObject({ type: optionalString, code: optionalString, message: optionalString }).nullish().catch(undefined)

/** Timestamps are epoch milliseconds. */
export const taskSchema = z.looseObject({
  id: z.string().min(1),
  status: z.string(),
  type: optionalString,
  mode: optionalString,
  progress: optionalNumber,
  preceding_tasks: optionalNumber,
  created_at: optionalNumber,
  finished_at: optionalNumber,
  expires_at: optionalNumber,
  consumed_credits: optionalNumber,
  input: urlMap,
  output: urlMap,
  prompt: optionalString,
  text_style_prompt: optionalString,
  task_error: taskErrorSchema,
  ...modelOutputFields,
  result: z.record(z.string(), z.unknown()).nullish().catch(undefined)
})
export type MeshyTask = z.infer<typeof taskSchema>

export const taskListSchema = z.object({ data: z.array(z.unknown()), has_more: z.boolean().optional() })

export const balanceSchema = z.looseObject({ balance: z.number() })

export const animationItemSchema = z.looseObject({
  action_id: z.number(),
  name: optionalString,
  category: optionalString,
  rig_type: optionalString
})

export const handleDataSchema = z.object({
  v: z.literal(1),
  family: z.enum(MESHY_FAMILIES),
  stage: z.enum(['preview', 'refine', 'motion', 'apply']).nullable(),
  /** Text motion: finished clip task, its credits and expiry (epoch ms) while the apply runs. */
  motionTaskId: z.string().nullish(),
  motionCredits: z.number().nullish(),
  motionExpiresAtMs: z.number().nullish(),
  refine: z.boolean(),
  /** Finished preview, its credits and expiry (epoch ms) while the refine runs. */
  previewTaskId: z.string().nullable(),
  previewCredits: z.number().nullable(),
  previewExpiresAtMs: z.number().nullish(),
  primaryFormat: z.string(),
  rigType: z.string().nullable(),
  strikes: z.number(),
  /** SUCCEEDED answers in a row without a file. */
  emptyPolls: z.number().nullish(),
  keptBecause: z.custom<JsonObject>((value) => typeof value === 'object' && value !== null && !Array.isArray(value)).nullish(),
  createdAtMs: z.number(),
  wire: z.custom<JsonObject>((value) => typeof value === 'object' && value !== null && !Array.isArray(value))
})
export type MeshyHandleData = z.infer<typeof handleDataSchema>
