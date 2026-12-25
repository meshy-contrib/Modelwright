import { describe, expect, it } from 'vitest'
import { sameText } from '@shared/common'
import type { VersionId } from '@shared/common'
import type { PartEntry, PartsPlan } from '@shared/domain/parts'
import { newPartEntry, newPartsPlan } from '@shared/domain/parts'
import { exactRotation, quaternionGapDegrees, turnQuaternion } from '@shared/mesh/partRotation'
import {
  assemblyIdentity,
  compareWithLayout,
  layoutFromRows,
  layoutRemoved,
  layoutStatuses,
  orientationPending,
  placementsFromLayout,
  replayDecision,
  replayRequest,
  rotationGapDegrees,
  rowsFromLayout,
  withSources
} from '@/features/workspace/parts/layout'
import type { PartNodeTransform } from '@/viewer'

const v = (s: string): VersionId => `ver_${s.padEnd(20, '0')}` as VersionId
const sha = (c: string): string => c.repeat(64)

function part(id: string, role: PartEntry['spec']['role'], nests: string[], versionId: VersionId | null): PartEntry {
  const entry = newPartEntry({ id, role, label: sameText(id), draw: sameText(id), faceShare: 0.1, maxShells: 1, nests })
  return { ...entry, model: { ...entry.model, status: versionId === null ? 'pending' : 'ready', versionId } }
}

function plan(parts: PartEntry[]): PartsPlan {
  return newPartsPlan({
    id: 'pln_layouttest00000000000' as PartsPlan['id'],
    assetId: 'ast_layouttest00000000000' as PartsPlan['assetId'],
    assetType: 'character_humanoid',
    style: 'anime_toon',
    source: { sheetImageId: null, views: {} },
    baseVersionId: v('base'),
    verdict: { route: 'parts', reasons: [] },
    parts,
    now: '2026-11-01T00:00:00.000Z'
  })
}

const rows: PartNodeTransform[] = [
  { name: 'head', position: [0.01, 0.6, 0.02], scale: 0.5, yawDegrees: 0, pitchDegrees: 0, rollDegrees: 0, sourceVersionId: v('head1') },
  { name: 'hair', position: [0.0, 0.62, 0.02], scale: 0.69, yawDegrees: 0, pitchDegrees: 0, rollDegrees: 0, sourceVersionId: v('hair1') },
  { name: 'acc_tail', position: [-0.2, 0.1, 0], scale: 0.54, yawDegrees: 141, pitchDegrees: 25, rollDegrees: -10, sourceVersionId: v('tail1') }
]
const bounds = [
  { name: 'head', min: [-0.15, 0.4, -0.15] as const, max: [0.2, 0.9, 0.2] as const },
  { name: 'hair', min: [-0.18, 0.3, -0.24] as const, max: [0.23, 0.95, 0.3] as const },
  { name: 'acc_tail', min: [-0.46, -0.4, -0.14] as const, max: [0.18, 0.08, 0.11] as const }
]
const base = plan([part('head', 'head', [], v('head1')), part('hair', 'hair', ['head'], v('hair1')), part('acc_tail', 'accessory', ['body'], v('tail1')), part('body', 'body', [], null)])
const layout = layoutFromRows({ rows, bounds, plan: base, baseVersionId: v('base'), now: '2026-11-01T12:00:00.000Z' })
const withHair = (p: PartsPlan, id: VersionId): PartsPlan => ({ ...p, parts: p.parts.map((x) => (x.spec.id === 'hair' ? { ...x, model: { ...x.model, versionId: id } } : x)) })
const without = (p: PartsPlan, id: string): PartsPlan => ({ ...p, parts: p.parts.map((x) => (x.spec.id === id ? { ...x, enabled: false } : x)) })

