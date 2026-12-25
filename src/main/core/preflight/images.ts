// Image rows of the pre-flight checklist (PF-IMG-01 … -13, `img:<finding>`), merged from the renderer's measurements,
// main's check of the stored files and the prompt director's vision review.

import { text } from '@shared/common'
import type { ImageId, LocalizedText } from '@shared/common'
import {
  describeImageFinding,
  IMAGE_AUTOFIX_LABELS,
  IMAGE_FINDING_RULE,
  IMAGE_FINDING_TEXTS,
  megabytes,
  PREFLIGHT_THRESHOLDS,
  viewSlotName,
  VISION_MAX_SEVERITY
} from '@shared/data/checklists'
import type { ImageFinding, ImageFindingId, InputImage, ViewSlot } from '@shared/domain/image'
import type { AutoFix, CheckSeverity, PreflightCheck, PreflightRuleId } from '@shared/domain/preflight'
import type { ImageReview } from '@shared/domain/prompt'
import type { Model3dProviderCatalog } from '@shared/domain/provider'
import { count, customCheck, joinTexts, lighter, rule, ruleCheck, worse } from './rows'

export interface ImageTarget {
  imageId: ImageId
  /** null for a single reference image. */
  view: ViewSlot | null
  /** `aux` = texture / style reference, checked against the provider's limits only. */
  role: 'input' | 'aux'
}

export interface ImageRowsInput {
  mode: 'text' | 'image' | 'multiview' | 'none'
  targets: ImageTarget[]
  findings: readonly ImageFinding[]
  reviews: readonly ImageReview[] | null
  catalog: Model3dProviderCatalog
  rigWanted: boolean
  getImage(imageId: ImageId): InputImage | null
}

const IMAGE_RULES: readonly PreflightRuleId[] = [
  'PF-IMG-01',
  'PF-IMG-02',
  'PF-IMG-03',
  'PF-IMG-04',
  'PF-IMG-05',
  'PF-IMG-06',
  'PF-IMG-07',
  'PF-IMG-08',
  'PF-IMG-09',
  'PF-IMG-10',
  'PF-IMG-11',
  'PF-IMG-12',
  'PF-IMG-13'
]

const VISION_ONLY: readonly PreflightRuleId[] = ['PF-IMG-07', 'PF-IMG-09', 'PF-IMG-10', 'PF-IMG-11', 'PF-IMG-12']

const THIN_STRUCTURES: LocalizedText = {
  zh: '含过细结构（线、链、天线、发丝），生成时可能断裂或丢失',
  en: 'Very thin structures (wires, chains, antennas, hair strands) may break or vanish in the model',
  ja: '非常に細い構造（線、チェーン、アンテナ、髪の毛）を含みます。生成時に途切れたり消えたりすることがあります'
}

const NOT_REVIEWED: LocalizedText = { zh: '此图片未经 AI 检查，此项未评估', en: 'This image has had no AI check, so this was not evaluated', ja: 'この画像は AI のチェックを受けていないため、この項目は未評価です' }

/** PF-IMG-12 judges the A/T pose (poseRiggable) but not turned-in legs or hands against the body. */
const STANCE_NOT_EVALUATED: LocalizedText = {
  zh: '请确认膝盖和脚尖未内扣，双手与身体、裙摆之间留有间隙',
  en: 'Check that the knees and toes do not turn in and the hands keep clear of the body and skirt',
  ja: '膝やつま先が内向きでないこと、手と体・スカートの間に隙間があることを確認してください'
}

/** Main measures these on the stored file, the worker's copy is dropped. */
const MEASURED_BY_MAIN: readonly ImageFindingId[] = ['res.below_min', 'file.over_limit']
const COUNTED_BY_MAIN: readonly ImageFindingId[] = ['multiview.front_missing', 'multiview.too_few']

interface Item {
  ruleId: PreflightRuleId | null
  findingId: ImageFindingId | null
  severity: CheckSeverity
  detail: LocalizedText
  value: number | null
  imageId: ImageId | null
  view: ViewSlot | null
  autoFix: AutoFix | null
}

function formatOf(mime: InputImage['mime']): 'png' | 'jpeg' | 'webp' {
  return mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpeg' : 'webp'
}

