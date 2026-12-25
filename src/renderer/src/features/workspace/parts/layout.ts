// The confirmed layout of a character's parts: transform, model version and box per part. Parts are matched by the
// version their holder records (`sourceVersionId`).
import type { VersionId } from '@shared/common'
import { ASSEMBLY_FRAME } from '@shared/mesh/assemblyHolders'
import type { AssemblyScene } from '@shared/mesh/assemblyHolders'
import { SAME_TURN_DEGREES, exactRotation, quaternionGapDegrees, turnQuaternion } from '@shared/mesh/partRotation'
import type { PartEntry, PartPlacementRecord, PartsLayout, PartsPlan } from '@shared/domain/parts'
import type { ManualPlacement, SlotPlacement } from '@shared/mesh/assembly'
import type { PartNodeTransform } from '@/viewer'
import type { PartBounds } from './placement'

/** Metres and scale. */
const SAME_PLACE = 1e-4

/**
 * - `kept`: same model, placed as confirmed
 * - `replaced`: new model, fitted into the old box
 * - `dependent`: sits on a replaced part (`spec.nests`)
 * - `new`: no confirmed placement, placed by its rule
 */
export type LayoutStatus = 'kept' | 'replaced' | 'dependent' | 'new'

export function assemblableParts(plan: PartsPlan): PartsPlan['parts'] {
  return plan.parts.filter((part) => part.enabled && part.model.status === 'ready' && part.model.versionId !== null)
}

/** `mismatched` = another version, `unknown` = no version record (older app version), `extra` = not taken. */
export interface AssemblyIdentity {
  matching: string[]
  mismatched: string[]
  unknown: string[]
  missing: string[]
  extra: string[]
  complete: boolean
}

export function assemblyIdentity(rows: readonly PartNodeTransform[], plan: PartsPlan): AssemblyIdentity {
  const out: AssemblyIdentity = { matching: [], mismatched: [], unknown: [], missing: [], extra: [], complete: false }
  const taken = new Map(assemblableParts(plan).map((part) => [part.spec.id, part.model.versionId as string]))
  const seen = new Set<string>()
  for (const row of rows) {
    seen.add(row.name)
    const planned = taken.get(row.name)
    if (planned === undefined) {
      out.extra.push(row.name)
      continue
    }
    const shown = row.sourceVersionId ?? null
    if (shown === null) out.unknown.push(row.name)
    else if (shown === planned) out.matching.push(row.name)
    else out.mismatched.push(row.name)
  }
  for (const id of taken.keys()) if (!seen.has(id)) out.missing.push(id)
  out.complete = taken.size > 0 && out.matching.length === taken.size && out.extra.length === 0
  return out
}

/** `unrecorded` = product of an older app version, uses the newest GLB. `gone` = the recorded base was deleted. */
export type BenchBase =
  | { status: 'product'; versionId: VersionId; sha256: string | null }
  | { status: 'unrecorded'; versionId: VersionId }
  | { status: 'gone'; newest: { id: VersionId; index: number } | null }
  | { status: 'none' }

export function benchBase(scene: AssemblyScene, versions: ReadonlyArray<{ id: string; index: number; modelFormat: string | null }>): BenchBase {
  const glbs = versions.filter((entry) => entry.modelFormat === 'glb')
  const newest = glbs[glbs.length - 1] ?? null
  if (scene.baseVersionId === null) return newest === null ? { status: 'none' } : { status: 'unrecorded', versionId: newest.id as VersionId }
  const recorded = glbs.find((entry) => entry.id === scene.baseVersionId) ?? null
  if (recorded !== null) return { status: 'product', versionId: recorded.id as VersionId, sha256: scene.baseSha256 }
  return { status: 'gone', newest: newest === null ? null : { id: newest.id as VersionId, index: newest.index } }
}

export function layoutFromRows(input: {
  rows: readonly PartNodeTransform[]
  bounds: readonly PartBounds[]
  plan: PartsPlan
  baseVersionId: VersionId
  baseSha256?: string | null
  now: string
}): PartsLayout {
  const parts: Record<string, PartPlacementRecord> = {}
  for (const row of input.rows) {
    const entry = input.plan.parts.find((part) => part.spec.id === row.name)
    const versionId = (row.sourceVersionId ?? null) as VersionId | null
    const box = input.bounds.find((bounds) => bounds.name === row.name)
    if (entry === undefined || versionId === null || versionId !== entry.model.versionId || box === undefined) continue
    parts[row.name] = {
      versionId,
      scale: row.scale,
      translation: [row.position[0], row.position[1], row.position[2]],
      yaw: row.yawDegrees,
      pitch: row.pitchDegrees,
      roll: row.rollDegrees,
      rotation: exactRotation(row),
      sha256: row.sourceSha256 ?? null,
      slot: { min: [box.min[0], box.min[1], box.min[2]], max: [box.max[0], box.max[1], box.max[2]] }
    }
  }
  return { confirmedAt: input.now, baseVersionId: input.baseVersionId, assembledVersionId: null, baseSha256: input.baseSha256 ?? null, frame: ASSEMBLY_FRAME, parts }
}

