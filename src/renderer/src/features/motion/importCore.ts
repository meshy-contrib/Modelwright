// Brings one clip of a loaded file onto a rig: copied joint for joint when the skeletons match (names, tree, rest TRS,
// parent frames), else retargeted by role. The copy carries joint rotations and translations, resampled at 30 keys/s
// (stepped tracks keep their keys). Scale and tracks on other nodes are not carried.

import * as THREE from 'three'
import type { ImportedClip } from '@shared/motion/recipe'
import { retargetClip } from '@shared/motion/retarget'
import type { SourceClipSamples } from '@shared/motion/retarget'
import type { RigGraph, SkeletonInput } from '@shared/motion/rigGraph'
import type { RestSkeleton } from '@/viewer/motionClips'
import { isSameSkeleton, sampleLocalClip, unsupportedForExactCopy } from '@/viewer/sameSkeleton'

export type BringMethod = 'exact' | 'retarget'

export interface BringOptions {
  name: string
  source: string
  origin: ImportedClip['origin'] | null
  loop: boolean
  id?: string
  createdAt?: string
  fps?: number
  maxSeconds?: number
}

export interface BringResult {
  clip: ImportedClip
  method: BringMethod
  unsupported: string[]
  paired: number
  missing: string[]
  fallbacks: string[]
}

export interface SourceSide {
  root: THREE.Object3D
  rest: RestSkeleton
  sampled: () => { graph: RigGraph; samples: SourceClipSamples } | null
}

export function bringClip(source: SourceSide, animation: THREE.AnimationClip, target: { input: SkeletonInput; graph: RigGraph }, options: BringOptions): BringResult | null {
  const same = isSameSkeleton(source.rest.input, target.input)
  const unsupported = same ? unsupportedForExactCopy(source.root, animation, source.rest) : []
  if (same && unsupported.length === 0) {
    const clip = sampleLocalClip(source.root, source.rest, animation, { name: options.name, source: options.source, origin: options.origin, loop: options.loop, id: options.id, createdAt: options.createdAt, fps: options.fps, maxSeconds: options.maxSeconds })
    if (clip.tracks.length === 0) return null
    return { clip, method: 'exact', unsupported: [], paired: target.input.nodes.length, missing: [], fallbacks: [] }
  }
  const sampled = source.sampled()
  if (sampled === null) return null
  const report = retargetClip(sampled.graph, { ...sampled.samples, loop: options.loop }, target.graph, { name: options.name, source: options.source, ...(options.id ? { id: options.id } : {}), ...(options.createdAt ? { createdAt: options.createdAt } : {}) })
  if (report.clip.tracks.length === 0) return null
  const clip: ImportedClip = { ...report.clip, ...(options.origin ? { origin: options.origin } : {}) }
  return { clip, method: 'retarget', unsupported, paired: report.paired, missing: report.missing, fallbacks: report.fallbacks }
}
