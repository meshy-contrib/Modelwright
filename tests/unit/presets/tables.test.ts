import { describe, expect, it } from 'vitest'
import {
  ACCEPTANCE_RULES,
  IMAGE_AUTOFIX_LABELS,
  IMAGE_FINDING_RULE,
  IMAGE_FINDING_TEXTS,
  PREFLIGHT_GROUPS,
  PREFLIGHT_RULES,
  QUALITY_ISSUE_RULE
} from '@shared/data/checklists'
import {
  ASSET_PROFILES,
  CATEGORY_FOLDERS,
  COLLIDER_RULE_LABELS,
  PIVOT_RULE_LABELS,
  PLATFORM_PROFILES,
  STYLE_PROFILES,
  TRI_MATRIX,
  builtinPresetTables,
  platformFrameText
} from '@shared/data/presets'
import {
  SCALE_SUBTYPE_LABELS,
  SCALE_TABLE,
  scaleRowDefault,
  scaleSubtypeLabel
} from '@shared/data/scale'
import { QUALITY_ISSUE_CODES } from '@shared/domain/asset'
import { ASSET_TYPE_IDS, NO_PRESET_OVERRIDES, PLATFORM_IDS, STYLE_IDS } from '@shared/domain/preset'
import { presetTableOverridesSchema } from '@shared/ipc/schemas'
import { lodScreenHeights, resolvePreset } from '@main/core/presets/resolve'

const hasBoth = (label: { zh: string; en: string }): boolean => label.zh.trim().length > 0 && label.en.trim().length > 0
const isPow2 = (n: number): boolean => Number.isInteger(n) && n > 0 && (n & (n - 1)) === 0

