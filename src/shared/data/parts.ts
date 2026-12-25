// 拆件建模: part templates, sheet prompts, the occlusion verdict and the thresholds of the automatic checks.

import { sameText, text } from '../common'
import type { AssetId, LocalizedText, PlanId, VersionId } from '../common'
import { newPartEntry, newPartsPlan } from '../domain/parts'
import type { CheckLevel, CheckResult, OcclusionReason, OcclusionVerdict, PartEntry, PartSheetCheckOptions, PartSpec, PartsPlan, PartsRoute, SheetKind } from '../domain/parts'
import type { AssemblyNominal, AssemblyMethod, AssemblyOpening } from '../mesh/assembly'
import type { HoleLoop, PartHoles, PartNodeReport } from '../mesh/partsReport'
import type { AssetTypeId, StyleId } from '../domain/preset'
import { LOCAL_RULES } from './presets'

// thresholds

export const PARTS_THRESHOLDS = {
  /** C2: coefficient of variation of the four view heights */
  heightCv: 0.03,
  /** C4, head: share of thin dark strokes at 450 px figure height. Clean sheet 0.99 % front, painted 1.97 %. */
  faceStrokesFront: { warn: 0.011, fail: 0.015 },
  faceStrokesSide: { warn: 0.005, fail: 0.008 },
  /** C4, other parts: allowed skin share, and the widest side view of a body relative to its front. */
  noSkinWarn: 0.02,
  noSkinFail: 0.05,
  profileWidthMax: 0.8,
  /** C5: stray blobs as a share of the subject area */
  strayArea: 0.005,
  /** C5: 1 − overlap of the two side views. Smeared sheets overlap 0.61–0.74, clean ones 0.79 and up. */
  notchWarn: 0.2,
  notchDepth: 0.25,
  /** C5: background tint (0–255 away from white) that counts as haze, and its allowed share */
  hazeTintMin: 10,
  hazeTintMax: 70,
  hazeShare: 0.03,
  /** G3: allowed deviation from the requested face count */
  facesTolerance: 0.5,
  /** G6, head: share of non-skin texels in the back eye band, near 0 for a clean back */
  backPaintWarn: 0.02,
  backPaintFail: 0.05,
  /** G6, back eye band: ignored below this share of the G5 warn threshold, then compared with the front band. */
  backReliefFloor: 0.3,
  backReliefRatioWarn: 0.25,
  backReliefRatioFail: 0.5,
  /** G7, head: `PartNodeReport.waviness`. Smooth 0.0033–0.0057, rippled 0.0139, second face 0.027 and up. */
  wavinessWarn: 0.008,
  wavinessFail: 0.012,
  /** G4: bounding-box aspect against the sheet */
  proportionDeviation: 0.15,
  /**
   * G5: length of edges sharper than 25° in the eye band over sqrt(band area). It grows on coarser meshes,
   * `reliefThresholds()` scales the limits by the triangle count.
   */
  reliefWarn: 0.5,
  reliefFail: 2,
  reliefReferenceTriangles: 1_000_000,
  reliefDensityExponent: 0.8
} as const

// part templates

/** Face budget shares: core parts sum to 0.95, each accessory adds 0.05, normalised at use. */
const HEAD: PartSpec = {
  id: 'head',
  role: 'head',
  label: text('头（光头、完整五官）', 'Head (bald, full face)', '頭（スキンヘッド、顔のパーツ一式）'),
  draw: text(
    '只画这个角色的光头和脖子：完整的脸（双眼、鼻子、嘴、双耳）、整个没有头发的头皮，脖子在领口处平齐截断。不画头发、帽子、发饰、身体和衣服。',
    'Only the bald head and neck of the character: the complete face with both eyes, nose, mouth and both ears, the whole scalp with no hair at all, the neck ending in a flat cut at the collar line. No hair, no hat, no hair accessories, no body, no clothing.',
    'このキャラクターのスキンヘッドの頭と首だけを描きます：顔全体（両目、鼻、口、両耳）と、髪のない頭皮全体。首は襟元で平らに切ります。髪、帽子、髪飾り、体、服は描きません。'
  ),
  faceShare: 0.25,
  maxShells: 1,
  nests: []
}

const HAIR: PartSpec = {
  id: 'hair',
  role: 'hair',
  label: text('头发（含刘海、后发、发饰）', 'Hair (bangs, back hair, hair accessories)', '髪（前髪、後ろ髪、髪飾りを含む）'),
  draw: text(
    '只画这个角色的头发，作为一个中空的整体，发型和参考图完全一致（刘海、鬓发、后发、呆毛），连同长在头发上的发饰、发箍；内侧是贴合头型的空腔。不画脸、皮肤、头、身体。',
    "Only the character's hair as one hollow object, styled exactly as in the reference (bangs, side locks, back hair, ahoge) together with the hair accessories and headband attached to it; the inside is an empty cap shaped to fit the head. No face, no skin, no head, no body.",
    'このキャラクターの髪だけを、中が空洞の 1 つの物体として描きます。髪型は参考画像と同じにし（前髪、もみあげ、後ろ髪、アホ毛）、髪に付いた髪飾りとカチューシャも含めます。内側は頭の形に合った空洞です。顔、肌、頭、体は描きません。'
  ),
  faceShare: 0.25,
  maxShells: 3,
  nests: ['head']
}

