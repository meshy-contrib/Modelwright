import { describe, expect, it } from 'vitest'
import { ackRequestSchema } from '@shared/bridge/protocol'
import type { AckNote } from '@shared/bridge/protocol'
import { pluginNoteWarnings, withoutWordedNotes } from '../../../src/main/core/unity/pluginNotes'

const DIR = 'Assets/Modelwright/Hero_ab12cd'
const material = (file: string, text = `材质「${DIR}/Materials/${file}」…`): AckNote => ({ code: 'legacy_material_kept', paths: [`${DIR}/Materials/${file}`], text })
const controller: AckNote = { code: 'legacy_controller_kept', paths: [`${DIR}/Hero.controller`], text: '动画控制器「…」' }

describe('plugin notes', () => {
  it('words a kept material in three languages', () => {
    const [w] = pluginNoteWarnings([material('Hero_Mat.mat')], DIR)
    expect(w?.code).toBe('legacy_material_kept')
    for (const text of [w?.zh, w?.en, w?.ja]) expect(text).toContain('Materials/Hero_Mat.mat')
  })

  it('words a kept controller in three languages', () => {
    const [w] = pluginNoteWarnings([controller], DIR)
    expect(w?.code).toBe('legacy_controller_kept')
    for (const text of [w?.zh, w?.en, w?.ja]) expect(text).toContain('Hero.controller')
  })

  it('merges several materials into one warning', () => {
    const out = pluginNoteWarnings([material('Hero_Base.mat'), controller, material('Hero_Body_2.mat'), material('Hero_Base.mat')], DIR)
    expect(out.map((w) => w.code)).toEqual(['legacy_material_kept', 'legacy_controller_kept'])
    expect(out[0]?.zh).toContain('「Materials/Hero_Base.mat」、「Materials/Hero_Body_2.mat」')
    expect(out[0]?.zh).toContain('删除这些文件')
    expect(out[0]?.en).toMatch(/^"Materials\/Hero_Base\.mat", "Materials\/Hero_Body_2\.mat" .* delete these files/)
    expect(out[0]?.ja).toContain('「Materials/Hero_Base.mat」、「Materials/Hero_Body_2.mat」は')
    expect(out[0]?.ja).toContain('これらのファイルを削除')
  })

  it('shortens paths inside the delivery folder', () => {
    expect(pluginNoteWarnings([{ code: 'legacy_material_kept', paths: ['Assets/Elsewhere/X.mat'], text: '' }], DIR)[0]?.en).toContain('"Assets/Elsewhere/X.mat"')
    expect(pluginNoteWarnings([material('Hero_Mat.mat')], null)[0]?.en).toContain(`"${DIR}/Materials/Hero_Mat.mat"`)
    expect(pluginNoteWarnings([{ code: 'legacy_material_kept', paths: ['assets\\modelwright\\hero_ab12cd\\Materials\\Hero_Mat.mat'], text: '' }], 'Assets\\Modelwright\\Hero_ab12cd')[0]?.en).toContain('"Materials/Hero_Mat.mat"')
  })

  it('skips unknown codes and notes without paths', () => {
    expect(pluginNoteWarnings([{ code: 'something_newer', paths: ['Assets/X.mat'], text: 'x' }], DIR)).toEqual([])
    expect(pluginNoteWarnings([{ code: 'legacy_material_kept', paths: [], text: 'x' }], DIR)).toEqual([])
    expect(pluginNoteWarnings(undefined, DIR)).toEqual([])
  })

  it('treats inherited property names as unknown codes', () => {
    const inherited = ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty'].map((code): AckNote => ({ code, paths: [`${DIR}/Materials/Hero_Mat.mat`], text: `SENTENCE OF ${code}` }))
    const sentences = inherited.map((note) => note.text)
    expect(pluginNoteWarnings(inherited, DIR)).toEqual([])
    expect(withoutWordedNotes(sentences, inherited)).toEqual(sentences)
    expect(pluginNoteWarnings([...inherited, material('Hero_Mat.mat')], DIR).map((w) => w.code)).toEqual(['legacy_material_kept'])
  })

  it('removes plugin sentences covered by a note', () => {
    const kept = material('Hero_Mat.mat', 'KEPT SENTENCE')
    const newer: AckNote = { code: 'something_newer', paths: ['Assets/X.mat'], text: 'NEWER SENTENCE' }
    expect(withoutWordedNotes(['Texture over 4096, downsized', 'KEPT SENTENCE', 'NEWER SENTENCE'], [kept, newer])).toEqual(['Texture over 4096, downsized', 'NEWER SENTENCE'])
    expect(withoutWordedNotes(['a', 'b'], undefined)).toEqual(['a', 'b'])
  })

  it('drops invalid notes and keeps the ack', () => {
    const base = { commandId: 'c1', status: 'imported' as const }
    expect(ackRequestSchema.parse(base).notes).toBeUndefined()
    const parsed = ackRequestSchema.parse({ ...base, notes: [{ code: 'legacy_material_kept', paths: ['Assets/A.mat'], text: 't' }, { code: '' }, 'junk', { code: 'legacy_controller_kept', paths: 'x' }] })
    expect(parsed.notes).toEqual([
      { code: 'legacy_material_kept', paths: ['Assets/A.mat'], text: 't' },
      { code: 'legacy_controller_kept', paths: [], text: '' }
    ])
    expect(ackRequestSchema.parse({ ...base, notes: 'nonsense' }).notes).toBeUndefined()
  })
})
