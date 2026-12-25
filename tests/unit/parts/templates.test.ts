import { describe, expect, it } from 'vitest'
import { ACCESSORY_PRESETS, MAX_PART_PROMPT_CHARS, assemblyNominal, faceBudgets, partSheetPrompt, partsTemplate, ruleVerdict } from '@shared/data/parts'
import { ASSET_TYPE_IDS } from '@shared/domain/preset'
import { newPartEntry, worstLevel } from '@shared/domain/parts'
import type { CheckResult } from '@shared/domain/parts'

describe('parts templates', () => {
  it('splits a humanoid into five core parts', () => {
    const parts = partsTemplate('character_humanoid')
    expect(parts.map((p) => p.id)).toEqual(['head', 'hair', 'body', 'outer', 'shoes'])
    const share = parts.reduce((s, p) => s + p.faceShare, 0)
    expect(share).toBeGreaterThan(0.9)
    expect(share).toBeLessThanOrEqual(1)
    for (const p of parts) {
      expect(p.draw.zh.length).toBeGreaterThan(20)
      expect(p.draw.en.length).toBeGreaterThan(40)
      expect(p.maxShells).toBeGreaterThanOrEqual(1)
      for (const n of p.nests) expect(parts.some((q) => q.id === n)).toBe(true)
    }
  })

  it('splits humanoids and quadrupeds only', () => {
    for (const type of ASSET_TYPE_IDS) {
      const parts = partsTemplate(type)
      if (type === 'character_humanoid' || type === 'creature_quadruped') expect(parts.length).toBeGreaterThan(0)
      else expect(parts).toEqual([])
    }
  })

  it('gives accessory presets unique ids', () => {
    const ids = Object.values(ACCESSORY_PRESETS).map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const id of ids) expect(id.startsWith('acc_')).toBe(true)
  })

  it('splits the face budget by share with a floor', () => {
    const parts = partsTemplate('character_humanoid')
    const budgets = faceBudgets(parts, 2_000_000)
    expect(budgets.get('head')).toBe(budgets.get('hair'))
    expect(budgets.get('shoes')).toBeLessThan(budgets.get('body')!)
    const sum = [...budgets.values()].reduce((s, v) => s + v, 0)
    expect(Math.abs(sum - 2_000_000)).toBeLessThan(10)
    expect(faceBudgets([{ ...parts[4]!, faceShare: 0.0001 }, parts[0]!], 50_000).get('shoes')).toBe(1000)
  })
})

describe('ruleVerdict', () => {
  it('picks the parts route for each separable feature', () => {
    const hair = ruleVerdict('character_humanoid', { hairOverFace: true, looseGarment: false, accessories: [] })
    expect(hair.route).toBe('parts')
    expect(hair.reasons.map((r) => r.code)).toEqual(['hair_over_face'])
    const all = ruleVerdict('character_humanoid', { hairOverFace: true, looseGarment: true, accessories: ['tail', 'fins'] })
    expect(all.reasons.map((r) => r.code)).toEqual(['hair_over_face', 'loose_garment', 'separable_accessory'])
    expect(all.reasons[2]!.text.zh).toContain('尾巴、头侧的鳍 / 耳')
    expect(all.reasons[2]!.text.en).toContain('Tail, Side fins / ears')
  })

  it('keeps plain characters and props whole', () => {
    const tight = ruleVerdict('character_humanoid', { hairOverFace: false, looseGarment: false, accessories: [] })
    expect(tight.route).toBe('whole')
    expect(tight.reasons.map((r) => r.code)).toEqual(['nothing_to_split'])
    const prop = ruleVerdict('prop_small', { hairOverFace: true, looseGarment: true, accessories: ['hat'] })
    expect(prop.route).toBe('whole')
    expect(prop.reasons.map((r) => r.code)).toEqual(['static_asset'])
  })
})

