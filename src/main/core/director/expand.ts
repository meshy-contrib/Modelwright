import { AppFailure, appError } from '@shared/common'
import type { ConceptEditRequest, ViewSlot } from '@shared/domain/image'
import type { AssetTypeId, StyleId } from '@shared/domain/preset'
import type { ConceptPose, ConceptView } from '@shared/domain/prompt'
import {
  assetPromptTemplate,
  CONCEPT_NEGATIVE_EN,
  conceptTemplate,
  POSE_PROMPT_TEXT,
  PROMPT_TEMPLATES,
  RIGGING_STANCE_TEXT,
  stylePromptTemplate,
  VIEW_PROMPT_TEXT,
  VIEW_SLOT_PROMPT_TEXT
} from '@shared/data/prompts'
import type { ExpandedConceptPrompt } from './types'

export type Slot = 'SUBJECT' | 'STYLE' | 'VIEW' | 'POSE'
const SLOTS: readonly Slot[] = ['SUBJECT', 'STYLE', 'VIEW', 'POSE']

type Lang = 'en' | 'zh'

function trimValue(value: string): string {
  return value.trim().replace(/[\s.。!！?？,，;；:：]+$/u, '')
}

/** Doubled terminators, a space before a full stop, runs of spaces. */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/ +([.,。，])/g, '$1')
    .replace(/([.。])(?:\s*[.。])+/g, '$1')
    .replace(/。 +/g, '。')
    .trim()
}

/** A slot without a value removes its whole sentence. */
export function fillSlots(template: string, values: Partial<Record<Slot, string>>): string {
  const clean: Partial<Record<Slot, string>> = {}
  for (const slot of SLOTS) {
    const value = trimValue(values[slot] ?? '')
    if (value.length > 0) clean[slot] = value
  }
  let text = template
  for (const slot of SLOTS) {
    if (clean[slot] !== undefined) continue
    text = text.replace(new RegExp(`[^.。]*\\{${slot}\\}[^.。]*[.。]?\\s*`, 'g'), ' ')
  }
  text = text.replace(/\{(SUBJECT|STYLE|VIEW|POSE)\}/g, (_match, slot: Slot) => clean[slot] ?? '')
  return tidy(text)
}

export function joinBlocks(lang: Lang, blocks: readonly string[]): string {
  const stop = lang === 'zh' ? '。' : '.'
  const parts = blocks
    .map((b) => b.trim())
    .filter((b) => b.length > 0)
    .map((b) => (/[.。!！?？]$/u.test(b) ? b : b + stop))
  return tidy(parts.join(lang === 'zh' ? '' : ' '))
}

function avoidSentence(lang: Lang, assetType: AssetTypeId | null): string {
  if (assetType === null) return ''
  const row = assetPromptTemplate(assetType)
  return lang === 'zh' ? `不要出现：${row.avoidZh.join('、')}。` : `Do not include: ${row.avoidEn.join(', ')}.`
}

function base(lang: Lang): string {
  return lang === 'zh' ? PROMPT_TEMPLATES.base3dReadyZh : PROMPT_TEMPLATES.base3dReadyEn
}

function styleClause(lang: Lang, style: StyleId | null): string {
  if (style === null) return ''
  const row = stylePromptTemplate(style)
  return lang === 'zh' ? row.imageClauseZh : row.imageClauseEn
}

export function mergeNegatives(...lists: Array<string | null | undefined>): string {
  const seen = new Set<string>()
  const out: string[] = []
  for (const list of lists) {
    for (const item of (list ?? '').split(/[,，\n]/)) {
      const text = item.trim()
      const key = text.toLowerCase()
      if (text.length === 0 || seen.has(key)) continue
      seen.add(key)
      out.push(text)
    }
  }
  return out.join(', ')
}

export function composeConceptPrompt(lang: Lang, subject: string, assetType: AssetTypeId, style: StyleId, view: ConceptView, pose: ConceptPose): string {
  const row = assetPromptTemplate(assetType)
  const t1 = conceptTemplate('text_to_concept')
  const coreTemplate = lang === 'zh' ? row.imagePromptCoreZh : row.imagePromptCoreEn
  // no description: keep the "Weapon:" label and drop the empty slot
  const core =
    trimValue(subject).length > 0 ? fillSlots(coreTemplate, { SUBJECT: subject }) : tidy(coreTemplate.replace(/\s*[:：]\s*\{SUBJECT\}/, ''))
  const body = fillSlots(lang === 'zh' ? t1.textZh : t1.textEn, {
    SUBJECT: core,
    STYLE: styleClause(lang, style),
    VIEW: VIEW_PROMPT_TEXT[view][lang],
    POSE: POSE_PROMPT_TEXT[pose][lang]
  })
  return joinBlocks(lang, [body, riggingStanceClause(lang, assetType, pose), avoidSentence(lang, assetType), t1.appendBase ? base(lang) : ''])
}

/** Leg and hand sentence for a humanoid in an A/T pose, empty for everything else. */
function riggingStanceClause(lang: Lang, assetType: AssetTypeId, pose: ConceptPose): string {
  if (assetType !== 'character_humanoid') return ''
  if (pose !== 'a-pose' && pose !== 't-pose') return ''
  return RIGGING_STANCE_TEXT[lang]
}

export function conceptNegative(assetType: AssetTypeId | null, extra: string | null): string {
  const avoid = assetType === null ? '' : assetPromptTemplate(assetType).avoidEn.join(', ')
  return mergeNegatives(PROMPT_TEMPLATES.negativeImageEn, avoid, extra)
}

