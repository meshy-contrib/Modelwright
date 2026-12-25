import { describe, expect, it } from 'vitest'
import { AppFailure } from '@shared/common'
import type { ConceptEditRequest, ConceptTemplateId } from '@shared/domain/image'
import { ASSET_TYPE_IDS, STYLE_IDS } from '@shared/domain/preset'
import { conceptEditRequestBase } from './templates.fixtures'
import {
  ASSET_PROMPT_TEMPLATES,
  assetPromptTemplate,
  BASE_3D_READY_EN,
  BASE_3D_READY_ZH,
  CONCEPT_NEGATIVE_EN,
  CONCEPT_TEMPLATES,
  conceptTemplate,
  NEGATIVE_3D_EN,
  NEGATIVE_SHEET_EN,
  POSE_PROMPT_TEXT,
  RIGGING_STANCE_TEXT,
  STYLE_PROMPT_TEMPLATES,
  stylePromptTemplate,
  VIEW_PROMPT_TEXT
} from '@shared/data/prompts'
import { composeConceptPrompt, conceptNegative, expandConcept, fillSlots, joinBlocks, mergeNegatives } from '@main/core/director/expand'

const CONCEPT_IDS: ConceptTemplateId[] = [
  'text_to_concept',
  'clean_up',
  'extract_subject',
  'turnaround_sheet',
  'single_view',
  'repose',
  'delight',
  'restyle',
  'multiview_native',
  'custom'
]
const SLOT = /\{[A-Z]+\}/

function edit(overrides: Partial<ConceptEditRequest>): ConceptEditRequest {
  return { ...conceptEditRequestBase, ...overrides }
}

function listOf(negative: string): string[] {
  return negative.split(',').map((item) => item.trim())
}

describe('prompt templates', () => {
  it('has one row per asset type, style and concept template', () => {
    expect(ASSET_PROMPT_TEMPLATES.map((t) => t.assetType)).toEqual([...ASSET_TYPE_IDS])
    expect(STYLE_PROMPT_TEMPLATES.map((t) => t.style)).toEqual([...STYLE_IDS])
    expect(CONCEPT_TEMPLATES.map((t) => t.id).sort()).toEqual([...CONCEPT_IDS].sort())
  })

  it('keeps the negative list within 255 characters', () => {
    expect(NEGATIVE_3D_EN.length).toBeLessThanOrEqual(255)
  })

  it('has subject slots and avoid lists in both languages', () => {
    for (const row of ASSET_PROMPT_TEMPLATES) {
      expect(row.imagePromptCoreEn, row.assetType).toContain('{SUBJECT}')
      expect(row.imagePromptCoreZh, row.assetType).toContain('{SUBJECT}')
      expect(row.imagePromptCoreZh, row.assetType).toMatch(/[一-鿿]/)
      expect(row.model3dPromptEn, row.assetType).toContain('{SUBJECT}')
      expect(row.model3dPromptEn, row.assetType).toContain('{STYLE}')
      expect(row.avoidEn.length, row.assetType).toBeGreaterThanOrEqual(3)
      expect(row.avoidZh.length, row.assetType).toBe(row.avoidEn.length)
      expect(VIEW_PROMPT_TEXT[row.view]).toBeDefined()
      expect(POSE_PROMPT_TEXT[row.pose]).toBeDefined()
      expect(['1:1', '3:4', '4:3', '16:9'], row.assetType).toContain(row.aspectRatio)
    }
  })

  it('has a text in both languages for every concept template', () => {
    for (const template of CONCEPT_TEMPLATES) {
      if (template.id !== 'multiview_native') {
        expect(template.textEn.length, template.id).toBeGreaterThan(0)
        expect(template.textZh.length, template.id).toBeGreaterThan(0)
      }
    }
    expect(conceptTemplate('multiview_native')).toMatchObject({ textEn: '', textZh: '', appendBase: false })
  })

  it('states the framing rules in both base blocks', () => {
    for (const phrase of ['#FFFFFF', '80%']) {
      expect(BASE_3D_READY_EN).toContain(phrase)
      expect(BASE_3D_READY_ZH).toContain(phrase)
    }
    expect(BASE_3D_READY_EN).toMatch(/no ground shadow/i)
    expect(BASE_3D_READY_EN).toMatch(/No text, watermark, logo/)
    expect(BASE_3D_READY_ZH).toContain('水印')
  })
})

