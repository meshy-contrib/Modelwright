// TokenHub answers and the adapter's handle state. Optional fields of the wrong type read as absent.

import { z } from 'zod'
import type { JsonObject } from '@shared/common'
import { HUNYUAN_KINDS } from './catalog'

const optionalString = z.string().nullish().catch(undefined)
const optionalNumber = z.number().nullish().catch(undefined)

/** `data[]` item: `type` (obj / glb / fbx / image / …), `url` (24 h), `preview_image_url`. */
export const resultItemSchema = z.looseObject({
  type: optionalString,
  // the Format guide has `format` in its table and `type` in its example
  format: optionalString,
  url: optionalString,
  preview_image_url: optionalString
})

/** Answer of `/api/3d/query`, and of `/api/3d/submit` without `data`. */
export const jobSchema = z.looseObject({
  id: z.union([z.string(), z.number()]).nullish().catch(undefined),
  status: z.string(),
  request_id: optionalString,
  /** "本次任务消耗的积分数量" */
  result_credit_consumed: optionalNumber,
  data: z.array(z.unknown()).nullish().catch(undefined),
  /** Failed jobs and unknown task ids: `{ code, type, message }`. */
  error: z
    .looseObject({ code: z.union([z.string(), z.number()]).nullish().catch(undefined), type: optionalString, message: optionalString, message_zh: optionalString })
    .nullish()
    .catch(undefined)
})
export type HunyuanJob = z.infer<typeof jobSchema>

export const errorBodySchema = z.looseObject({
  error: z.looseObject({
    code: z.union([z.string(), z.number()]).nullish().catch(undefined),
    type: optionalString,
    message: optionalString,
    message_zh: optionalString,
    request_id: optionalString
  })
})

export const handleDataSchema = z.object({
  v: z.literal(2),
  kind: z.enum(HUNYUAN_KINDS),
  model: z.string(),
  createdAtMs: z.number(),
  runStartedAtMs: z.number().nullable(),
  progress: z.number(),
  strikes: z.number(),
  primaryFormats: z.array(z.string()),
  /** rig jobs: mesh URL of the job (24 h) */
  inputUrl: z.string().nullable(),
  inputTask: z.object({ taskId: z.string(), model: z.string() }).nullable(),
  wire: z.custom<JsonObject>((value) => typeof value === 'object' && value !== null && !Array.isArray(value))
})
export type HunyuanHandleData = z.infer<typeof handleDataSchema>