/** Template list + avoid list (single-subject templates) + the user's text. null = nothing to send. */
function editNegative(request: ConceptEditRequest): string | null {
  const standard = CONCEPT_NEGATIVE_EN[request.template]
  const singleSubject = standard !== null && conceptTemplate(request.template).appendBase
  const avoid = singleSubject && request.assetType !== null ? assetPromptTemplate(request.assetType).avoidEn.join(', ') : ''
  const merged = mergeNegatives(standard, avoid, request.negativePrompt)
  return merged.length > 0 ? merged : null
}

const POSE_FROM_ASSET_TYPE = new Set<ConceptEditRequest['template']>(['turnaround_sheet'])
const VIEW_FROM_ASSET_TYPE = new Set<ConceptEditRequest['template']>(['extract_subject'])

function singleViewPhrase(lang: Lang, slot: ViewSlot, phrase: string): string {
  if (slot === 'top') return lang === 'zh' ? `${phrase}，镜头在主体正上方竖直向下看，与地面垂直` : `${phrase}, with the camera directly above the subject looking straight down along the vertical axis`
  if (slot === 'bottom') return lang === 'zh' ? `${phrase}，镜头在主体正下方竖直向上看，与地面垂直` : `${phrase}, with the camera directly below the subject looking straight up along the vertical axis`
  if (slot === 'left_front' || slot === 'right_front') return lang === 'zh' ? `${phrase}，镜头位于主体中部高度并保持水平，相对正面水平转过 45 度` : `${phrase}, with the camera level at mid-height, turned 45 degrees from the front`
  return lang === 'zh' ? `${phrase}，镜头位于主体中部高度并保持水平` : `${phrase}, with the camera level at mid-height`
}

function editValues(lang: Lang, request: ConceptEditRequest): Partial<Record<Slot, string>> {
  const row = request.assetType === null ? null : assetPromptTemplate(request.assetType)

  let style = styleClause(lang, request.style)
  if (style.length === 0 && request.template === 'restyle') {
    style = lang === 'zh' ? '风格参考图所展示的画风' : 'the art style shown in the style reference image'
  }

  let view = ''
  if (request.view !== null) {
    const phrase = VIEW_SLOT_PROMPT_TEXT[request.view][lang]
    view = request.template === 'single_view' ? singleViewPhrase(lang, request.view, phrase) : lang === 'zh' ? `从${phrase}观察` : `Shown from ${phrase}`
  } else if (row !== null && VIEW_FROM_ASSET_TYPE.has(request.template)) {
    view = VIEW_PROMPT_TEXT[row.view][lang]
  }

  let pose = ''
  if (request.pose !== null) pose = POSE_PROMPT_TEXT[request.pose][lang]
  else if (row !== null && POSE_FROM_ASSET_TYPE.has(request.template)) pose = POSE_PROMPT_TEXT[row.pose][lang]

  return { SUBJECT: request.prompt, STYLE: style, VIEW: view, POSE: pose }
}

const ROLE_TEXT: Record<ConceptEditRequest['refs'][number]['role'], { en: string; zh: string }> = {
  subject: { en: 'the subject', zh: '主体' },
  style: { en: 'a style reference', zh: '风格参考' },
  pose: { en: 'a pose reference', zh: '姿势参考' },
  view: { en: 'another view of the same subject', zh: '同一主体的另一个视角' }
}

function referenceRoles(lang: Lang, request: ConceptEditRequest): string {
  if (request.refs.length < 2) return ''
  const items = request.refs.map((ref, index) => (lang === 'zh' ? `${index + 1}）${ROLE_TEXT[ref.role].zh}` : `${index + 1}) ${ROLE_TEXT[ref.role].en}`))
  return lang === 'zh' ? `参考图依次为：${items.join('，')}。` : `Reference images in order: ${items.join(', ')}.`
}

export function expandConcept(request: ConceptEditRequest): ExpandedConceptPrompt {
  const template = conceptTemplate(request.template)

  if (request.template === 'custom') {
    const negative = request.negativePrompt?.trim() ?? ''
    return { promptEn: request.prompt, promptZh: request.prompt, negativeEn: negative.length > 0 ? negative : null }
  }
  if (request.template === 'multiview_native') {
    // the endpoint takes the image alone
    return { promptEn: '', promptZh: '', negativeEn: null }
  }
  if (request.template === 'repose' && request.pose === null) {
    throw new AppFailure(
      appError('validation', 'The repose template needs a target pose (A-pose or T-pose)', { messageZh: '调整姿势需要指定目标姿势（A-pose 或 T-pose）', messageJa: 'ポーズを調整するには、目標のポーズ（A-pose または T-pose）の指定が必要です' })
    )
  }
  if (request.template === 'single_view' && request.view === null) {
    throw new AppFailure(
      appError('validation', 'The single-view template needs the view to render', { messageZh: '补画单个视图需要指定视角', messageJa: '1 つのビューを描き足すには、ビューの指定が必要です' })
    )
  }

  const expand = (lang: Lang): string => {
    const body = fillSlots(lang === 'zh' ? template.textZh : template.textEn, editValues(lang, request))
    return joinBlocks(lang, [
      body,
      referenceRoles(lang, request),
      template.appendBase ? avoidSentence(lang, request.assetType) : '',
      template.appendBase ? base(lang) : ''
    ])
  }
  return {
    promptEn: expand('en'),
    promptZh: expand('zh'),
    negativeEn: editNegative(request)
  }
}