function reencodeFix(imageId: ImageId): AutoFix {
  return { kind: 'image', fix: 'reencode', imageId, label: IMAGE_AUTOFIX_LABELS.reencode }
}

const TO_IMAGE_PREP: AutoFix = {
  kind: 'navigate',
  label: { zh: '前往图片处理', en: 'Open image preparation', ja: '画像の調整へ' },
  target: 'imageprep',
  url: null
}

function limitItems(input: ImageRowsInput): Item[] {
  const items: Item[] = []
  const spec = input.catalog.image
  const mv = input.mode === 'multiview' ? input.catalog.multiview : null
  const inputAccept = mv?.accept ?? spec.accept
  const auxAccept = input.catalog.opCaps.texture?.imageAccept ?? spec.accept
  let totalBytes = 0
  let known = 0

  for (const target of input.targets) {
    const base = { imageId: target.imageId, view: target.view }
    const image = input.getImage(target.imageId)
    if (image === null) {
      items.push({
        ...base,
        ruleId: 'PF-IMG-02',
        findingId: null,
        severity: 'block',
        detail: text('输入图片已不在资产库中，请重新添加', 'This input image is no longer in the library; add it again', '入力画像がライブラリにありません。もう一度追加してください'),
        value: null,
        autoFix: TO_IMAGE_PREP
      })
      continue
    }
    known++
    totalBytes += image.bytes
    const shortSide = Math.min(image.width, image.height)
    const longSide = Math.max(image.width, image.height)
    const side =
      image.prep !== null
        ? text('处理后的图片短边', "The prepared picture's shortest side", '処理後の画像の短辺')
        : text('图片短边', 'Shortest side', '画像の短辺')

    // Below the provider's minimum: block. Below the recommended 512 px: warn.
    if (shortSide < spec.minSide) {
      items.push({
        ...base,
        ruleId: 'PF-IMG-01',
        findingId: 'res.below_min',
        severity: 'block',
        detail: text(
          `${side.zh} ${count(shortSide)} 像素，低于该服务商的最低要求 ${count(spec.minSide)} 像素`,
          `${side.en} is ${count(shortSide)} px, below the provider's minimum of ${count(spec.minSide)} px`,
          `${side.ja}が ${count(shortSide)} px で、プロバイダーの最小要件 ${count(spec.minSide)} px を下回っています`
        ),
        value: shortSide,
        autoFix: null
      })
    } else if (target.role === 'input' && shortSide < PREFLIGHT_THRESHOLDS.recommendedMinSidePx) {
      items.push({
        ...base,
        ruleId: 'PF-IMG-01',
        findingId: 'res.below_min',
        severity: 'warn',
        detail: text(
          `${side.zh} ${count(shortSide)} 像素，细节可能不足，建议不低于 ${count(PREFLIGHT_THRESHOLDS.recommendedMinSidePx)} 像素`,
          `${side.en} is ${count(shortSide)} px, so detail may be lost; at least ${count(PREFLIGHT_THRESHOLDS.recommendedMinSidePx)} px is recommended`,
          `${side.ja}が ${count(shortSide)} px のため、ディテールが不足する可能性があります。${count(PREFLIGHT_THRESHOLDS.recommendedMinSidePx)} px 以上を推奨します`
        ),
        value: shortSide,
        autoFix: null
      })
    }

    const accept = target.role === 'aux' ? auxAccept : inputAccept
    const format = formatOf(image.mime)
    if (!accept.includes(format)) {
      items.push({
        ...base,
        ruleId: 'PF-IMG-02',
        findingId: 'file.over_limit',
        severity: 'block',
        detail: text(
          `该服务商不接受 ${format.toUpperCase()} 格式（支持：${accept.join(' / ').toUpperCase()}）`,
          `The provider does not accept ${format.toUpperCase()} (accepted: ${accept.join(' / ').toUpperCase()})`,
          `プロバイダーは ${format.toUpperCase()} 形式に対応していません（対応形式：${accept.join(' / ').toUpperCase()}）`
        ),
        value: null,
        autoFix: reencodeFix(target.imageId)
      })
    }
    // base64 adds a third, inlining providers have a separate cap
    const base64Bytes = Math.ceil(image.bytes / 3) * 4
    if (image.bytes > spec.maxBytes || (spec.maxBase64Bytes !== null && base64Bytes > spec.maxBase64Bytes)) {
      const limit = spec.maxBase64Bytes !== null ? Math.min(spec.maxBytes, Math.floor((spec.maxBase64Bytes / 4) * 3)) : spec.maxBytes
      items.push({
        ...base,
        ruleId: 'PF-IMG-02',
        findingId: 'file.over_limit',
        severity: 'block',
        detail: text(
          `文件 ${megabytes(image.bytes)} MB，超过该服务商上限 ${megabytes(limit)} MB`,
          `File is ${megabytes(image.bytes)} MB, over the provider's limit of ${megabytes(limit)} MB`,
          `ファイルが ${megabytes(image.bytes)} MB で、プロバイダーの上限 ${megabytes(limit)} MB を超えています`
        ),
        value: image.bytes,
        autoFix: reencodeFix(target.imageId)
      })
    }
    if (spec.maxSide !== null && longSide > spec.maxSide) {
      items.push({
        ...base,
        ruleId: 'PF-IMG-02',
        findingId: 'file.over_limit',
        severity: 'block',
        detail: text(
          `图片长边 ${count(longSide)} 像素，超过该服务商上限 ${count(spec.maxSide)} 像素`,
          `Longest side is ${count(longSide)} px, over the provider's limit of ${count(spec.maxSide)} px`,
          `画像の長辺が ${count(longSide)} px で、プロバイダーの上限 ${count(spec.maxSide)} px を超えています`
        ),
        value: longSide,
        autoFix: reencodeFix(target.imageId)
      })
    }
  }

  if (mv !== null && known > 0) {
    const totalBase64 = Math.ceil(totalBytes / 3) * 4
    const over =
      (mv.maxTotalBytes !== null && totalBytes > mv.maxTotalBytes) ||
      (mv.maxTotalBase64Bytes !== null && totalBase64 > mv.maxTotalBase64Bytes)
    if (over) {
      const limit = Math.min(
        mv.maxTotalBytes ?? Infinity,
        mv.maxTotalBase64Bytes !== null ? Math.floor((mv.maxTotalBase64Bytes / 4) * 3) : Infinity
      )
      items.push({
        ruleId: 'PF-IMG-02',
        findingId: 'file.over_limit',
        severity: 'block',
        detail: text(
          `全部视图合计 ${megabytes(totalBytes)} MB，超过该服务商上限 ${megabytes(limit)} MB，请移除较大的图片后重新添加`,
          `All views together are ${megabytes(totalBytes)} MB, over the provider's limit of ${megabytes(limit)} MB; remove the largest ones and add them again`,
          `全ビューの合計が ${megabytes(totalBytes)} MB で、プロバイダーの上限 ${megabytes(limit)} MB を超えています。大きい画像を削除してから、もう一度追加してください`
        ),
        value: totalBytes,
        imageId: null,
        view: null,
        autoFix: null
      })
    }
  }
  return items
}

