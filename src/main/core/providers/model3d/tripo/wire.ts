// Tripo OpenAPI V3: regions, endpoints, model ids, limits and response schemas.
// Docs, SDKs and tripo-cli disagree on some response shapes; the schemas accept all of them.

import { z } from 'zod'

// regions

export type TripoRegionId = 'cn' | 'global'

/** Bases include `/v3`. A key works in one region. */
export const TRIPO_REGIONS: Record<TripoRegionId, { baseUrl: string; console: string }> = {
  cn: { baseUrl: 'https://openapi.tripo3d.com/v3', console: 'https://developers.tripo3d.com' },
  global: { baseUrl: 'https://openapi.tripo3d.ai/v3', console: 'https://developers.tripo3d.ai' }
}

export const TRIPO_REGION_IDS: readonly TripoRegionId[] = ['cn', 'global']

export function isTripoRegionId(value: unknown): value is TripoRegionId {
  return value === 'cn' || value === 'global'
}

// model ids

export const MODEL_V31 = 'v3.1-20260211'
/** H3.5, public preview (2026-12). */
export const MODEL_V35 = 'v3.5-20261108'
export const MODEL_V30 = 'v3.0-20250812'
export const MODEL_V25 = 'v2.5-20250123'
export const MODEL_P1 = 'P1-20260311'
export const MODEL_P2 = 'P2-20260801'

export const TEXTURE_V35 = 'v3.5-20260815'
export const TEXTURE_V30 = 'v3.0-20250812'
export const TEXTURE_V25 = 'v2.5-20250123'

/** Tripo's `delight` when the field is omitted: on for v3.5, off for v3.0 and an omitted model. */
export function tripoTextureDelightDefault(model: string | null, textureQuality: string): boolean {
  return model === TEXTURE_V35 || textureQuality === 'fast'
}

export const RIG_V25 = 'v2.5-20260210'
/** Biped only, unlocks the `preset:biped:*` library. Server default. */
export const RIG_V10 = 'v1.0-20240301'
/** Recommended for humanoids, takes the same 16 short presets as v2.5. */
export const RIG_V30 = 'v3.0-20260909'