describe('part sheet prompts', () => {
  const parts = partsTemplate('character_humanoid')
  const head = parts[0]!

  it('names the part and excludes the others', () => {
    const en = partSheetPrompt({ part: head, kind: 'geometry', others: parts, locale: 'en' })
    expect(en.startsWith('Part: Head (bald, full face).')).toBe(true)
    expect(en).toContain('Do not draw the other parts of the character: Hair')
    expect(en).not.toContain('character: Head')
    expect(en).toContain('1) FRONT view')
    expect(en).not.toContain('front views')
    expect(en).toContain('like a blank mannequin')
    expect(en).not.toContain('Correction:')
    const texture = partSheetPrompt({ part: head, kind: 'texture', others: parts, locale: 'en', note: ' keep the blue eyes ' })
    expect(texture).toContain('Paint sheet:')
    expect(texture).not.toContain('blank mannequin')
    expect(texture.endsWith('Correction: keep the blue eyes')).toBe(true)
  })

  it('writes the Chinese prompt without English words', () => {
    const zh = partSheetPrompt({ part: head, kind: 'geometry', others: parts, locale: 'zh', note: '不要画睫毛' })
    expect(zh.startsWith('部件：头（光头、完整五官）。')).toBe(true)
    expect(zh).toContain('不要画角色的其他部件：头发')
    expect(zh).toContain('1）正视图')
    expect(zh).toContain('空白人台')
    expect(zh.endsWith('修改要求：不要画睫毛')).toBe(true)
    expect(zh).not.toMatch(/[A-Za-z]{3,}/)
  })

  it('keeps every template prompt under the length cap', () => {
    const all = [...parts, ...Object.values(ACCESSORY_PRESETS)]
    for (const part of all) {
      for (const kind of ['geometry', 'texture'] as const) {
        for (const locale of ['en', 'zh'] as const) {
          const length = partSheetPrompt({ part, kind, others: all, locale }).length
          expect(length, `${part.id}/${kind}/${locale}`).toBeLessThanOrEqual(MAX_PART_PROMPT_CHARS)
        }
      }
    }
  })

  it('dresses a body without an outer garment part', () => {
    const body = parts.find((p) => p.id === 'body')!
    const withOuter = partSheetPrompt({ part: body, kind: 'texture', others: parts, locale: 'en' })
    expect(withOuter).toContain('in its inner layer')
    expect(withOuter).not.toContain('full outfit')
    const alone = partSheetPrompt({ part: body, kind: 'texture', others: parts.filter((p) => p.id !== 'outer'), locale: 'en' })
    expect(alone).toContain('wearing the full outfit of the reference')
    expect(alone).not.toContain('in its inner layer')
    expect(alone).toContain('Do not draw the other parts of the character: Head, Hair, Shoes.')
    const zh = partSheetPrompt({ part: body, kind: 'geometry', others: parts.filter((p) => p.id !== 'outer'), locale: 'zh' })
    expect(zh).toContain('穿着参考图里完整的服装')
    expect(zh).not.toMatch(/[A-Za-z]{3,}/)
  })

  it('excludes the core parts from an accessory prompt', () => {
    const tail = ACCESSORY_PRESETS['tail']!
    const alone = partSheetPrompt({ part: tail, kind: 'texture', others: [], locale: 'en' })
    expect(alone).not.toContain('Do not draw')
    const withOthers = partSheetPrompt({ part: tail, kind: 'texture', others: [...parts, tail], locale: 'en' })
    expect(withOthers).toContain('Do not draw the other parts of the character: Head, Hair, Body, Outer garments, Shoes.')
    expect(withOthers).not.toContain('Tail,')
  })
})

describe('plan helpers', () => {
  it('creates a part entry with nothing generated yet', () => {
    const entry = newPartEntry(partsTemplate('character_humanoid')[1]!)
    expect(entry.sheets.geometry.kind).toBe('geometry')
    expect(entry.sheets.texture.status).toBe('pending')
    expect(entry.model.status).toBe('pending')
    expect(entry.enabled).toBe(true)
  })

  it('finds the worst level of a list of checks', () => {
    const r = (level: CheckResult['level']): CheckResult => ({ id: 'C1_views', level, value: null, text: { zh: '', en: '', ja: '' } })
    expect(worstLevel([])).toBe('pass')
    expect(worstLevel([r('pass'), r('warn')])).toBe('warn')
    expect(worstLevel([r('warn'), r('fail'), r('pass')])).toBe('fail')
  })
})

describe('assemblyNominal', () => {
  it('places every template part within the character height', () => {
    for (const assetType of ['character_humanoid', 'creature_quadruped'] as const) {
      for (const spec of partsTemplate(assetType)) {
        const nominal = assemblyNominal(spec)
        expect(nominal.y[0]).toBeGreaterThanOrEqual(0)
        expect(nominal.y[1]).toBeLessThanOrEqual(1)
        expect(nominal.y[0]).toBeLessThan(nominal.y[1])
        expect(['centre', 'back', 'front']).toContain(nominal.depth)
      }
    }
  })
})
