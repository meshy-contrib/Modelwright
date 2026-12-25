// 权重整理 proposal: matches the mesh nodes of a rigged multi-part version to the character's parts plan by node name
// and suggests a fix from the part roles.

import type { LocalizedText } from '../common'
import type { AssetVersion } from '../domain/asset'
import type { PartsPlan } from '../domain/parts'
import type { WeightFixRequest } from './skirtFix'

export interface PartNodeMatch {
  partId: string
  role: string
  label: LocalizedText
  node: string | null
}

export interface WeightFixProposal {
  parts: PartNodeMatch[]
  unclaimed: string[]
  /** Tail-like accessories anchored to the pelvis plus the outer garment's skirt, null when neither applies. */
  request: WeightFixRequest | null
  skeleton: { legLength: number; hipsY: number } | null
}

/** `tripo_node_<uuid>_LOD0` → `tripo_node_<uuid>`. Providers may cut long names. */
function partNodeKey(name: string): string {
  return name.replace(/_LOD\d+$/i, '')
}

function matchPartNode(partNodes: readonly string[], riggedNodes: readonly string[]): string | null {
  const candidates = new Set<string>()
  for (const partNode of partNodes) {
    const key = partNodeKey(partNode)
    if (key.length < 8) continue
    for (const rigged of riggedNodes) {
      const r = partNodeKey(rigged)
      if (r.length >= 8 && (key.startsWith(r) || r.startsWith(key))) candidates.add(rigged)
    }
  }
  return candidates.size === 1 ? [...candidates][0]! : null
}

/** `mixamorig:Hips` → `Hips` */
function bareName(name: string): string {
  return name.replace(/^.*:/, '')
}

function findJointName(names: readonly string[], pattern: RegExp): string | null {
  return names.find((n) => pattern.test(bareName(n))) ?? null
}

export interface ProposalSkeleton {
  names: string[]
  /** Joint positions at bind, file frame, 3 per joint. */
  bind: Float32Array
}

export interface ProposalInput {
  version: AssetVersion
  plan: PartsPlan
  riggedNodes: string[]
  partNodesByVersion: Record<string, string[]>
  skeleton: ProposalSkeleton | null
}

const TAIL_LIKE = /tail|尾/i

export function proposeWeightFix(input: ProposalInput): WeightFixProposal {
  const { plan, riggedNodes, partNodesByVersion, skeleton } = input
  const parts: PartNodeMatch[] = []
  const claimed = new Set<string>()
  for (const entry of plan.parts) {
    if (!entry.enabled) continue
    const partVersionId = plan.layout?.parts[entry.spec.id]?.versionId ?? entry.model.versionId ?? null
    const partNodes = partVersionId === null ? [] : (partNodesByVersion[partVersionId] ?? [])
    const node = matchPartNode(partNodes, riggedNodes)
    if (node !== null) claimed.add(node)
    parts.push({ partId: entry.spec.id, role: entry.spec.role, label: entry.spec.label, node })
  }
  const unclaimed = riggedNodes.filter((n) => !claimed.has(n))

  let skeletonInfo: WeightFixProposal['skeleton'] = null
  let pelvis: string | null = null
  let skirtTop = 0
  if (skeleton !== null) {
    const names = skeleton.names
    const at = (name: string | null): [number, number, number] | null => {
      if (name === null) return null
      const i = names.indexOf(name)
      return i < 0 ? null : [skeleton.bind[i * 3] ?? 0, skeleton.bind[i * 3 + 1] ?? 0, skeleton.bind[i * 3 + 2] ?? 0]
    }
    const hips = findJointName(names, /^(?:hips?|pelvis)$/i)
    pelvis = findJointName(names, /^pelvis$/i) ?? hips
    const thighL = findJointName(names, /^(?:l|left)[_ .]?(?:thigh|upleg|upperleg|up_leg|upper_leg)$|^(?:thigh|upleg|upperleg)[_ .]?(?:l|left)$/i)
    const calfL = findJointName(names, /^(?:l|left)[_ .]?(?:calf|shin|lowerleg|lower_leg|knee|leg)$|^(?:calf|shin|lowerleg|leg)[_ .]?(?:l|left)$/i)
    const footL = findJointName(names, /^(?:l|left)[_ .]?(?:foot|ankle)$|^(?:foot|ankle)[_ .]?(?:l|left)$/i)
    const spines = names.filter((n) => /^spine/i.test(bareName(n))).map(at).filter((p): p is [number, number, number] => p !== null)
    const clavicle = at(findJointName(names, /^(?:l|left)[_ .]?(?:clavicle|shoulder|collar)$|^(?:clavicle|shoulder)[_ .]?(?:l|left)$/i))
    const pHips = at(hips)
    const pThigh = at(thighL)
    const pCalf = at(calfL)
    const pFoot = at(footL)
    if (pHips !== null && pThigh !== null && pCalf !== null) {
      const dist = (a: number[], b: number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!)
      const legLength = dist(pThigh, pCalf) + (pFoot !== null ? dist(pCalf, pFoot) : dist(pThigh, pCalf))
      skeletonInfo = { legLength, hipsY: pHips[1] }
      // halfway between spine top and clavicles, else the spine top, else the hips
      const spineTop = spines.length > 0 ? Math.max(...spines.map((p) => p[1])) : null
      skirtTop = spineTop !== null && clavicle !== null ? 0.5 * (spineTop + clavicle[1]) : (spineTop ?? pHips[1])
    }
  }

  const anchors: WeightFixRequest['anchors'] = []
  let skirt: WeightFixRequest['skirt'] = null
  for (const part of parts) {
    if (part.node === null) continue
    const tail = part.role === 'accessory' && (TAIL_LIKE.test(part.partId) || TAIL_LIKE.test(part.label.zh) || TAIL_LIKE.test(part.label.en))
    if (tail && pelvis !== null) anchors.push({ node: part.node, joint: pelvis, part: part.partId })
    if (part.role === 'outer' && skeletonInfo !== null && skirt === null) {
      // sleeves: within 0.4 leg lengths of the arm bones
      skirt = { node: part.node, part: part.partId, topY: Math.round(skirtTop * 1000) / 1000, sleeveRadius: Math.round(0.4 * skeletonInfo.legLength * 1000) / 1000 }
    }
  }
  const request: WeightFixRequest | null = anchors.length === 0 && skirt === null ? null : { version: 1, anchors, skirt }
  return { parts, unclaimed, request, skeleton: skeletonInfo }
}