function multiviewItems(input: ImageRowsInput): Item[] {
  const mv = input.catalog.multiview
  if (input.mode !== 'multiview' || mv === null) return []
  const items: Item[] = []
  const inputs = input.targets.filter((t) => t.role === 'input')
  const slots = inputs.map((t) => t.view).filter((v): v is ViewSlot => v !== null)
  const push = (findingId: ImageFindingId, severity: CheckSeverity, detail: LocalizedText, value: number | null): void => {
    items.push({ ruleId: 'PF-IMG-13', findingId, severity, detail, value, imageId: null, view: null, autoFix: null })
  }

  const missing = mv.required.filter((slot) => !slots.includes(slot))
  if (missing.length > 0) {
    push(
      missing.includes('front') ? 'multiview.front_missing' : 'multiview.too_few',
      'block',
      text(
        `缺少必需的视图：${missing.map((slot) => viewSlotName(slot).zh).join('、')}`,
        `Required views are missing: ${missing.map((slot) => viewSlotName(slot).en).join(', ')}`,
        `必須のビューが不足しています：${missing.map((slot) => viewSlotName(slot).ja).join('、')}`
      ),
      null
    )
  }
  if (inputs.length < mv.min) {
    push(
      'multiview.too_few',
      'block',
      text(`至少需要 ${mv.min} 个视图，当前仅有 ${inputs.length} 个`, `At least ${mv.min} views are needed, only ${inputs.length} given`, `ビューは最低 ${mv.min} 枚必要ですが、${inputs.length} 枚しかありません`),
      inputs.length
    )
  } else if (inputs.length > mv.max) {
    push(
      'multiview.too_few',
      'block',
      text(`最多支持 ${mv.max} 个视图，当前有 ${inputs.length} 个`, `At most ${mv.max} views are supported, ${inputs.length} given`, `ビューは最大 ${mv.max} 枚までですが、${inputs.length} 枚あります`),
      inputs.length
    )
  }
  const ids = inputs.map((t) => t.imageId)
  if (new Set(ids).size < ids.length) {
    push('multiview.duplicate', 'warn', IMAGE_FINDING_TEXTS['multiview.duplicate'].found, null)
  }
  return items
}