const BODY: PartSpec = {
  id: 'body',
  role: 'body',
  label: text('身体（内层：躯干四肢、贴身衣物）', 'Body (inner layer: torso, limbs, close-fitting clothes)', '体（内側：胴体と手足、体に密着する衣服）'),
  draw: text(
    '只画这个角色脖子以下的身体内层：躯干、双臂连手、双腿连脚（穿袜），只穿参考图里贴身的衣物（贴身的上衣、衬衫、裤袜等）；脖子在领口处平齐截断。不画头、头发、宽松的外层服装（裙子、围裙、披风、外套）和鞋。',
    "Only the character's body from the neck down in its inner layer: torso, both arms with hands, both legs with feet in socks, wearing only the close-fitting clothes of the reference (top, shirt, tights); the neck ends in a flat cut at the collar line. No head, no hair, no loose outer garments (skirt, apron, coat), no shoes.",
    'このキャラクターの首から下の体の内側だけを描きます：胴体、手まで含む両腕、足まで含む両脚（靴下あり）。参考画像で体に密着している服（トップス、シャツ、タイツなど）だけを着せ、首は襟元で平らに切ります。頭、髪、ゆったりした外側の衣装（スカート、エプロン、マント、コート）、靴は描きません。'
  ),
  faceShare: 0.2,
  maxShells: 1,
  nests: []
}

const OUTER: PartSpec = {
  id: 'outer',
  role: 'outer',
  label: text('外层服装（裙、围裙、披风、外套）', 'Outer garments (skirt, apron, cape, coat)', '外側の衣装（スカート、エプロン、マント、コート）'),
  draw: text(
    '只画这个角色宽松的外层服装（裙子、围裙、披风、外套、围巾），保持穿在身上时的形状，内部中空、看不到身体。不画头、头发、手臂、腿和鞋。',
    "Only the character's loose outer garments (skirt, apron, cape, coat, scarf), shaped exactly as worn, hollow inside with no body visible. No head, no hair, no arms, no legs, no shoes.",
    'このキャラクターのゆったりした外側の衣装（スカート、エプロン、マント、コート、マフラー）だけを、着ているときの形で描きます。中は空洞で、体は見えません。頭、髪、腕、脚、靴は描きません。'
  ),
  faceShare: 0.2,
  maxShells: 2,
  nests: ['body']
}

const SHOES: PartSpec = {
  id: 'shoes',
  role: 'shoes',
  label: text('鞋', 'Shoes', '靴'),
  draw: text(
    '只画这双鞋（连同属于鞋的袜口），按穿着时的位置并排站在地面上，脚踝开口处中空。不画角色的其他任何部分。',
    'Only the pair of shoes (with the sock tops that belong to them), side by side in their worn position standing on the ground, hollow at the ankle opening. Nothing else of the character.',
    'この靴一足だけを（靴に付いた履き口の靴下部分も含めて）、履いているときの位置で並べて地面に置いた状態で描きます。足首の開口部は空洞です。キャラクターのほかの部分は描きません。'
  ),
  faceShare: 0.05,
  maxShells: 2,
  nests: ['body']
}

const QUAD_BODY: PartSpec = {
  id: 'body',
  role: 'body',
  label: text('身体（含头和四肢）', 'Body (with head and legs)', '体（頭と四肢を含む）'),
  draw: text('只画这只生物的身体、头和四肢，不带鬃毛、尾巴、翅膀等单独的部件。', "Only the creature's body, head and legs, without the mane, tail, wings or other separate parts.", 'この生き物の体、頭、脚だけを描きます。たてがみ、しっぽ、翼など別のパーツは含めません。'),
  faceShare: 0.6,
  maxShells: 1,
  nests: []
}