describe('prompt text helpers', () => {
  it('does not expand slots inside a value', () => {
    expect(fillSlots('{SUBJECT}. {STYLE}.', { SUBJECT: 'a {STYLE} hammer', STYLE: 'voxel' })).toBe('a {STYLE} hammer. voxel.')
  })

  it('drops the sentence of an empty slot', () => {
    expect(fillSlots('Keep the design. Subject notes: {SUBJECT}. {STYLE}. Remove the background.', {})).toBe('Keep the design. Remove the background.')
    expect(fillSlots('保持设计。主体说明：{SUBJECT}。{STYLE}。去掉背景。', { STYLE: '体素风格' })).toBe('保持设计。体素风格。去掉背景。')
    expect(fillSlots('{SUBJECT}', {})).toBe('')
  })

  it('strips the full stop at the end of a value', () => {
    expect(fillSlots('Subject notes: {SUBJECT}. Next.', { SUBJECT: 'a red knight.  ' })).toBe('Subject notes: a red knight. Next.')
    expect(fillSlots('主体说明：{SUBJECT}。下一句。', { SUBJECT: '红色骑士。' })).toBe('主体说明：红色骑士。下一句。')
  })

  it('joins blocks with the full stop of the language', () => {
    expect(joinBlocks('en', ['A hammer', '', 'Pure white background.'])).toBe('A hammer. Pure white background.')
    expect(joinBlocks('zh', ['一把锤子', '纯白背景。'])).toBe('一把锤子。纯白背景。')
  })

  it('merges negative lists without duplicates', () => {
    expect(mergeNegatives('text, Watermark', null, 'watermark, hands', '')).toBe('text, Watermark, hands')
  })
})

