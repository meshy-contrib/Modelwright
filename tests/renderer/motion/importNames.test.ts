import { describe, expect, it } from 'vitest'
import type { ImportedClip } from '@shared/motion/recipe'
import { mergeImported, withoutCopies } from '@/features/motion/importNames'

const entry = (path: string, sha256: string | null) => ({ path, sha256 })

describe('mergeImported', () => {
  const clip = (id: string, name: string) => ({ id, name }) as ImportedClip

  it('replaces a clip of the same name in another case', () => {
    const walk = clip('new', 'Walk')
    expect(mergeImported([clip('a', 'walk'), clip('b', 'wave')], [walk], 'picked').imported.map((c) => c.id)).toEqual(['b', 'new'])
    expect(mergeImported([clip('a', 'walk')], [walk], 'attached').replaced).toEqual([])
  })
})

describe('withoutCopies', () => {
  it('uses the attached file for a picked copy of it', () => {
    const walk = entry('walk.fbx', 'aa')
    const copy = entry('walk-2.fbx', 'aa')
    const run = entry('run.fbx', 'bb')
    const again = entry('run-2.fbx', 'bb')
    expect(withoutCopies([walk], [copy, run, again])).toEqual({ files: [walk, run], copies: [copy, again] })
  })

  it('keeps files without a known hash', () => {
    const files = [entry('a.fbx', null), entry('b.fbx', null)]
    expect(withoutCopies([], files)).toEqual({ files, copies: [] })
  })
})