export const ACCESSORY_PRESETS: Record<string, PartSpec> = {
  tail: {
    id: 'acc_tail',
    role: 'accessory',
    label: text('尾巴', 'Tail', 'しっぽ'),
    draw: text('只画这个角色的尾巴，从与身体相接处（平齐截断）到尾尖。不画身体的其他部分。', "Only the character's tail, from a clean flat cut where it joins the body to the tip. Nothing else of the body.", 'このキャラクターのしっぽだけを、体との付け根（平らに切る）から先端まで描きます。体のほかの部分は描きません。'),
    faceShare: 0.05,
    maxShells: 1,
    nests: ['body', 'outer']
  },
  fins: {
    id: 'acc_fins',
    role: 'accessory',
    label: text('头侧的鳍 / 耳', 'Side fins / ears', '頭の横のヒレ / 耳'),
    draw: text('只画长在头两侧的这一对鳍（或耳朵），成对、按原位置，与头相接处平齐截断。不画头、头发和脸。', 'Only the pair of fins (or ears) on the sides of the head, as a pair in their original positions, with clean flat cuts where they join the head. No head, no hair, no face.', '頭の両側に付いた一対のヒレ（または耳）だけを、元の位置のまま描きます。頭との付け根は平らに切ります。頭、髪、顔は描きません。'),
    faceShare: 0.05,
    maxShells: 2,
    nests: ['head', 'hair']
  },
  wings: {
    id: 'acc_wings',
    role: 'accessory',
    label: text('翅膀', 'Wings', '翼'),
    draw: text('只画这对翅膀，成对、按原位置，与背部相接处平齐截断。不画身体。', 'Only the pair of wings in their original positions, with clean flat cuts where they join the back. No body.', 'この一対の翼だけを、元の位置のまま描きます。背中との付け根は平らに切ります。体は描きません。'),
    faceShare: 0.05,
    maxShells: 2,
    nests: ['body', 'outer']
  },
  hat: {
    id: 'acc_hat',
    role: 'accessory',
    label: text('帽子', 'Hat', '帽子'),
    draw: text('只画这顶帽子，按戴在头上时的形状，内部中空。不画头和头发。', 'Only the hat, shaped as worn, hollow inside. No head, no hair.', 'この帽子だけを、かぶっているときの形で描きます。中は空洞です。頭と髪は描きません。'),
    faceShare: 0.05,
    maxShells: 1,
    nests: ['head', 'hair']
  },
  weapon: {
    id: 'acc_weapon',
    role: 'movable',
    label: text('武器 / 手持物', 'Weapon / item', '武器 / 持ち物'),
    draw: text('只画这件手持物，完整、独立，不画手和身体。', 'Only the held item, complete and on its own. No hand, no body.', 'この持ち物だけを、欠けのない単独の物体として描きます。手と体は描きません。'),
    faceShare: 0.05,
    maxShells: 1,
    nests: []
  }
}

/** Empty = this type is not split. */
export function partsTemplate(assetType: AssetTypeId): PartSpec[] {
  switch (assetType) {
    case 'character_humanoid':
      return [HEAD, HAIR, BODY, OUTER, SHOES]
    case 'creature_quadruped':
      return [QUAD_BODY]
    default:
      return []
  }
}

// gate one: rule verdict

export interface OcclusionFlags {
  hairOverFace: boolean
  looseGarment: boolean
  accessories: string[]
}

export function ruleVerdict(assetType: AssetTypeId, flags: OcclusionFlags): OcclusionVerdict {
  const reasons: OcclusionReason[] = []
  const template = partsTemplate(assetType)
  if (template.length === 0) {
    reasons.push({
      code: 'static_asset',
      text: text('此类资产可整体生成。', 'This asset type can be generated in one piece.', 'この種類のアセットは一体で生成できます。')
    })
    return { route: 'whole', reasons }
  }
  if (flags.hairOverFace) {
    reasons.push({
      code: 'hair_over_face',
      text: text('头发遮挡了部分面部，头和头发需要分开生成。', 'Hair covers part of the face. Generate the head and hair separately.', '髪が顔の一部を隠しています。頭と髪は分けて生成してください。')
    })
  }
  if (flags.looseGarment) {
    reasons.push({
      code: 'loose_garment',
      text: text('角色穿有裙子、披风或宽松外套，行走时会露出腿部和身体。', 'The character wears a skirt, cape or loose coat. The legs and body show when walking.', 'スカート、マント、またはゆったりしたコートを着ています。歩くと脚や体が見えます。')
    })
  }
  if (flags.accessories.length > 0) {
    const names = flags.accessories.map((key) => ACCESSORY_PRESETS[key]?.label ?? sameText(key))
    reasons.push({
      code: 'separable_accessory',
      text: text(`需要单独活动或替换的部件：${names.map((name) => name.zh).join('、')}。`, `Pieces that move or swap on their own: ${names.map((name) => name.en).join(', ')}.`, `単独で動かす、または単独で差し替えるパーツ：${names.map((name) => name.ja).join('、')}。`)
    })
  }
  const route: PartsRoute = reasons.length > 0 ? 'parts' : 'whole'
  if (route === 'whole') {
    reasons.push({
      code: 'nothing_to_split',
      text: text('没有活动时才会露出的部位，可整体生成。', 'Nothing hidden shows in motion, so it can be generated in one piece.', '動いたときに見える隠れた部分がないため、一体で生成できます。')
    })
  }
  return { route, reasons }
}