describe('composeConceptPrompt', () => {
  it('builds a prompt for every asset type and style', () => {
    for (const assetType of ASSET_TYPE_IDS) {
      const row = assetPromptTemplate(assetType)
      for (const style of STYLE_IDS) {
        const en = composeConceptPrompt('en', 'TEST SUBJECT', assetType, style, row.view, row.pose)
        const zh = composeConceptPrompt('zh', '测试主体', assetType, style, row.view, row.pose)
        const where = `${assetType} / ${style}`

        expect(en, where).toContain('TEST SUBJECT')
        expect(en, where).toContain(stylePromptTemplate(style).imageClauseEn)
        expect(en, where).toContain(VIEW_PROMPT_TEXT[row.view].en)
        expect(en.endsWith(BASE_3D_READY_EN), where).toBe(true)
        expect(en, where).toContain('Do not include:')
        expect(en, where).not.toMatch(SLOT)
        expect(en, where).not.toMatch(/\.\.|\s\./)

        expect(zh, where).toContain('测试主体')
        expect(zh, where).toContain(stylePromptTemplate(style).imageClauseZh)
        expect(zh.endsWith(BASE_3D_READY_ZH), where).toBe(true)
        expect(zh, where).not.toMatch(SLOT)
        expect(zh, where).not.toContain('。。')
        if (row.pose !== 'not_applicable') expect(en, where).toContain(POSE_PROMPT_TEXT[row.pose].en)
      }
    }
  })

  it('adds the rigging stance only to humanoids in A or T pose', () => {
    const knees = { en: 'knock-knees', zh: '膝盖内扣' }
    const hands = { en: 'gap between the hands', zh: '双手与身体、裙摆和衣物之间留出可见的间隙' }
    for (const lang of ['en', 'zh'] as const) {
      for (const style of STYLE_IDS) {
        for (const pose of ['a-pose', 't-pose'] as const) {
          const text = composeConceptPrompt(lang, 'S', 'character_humanoid', style, 'front', pose)
          expect(text, `${lang} ${style} ${pose}`).toContain(RIGGING_STANCE_TEXT[lang])
          expect(text.indexOf(RIGGING_STANCE_TEXT[lang])).toBeGreaterThan(text.indexOf(POSE_PROMPT_TEXT[pose][lang]))
          expect(text.indexOf(RIGGING_STANCE_TEXT[lang])).toBeLessThan(text.indexOf(lang === 'en' ? 'Do not include:' : '不要出现：'))
        }
        const neutral = composeConceptPrompt(lang, 'S', 'character_humanoid', style, 'front', 'neutral_stance')
        expect(neutral).not.toContain(knees[lang])
        expect(neutral).not.toContain(hands[lang])
        for (const assetType of ASSET_TYPE_IDS) {
          if (assetType === 'character_humanoid') continue
          const row = assetPromptTemplate(assetType)
          for (const pose of [row.pose, 'a-pose', 't-pose'] as const) {
            const text = composeConceptPrompt(lang, 'S', assetType, style, row.view, pose)
            expect(text, `${assetType} ${pose}`).not.toContain(knees[lang])
            expect(text, `${assetType} ${pose}`).not.toContain(hands[lang])
          }
        }
      }
    }
    for (const assetType of ASSET_TYPE_IDS) {
      expect(conceptNegative(assetType, null), assetType).not.toMatch(/knock|inward|toe|knee/i)
      expect(assetPromptTemplate(assetType).avoidZh.join('、'), assetType).not.toMatch(/内扣|内转|内八/)
    }
  })

  it('keeps the type label when the subject is empty', () => {
    const en = composeConceptPrompt('en', '', 'weapon', 'realistic', 'side_profile', 'not_applicable')
    expect(en.startsWith('Weapon. Shown alone with its whole length in frame')).toBe(true)
    expect(en).not.toMatch(SLOT)
    const zh = composeConceptPrompt('zh', '  ', 'weapon', 'realistic', 'side_profile', 'not_applicable')
    expect(zh.startsWith('武器。单独呈现')).toBe(true)

    for (const assetType of ASSET_TYPE_IDS) {
      const row = assetPromptTemplate(assetType)
      const labelEn = row.imagePromptCoreEn.split(': {SUBJECT}. ')
      const labelZh = row.imagePromptCoreZh.split('：{SUBJECT}。')
      expect(labelEn, assetType).toHaveLength(2)
      expect(labelZh, assetType).toHaveLength(2)
      const bareEn = composeConceptPrompt('en', '', assetType, 'stylized', row.view, row.pose)
      const bareZh = composeConceptPrompt('zh', '', assetType, 'stylized', row.view, row.pose)
      expect(bareEn.startsWith(`${labelEn[0]}. ${labelEn[1]}`), assetType).toBe(true)
      expect(bareZh.startsWith(`${labelZh[0]}。${labelZh[1]}`), assetType).toBe(true)
      expect(bareEn, assetType).not.toMatch(SLOT)
      expect(bareEn, assetType).not.toContain(': .')
    }
  })
})