describe('layoutFromRows', () => {
  it('records version, transform and box of each placed part', () => {
    expect(Object.keys(layout.parts).sort()).toEqual(['acc_tail', 'hair', 'head'])
    const tail = layout.parts['acc_tail']!
    expect(tail).toMatchObject({ versionId: v('tail1'), scale: 0.54, translation: [-0.2, 0.1, 0], yaw: 141, pitch: 25, roll: -10, sha256: null, slot: { min: [-0.46, -0.4, -0.14], max: [0.18, 0.08, 0.11] } })
    expect(tail.rotation).toEqual(turnQuaternion({ yaw: 141, pitch: 25, roll: -10 }))
    expect(layout).toMatchObject({ assembledVersionId: null, baseVersionId: v('base'), baseSha256: null, frame: 1 })
  })

  it('keeps the read quaternion until an angle changes', () => {
    const q = turnQuaternion({ yaw: 141, pitch: 25, roll: -10 })
    const read: [number, number, number, number] = [q[0] + 1e-12, q[1], q[2], q[3]]
    const recorded = layoutFromRows({ rows: [{ ...rows[2]!, quaternion: read, sourceSha256: sha('a') }], bounds, plan: base, baseVersionId: v('base'), baseSha256: sha('b'), now: 'x' })
    expect(recorded.parts['acc_tail']?.rotation).toEqual(read)
    expect(recorded.parts['acc_tail']?.sha256).toBe(sha('a'))
    expect(recorded.baseSha256).toBe(sha('b'))
    const typed = layoutFromRows({ rows: [{ ...rows[2]!, yawDegrees: 150, quaternion: read }], bounds, plan: base, baseVersionId: v('base'), now: 'x' })
    expect(quaternionGapDegrees(typed.parts['acc_tail']!.rotation!, turnQuaternion({ yaw: 150, pitch: 25, roll: -10 }))).toBeLessThan(1e-9)
    expect(exactRotation({ yawDegrees: 150, pitchDegrees: 25, rollDegrees: -10, quaternion: read })).toEqual(turnQuaternion({ yaw: 150, pitch: 25, roll: -10 }))
  })

  it('skips a part whose version differs from the plan', () => {
    // hair-v1 on screen, the plan already on hair-v2
    const recorded = layoutFromRows({ rows, bounds, plan: withHair(base, v('hair2')), baseVersionId: v('base'), now: 'x' })
    expect(recorded.parts['hair']).toBeUndefined()
    expect(recorded.parts['head']?.versionId).toBe(v('head1'))
  })

  it('records no parts for a product without source versions', () => {
    const old = rows.map((row) => ({ ...row, sourceVersionId: null }))
    expect(layoutFromRows({ rows: old, bounds, plan: base, baseVersionId: v('base'), now: 'x' }).parts).toEqual({})
  })

  it('fills missing digests and keeps existing ones', () => {
    const recorded = layoutFromRows({ rows: [rows[0]!, { ...rows[1]!, sourceSha256: sha('c') }], bounds, plan: base, baseVersionId: v('base'), now: 'x' })
    const filled = withSources(recorded, [{ id: 'head', versionId: v('head1'), sha256: sha('d') }, { id: 'hair', versionId: v('hair1'), sha256: sha('e') }], sha('f'))
    expect(filled.parts['head']?.sha256).toBe(sha('d'))
    expect(filled.parts['hair']?.sha256).toBe(sha('c'))
    expect(filled.baseSha256).toBe(sha('f'))
  })

  it('completes an old record with frame, rotation and digest', () => {
    const legacy = { confirmedAt: 'T0', baseVersionId: v('base'), assembledVersionId: v('product'), parts: { acc_tail: { versionId: v('tail1'), scale: 0.3, translation: [-0.079, -0.302, -0.012162694765790572] as [number, number, number], yaw: 140.96467103159455, pitch: -25.00000000000001, roll: 8, slot: { min: [0, 0, 0] as [number, number, number], max: [1, 1, 1] as [number, number, number] } } } }
    const done = withSources(legacy, [{ id: 'acc_tail', versionId: v('tail1'), sha256: sha('3') }], sha('9'))
    expect(done.frame).toBe(1)
    expect(done.parts['acc_tail']?.rotation).toEqual(turnQuaternion({ yaw: 140.96467103159455, pitch: -25.00000000000001, roll: 8 }))
    expect(done.parts['acc_tail']?.sha256).toBe(sha('3'))
    expect(done.confirmedAt).toBe('T0')
  })
})