describe('built-in preset tables', () => {
  it('covers every id in the contract order', () => {
    expect(ASSET_PROFILES.map((r) => r.id)).toEqual([...ASSET_TYPE_IDS])
    expect(PLATFORM_PROFILES.map((r) => r.id)).toEqual([...PLATFORM_IDS])
    expect(STYLE_PROFILES.map((r) => r.id)).toEqual([...STYLE_IDS])
  })

  it('has Chinese and English labels on every row', () => {
    for (const row of [...ASSET_PROFILES, ...PLATFORM_PROFILES, ...STYLE_PROFILES]) {
      expect(row.zh.trim(), row.id).not.toBe('')
      expect(row.en.trim(), row.id).not.toBe('')
      expect(/[一-鿿]/.test(row.zh) || row.id === 'webgl' || row.id === 'vr_pc', `${row.id} zh label`).toBe(true)
    }
    for (const style of STYLE_PROFILES) {
      expect(style.promptEn.length).toBeGreaterThan(0)
      expect(style.promptZh.length).toBeGreaterThan(0)
    }
    expect(Object.values(PIVOT_RULE_LABELS).every(hasBoth)).toBe(true)
    expect(Object.values(COLLIDER_RULE_LABELS).every(hasBoth)).toBe(true)
  })

  it('counts the frame budget in 万 for Chinese and Japanese', () => {
    const quest = PLATFORM_PROFILES.find((row) => row.id === 'vr_standalone')!
    expect(platformFrameText(quest, 'zh-CN').tris).toBe('Quest 2：75 万–100 万；Quest 3：130 万–180 万')
    expect(platformFrameText(quest, 'en').tris).toBe('Quest 2: 750k-1M; Quest 3: 1.3M-1.8M')
    expect(platformFrameText(quest, 'ja').tris).toBe('Quest 2：75 万–100 万、Quest 3：130 万–180 万')
    // no Chinese words
    expect(platformFrameText(PLATFORM_PROFILES.find((row) => row.id === 'showcase')!, 'ja').drawCalls).toBe('n/a')
  })

  it('passes the override schema with whole rows', () => {
    const asOverrides = {
      assetTypes: Object.fromEntries(ASSET_PROFILES.map((r) => [r.id, r])),
      platforms: Object.fromEntries(PLATFORM_PROFILES.map((r) => [r.id, r])),
      styles: Object.fromEntries(STYLE_PROFILES.map((r) => [r.id, r])),
      triMatrix: TRI_MATRIX,
      scale: SCALE_TABLE
    }
    const parsed = presetTableOverridesSchema.safeParse(asOverrides)
    expect(parsed.success, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3))).toBe(true)
  })

  it('orders min, target and max triangles in every cell', () => {
    for (const asset of ASSET_TYPE_IDS) {
      for (const platform of PLATFORM_IDS) {
        const [min, target, max] = TRI_MATRIX[asset][platform]
        expect(min, `${asset}/${platform}`).toBeGreaterThan(0)
        expect(min, `${asset}/${platform}`).toBeLessThanOrEqual(target)
        expect(target, `${asset}/${platform}`).toBeLessThanOrEqual(max)
      }
    }
  })

  it('keeps budgets monotonic across platforms', () => {
    for (const asset of ASSET_TYPE_IDS) {
      const target = (platform: (typeof PLATFORM_IDS)[number]): number => TRI_MATRIX[asset][platform][1]
      // standalone VR sits below PC VR, WebGL at mid-range mobile or lower
      expect(target('mobile_low'), asset).toBeLessThanOrEqual(target('mobile_mid'))
      expect(target('mobile_mid'), asset).toBeLessThanOrEqual(target('mobile_high'))
      expect(target('mobile_high'), asset).toBeLessThanOrEqual(target('pc_console'))
      expect(target('vr_standalone'), asset).toBeLessThanOrEqual(target('vr_pc'))
      expect(target('vr_pc'), asset).toBeLessThanOrEqual(target('pc_console'))
      expect(target('webgl'), asset).toBeLessThanOrEqual(target('mobile_mid'))
    }
    const platform = (id: (typeof PLATFORM_IDS)[number]) => PLATFORM_PROFILES.find((p) => p.id === id)!
    for (const size of ['S', 'M', 'L'] as const) {
      expect(platform('mobile_low').texPx[size]).toBeLessThanOrEqual(platform('mobile_mid').texPx[size])
      expect(platform('mobile_mid').texPx[size]).toBeLessThanOrEqual(platform('mobile_high').texPx[size])
      expect(platform('mobile_high').texPx[size]).toBeLessThanOrEqual(platform('pc_console').texPx[size])
    }
    expect(platform('mobile_low').bonesMax).toBeLessThan(platform('mobile_mid').bonesMax)
    expect(platform('mobile_mid').bonesMax).toBeLessThan(platform('mobile_high').bonesMax)
    expect(platform('mobile_high').bonesMax).toBeLessThan(platform('pc_console').bonesMax)
  })

  it('has well-formed platform rows', () => {
    for (const p of PLATFORM_PROFILES) {
      expect(p.texPx.S, p.id).toBeLessThanOrEqual(p.texPx.M)
      expect(p.texPx.M, p.id).toBeLessThanOrEqual(p.texPx.L)
      expect([p.texPx.S, p.texPx.M, p.texPx.L].every(isPow2), p.id).toBe(true)
      expect(p.maps[0], p.id).toBe('baseColor')
      expect(p.maps.includes('normal'), p.id).toBe(p.normalMap)
      for (let i = 1; i < p.lodScreenHeights.length; i++) {
        expect(p.lodScreenHeights[i]!, p.id).toBeLessThan(p.lodScreenHeights[i - 1]!)
      }
      expect(p.lodScreenHeights.length, p.id).toBeGreaterThanOrEqual(2)
      // 65 535 vertices per mesh on mobile, standalone VR and WebGL
      expect(p.maxVertsPerMesh, p.id).toBe(p.id === 'pc_console' || p.id === 'vr_pc' || p.id === 'showcase' ? null : 65535)
    }
  })

  it('has well-formed asset and scale rows', () => {
    for (const a of ASSET_PROFILES) {
      expect(a.scale.min, a.id).toBeLessThanOrEqual(a.scale.default)
      expect(a.scale.default, a.id).toBeLessThanOrEqual(a.scale.max)
      expect(a.lod, a.id).toBeGreaterThanOrEqual(0)
      expect(a.lod, a.id).toBeLessThanOrEqual(3)
      expect(a.input.minViews, a.id).toBeLessThanOrEqual(Math.max(1, a.input.views.length))
      expect(CATEGORY_FOLDERS[a.id], a.id).toMatch(/^[A-Za-z/]+$/)
      const row = SCALE_TABLE[a.id]
      expect(scaleRowDefault(row, a.scale.axis), a.id).toBe(a.scale.default)
      for (const [key, meters] of Object.entries(row.subtypes ?? {})) {
        expect(SCALE_SUBTYPE_LABELS[key], `label of ${key}`).toBeDefined()
        expect(hasBoth(scaleSubtypeLabel(key)), key).toBe(true)
        expect(meters, `${a.id}.${key}`).toBeGreaterThanOrEqual(a.scale.min)
        expect(meters, `${a.id}.${key}`).toBeLessThanOrEqual(a.scale.max)
      }
    }
    expect(SCALE_TABLE.env_modular.grid).toBe(0.5)
  })

  it('resolves every type, platform and style combination', () => {
    const tables = builtinPresetTables()
    for (const assetType of ASSET_TYPE_IDS) {
      for (const platform of PLATFORM_IDS) {
        for (const style of STYLE_IDS) {
          const r = resolvePreset(tables, { assetType, platform, style, overrides: NO_PRESET_OVERRIDES })
          const key = `${assetType}/${platform}/${style}`
          expect(r.tris.min, key).toBeLessThanOrEqual(r.tris.target)
          expect(r.tris.target, key).toBeLessThanOrEqual(r.tris.max)
          expect(r.tris.target, key).toBeGreaterThan(0)
          expect(isPow2(r.texture.px), key).toBe(true)
          expect(r.texture.px, key).toBeGreaterThanOrEqual(64)
          expect(r.texture.maps[0], key).toBe('baseColor')
          expect(r.texture.maps.includes('normal'), key).toBe(r.texture.normalMap)
          expect(r.lod.screenHeights, key).toHaveLength(r.lod.levels + 1)
          for (let i = 1; i < r.lod.screenHeights.length; i++) {
            expect(r.lod.screenHeights[i]!, key).toBeLessThan(r.lod.screenHeights[i - 1]!)
          }
          const platformRow = tables.platforms.find((p) => p.id === platform)!
          expect(r.lod.screenHeights.at(-1), key).toBe(platformRow.lodScreenHeights.at(-1))
          expect(r.unity.lodScreenHeights, key).toEqual(r.lod.screenHeights)
          if (r.rig.apply) expect(r.lod.levels, key).toBe(0)
          expect(r.scale.meters, key).toBeGreaterThanOrEqual(r.scale.min)
          expect(r.scale.meters, key).toBeLessThanOrEqual(r.scale.max)
          expect(r.scale.source, key).toBe('type_default')
        }
      }
    }
  })

  it('returns a fresh copy of the tables each time', () => {
    const a = builtinPresetTables()
    const b = builtinPresetTables()
    a.assetTypes[0]!.zh = 'changed'
    a.triMatrix.food.webgl = [1, 2, 3]
    expect(b.assetTypes[0]!.zh).toBe('人形角色')
    expect(ASSET_PROFILES[0]!.zh).toBe('人形角色')
    expect(TRI_MATRIX.food.webgl).toEqual([200, 400, 1000])
  })
})

