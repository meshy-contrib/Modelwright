import { describe, expect, it } from 'vitest'
import { sameText } from '@shared/common'
import type { VersionId } from '@shared/common'
import type { AssetVersion } from '@shared/domain/asset'
import { newPartEntry, newPartsPlan } from '@shared/domain/parts'
import type { PartsPlan } from '@shared/domain/parts'
import { proposeWeightFix } from '@shared/mesh/weightFixProposal'

const JOINTS: Record<string, [number, number, number]> = {
  Hips: [0, 1, 0],
  Spine: [0, 1.1, 0],
  Spine1: [0, 1.3, 0],
  LeftShoulder: [0.06, 1.45, 0],
  LeftUpLeg: [0.1, 0.95, 0],
  LeftLeg: [0.1, 0.5, 0],
  LeftFoot: [0.1, 0.1, 0]
}

const COAT = 'ver_coat0000000000000000' as VersionId

function coatPlan(): PartsPlan {
  const entry = newPartEntry({ id: 'outer', role: 'outer', label: sameText('Coat'), draw: sameText('Coat'), faceShare: 0.2, maxShells: 1, nests: ['body'] })
  return newPartsPlan({
    id: 'pln_weightfix00000000000' as PartsPlan['id'],
    assetId: 'ast_weightfix00000000000' as PartsPlan['assetId'],
    assetType: 'character_humanoid',
    style: 'anime_toon',
    source: { sheetImageId: null, views: {} },
    baseVersionId: null,
    verdict: { route: 'parts', reasons: [] },
    parts: [{ ...entry, model: { ...entry.model, status: 'ready', versionId: COAT } }],
    now: '2026-11-01T00:00:00.000Z'
  })
}

describe('proposeWeightFix', () => {
  it.each(['', 'mixamorig:'])('puts the garment top between spine and clavicle with the prefix "%s"', (prefix) => {
    const bind = new Float32Array(Object.values(JOINTS).flat())
    const proposal = proposeWeightFix({
      version: {} as AssetVersion,
      plan: coatPlan(),
      riggedNodes: ['coat_mesh_LOD0'],
      partNodesByVersion: { [COAT]: ['coat_mesh'] },
      skeleton: { names: Object.keys(JOINTS).map((name) => prefix + name), bind }
    })
    expect(proposal.request?.skirt?.topY).toBe(1.375)
  })
})