describe('assemblyIdentity', () => {
  it('sorts parts into matching, mismatched and unknown', () => {
    const shown = [...rows.slice(0, 2), { ...rows[2]!, sourceVersionId: null }]
    const identity = assemblyIdentity(shown, withHair(base, v('hair2')))
    expect(identity.matching).toEqual(['head'])
    expect(identity.mismatched).toEqual(['hair'])
    expect(identity.unknown).toEqual(['acc_tail'])
    expect(identity.complete).toBe(false)
  })

  it('is complete when every ready part is shown in its version', () => {
    const identity = assemblyIdentity(rows, base)
    expect(identity).toMatchObject({ matching: ['head', 'hair', 'acc_tail'], missing: [], extra: [], complete: true })
  })

  it('lists a ready part that is not shown as missing', () => {
    const identity = assemblyIdentity(rows.slice(0, 2), base)
    expect(identity.matching).toEqual(['head', 'hair'])
    expect(identity.mismatched).toEqual([])
    expect(identity.unknown).toEqual([])
    expect(identity.missing).toEqual(['acc_tail'])
    expect(identity.complete).toBe(false)
  })

  it('lists a shown part that is switched off as extra', () => {
    const identity = assemblyIdentity(rows, without(base, 'acc_tail'))
    expect(identity.extra).toEqual(['acc_tail'])
    expect(identity.complete).toBe(false)
  })

  it('is incomplete without ready parts', () => {
    const nothing = plan([part('head', 'head', [], null)])
    expect(assemblyIdentity([], nothing).complete).toBe(false)
  })
})

describe('layout statuses and placements', () => {
  it('returns no statuses or placements without a layout', () => {
    expect(layoutStatuses(base)).toEqual({})
    expect(placementsFromLayout(base)).toEqual({ manual: {}, slots: {} })
    expect(replayDecision(base, true)).toEqual({ kind: 'none' })
  })

  it('keeps every part as confirmed when the models are the same', () => {
    const confirmed = { ...base, layout }
    expect(layoutStatuses(confirmed)).toEqual({ head: 'kept', hair: 'kept', acc_tail: 'kept' })
    const { manual, slots } = placementsFromLayout(confirmed)
    expect(slots).toEqual({})
    expect(manual['acc_tail']).toEqual({ scale: 0.54, translation: [-0.2, 0.1, 0], yaw: 141, pitch: 25, roll: -10, rotation: layout.parts['acc_tail']!.rotation })
  })

  it('places a replaced part into the box of the old one', () => {
    const swapped = { ...withHair(base, v('hair2')), layout }
    expect(layoutStatuses(swapped)).toEqual({ head: 'kept', hair: 'replaced', acc_tail: 'kept' })
    const { manual, slots } = placementsFromLayout(swapped)
    expect(manual['head']).toEqual({ scale: 0.5, translation: [0.01, 0.6, 0.02], yaw: 0, pitch: 0, roll: 0, rotation: [0, 0, 0, 1] })
    expect(manual['hair']).toBeUndefined()
    expect(slots['hair']).toEqual({ min: [-0.18, 0.3, -0.24], max: [0.23, 0.95, 0.3], yaw: 0, pitch: 0, roll: 0 })
  })

  it('marks a part that sits on a replaced part as dependent', () => {
    const swapped = { ...base, layout, parts: base.parts.map((p) => (p.spec.id === 'head' ? { ...p, model: { ...p.model, versionId: v('head2') } } : p)) }
    expect(layoutStatuses(swapped)).toEqual({ head: 'replaced', hair: 'dependent', acc_tail: 'kept' })
    expect(placementsFromLayout(swapped).manual['hair']).toBeDefined()
  })

  it('marks a part added after the confirmation as new', () => {
    const grown = { ...base, layout, parts: base.parts.map((p) => (p.spec.id === 'body' ? { ...p, model: { ...p.model, status: 'ready' as const, versionId: v('body1') } } : p)) }
    expect(layoutStatuses(grown)['body']).toBe('new')
    const { manual, slots } = placementsFromLayout(grown)
    expect(manual['body']).toBeUndefined()
    expect(slots['body']).toBeUndefined()
  })

  it('lists a recorded part that is switched off as removed', () => {
    expect(layoutRemoved({ ...without(base, 'acc_tail'), layout })).toEqual(['acc_tail'])
    expect(layoutRemoved({ ...base, layout })).toEqual([])
  })
})