describe('LOD screen heights', () => {
  it('ends the transition heights with the cull height', () => {
    expect(lodScreenHeights([0.6, 0.3, 0.08], 0)).toEqual([0.08])
    expect(lodScreenHeights([0.6, 0.3, 0.08], 1)).toEqual([0.6, 0.08])
    expect(lodScreenHeights([0.6, 0.3, 0.08], 2)).toEqual([0.6, 0.3, 0.08])
    // missing height = previous x 0.5
    expect(lodScreenHeights([0.6, 0.3, 0.08], 3)).toEqual([0.6, 0.3, 0.15, 0.08])
    expect(lodScreenHeights([0.5, 0.2, 0.08, 0.02], 3)).toEqual([0.5, 0.2, 0.08, 0.02])
    expect(lodScreenHeights([0.5, 0.2, 0.08, 0.02], 1)).toEqual([0.5, 0.02])
  })

  it('stays strictly descending for short or odd lists', () => {
    for (const list of [[0.1], [0.1, 0.09], [0.9, 0.8], [1], [0.5, 0.5, 0.5], []]) {
      for (let levels = 0; levels <= 3; levels++) {
        const h = lodScreenHeights(list, levels)
        expect(h, `${JSON.stringify(list)} / ${levels}`).toHaveLength(levels + 1)
        for (let i = 1; i < h.length; i++) expect(h[i]!, `${JSON.stringify(list)} / ${levels}`).toBeLessThan(h[i - 1]!)
        expect(h.every((v) => v > 0 && v <= 1)).toBe(true)
      }
    }
  })
})

