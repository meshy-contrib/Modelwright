import { z } from 'zod'
import type { OutputRole, ProviderOutput } from '@shared/domain/provider'
import { urlExtension } from '../../../../net/download'
import { httpUrl } from '../shared/files'
import { modelOutputFields } from './schema'
import type { MeshyHandleData, MeshyTask } from './schema'

const MODEL_FALLBACK = ['glb', 'fbx', 'obj', 'usdz', 'stl', '3mf', 'blend', 'gltf'] as const
const TEXTURE_CHANNELS = ['base_color', 'metallic', 'roughness', 'normal', 'emission', 'metallic_roughness'] as const
const modelOutputSchema = z.object(modelOutputFields)

function output(role: OutputRole, primary: boolean, href: string, label: string | null): ProviderOutput {
  return { role, primary, url: href, format: urlExtension(href), label }
}

export interface TaskOutputs {
  outputs: ProviderOutput[]
  /** Format of the primary output, null = no model file. */
  delivered: string | null
}

function modelOutputs(task: MeshyTask, data: MeshyHandleData): TaskOutputs {
  const outputs: ProviderOutput[] = []
  const fields = task.output == null ? task : modelOutputSchema.parse(task.output)
  const models = fields.model_urls ?? {}
  const present = Object.keys(models).filter((key) => httpUrl(models[key]) !== null)

  const wanted = data.primaryFormat
  const primaryKey = present.includes(wanted) ? wanted : (MODEL_FALLBACK.find((key) => present.includes(key)) ?? null)
  if (primaryKey !== null) {
    const href = httpUrl(models[primaryKey])
    if (href !== null) outputs.push(output('model', true, href, null))
  }
  for (const key of present) {
    if (key === primaryKey) continue
    const href = httpUrl(models[key])
    if (href === null) continue
    if (key === 'pre_remeshed_glb') outputs.push(output('base_model', false, href, 'pre_remeshed'))
    // material library of the OBJ
    else if (key === 'mtl') outputs.push(output('other', false, href, 'mtl'))
    else outputs.push(output('model_alt', false, href, key))
  }

  ;(fields.texture_urls ?? []).forEach((set, index) => {
    for (const channel of TEXTURE_CHANNELS) {
      const href = httpUrl(set[channel])
      if (href !== null) outputs.push(output('texture', false, href, index === 0 ? channel : `${channel}_${index}`))
    }
  })

  const thumbnail = httpUrl(fields.thumbnail_url)
  if (thumbnail !== null) outputs.push(output('thumbnail', false, thumbnail, null))
  const alpha = httpUrl(fields.alpha_thumbnail_url)
  if (alpha !== null) outputs.push(output('thumbnail', false, alpha, 'alpha'))
  for (const [view, value] of Object.entries(fields.thumbnail_urls ?? {})) {
    const href = httpUrl(value)
    // `thumbnail_url` is the same picture as `thumbnail_urls.front`
    if (href !== null && view !== 'front') outputs.push(output('preview', false, href, view))
  }
  return { outputs, delivered: primaryKey }
}

function rigOutputs(task: MeshyTask, data: MeshyHandleData): TaskOutputs {
  const result = task.output ?? task.result ?? {}
  const files: Record<string, string | null> = {
    glb: httpUrl(result.rigged_character_glb_url),
    fbx: httpUrl(result.rigged_character_fbx_url)
  }
  const wanted = data.primaryFormat === 'fbx' ? 'fbx' : 'glb'
  const other = wanted === 'fbx' ? 'glb' : 'fbx'
  const primaryKey = files[wanted] !== null ? wanted : files[other] !== null ? other : null
  const outputs: ProviderOutput[] = []
  if (primaryKey === null) return { outputs, delivered: null }
  for (const key of [primaryKey, primaryKey === 'glb' ? 'fbx' : 'glb']) {
    const href = files[key]
    if (href !== null && href !== undefined) outputs.push(output('rig', key === primaryKey, href, key))
  }
  const basic = result.basic_animations
  if (typeof basic === 'object' && basic !== null) {
    const clips = basic as Record<string, unknown>
    for (const clip of ['walking', 'running']) {
      const href = httpUrl(clips[`${clip}_${primaryKey}_url`])
      if (href !== null) outputs.push(output('animation', false, href, clip))
    }
  }
  return { outputs, delivered: primaryKey }
}

/** One merged file per format, one clip per action. */
function animationOutputs(task: MeshyTask, data: MeshyHandleData): TaskOutputs {
  const result = task.output ?? task.result ?? {}
  const files: Record<string, string | null> = {
    glb: httpUrl(result.animation_glb_url),
    fbx: httpUrl(result.animation_fbx_url)
  }
  const wanted = data.primaryFormat === 'fbx' ? 'fbx' : 'glb'
  const other = wanted === 'fbx' ? 'glb' : 'fbx'
  const primaryKey = files[wanted] !== null ? wanted : files[other] !== null ? other : null
  const outputs: ProviderOutput[] = []
  if (primaryKey === null) return { outputs, delivered: null }
  for (const key of [primaryKey, primaryKey === 'glb' ? 'fbx' : 'glb']) {
    const href = files[key]
    if (href !== null && href !== undefined) outputs.push(output('animation', key === primaryKey, href, key))
  }
  for (const [field, label] of [
    ['processed_usdz_url', 'processed_usdz'],
    ['processed_armature_fbx_url', 'processed_armature'],
    ['processed_animation_fps_fbx_url', 'processed_fps']
  ] as const) {
    const href = httpUrl(result[field])
    if (href !== null) outputs.push(output('animation', false, href, label))
  }
  return { outputs, delivered: primaryKey }
}

export function outputsOf(task: MeshyTask, data: MeshyHandleData): TaskOutputs {
  if (data.family === 'rigging') return rigOutputs(task, data)
  if (data.family === 'animations') return animationOutputs(task, data)
  return modelOutputs(task, data)
}