export const RIG_CHECK_MIME: ReadonlySet<string> = new Set(['model/gltf-binary', 'model/fbx', 'model/obj', 'model/stl'])
export const RIG_CHECK_URL = /\.(glb|fbx|obj|stl)($|[?#])/i

export const SEGMENT_V10 = 'v1.0-20250506'
export const SEGMENT_V20 = 'v2.0-20260430'

/** `/mesh/decimate`: smart retopology and plain decimation. */
export const DECIMATE_SMART = 'v2.0'
export const DECIMATE_BASIC = 'v1.0'

export function isPSeries(model: string): boolean {
  return model === MODEL_P1 || model === MODEL_P2
}

// endpoints

export type TripoKind =
  | 'text_to_model'
  | 'image_to_model'
  | 'multiview_to_model'
  | 'texture'
  | 'convert'
  | 'decimate'
  | 'segment'
  | 'rig_check'
  | 'rig'
  | 'retarget'

export const TRIPO_ENDPOINTS: Record<TripoKind, { path: string; taskType: string }> = {
  text_to_model: { path: '/generation/text-to-model', taskType: 'text_to_model' },
  image_to_model: { path: '/generation/image-to-model', taskType: 'image_to_model' },
  multiview_to_model: { path: '/generation/multiview-to-model', taskType: 'multiview_to_model' },
  texture: { path: '/models/texture', taskType: 'texture_model' },
  convert: { path: '/models/convert', taskType: 'convert_model' },
  decimate: { path: '/mesh/decimate', taskType: 'highpoly_to_lowpoly' },
  segment: { path: '/mesh/segment', taskType: 'mesh_segmentation' },
  rig_check: { path: '/animations/rig-check', taskType: 'animate_prerigcheck' },
  rig: { path: '/animations/rig', taskType: 'animate_rig' },
  retarget: { path: '/animations/retarget', taskType: 'animate_retarget' }
}

// limits

export const IMAGE_MAX_BYTES = 20 * 1024 * 1024
export const MODEL_MAX_BYTES = 150 * 1024 * 1024
export const PRESIGN_THRESHOLD_BYTES = 60 * 1024 * 1024
/** Per key (Tripo's migration skill). */
export const UPLOADS_PER_MINUTE = 10
export const PROMPT_MAX_CHARS = 1024
export const NEGATIVE_PROMPT_MAX_CHARS = 255
export const ANIMATIONS_PER_TASK = 5
export const CONVERT_TEXTURE_SIZE_MAX = 4096

// response schemas

/** Number or numeric string, balances have two decimal places. */
const decimal = z.union([z.number(), z.string()]).transform((v, ctx) => {
  const n = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(n)) {
    ctx.addIssue({ code: 'custom', message: 'not a number' })
    return z.NEVER
  }
  return n
})

/** Success: `{ code: 0, data }`. Error: `{ code, message, suggestion, request_id }`. */
export const envelopeSchema = z.looseObject({
  code: decimal,
  data: z.unknown().optional(),
  message: z.string().nullish().catch(undefined),
  suggestion: z.string().nullish().catch(undefined),
  request_id: z.string().nullish().catch(undefined)
})

export const createTaskSchema = z.looseObject({ task_id: z.string().min(1) })

export const balanceSchema = z.looseObject({ balance: decimal, frozen: decimal.nullish().catch(undefined) })

export const uploadSchema = z.looseObject({ file_token: z.string().min(1) })

/** `presigned_url` in the docs, `upload_url` in the Java SDK and the migration guide. */
export const presignSchema = z.looseObject({
  file_token: z.string().min(1),
  upload_url: z.string().nullish().catch(undefined),
  presigned_url: z.string().nullish().catch(undefined),
  expires_in: z.number().nullish().catch(undefined)
})

export const taskSchema = z.looseObject({
  task_id: z.string().optional().catch(undefined),
  type: z.string().nullish().catch(undefined),
  status: z.string().nullish().catch(undefined),
  progress: decimal.nullish().catch(undefined),
  input: z.record(z.string(), z.unknown()).nullish().catch(undefined),
  output: z.record(z.string(), z.unknown()).nullish().catch(undefined),
  credits_consumed: decimal.nullish().catch(undefined),
  created_at: z.union([z.string(), z.number()]).nullish().catch(undefined),
  /** V2 spelling, unix seconds. */
  create_time: z.number().nullish().catch(undefined),
  completed_at: z.union([z.string(), z.number()]).nullish().catch(undefined),
  error_code: z.union([z.number(), z.string()]).nullish().catch(undefined),
  error_message: z.string().nullish().catch(undefined),
  /** Java SDK spelling. */
  error_msg: z.string().nullish().catch(undefined),
  queuing_num: z.number().nullish().catch(undefined),
  /** Files are past the 7-day retention, `output` is null. */
  files_expired: z.boolean().nullish().catch(undefined),
  /** (UTC creation date + 8 days)T00:00:00Z; 2026-12-09T00:00:00Z for tasks made before 2026-12-01. */
  files_expire_at: z.string().nullish().catch(undefined)
})
export type TripoTask = z.infer<typeof taskSchema>

/**
 * `{tasks: {id: task}, missed}` in tripo-cli, the Java SDK and the docs, `{tasks: [task]}` in the JS / Go / Rust
 * SDKs, or a bare array.
 */
export const taskListSchema = z.unknown()

/** Tasks by id, null for an unknown shape. Entries that are no task object count as missed. */
export function tasksFromList(data: unknown): Map<string, TripoTask> | null {
  const tasks = new Map<string, TripoTask>()
  const add = (value: unknown, listedAs: string | null): void => {
    const parsed = taskSchema.safeParse(value)
    if (!parsed.success) return
    const id = parsed.data.task_id ?? listedAs
    if (id) tasks.set(id, parsed.data)
  }
  const read = (raw: unknown): boolean => {
    if (Array.isArray(raw)) {
      for (const value of raw) add(value, null)
      return true
    }
    if (raw !== null && typeof raw === 'object') {
      for (const [id, value] of Object.entries(raw)) add(value, id)
      return true
    }
    return false
  }
  if (Array.isArray(data)) return read(data) ? tasks : null
  if (data === null || typeof data !== 'object') return null
  const body = data as Record<string, unknown>
  if ('tasks' in body) {
    if (body['tasks'] === null || body['tasks'] === undefined) return tasks
    return read(body['tasks']) ? tasks : null
  }
  return Array.isArray(body['missed']) ? tasks : null
}

const usageRowSchema = z.looseObject({
  task_id: z.string().min(1),
  type: z.string().nullish().catch(undefined),
  status: z.string().nullish().catch(undefined),
  credits_consumed: decimal.nullish().catch(undefined),
  created_at: z.union([z.string(), z.number()]).nullish().catch(undefined),
  create_time: z.number().nullish().catch(undefined)
})
export type TripoUsageRow = z.infer<typeof usageRowSchema>

export const usageSchema = z.union([
  z.array(usageRowSchema),
  z.looseObject({ items: z.array(usageRowSchema).nullish(), list: z.array(usageRowSchema).nullish(), usage: z.array(usageRowSchema).nullish() })
])

/** `created_at` is ISO-8601, `create_time` unix seconds. */
export function taskCreatedMs(row: { created_at?: string | number | null; create_time?: number | null }): number | null {
  const created = row.created_at
  if (typeof created === 'string' && created !== '') {
    const ms = Date.parse(created)
    if (Number.isFinite(ms)) return ms
  }
  const unix = typeof created === 'number' ? created : row.create_time
  if (typeof unix === 'number' && Number.isFinite(unix) && unix > 0) return unix > 1e11 ? unix : unix * 1000
  return null
}