describe('restoring and comparing rows', () => {
  it('restores moved rows to the recorded transforms', () => {
    const apart = rows.map((row) => ({ ...row, position: [row.position[0] + 0.3, row.position[1] - 0.2, row.position[2]] as [number, number, number], yawDegrees: row.yawDegrees + 40, pitchDegrees: 0 }))
    expect(compareWithLayout(apart, layout).same).toBe(false)
    const back = rowsFromLayout(apart, layout)
    expect(back.skipped).toEqual([])
    expect(compareWithLayout(back.rows, layout).same).toBe(true)
    expect(back.rows.find((row) => row.name === 'acc_tail')).toEqual({ ...rows[2], quaternion: layout.parts['acc_tail']!.rotation })
    const yawTurned = rows.map((row) => (row.name === 'head' ? { ...row, yawDegrees: 360 } : row))
    expect(compareWithLayout(yawTurned, layout).same).toBe(true)
    const nudged = rows.map((row) => (row.name === 'head' ? { ...row, position: [0.01, 0.6, 0.021] as [number, number, number] } : row))
    expect(compareWithLayout(nudged, layout).same).toBe(false)
  })

  it('skips a replaced part when restoring', () => {
    const shown = rows.map((row) => (row.name === 'hair' ? { ...row, scale: 0.4, sourceVersionId: v('hair2') } : row))
    const back = rowsFromLayout(shown, layout)
    expect(back.skipped).toEqual(['hair'])
    expect(back.rows.find((row) => row.name === 'hair')?.scale).toBe(0.4)
    const compared = compareWithLayout(back.rows, layout)
    expect(compared.replaced).toEqual(['hair'])
    expect(compared.same).toBe(false)
  })

  it('reports a shown part without a record as unrecorded', () => {
    const partial = layoutFromRows({ rows: rows.slice(0, 2), bounds, plan: base, baseVersionId: v('base'), now: 'x' })
    const compared = compareWithLayout(rows, partial)
    expect(compared.unrecorded).toEqual(['acc_tail'])
    expect(compared.same).toBe(false)
  })

  it('reports a recorded part that is not shown as absent', () => {
    const compared = compareWithLayout(rows.slice(0, 2), layout)
    expect(compared.absent).toEqual(['acc_tail'])
    expect(compared.same).toBe(false)
  })

  it('skips rows without a source version', () => {
    const back = rowsFromLayout(rows.map((row) => ({ ...row, sourceVersionId: null })), layout)
    expect(back.skipped.sort()).toEqual(['acc_tail', 'hair', 'head'])
  })

  it('treats two Euler forms of one rotation as equal', () => {
    expect(rotationGapDegrees({ yaw: 141, pitch: 120, roll: 8 }, { yaw: -39, pitch: 60, roll: -172 })).toBeLessThan(1e-6)
    const recorded = layoutFromRows({ rows: [{ ...rows[2]!, yawDegrees: 141, pitchDegrees: 120, rollDegrees: 8 }], bounds, plan: base, baseVersionId: v('base'), now: 'x' })
    expect(compareWithLayout([{ ...rows[2]!, yawDegrees: -39, pitchDegrees: 60, rollDegrees: -172 }], recorded).same).toBe(true)
    expect(compareWithLayout([{ ...rows[2]!, yawDegrees: 141.1, pitchDegrees: 120, rollDegrees: 8 }], recorded).same).toBe(false)
  })
})