// sheet prompts

/** Tripo images cap the prompt at 1,800 chars; the rest is room for a redo note. */
export const MAX_PART_PROMPT_CHARS = 1600

const SHEET_RULES_EN =
  'Orthographic turnaround sheet of ONE PART of the character in the reference. ' +
  "Exactly four views of that part in one horizontal row, evenly spaced, identical scale, never overlapping, no ground line: 1) FRONT view, 2) LEFT SIDE view (a true profile, its front pointing left), 3) BACK view, 4) RIGHT SIDE view (a true profile, its front pointing right, mirror of view 2). No three-quarter or frontal sides. " +
  'Same camera as the reference: level, no perspective, no tilt. ' +
  'The part keeps the exact position, size, pose and proportions it has on the character, the rest of the character invisible. ' +
  'Hidden surfaces completed so the part is one closed object. ' +
  'Pure white background, flat even light, no shadows. ' +
  'No text, labels, arrows, grids or extra views.'

const SHEET_RULES_ZH =
  '为参考图中角色的某一个部件绘制一张正交视图的转面设定图。' +
  '恰好四个视图在一行内横向并排，间距均匀、比例一致、互不重叠，不画地面线或基线：1）正视图，2）左视图（严格的正侧面，部件自身的左侧朝向镜头，正面朝向画面左边），3）背视图，4）右视图（严格的正侧面，第 2 个视图的镜像，正面朝向画面右边；两个侧视图必须朝向相反的方向）。侧视图不能画成四分之三侧面或正面。' +
  '镜头位于中部高度并保持水平，无透视、无倾斜，与参考图同一镜头。' +
  '部件保持它在参考图角色身上原有的位置、大小、姿势和比例，就像角色的其余部分被隐去了一样。' +
  '参考图里被遮挡的面要合理补全，使部件成为一个完整封闭的物体。' +
  '纯白背景，均匀平光，没有阴影。' +
  '不要文字、标注、箭头、网格线、多余的视图或特写。'

const KIND_RULES: Record<SheetKind, LocalizedText> = {
  geometry: text(
    '这张图只定形体，画成空白人台：所有表面用平涂的固有色，没有勾线、没有任何线条、没有明暗、高光、花纹和文字。脸上完全没有五官线条：不画眼睛、不画闭眼线、不画眉毛、不画睫毛、不画嘴线，眼睛的位置就是光滑的皮肤（像没有五官的模特头），只保留鼻子、嘴唇和两只耳朵的柔和体块；头发和布料是光滑的体块，没有发丝线和缝线。轮廓干净锐利，物体外面没有光晕、软阴影或任何残留的淡影。',
    'Shape only, like a blank mannequin: flat solid local colour everywhere; no outlines, lines, shading, highlights or patterns. A face has no features (no eyes, eye lines, brows, lashes or mouth line): smooth skin there, only soft volumes of nose, lips and ears; hair and cloth are smooth volumes without strand or seam lines. Crisp silhouette, no glow or residue outside.',
    'この画像では形だけを決めます。何も描かれていないマネキンのように、すべての面を固有色で均一に塗り、輪郭線、線、陰影、ハイライト、模様、文字は描きません。顔には目、閉じた目の線、眉、まつ毛、口の線を描かず、目の位置は滑らかな肌にして、鼻、唇、両耳のなだらかな立体だけを残します。髪と布は滑らかな塊にし、毛束の線や縫い目は描きません。輪郭はくっきりさせ、物体の外側に光のにじみや影を残しません。'
  ),
  texture: text(
    '这张图负责颜色：保留参考图里这一部件的全部颜色、花纹、眼睛画法、线条和明暗风格，平铺画出，不加投影。只有一点不同：物体最外圈不画勾线（没有外轮廓线），边缘直接以物体自身的颜色收边；物体内部的线条照常保留。轮廓干净锐利，物体外面没有光晕、软阴影或任何残留，四个视图之间只有纯白。',
    'Paint sheet: keep every colour, pattern, eye design, line and shading style of this part as in the reference, drawn flat without cast shadows. No contour line around the outer edge (the edge ends in the object\'s own colour); lines inside stay. Crisp silhouette: no glow, soft shadow or residue outside the object; nothing but white between the views.',
    'この画像では色を決めます。参考画像にあるこのパーツの色、模様、目の描き方、線、陰影のスタイルをすべて残して平面的に描き、落ち影は付けません。物体の一番外側には輪郭線を描かず、縁は物体自身の色で終わらせます。内側の線はそのまま残します。輪郭はくっきりさせ、物体の外側に光のにじみや影を残さず、4 つのビューの間は純白にします。'
  )
}