/** Fills in digests, the frame, and the quaternion of older records that only had angles. */
export function withSources(layout: PartsLayout, sources: ReadonlyArray<{ id: string; versionId: string; sha256: string }> | undefined, baseSha256: string | undefined): PartsLayout {
  const parts: Record<string, PartPlacementRecord> = {}
  for (const [id, record] of Object.entries(layout.parts)) {
    const read = sources?.find((source) => source.id === id && source.versionId === record.versionId)
    parts[id] = { ...record, rotation: record.rotation ?? turnQuaternion(record), sha256: record.sha256 ?? read?.sha256 ?? null }
  }
  return { ...layout, baseSha256: layout.baseSha256 ?? baseSha256 ?? null, frame: layout.frame ?? ASSEMBLY_FRAME, parts }
}

export function layoutStatuses(plan: PartsPlan): Record<string, LayoutStatus> {
  const layout = plan.layout ?? null
  const out: Record<string, LayoutStatus> = {}
  if (layout === null) return out
  const ready = assemblableParts(plan)
  const replaced = new Set<string>()
  for (const part of ready) {
    const record = layout.parts[part.spec.id]
    if (record === undefined) out[part.spec.id] = 'new'
    else if (record.versionId !== part.model.versionId) {
      out[part.spec.id] = 'replaced'
      replaced.add(part.spec.id)
    } else out[part.spec.id] = 'kept'
  }
  for (const part of ready) {
    if (out[part.spec.id] !== 'kept') continue
    if (dependsOnAny(part, replaced, plan)) out[part.spec.id] = 'dependent'
  }
  return out
}

export function layoutRemoved(plan: PartsPlan): string[] {
  const layout = plan.layout ?? null
  if (layout === null) return []
  const taken = new Set(assemblableParts(plan).map((part) => part.spec.id))
  return Object.keys(layout.parts).filter((id) => !taken.has(id))
}

function dependsOnAny(part: PartEntry, ids: ReadonlySet<string>, plan: PartsPlan, seen = new Set<string>()): boolean {
  for (const id of part.spec.nests) {
    if (ids.has(id)) return true
    if (seen.has(id)) continue
    seen.add(id)
    const under = plan.parts.find((entry) => entry.spec.id === id)
    if (under !== undefined && dependsOnAny(under, ids, plan, seen)) return true
  }
  return false
}

function recordPlacement(record: PartPlacementRecord): ManualPlacement {
  return { scale: record.scale, translation: [...record.translation], yaw: record.yaw, pitch: record.pitch, roll: record.roll, rotation: record.rotation ?? null }
}

/** A replaced model goes into the old box, with the old turn as a first estimate. */
export function placementsFromLayout(plan: PartsPlan): { manual: Record<string, ManualPlacement>; slots: Record<string, SlotPlacement> } {
  const manual: Record<string, ManualPlacement> = {}
  const slots: Record<string, SlotPlacement> = {}
  const layout = plan.layout ?? null
  if (layout === null) return { manual, slots }
  const statuses = layoutStatuses(plan)
  for (const [id, status] of Object.entries(statuses)) {
    const record = layout.parts[id]
    if (record === undefined) continue
    if (status === 'kept' || status === 'dependent') manual[id] = recordPlacement(record)
    else if (status === 'replaced') slots[id] = { min: [...record.slot.min], max: [...record.slot.max], yaw: record.yaw, pitch: record.pitch, roll: record.roll }
  }
  return { manual, slots }
}

/** `exact` = same parts, versions and base. `changed` lists the differences. */
export type ReplayDecision =
  | { kind: 'none' }
  | { kind: 'exact' }
  | { kind: 'changed'; added: string[]; removed: string[]; replaced: string[]; dependent: string[]; baseChanged: boolean }

