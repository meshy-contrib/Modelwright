import { translate } from '@/i18n'
import { invoke } from '@/ipc/client'
import { userFailure } from '@/lib/errors'
import { toast } from '@/ui'

const FORMATS = { fbx: 'FBX', glb: 'GLB', gltf: 'glTF' } as const

/** Paths of the picked files in one of `formats`. The others are named, with nothing usable it rejects. */
export async function pickMotionFiles(formats: ReadonlyArray<keyof typeof FORMATS>): Promise<string[]> {
  const { files } = await invoke('app:pickFiles', { kind: 'model', multiple: true })
  const usable = files.filter((file) => formats.some((format) => file.path.toLowerCase().endsWith(`.${format}`)))
  const skipped = files.filter((file) => !usable.includes(file)).map((file) => file.name)
  if (skipped.length > 0) {
    const text = translate('workspace:animate.external.skipped', { names: skipped.join(', '), accepted: formats.map((format) => FORMATS[format]).join(' / ') })
    if (usable.length === 0) throw userFailure(text)
    toast.warning(text, { id: 'motion-files-skipped' })
  }
  return usable.map((file) => file.path)
}