function workerItems(input: ImageRowsInput): Item[] {
  const byId = new Map(input.targets.map((t) => [t.imageId, t]))
  const single = input.targets.length === 1 ? input.targets[0] : undefined
  const items: Item[] = []
  for (const finding of input.findings) {
    if (finding.where !== 'local') continue
    const target = finding.imageId !== null ? byId.get(finding.imageId) : single
    if (finding.imageId !== null && target === undefined) continue
    const imageId = finding.imageId ?? target?.imageId ?? null
    const view = finding.view ?? target?.view ?? null
    // side views of a standing figure are narrow
    if (finding.id === 'subject.extreme_aspect' && (view === 'left' || view === 'right')) continue
    items.push({
      ruleId: IMAGE_FINDING_RULE[finding.id],
      findingId: finding.id,
      severity: finding.severity,
      detail: describeImageFinding({ ...finding, view: finding.view ?? target?.view ?? null }),
      value: finding.value,
      imageId,
      view,
      autoFix:
        finding.autofix !== null ? { kind: 'image', fix: finding.autofix, imageId, label: IMAGE_AUTOFIX_LABELS[finding.autofix] } : null
    })
  }
  return items
}

const CARDINAL_VIEWS: readonly ViewSlot[] = ['front', 'back', 'left', 'right']

function isCardinal(view: string): view is ViewSlot {
  return (CARDINAL_VIEWS as readonly string[]).includes(view)
}

function visionItems(input: ImageRowsInput, reviewOf: (imageId: ImageId) => ImageReview | undefined): Item[] {
  const items: Item[] = []
  const add = (target: ImageTarget, ruleId: PreflightRuleId, findingId: ImageFindingId | null, detail: LocalizedText): void => {
    items.push({
      ruleId,
      findingId,
      severity: lighter(rule(ruleId).severity, VISION_MAX_SEVERITY),
      detail,
      value: null,
      imageId: target.imageId,
      view: target.view,
      autoFix: TO_IMAGE_PREP
    })
  }
  for (const target of input.targets) {
    if (target.role !== 'input') continue
    const review = reviewOf(target.imageId)
    if (review === undefined) continue
    if (!review.lowPerspectiveDistortion) add(target, 'PF-IMG-07', 'geometry.perspective', IMAGE_FINDING_TEXTS['geometry.perspective'].found)
    if (review.hasTransparentOrReflectiveParts) {
      add(target, 'PF-IMG-09', 'material.transparent_or_reflective', IMAGE_FINDING_TEXTS['material.transparent_or_reflective'].found)
    }
    if (review.hasThinStructures) add(target, 'PF-IMG-10', null, THIN_STRUCTURES)
    if (review.hasTextOrWatermark) add(target, 'PF-IMG-11', 'content.text_or_watermark', IMAGE_FINDING_TEXTS['content.text_or_watermark'].found)
    if (input.rigWanted && !review.poseRiggable) add(target, 'PF-IMG-12', 'pose.not_a_or_t', IMAGE_FINDING_TEXTS['pose.not_a_or_t'].found)
    // only a cardinal view in the wrong slot counts as swapped
    const detected = review.detectedView
    if (input.mode === 'multiview' && target.view !== null && isCardinal(target.view) && isCardinal(detected) && detected !== target.view) {
      add(
        target,
        'PF-IMG-13',
        'multiview.swapped',
        text(
          `${viewSlotName(target.view).zh}槽位中的图片看起来是${viewSlotName(detected).zh}`,
          `The image in the ${viewSlotName(target.view).en} slot looks like ${viewSlotName(detected).en}`,
          `${viewSlotName(target.view).ja}のスロットに入れた画像は、${viewSlotName(detected).ja}に見えます`
        )
      )
    }
  }
  return items
}