describe('expandConcept', () => {
  it('expands the reference templates into both languages', () => {
    for (const template of ['clean_up', 'extract_subject', 'turnaround_sheet', 'delight', 'restyle'] as const) {
      const result = expandConcept(edit({ template, prompt: 'a red knight', style: 'anime_toon', assetType: 'character_humanoid' }))
      expect(result.promptEn.length, template).toBeGreaterThan(80)
      expect(result.promptZh, template).toMatch(/[一-鿿]/)
      expect(result.promptEn, template).not.toMatch(SLOT)
      expect(result.promptZh, template).not.toMatch(SLOT)
      expect(result.promptEn, template).toContain('a red knight')
      expect(result.promptZh, template).toContain('a red knight')
      expect(result.promptEn.endsWith(BASE_3D_READY_EN), template).toBe(conceptTemplate(template).appendBase)
    }
  })

  it('gives each template its own negative list', () => {
    const negative = (template: ConceptEditRequest['template'], extra: Partial<ConceptEditRequest> = {}): string | null =>
      expandConcept(edit({ template, assetType: 'character_humanoid', pose: 'a-pose', view: 'left', ...extra })).negativeEn

    for (const template of ['clean_up', 'extract_subject', 'single_view', 'repose', 'restyle'] as const) {
      const items = listOf(negative(template) ?? '')
      expect(items, template).toEqual(expect.arrayContaining(['watermark', 'multiple objects', 'held weapons or items']))
    }

    const sheet = negative('turnaround_sheet') ?? ''
    expect(sheet).toBe(NEGATIVE_SHEET_EN)
    for (const contradiction of ['multiple objects', 'duplicates', 'border', 'frame']) expect(listOf(sheet), contradiction).not.toContain(contradiction)
    expect(listOf(sheet)).toEqual(expect.arrayContaining(['text', 'watermark', 'labels', 'arrows', 'cast shadow']))
    expect(negative('turnaround_sheet', { negativePrompt: 'weapons' })).toBe(`${NEGATIVE_SHEET_EN}, weapons`)

    expect(negative('delight')).toBeNull()
    expect(negative('delight', { negativePrompt: ' glare ' })).toBe('glare')
    expect(negative('custom', { prompt: 'x' })).toBeNull()
    expect(negative('multiview_native')).toBeNull()

    expect(Object.keys(CONCEPT_NEGATIVE_EN).sort()).toEqual([...CONCEPT_IDS].sort())
  })

  it('fills style, view and pose from request and asset type', () => {
    const cleanUp = expandConcept(edit({ template: 'clean_up', style: 'voxel', assetType: 'weapon' }))
    expect(cleanUp.promptEn).toContain(stylePromptTemplate('voxel').imageClauseEn)
    expect(cleanUp.promptEn).not.toContain(VIEW_PROMPT_TEXT.side_profile.en)
    const character = expandConcept(edit({ template: 'clean_up', assetType: 'character_humanoid' }))
    expect(character.promptEn).not.toMatch(/A-pose|T-pose/)
    expect(character.promptZh).not.toMatch(/A-pose|T-pose/)
    expect(character.promptEn).not.toContain(VIEW_PROMPT_TEXT.front.en)
    expect(expandConcept(edit({ template: 'extract_subject', assetType: 'weapon' })).promptEn).toContain(VIEW_PROMPT_TEXT.side_profile.en)
    expect(cleanUp.promptEn).toContain('Do not include: hands or arms')
    expect(cleanUp.promptEn).not.toContain('Subject notes')
    expect(cleanUp.negativeEn).toContain('motion trails')

    const explicit = expandConcept(edit({ template: 'clean_up', view: 'back', assetType: 'weapon' }))
    expect(explicit.promptEn).toContain('Shown from the BACK')
    expect(explicit.promptZh).toContain('从背面观察')

    const sheet = expandConcept(edit({ template: 'turnaround_sheet', assetType: 'character_humanoid' }))
    expect(sheet.promptEn).toContain(POSE_PROMPT_TEXT['a-pose'].en)
    expect(sheet.promptEn).toContain('1) FRONT view, 2) LEFT SIDE view')

    const bare = expandConcept(edit({ template: 'clean_up' }))
    expect(bare.promptEn).not.toMatch(SLOT)
    expect(bare.promptEn).not.toContain('Do not include')
    expect(bare.promptEn.startsWith('Redraw the subject of the reference image as one clean game-asset concept render.')).toBe(true)
  })

  it('requires a pose for repose and describes it', () => {
    expect(() => expandConcept(edit({ template: 'repose', pose: null }))).toThrow(AppFailure)
    try {
      expandConcept(edit({ template: 'repose', pose: null }))
    } catch (thrown) {
      expect((thrown as AppFailure).error.kind).toBe('validation')
      expect((thrown as AppFailure).error.messageZh).toContain('A-pose')
    }
    const a = expandConcept(edit({ template: 'repose', pose: 'a-pose' }))
    const t = expandConcept(edit({ template: 'repose', pose: 't-pose' }))
    expect(a.promptEn).toContain('45 degrees')
    expect(t.promptEn).toContain('shoulder height')
    expect(a.promptZh).toContain('A-pose')
    expect(a.promptEn).toContain('Hands are empty')
    for (const r of [a, t]) {
      expect(r.promptEn).toContain('straight legs, knees facing forward, feet shoulder-width apart and pointing forward')
      expect(r.promptEn).toContain('Leave a visible gap between the hands and the body, skirt or clothing.')
      expect(r.promptZh).toContain('双腿伸直，膝盖朝前，双脚与肩同宽且脚尖朝前')
      expect(r.promptZh).toContain('双手与身体、裙摆和衣物之间留出可见的间隙。')
    }
  })

  it('omits the rigging stance when the reference pose is kept', () => {
    for (const template of ['turnaround_sheet', 'single_view', 'clean_up', 'extract_subject', 'restyle', 'delight'] as const) {
      for (const pose of [null, 'a-pose', 't-pose'] as const) {
        const r = expandConcept(edit({ template, assetType: 'character_humanoid', pose, view: template === 'single_view' ? 'left' : null }))
        for (const text of [r.promptEn, r.promptZh]) {
          expect(text, `${template} ${pose}`).not.toContain('knock-knees')
          expect(text, `${template} ${pose}`).not.toContain('膝盖内扣')
          expect(text, `${template} ${pose}`).not.toContain('gap between the hands')
          expect(text, `${template} ${pose}`).not.toContain('留出可见的间隙')
        }
      }
    }
  })

  it('requires a view for single_view and describes the camera', () => {
    expect(() => expandConcept(edit({ template: 'single_view', view: null }))).toThrow(AppFailure)
    const left = expandConcept(edit({ template: 'single_view', view: 'left' }))
    expect(left.promptEn).toContain("seen from the LEFT SIDE (the subject's own left side faces the camera")
    expect(left.promptZh).toContain('主体自身的左侧朝向镜头')
    const back = expandConcept(edit({ template: 'single_view', view: 'back' }))
    expect(back.promptEn).toContain('seen from the BACK, with the camera level at mid-height, in strict orthographic projection')
    const top = expandConcept(edit({ template: 'single_view', view: 'top' }))
    expect(top.promptEn).toContain('seen from directly ABOVE (top view), with the camera directly above the subject looking straight down along the vertical axis')
    expect(top.promptEn).not.toContain('level at mid-height')
    expect(top.promptZh).toContain('正上方（顶视图），镜头在主体正上方竖直向下看')
    expect(top.promptZh).not.toContain('中部高度')
    const bottom = expandConcept(edit({ template: 'single_view', view: 'bottom' }))
    expect(bottom.promptEn).toContain('looking straight up along the vertical axis')
    const quarter = expandConcept(edit({ template: 'single_view', view: 'right_front' }))
    expect(quarter.promptEn).toContain('FRONT-RIGHT at 45 degrees')
    expect(quarter.promptEn).toContain('level at mid-height, turned 45 degrees from the front')
    expect(quarter.promptZh).toContain('相对正面水平转过 45 度')
  })

  it('takes the style from the reference when none is named', () => {
    const result = expandConcept(edit({ template: 'restyle', style: null }))
    expect(result.promptEn).toContain('Target style: the art style shown in the style reference image.')
  })

  it('explains the order of several references', () => {
    const refs: ConceptEditRequest['refs'] = [
      { imageId: 'img_00000000000000000001', role: 'subject' },
      { imageId: 'img_00000000000000000002', role: 'style' },
      { imageId: 'img_00000000000000000003', role: 'view' }
    ]
    const several = expandConcept(edit({ template: 'restyle', refs }))
    expect(several.promptEn).toContain('Reference images in order: 1) the subject, 2) a style reference, 3) another view of the same subject.')
    expect(several.promptZh).toContain('参考图依次为：1）主体，2）风格参考，3）同一主体的另一个视角。')
    expect(expandConcept(edit({ template: 'restyle' })).promptEn).not.toContain('Reference images in order')
  })

  it('keeps a custom prompt and returns none for native multiview', () => {
    const custom = expandConcept(edit({ template: 'custom', prompt: '  把背景换成 {STYLE} 沙漠.  ', negativePrompt: null, style: 'voxel', assetType: 'weapon' }))
    expect(custom.promptEn).toBe('  把背景换成 {STYLE} 沙漠.  ')
    expect(custom.promptZh).toBe(custom.promptEn)
    expect(custom.negativeEn).toBeNull()
    expect(expandConcept(edit({ template: 'custom', prompt: 'x', negativePrompt: 'blur' })).negativeEn).toBe('blur')

    const native = expandConcept(edit({ template: 'multiview_native' }))
    expect(native).toMatchObject({ promptEn: '', promptZh: '', negativeEn: null })
  })

  it('appends the negative prompt of the user', () => {
    expect(conceptNegative('weapon', 'extra fingers')).toMatch(/^text, watermark.*paper-thin blade edges, extra fingers$/)
    expect(expandConcept(edit({ template: 'delight', negativePrompt: 'glare' })).negativeEn).toContain('glare')
  })
})