const BODY_DRESSED = text(
  '只画这个角色脖子以下的身体，穿着参考图里完整的服装：上衣、裙子或裤子、围裙、外套等都画在身上，双臂连手，双腿连脚（穿袜）；脖子在领口处平齐截断。不画头、头发和鞋。',
  "Only the character's body from the neck down, wearing the full outfit of the reference: top, skirt or trousers, apron, coat and so on all on the body, both arms with hands, both legs with feet in socks; the neck ends in a flat cut at the collar line. No head, no hair, no shoes.",
  'このキャラクターの首から下の体だけを、参考画像の衣装をすべて着た状態で描きます：トップス、スカートまたはズボン、エプロン、コートなどを体に着せ、手まで含む両腕と、足まで含む両脚（靴下あり）を描きます。首は襟元で平らに切ります。頭、髪、靴は描きません。'
)

export interface PartSheetPromptInput {
  part: PartSpec
  kind: SheetKind
  others: readonly PartSpec[]
  locale: 'zh' | 'en'
  note?: string | null
}

export function partSheetPrompt(input: PartSheetPromptInput): string {
  const { part, kind, others, locale } = input
  const zh = locale === 'zh'
  // core parts, and accessories that sit on this part
  const otherNames = others
    .filter((o) => o.id !== part.id && ((o.role !== 'accessory' && o.role !== 'movable') || o.nests.includes(part.id)))
    .map((o) => o.label[locale].split(/[（(]/)[0]?.trim() ?? o.label[locale])
  const doNotDraw = otherNames.length === 0 ? '' : zh ? `不要画角色的其他部件：${otherNames.join('、')}。` : `Do not draw the other parts of the character: ${otherNames.join(', ')}.`
  const dressed = part.role === 'body' && part.id === 'body' && !others.some((o) => o.role === 'outer')
  const pieces = [
    zh ? `部件：${part.label.zh}。` : `Part: ${part.label.en}.`,
    dressed ? BODY_DRESSED[locale] : part.draw[locale],
    doNotDraw,
    zh ? SHEET_RULES_ZH : SHEET_RULES_EN,
    KIND_RULES[kind][locale],
    input.note ? (zh ? `修改要求：${input.note.trim()}` : `Correction: ${input.note.trim()}`) : ''
  ]
  return pieces.filter((p) => p !== '').join(zh ? '' : ' ')
}

export function faceBudgets(parts: readonly PartSpec[], ceiling: number): Map<string, number> {
  const total = parts.reduce((s, p) => s + p.faceShare, 0)
  const out = new Map<string, number>()
  for (const p of parts) out.set(p.id, total > 0 ? Math.max(1000, Math.round((ceiling * p.faceShare) / total)) : ceiling)
  return out
}

// gate one: the plan draft

export const ACCESSORY_KEYS: readonly string[] = Object.keys(ACCESSORY_PRESETS)

/** Tripo list prices in credits, 2026-10 (developers.tripo3d.ai/pricing). */
export const PARTS_LIST_PRICES = { sheet: 15, model: 40, texture: 10, wholeModel: 40, wholeTexture: 10 } as const

export interface PartsCreditsEstimate {
  whole: number
  parts: number
  sheets: number
  models: number
}

export function estimatePartsCredits(parts: readonly PartEntry[]): PartsCreditsEstimate {
  const enabled = parts.filter((part) => part.enabled).length
  const sheets = enabled * 2
  return {
    whole: PARTS_LIST_PRICES.wholeModel + PARTS_LIST_PRICES.wholeTexture,
    parts: sheets * PARTS_LIST_PRICES.sheet + enabled * (PARTS_LIST_PRICES.model + PARTS_LIST_PRICES.texture),
    sheets,
    models: enabled
  }
}

export interface PartsPlanDraftInput {
  id: PlanId
  assetId: AssetId
  assetType: AssetTypeId
  style: StyleId
  source: PartsPlan['source']
  baseVersionId: VersionId | null
  flags: OcclusionFlags
  now: string
}

export function draftPartsPlan(input: PartsPlanDraftInput): PartsPlan {
  const core = partsTemplate(input.assetType).map((spec) => newPartEntry(spec, 'template'))
  const extras =
    core.length === 0
      ? []
      : input.flags.accessories.flatMap((key) => {
          const spec = ACCESSORY_PRESETS[key]
          return spec === undefined ? [] : [newPartEntry(spec, 'user')]
        })
  const proposed = [...core, ...extras]
  const verdict = ruleVerdict(input.assetType, input.flags)
  const parts = verdict.route === 'parts' ? proposed : proposed.map((entry) => ({ ...entry, enabled: false }))
  return newPartsPlan({
    id: input.id,
    assetId: input.assetId,
    assetType: input.assetType,
    style: input.style,
    source: input.source,
    baseVersionId: input.baseVersionId,
    verdict,
    parts,
    now: input.now
  })
}

function partIsSymmetric(spec: PartSpec): boolean {
  switch (spec.id) {
    case 'hair':
    case 'acc_tail':
    case 'acc_weapon':
      return false
    default:
      return spec.role !== 'movable'
  }
}

// gate three: geometry checks

export function reliefThresholds(triangles: number): { warn: number; fail: number } {
  const scale = triangles > 0 ? Math.pow(PARTS_THRESHOLDS.reliefReferenceTriangles / triangles, PARTS_THRESHOLDS.reliefDensityExponent) : 1
  return { warn: PARTS_THRESHOLDS.reliefWarn * scale, fail: PARTS_THRESHOLDS.reliefFail * scale }
}

export interface GeometryJudgeInput {
  report: PartNodeReport
  spec: PartSpec
  budget: number
  sheetAspect: number | null
}

function isCappableHole(loop: HoleLoop): boolean {
  return loop.edges <= LOCAL_RULES.capHoles.maxEdges && loop.extentShare <= LOCAL_RULES.capHoles.maxExtentShare
}

function allHolesCappable(holes: PartHoles): boolean {
  return (holes.flapTriangles > 0 || holes.count > 0) && holes.ambiguousEdges === 0 && holes.loops.length === holes.count && holes.loops.every(isCappableHole)
}

function describeSmallDefects(holes: PartHoles): LocalizedText {
  const found: LocalizedText[] = []
  if (holes.flapTriangles > 0) found.push(flapText(holes.flapTriangles))
  if (holes.count > 0) found.push(text(`${holes.count} 个小洞`, `${holes.count} small hole(s)`, `小さな穴 ${holes.count} 個`))
  return listText(found)
}

function flapText(count: number): LocalizedText {
  return text(`${count} 个飞边三角形`, `${count} flap triangle(s)`, `はみ出した三角形 ${count} 個`)
}

function listText(items: readonly LocalizedText[]): LocalizedText {
  return text(items.map((item) => item.zh).join('、'), items.map((item) => item.en).join(', '), items.map((item) => item.ja).join('、'))
}

function describeOpenings(holes: PartHoles): LocalizedText {
  const found: LocalizedText[] = []
  if (holes.flapTriangles > 0) found.push(flapText(holes.flapTriangles))
  if (holes.count > 0) found.push(text(`${holes.count} 个洞`, `${holes.count} hole(s)`, `穴 ${holes.count} 個`))
  if (holes.ambiguousEdges > 0) {
    found.push(text(`${holes.ambiguousEdges} 条无法闭合的边`, `${holes.ambiguousEdges} edge(s) that form no closed loop`, `閉じていない辺 ${holes.ambiguousEdges} 本`))
  }
  return listText(found)
}

/** G1 open edges, G2 shells: fail. G3 face count, G4 proportions: warn. G5: relief of the eye band. */
export function judgeGeometry(input: GeometryJudgeInput): CheckResult[] {
  const { report, spec, budget } = input
  const checks: CheckResult[] = []
  const small = report.boundaryEdges > 0 && allHolesCappable(report.holes)
  const defects = describeSmallDefects(report.holes)
  const openings = describeOpenings(report.holes)
  checks.push({
    id: 'G1_closed',
    level: report.boundaryEdges === 0 ? 'pass' : small ? 'warn' : 'fail',
    value: report.boundaryEdges,
    text:
      report.boundaryEdges === 0
        ? text('封闭，无开放边。', 'Closed: no open edges.', '閉じています。開いたエッジはありません。')
        : small
          ? text(`有 ${defects.zh}，可通过本地后处理修复。`, `${defects.en}, fixable with local post-processing.`, `${defects.ja}があります。ローカル後処理で修復できます。`)
          : text(`部件不封闭（${openings.zh}），请补全或重新生成。`, `The part is not closed (${openings.en}). Complete or regenerate it.`, `パーツが閉じていません（${openings.ja}）。補完するか再生成してください。`)
  })
  checks.push({
    id: 'G2_shells',
    level: report.shells <= spec.maxShells ? 'pass' : 'fail',
    value: report.shells,
    text:
      report.shells <= spec.maxShells
        ? text('没有散落的碎块。', 'No stray pieces.', '散らばった破片はありません。')
        : text(`有散落的碎块（共 ${report.shells} 个壳）。`, `Stray pieces (${report.shells} shells).`, `散らばった破片があります（シェル ${report.shells} 個）。`)
  })
  const facesLimit = Math.round(budget * (1 + PARTS_THRESHOLDS.facesTolerance))
  const facesFloor = Math.round(budget * (1 - PARTS_THRESHOLDS.facesTolerance))
  const zhN = report.triangles.toLocaleString('zh-CN'), enN = report.triangles.toLocaleString('en-US')
  const zhB = budget.toLocaleString('zh-CN'), enB = budget.toLocaleString('en-US')
  checks.push({
    id: 'G3_faces',
    level: report.triangles <= facesLimit && report.triangles >= facesFloor ? 'pass' : 'warn',
    value: report.triangles,
    text:
      report.triangles > facesLimit
        ? text(`${zhN} 面，远超要求的 ${zhB}，请在组装后通过「后处理」减面。`, `${enN} faces, far over the ${enB} asked for. Reduce them with “Post-process” after assembly.`, `${enN} ポリゴンで、要求した ${enB} を大きく超えています。組み立て後に「後処理」で削減してください。`)
        : report.triangles < facesFloor
          ? text(`${zhN} 面，不到要求的 ${zhB} 的一半，建议重新生成。`, `${enN} faces, under half of the ${enB} asked for. Consider regenerating.`, `${enN} ポリゴンで、要求した ${enB} の半分未満です。再生成をおすすめします。`)
          : text(`${zhN} 面（要求 ${zhB}）。`, `${enN} faces (${enB} asked for).`, `${enN} ポリゴン（要求は ${enB}）。`)
  })
  if (input.sheetAspect !== null && input.sheetAspect > 0) {
    // wider horizontal extent, the arms of a body may run along Z
    const [w, h] = [Math.max(report.size[0], report.size[2]), report.size[1]]
    const aspect = w > 0 ? h / w : null
    const deviation = aspect === null ? null : Math.abs(aspect - input.sheetAspect) / input.sheetAspect
    const ok = deviation !== null && deviation <= PARTS_THRESHOLDS.proportionDeviation
    checks.push({
      id: 'G4_proportion',
      level: ok ? 'pass' : 'warn',
      value: deviation,
      text: ok
        ? text(`高宽比与设定图相差 ${Math.round((deviation ?? 0) * 100)}%。`, `Height / width differs from the sheet by ${Math.round((deviation ?? 0) * 100)}%.`, `高さと幅の比は設定画との差が ${Math.round((deviation ?? 0) * 100)}% です。`)
        : text(`高宽比与设定图相差 ${deviation === null ? '?' : Math.round(deviation * 100)}%，组装时请核对尺寸。`, `Height / width differs from the sheet by ${deviation === null ? '?' : Math.round(deviation * 100)}%. Check the size at assembly.`, `高さと幅の比が設定画と ${deviation === null ? '?' : Math.round(deviation * 100)}% ずれています。組み立て時にサイズを確認してください。`)
    })
  }
  // G5–G7 judge a face
  if (spec.id !== 'head') return checks
  const band = report.relief?.band ?? null
  const limits = reliefThresholds(report.relief?.triangles ?? report.triangles)
  checks.push({
    id: 'G5_relief',
    level: band === null ? 'warn' : band <= limits.warn ? 'pass' : band <= limits.fail ? 'warn' : 'fail',
    value: band,
    text:
      band === null
        ? text('眼睛高度的正面没有面，请检查模型。', 'There are no faces on the front at eye height. Check the model.', '目の高さの正面にポリゴンがありません。モデルを確認してください。')
        : band <= limits.warn
          ? text('眼部表面光滑。', 'The eye area is smooth.', '目元は滑らかです。')
          : band <= limits.fail
            ? text('眼部有轻微刻痕，请检查。', 'Slight carving around the eyes. Check the model.', '目元にわずかな彫り込みがあります。確認してください。')
            : text('眼部的线条被生成为凹凸，请重画几何用图后重新生成。', 'The lines around the eyes became relief. Redraw the geometry sheet, then regenerate.', '目元の線が凹凸になっています。ジオメトリ用画像を描き直してから再生成してください。')
  })
  checks.push(judgeBackFace(report, limits))
  checks.push(judgeWaves(report))
  return checks
}

function judgeWaves(report: PartNodeReport): CheckResult {
  const back = report.waviness
  const level: CheckLevel = back === null ? 'warn' : back > PARTS_THRESHOLDS.wavinessFail ? 'fail' : back > PARTS_THRESHOLDS.wavinessWarn ? 'warn' : 'pass'
  return {
    id: 'G7_waves',
    level,
    value: back,
    text:
      back === null
        ? text('后脑的面过少，请转到背面检查。', 'Too few faces on the back of the head. Turn the model around to check.', '後頭部のポリゴンが少なすぎます。背面を確認してください。')
        : level === 'pass'
          ? text('后脑表面平滑。', 'The back of the head is smooth.', '後頭部の表面は滑らかです。')
          : text('后脑表面有横向波纹，请转到背面检查，并确认侧视图光影一致、画有耳朵。', 'Ripples on the back of the head. Turn the model around to check, and make sure the side views have matching lighting and show the ears.', '後頭部の表面に横方向の波があります。背面を確認し、側面ビューの光の当たり方が揃っていて耳が描かれているかも確認してください。')
  }
}

/** G6: relief and paint on the back of the head, the worse of the two decides. Warns while neither is measured. */
function judgeBackFace(report: PartNodeReport, limits: { warn: number; fail: number }): CheckResult {
  const backRelief = report.relief?.backBand ?? null
  const frontRelief = report.relief?.band ?? 0
  const backPaint = report.paint
  const floor = limits.warn * PARTS_THRESHOLDS.backReliefFloor
  const ratio = backRelief === null ? null : frontRelief > 0 ? backRelief / frontRelief : backRelief > 0 ? Infinity : 0
  const reliefLevel: CheckLevel | null =
    backRelief === null || ratio === null ? null : backRelief <= floor ? 'pass' : ratio > PARTS_THRESHOLDS.backReliefRatioFail ? 'fail' : ratio > PARTS_THRESHOLDS.backReliefRatioWarn ? 'warn' : 'pass'
  const paintLevel = backPaint === null ? null : backPaint > PARTS_THRESHOLDS.backPaintFail ? 'fail' : backPaint > PARTS_THRESHOLDS.backPaintWarn ? 'warn' : 'pass'
  const rank = { pass: 0, warn: 1, fail: 2 } as const
  const measured = [reliefLevel, paintLevel].filter((level): level is CheckLevel => level !== null)
  const level: CheckLevel = measured.length === 0 ? 'warn' : measured.reduce((worst, current) => (rank[current] > rank[worst] ? current : worst), 'pass')
  return {
    id: 'G6_backface',
    level,
    value: backPaint ?? backRelief,
    text:
      level === 'fail'
        ? text('后脑有第二张脸。请重新拆分部件图，确认侧视图左右正确后重新生成。', 'There is a second face on the back of the head. Split the sheet again, check that left and right are correct, then regenerate.', '後頭部に 2 つ目の顔があります。パーツ画像を分割し直し、側面ビューの左右が正しいことを確認してから再生成してください。')
        : measured.length === 0
          ? text('尚未检查后脑，请转到背面查看。', 'The back of the head is not checked yet. Turn the model around to look.', '後頭部は未チェックです。背面を確認してください。')
          : level === 'warn'
            ? text('后脑可能有异常，请转到背面检查。', 'The back of the head may have a problem. Turn the model around to check.', '後頭部に異常がある可能性があります。背面を確認してください。')
            : text('后脑无异常。', 'The back of the head is clean.', '後頭部に異常はありません。')
  }
}

export function partSheetCheckOptions(spec: PartSpec, kind: SheetKind): PartSheetCheckOptions {
  return {
    symmetricSides: partIsSymmetric(spec),
    profileRule: spec.id === 'head' ? 'head' : spec.id === 'body' || spec.id === 'shoes' ? 'feet' : 'none',
    blankFace: spec.id === 'head' && kind === 'geometry',
    noSkin: spec.id !== 'head' && spec.id !== 'body',
    profileWidthMax: spec.id === 'body' ? PARTS_THRESHOLDS.profileWidthMax : null,
    // contour line, see workers/image/ops/outline.ts
    stripOutline: kind === 'texture'
  }
}

// assembly (gate four)

/** ICP start positions, as shares of the character's height from the bottom, for a chibi of 2.5 heads. */
const ASSEMBLY_NOMINAL: Record<string, AssemblyNominal> = {
  head: { y: [0.5, 0.95], depth: 'centre' },
  hair: { y: [0.45, 1.0], depth: 'centre' },
  body: { y: [0.1, 0.6], depth: 'centre' },
  outer: { y: [0.15, 0.6], depth: 'centre' },
  shoes: { y: [0.0, 0.12], depth: 'centre' },
  acc_tail: { y: [0.05, 0.4], depth: 'back' },
  acc_fins: { y: [0.65, 0.85], depth: 'centre' },
  acc_wings: { y: [0.3, 0.8], depth: 'back' },
  acc_hat: { y: [0.85, 1.0], depth: 'centre' },
  acc_weapon: { y: [0.1, 0.7], depth: 'front' }
}

/** Parts this one encloses sideways. */
export function partWraps(spec: PartSpec): string[] {
  return spec.id === 'hair' ? ['head'] : []
}

/** Hair goes around the head, accessories on the region the core parts leave free, the rest is fitted by ICP. */
export function assemblyMethod(spec: PartSpec): AssemblyMethod {
  if (spec.id === 'hair') return 'wrap'
  if (spec.role === 'accessory' || spec.role === 'movable') return 'region'
  return 'fit'
}

export function partOpening(spec: PartSpec): AssemblyOpening | null {
  return spec.id === 'outer' ? 'bottom' : null
}

export function assemblyNominal(spec: PartSpec): AssemblyNominal {
  return ASSEMBLY_NOMINAL[spec.id] ?? { y: [0.3, 0.7], depth: spec.role === 'accessory' ? 'back' : 'centre' }
}
