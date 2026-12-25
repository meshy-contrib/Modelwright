import { describe, expect, it } from 'vitest'
import { STANDARD_BASE_MOTIONS } from '@shared/domain/job'
import { baseRecipeId, baseRecipes, checkBaseMotions, mergeBaseMotions } from '@shared/motion/baseMotions'
import { emptyMotions, parseMotionsFile } from '@shared/motion/recipe'
import type { ImportedClip, MotionsFile } from '@shared/motion/recipe'
import { QUADRUPED_BONES, TRIPO_BONES, buildSkeleton, hangingBiped, mixamoBiped } from './skeletons'

const AT = '2026-11-06T12:00:00.000Z'
const JOB = 'job_1m6exampleexample0001'

describe('base recipes', () => {
  it('builds ids that fit the limit and survive a save', () => {
    expect(baseRecipeId(JOB, 'walk')).toBe(`auto_${JOB}_walk`)
    const long = baseRecipeId('job_' + 'x'.repeat(100), 'idle')
    expect(long.length).toBeLessThanOrEqual(64)
    expect(long.endsWith('_idle')).toBe(true)
    const file: MotionsFile = { ...emptyMotions(), recipes: baseRecipes(JOB, STANDARD_BASE_MOTIONS, AT) }
    const back = parseMotionsFile(JSON.parse(JSON.stringify(file)))!
    expect(back.recipes.map((r) => [r.id, r.name, r.template, r.stance])).toEqual([
      [`auto_${JOB}_idle`, 'idle', 'idle', 'natural'],
      [`auto_${JOB}_walk`, 'walk', 'walk', 'natural'],
      [`auto_${JOB}_wave`, 'wave', 'wave', 'natural']
    ])
  })

  it('skips part recipes and duplicate templates', () => {
    expect(baseRecipes(JOB, { templates: ['idle', 'part', 'idle', 'run'], stance: 'rest' }, AT).map((r) => r.name)).toEqual(['idle', 'run'])
  })
})

describe('mergeBaseMotions', () => {
  const recipes = baseRecipes(JOB, STANDARD_BASE_MOTIONS, AT)

  it('adds all three recipes when there is no file', () => {
    const merge = mergeBaseMotions(null, recipes)
    expect(merge.added).toEqual(['idle', 'walk', 'wave'])
    expect(merge.file.recipes).toEqual(recipes)
    expect(merge.file.mapping).toEqual({ joints: {}, forward: null })
  })

  it('keeps tuned recipes on a second merge', () => {
    const first = mergeBaseMotions(null, recipes).file
    const tuned: MotionsFile = { ...first, recipes: first.recipes.map((r) => (r.name === 'walk' ? { ...r, params: { ...r.params, speed: 0.7 } } : r)) }
    const again = mergeBaseMotions(tuned, recipes)
    expect(again.added).toEqual([])
    expect(again.present).toEqual(['idle', 'walk', 'wave'])
    expect(again.file).toBe(tuned)
  })

  it('keeps user recipes and clips with the same name', () => {
    const clip: ImportedClip = { id: 'imp_1', name: 'wave', source: 'x.fbx · Wave', fps: 30, keys: 2, loop: false, tracks: [], createdAt: AT }
    const user: MotionsFile = {
      ...emptyMotions(),
      mapping: { joints: { Spine: { role: 'spine', side: 'C' } }, forward: null },
      recipes: [{ id: 'mot_mine', name: 'idle', template: 'idle', params: recipes[0]!.params, stance: 'rest', createdAt: AT }],
      imported: [clip]
    }
    const merge = mergeBaseMotions(user, recipes)
    expect(merge.added).toEqual(['walk'])
    expect(merge.keptUser).toEqual(['idle', 'wave'])
    expect(merge.file.recipes.map((r) => r.id)).toEqual(['mot_mine', `auto_${JOB}_walk`])
    expect(merge.file.imported).toEqual([clip])
    expect(merge.file.mapping).toEqual(user.mapping)
  })

  it('keeps a user recipe whose name differs in case only', () => {
    const user: MotionsFile = { ...emptyMotions(), recipes: [{ ...recipes[1]!, id: 'mot_mine', name: 'Walk' }] }
    const merge = mergeBaseMotions(user, recipes)
    expect(merge.added).toEqual(['idle', 'wave'])
    expect(merge.keptUser).toEqual(['walk'])
  })
})

describe('checkBaseMotions', () => {
  it('accepts Tripo and Mixamo bipeds', () => {
    for (const spec of [TRIPO_BONES, mixamoBiped(), hangingBiped()]) {
      const check = checkBaseMotions(buildSkeleton(spec), STANDARD_BASE_MOTIONS)
      expect(check).toMatchObject({ failure: null, moving: ['idle', 'walk', 'wave'] })
      expect(check.detail.startsWith('humanoid,')).toBe(true)
    }
  })

  it('rejects a quadruped', () => {
    const check = checkBaseMotions(buildSkeleton(QUADRUPED_BONES), STANDARD_BASE_MOTIONS)
    expect(check.failure).toBe('not_humanoid')
    expect(check.detail).toMatch(/joints mapped/)
  })

  it('honours saved mapping corrections', () => {
    const input = buildSkeleton(mixamoBiped())
    const arm = input.nodes.find((n) => /LeftArm$/.test(n.name))!.name
    const file: MotionsFile = { ...emptyMotions(), mapping: { joints: { [arm]: { role: 'other', side: 'C' } }, forward: null } }
    expect(checkBaseMotions(input, STANDARD_BASE_MOTIONS, file).failure).toBe('not_humanoid')
  })
})