describe('checklists', () => {
  it('has pre-flight rows with unique ids and known groups', () => {
    expect(PREFLIGHT_RULES).toHaveLength(27)
    expect(new Set(PREFLIGHT_RULES.map((r) => r.id)).size).toBe(PREFLIGHT_RULES.length)
    expect(PREFLIGHT_RULES.every((r) => hasBoth(r.label))).toBe(true)
    const groups = new Set(PREFLIGHT_GROUPS.map((g) => g.id))
    expect(PREFLIGHT_RULES.every((r) => groups.has(r.group))).toBe(true)
    expect(PREFLIGHT_GROUPS.every((g) => hasBoth(g.label))).toBe(true)
  })

  it('has acceptance rows with unique ids', () => {
    expect(ACCEPTANCE_RULES).toHaveLength(36)
    expect(new Set(ACCEPTANCE_RULES.map((r) => r.id)).size).toBe(ACCEPTANCE_RULES.length)
    expect(ACCEPTANCE_RULES.every((r) => hasBoth(r.label))).toBe(true)
  })

  it('uses 服务商 and 目标平台 in Chinese texts', () => {
    const zh = [
      ...PREFLIGHT_RULES.map((r) => r.label.zh),
      ...ACCEPTANCE_RULES.map((r) => r.label.zh),
      ...PREFLIGHT_GROUPS.map((g) => g.label.zh),
      ...Object.values(IMAGE_FINDING_TEXTS).flatMap((t) => [t.rule.zh, t.found.zh]),
      ...Object.values(IMAGE_AUTOFIX_LABELS).map((l) => l.zh)
    ]
    for (const text of zh) expect(text.replaceAll('目标平台', ''), text).not.toContain('平台')
  })

  it('maps image findings and quality issues to known rows', () => {
    const preflightIds = new Set<string>(PREFLIGHT_RULES.map((r) => r.id))
    for (const [finding, ruleId] of Object.entries(IMAGE_FINDING_RULE)) {
      if (ruleId !== null) expect(preflightIds.has(ruleId), finding).toBe(true)
      const texts = IMAGE_FINDING_TEXTS[finding as keyof typeof IMAGE_FINDING_TEXTS]
      expect(hasBoth(texts.rule) && hasBoth(texts.found), finding).toBe(true)
    }
    expect(Object.keys(IMAGE_FINDING_TEXTS).sort()).toEqual(Object.keys(IMAGE_FINDING_RULE).sort())
    expect(Object.values(IMAGE_AUTOFIX_LABELS).every(hasBoth)).toBe(true)

    const acceptanceIds = new Set<string>(ACCEPTANCE_RULES.map((r) => r.id))
    expect(Object.keys(QUALITY_ISSUE_RULE).sort()).toEqual([...QUALITY_ISSUE_CODES].sort())
    for (const [code, ruleId] of Object.entries(QUALITY_ISSUE_RULE)) {
      if (ruleId !== null) expect(acceptanceIds.has(ruleId), code).toBe(true)
    }
  })
})