function failingRows(ruleId: PreflightRuleId, items: readonly Item[]): PreflightCheck[] {
  const groups = new Map<string, Item[]>()
  for (const item of items) {
    const key = item.imageId ?? ''
    const list = groups.get(key)
    if (list === undefined) groups.set(key, [item])
    else list.push(item)
  }
  const rows: PreflightCheck[] = []
  for (const group of groups.values()) {
    const first = group[0]
    if (first === undefined) continue
    const lead = group.reduce((a, b) => (worse(a.severity, b.severity) === a.severity ? a : b), first)
    rows.push(
      ruleCheck(ruleId, 'fail', {
        severity: lead.severity,
        detail: joinTexts(group.map((i) => i.detail)),
        value: lead.value,
        imageId: first.imageId,
        view: first.view,
        autoFix: lead.autoFix ?? group.find((i) => i.autoFix !== null)?.autoFix ?? null
      })
    )
  }
  return rows
}

export function imageRows(input: ImageRowsInput): PreflightCheck[] {
  const inputs = input.targets.filter((t) => t.role === 'input')
  if (input.targets.length === 0) return IMAGE_RULES.map((id) => ruleCheck(id, 'skipped'))

  const reviews = new Map((input.reviews ?? []).map((r) => [r.imageId, r]))
  const own = [...limitItems(input), ...multiviewItems(input)]
  const repeated = (item: Item): boolean => {
    if (item.findingId === null) return false
    if (MEASURED_BY_MAIN.includes(item.findingId)) {
      return item.imageId !== null ? input.getImage(item.imageId) !== null : input.mode === 'multiview' && input.catalog.multiview !== null
    }
    if (COUNTED_BY_MAIN.includes(item.findingId)) return input.mode === 'multiview' && input.catalog.multiview !== null
    return item.findingId === 'multiview.duplicate' && own.some((o) => o.findingId === 'multiview.duplicate')
  }
  const items = [...own, ...workerItems(input).filter((item) => !repeated(item)), ...visionItems(input, (id) => reviews.get(id))]
  const allReviewed = inputs.length > 0 && inputs.every((t) => reviews.has(t.imageId))
  const soleImage = inputs.length === 1 ? inputs[0] : undefined
  const passExtra = soleImage !== undefined ? { imageId: soleImage.imageId, view: soleImage.view } : {}

  const rows: PreflightCheck[] = []
  for (const id of IMAGE_RULES) {
    const own = items.filter((i) => i.ruleId === id)
    const limitsOnly = inputs.length === 0 && id !== 'PF-IMG-01' && id !== 'PF-IMG-02'
    const notApplicable =
      limitsOnly || (id === 'PF-IMG-12' && !input.rigWanted) || (id === 'PF-IMG-13' && input.mode !== 'multiview')
    if (notApplicable) {
      rows.push(ruleCheck(id, 'skipped'))
    } else if (own.length > 0) {
      rows.push(...failingRows(id, own))
    } else if (VISION_ONLY.includes(id) && !allReviewed) {
      rows.push(ruleCheck(id, 'skipped', { ...passExtra, detail: NOT_REVIEWED }))
    } else {
      rows.push(ruleCheck(id, 'pass', id === 'PF-IMG-12' ? { ...passExtra, detail: STANCE_NOT_EVALUATED } : passExtra))
    }
  }

  for (const item of items) {
    if (item.ruleId !== null || item.findingId === null) continue
    rows.push(
      customCheck(`img:${item.findingId}`, 'image', item.severity, 'fail', IMAGE_FINDING_TEXTS[item.findingId].rule, {
        detail: item.detail,
        value: item.value,
        imageId: item.imageId,
        view: item.view,
        autoFix: item.autoFix
      })
    )
  }
  return rows
}