describe('orientationPending', () => {
  it('lists a replaced part until its orientation is confirmed', () => {
    const shown = rows.map((row) => (row.name === 'hair' ? { ...row, sourceVersionId: v('hair2') } : row))
    const replaced = { ...withHair(base, v('hair2')), layout }
    expect(orientationPending(shown, replaced)).toEqual(['hair'])
    const confirmedByHand = { ...replaced, parts: replaced.parts.map((p) => (p.spec.id === 'hair' ? { ...p, orientation: { versionId: v('hair2') } } : p)) }
    expect(orientationPending(shown, confirmedByHand)).toEqual([])
    const stale = { ...replaced, parts: replaced.parts.map((p) => (p.spec.id === 'hair' ? { ...p, orientation: { versionId: v('hair1') } } : p)) }
    expect(orientationPending(shown, stale)).toEqual(['hair'])
  })

  it('ignores the angle of a confirmed part', () => {
    const acknowledged = { ...base, parts: base.parts.map((p) => (p.spec.id === 'hair' ? { ...p, orientation: { versionId: v('hair1') } } : p)) }
    const at0 = rows.filter((row) => row.name === 'hair')
    const at180 = at0.map((row) => ({ ...row, yawDegrees: 180 }))
    expect(orientationPending(at0, acknowledged)).toEqual([])
    expect(orientationPending(at180, acknowledged)).toEqual([])
  })

  it('lists every part when there is no layout', () => {
    expect(orientationPending(rows, base).sort()).toEqual(['acc_tail', 'hair', 'head'])
  })
})

describe('layout replay', () => {
  const confirmed = { ...base, layout: { ...withSources(layout, [{ id: 'head', versionId: v('head1'), sha256: sha('1') }, { id: 'hair', versionId: v('hair1'), sha256: sha('2') }, { id: 'acc_tail', versionId: v('tail1'), sha256: sha('3') }], sha('9')), assembledVersionId: v('product') } }

  it('replays exactly when parts, versions and base are unchanged', () => {
    const decision = replayDecision(confirmed, true)
    expect(decision.kind).toBe('exact')
    const request = replayRequest(confirmed.layout)
    expect(Object.keys(request.manual).sort()).toEqual(['acc_tail', 'hair', 'head'])
    expect(request.manual['acc_tail']?.rotation).toEqual(confirmed.layout.parts['acc_tail']!.rotation)
    expect(request.expect).toEqual({ head: sha('1'), hair: sha('2'), acc_tail: sha('3') })
    expect(request.expectBase).toBe(sha('9'))
  })

  it('names what changed since the layout was recorded', () => {
    const grown = { ...confirmed, parts: confirmed.parts.map((p) => (p.spec.id === 'body' ? { ...p, model: { ...p.model, status: 'ready' as const, versionId: v('body1') } } : p)) }
    expect(replayDecision(grown, true)).toMatchObject({ kind: 'changed', added: ['body'] })
    expect(replayDecision(without(confirmed, 'acc_tail'), true)).toMatchObject({ kind: 'changed', removed: ['acc_tail'] })
    const newHead = { ...confirmed, parts: confirmed.parts.map((p) => (p.spec.id === 'head' ? { ...p, model: { ...p.model, versionId: v('head2') } } : p)) }
    expect(replayDecision(newHead, true)).toMatchObject({ kind: 'changed', replaced: ['head'], dependent: ['hair'] })
    expect(replayDecision(confirmed, false)).toMatchObject({ kind: 'changed', baseChanged: true })
  })
})