export function replayDecision(plan: PartsPlan, baseAvailable: boolean): ReplayDecision {
  const layout = plan.layout ?? null
  if (layout === null) return { kind: 'none' }
  const statuses = layoutStatuses(plan)
  const named = (status: LayoutStatus): string[] => Object.entries(statuses).filter(([, value]) => value === status).map(([id]) => id)
  const added = named('new')
  const replaced = named('replaced')
  const dependent = named('dependent')
  const removed = layoutRemoved(plan)
  const baseChanged = !baseAvailable
  const kept = named('kept')
  if (kept.length > 0 && added.length === 0 && replaced.length === 0 && dependent.length === 0 && removed.length === 0 && !baseChanged) return { kind: 'exact' }
  return { kind: 'changed', added, removed, replaced, dependent, baseChanged }
}

export function replayRequest(layout: PartsLayout): { manual: Record<string, ManualPlacement>; expect: Record<string, string | null>; expectBase: string | null } {
  const manual: Record<string, ManualPlacement> = {}
  const expect: Record<string, string | null> = {}
  for (const [id, record] of Object.entries(layout.parts)) {
    manual[id] = recordPlacement(record)
    expect[id] = record.sha256 ?? null
  }
  return { manual, expect, expectBase: layout.baseSha256 ?? null }
}

function sameModel(row: PartNodeTransform, record: PartPlacementRecord): boolean {
  return row.sourceVersionId !== undefined && row.sourceVersionId !== null && row.sourceVersionId === record.versionId
}

/** 还原确认的摆放. `skipped` = parts shown in another version or without a version record. */
export function rowsFromLayout(rows: readonly PartNodeTransform[], layout: PartsLayout): { rows: PartNodeTransform[]; skipped: string[] } {
  const skipped: string[] = []
  const out = rows.map((row) => {
    const record = layout.parts[row.name]
    if (record === undefined) return row
    if (!sameModel(row, record)) {
      skipped.push(row.name)
      return row
    }
    const rotation = record.rotation ?? null
    return {
      ...row,
      position: [record.translation[0], record.translation[1], record.translation[2]] as [number, number, number],
      scale: record.scale,
      yawDegrees: record.yaw,
      pitchDegrees: record.pitch,
      rollDegrees: record.roll,
      ...(rotation !== null ? { quaternion: [rotation[0], rotation[1], rotation[2], rotation[3]] as [number, number, number, number] } : {})
    }
  })
  return { rows: out, skipped }
}

/**
 * Rotations are compared as orientations within SAME_TURN_DEGREES.
 * - `replaced`: shown in another or unknown version
 * - `unrecorded`: shown without a record
 * - `absent`: recorded but not shown
 */
export function compareWithLayout(rows: readonly PartNodeTransform[], layout: PartsLayout): { same: boolean; replaced: string[]; unrecorded: string[]; absent: string[] } {
  let moved = false
  const replaced: string[] = []
  const unrecorded: string[] = []
  const shown = new Set<string>()
  for (const row of rows) {
    shown.add(row.name)
    const record = layout.parts[row.name]
    if (record === undefined) {
      unrecorded.push(row.name)
      continue
    }
    if (!sameModel(row, record)) {
      replaced.push(row.name)
      continue
    }
    const d = [row.position[0] - record.translation[0], row.position[1] - record.translation[1], row.position[2] - record.translation[2], row.scale - record.scale]
    const turn = record.rotation != null ? quaternionGapDegrees(exactRotation(row), record.rotation) : rotationGapDegrees({ yaw: row.yawDegrees, pitch: row.pitchDegrees, roll: row.rollDegrees }, record)
    if (d.some((value) => Math.abs(value) > SAME_PLACE) || turn > SAME_TURN_DEGREES) moved = true
  }
  const absent = Object.keys(layout.parts).filter((id) => !shown.has(id))
  return { same: !moved && replaced.length === 0 && unrecorded.length === 0 && absent.length === 0, replaced, unrecorded, absent }
}

export function rotationGapDegrees(a: { yaw: number; pitch: number; roll: number }, b: { yaw: number; pitch: number; roll: number }): number {
  return quaternionGapDegrees(turnQuaternion(a), turnQuaternion(b))
}

/** Parts whose facing was not checked for the model shown, neither by hand nor in a saved layout. */
export function orientationPending(rows: readonly PartNodeTransform[], plan: PartsPlan): string[] {
  const out: string[] = []
  for (const row of rows) {
    const entry = plan.parts.find((part) => part.spec.id === row.name)
    if (entry === undefined) continue
    const version = row.sourceVersionId ?? entry.model.versionId
    if (version === null) continue
    if (entry.orientation?.versionId === version) continue
    if (plan.layout?.parts[row.name]?.versionId === version) continue
    out.push(row.name)
  }
  return out
}
