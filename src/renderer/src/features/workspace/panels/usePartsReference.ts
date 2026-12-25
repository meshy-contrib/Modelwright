import { useEffect, useState } from 'react'
import type { AssetVersion } from '@shared/domain/asset'
import type { InputImage } from '@shared/domain/image'
import { invoke } from '@/ipc/client'
import { ancestorIdsOf, partsInputsOf, resolvePartsSource } from './partsPlan'
import type { PartsReference } from './partsPlan'

export type PartsReferenceState =
  | { status: 'loading' }
  | { status: 'ready'; reference: PartsReference }
  | { status: 'error' }

/** How far to follow "prepared from". */
const ANCESTOR_ROUNDS = 4

const NO_VERSION: PartsReferenceState = { status: 'ready', reference: { status: 'none' } }

async function readPartsReference(version: AssetVersion, versions: readonly AssetVersion[]): Promise<Extract<PartsReferenceState, { status: 'ready' }>> {
  const inputs = partsInputsOf(version, versions)
  const images = new Map<string, InputImage>()
  const asked = new Set<string>()
  let ids = inputs.imageIds
  for (let round = 0; round <= ANCESTOR_ROUNDS && ids.length > 0; round++) {
    for (const id of ids) asked.add(id)
    const { images: found } = await invoke('images:get', { ids })
    for (const image of found) images.set(image.id, image)
    ids = ancestorIdsOf(images, asked)
  }
  return { status: 'ready', reference: resolvePartsSource(inputs, images) }
}

export function usePartsReference(version: AssetVersion | null, versions: readonly AssetVersion[], round = 0): PartsReferenceState {
  const [state, setState] = useState<PartsReferenceState>({ status: 'loading' })
  const key = version === null ? '' : `${version.id}|${round}|${versions.map((item) => `${item.id}:${item.parentId ?? ''}`).join(',')}`
  useEffect(() => {
    if (version === null) return
    let alive = true
    setState({ status: 'loading' })
    readPartsReference(version, versions).then(
      (ready) => {
        if (alive) setState(ready)
      },
      () => {
        if (alive) setState({ status: 'error' })
      }
    )
    return () => {
      alive = false
    }
    // `key` stands for `version` and `versions`.
  }, [key])
  return version === null ? NO_VERSION : state
}
