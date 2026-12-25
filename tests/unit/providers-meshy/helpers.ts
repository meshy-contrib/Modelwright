import type { GenerationParams, TaskHandle } from '@shared/domain/provider'
import { createMeshyProvider } from '@main/core/providers/model3d/meshy'

export function persisted(handle: TaskHandle): TaskHandle {
  return JSON.parse(JSON.stringify(handle)) as TaskHandle
}

export function meshyDefaults(model = 'meshy-7.1'): GenerationParams {
  const descriptor = createMeshyProvider()
    .catalog()
    .models.find((m) => m.id === model)
  if (descriptor === undefined) throw new Error(`no model ${model}`)
  return structuredClone(descriptor.defaults)
}
