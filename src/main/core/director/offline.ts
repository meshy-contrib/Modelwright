import type { AssetTypeId, StyleId } from '@shared/domain/preset'
import type { DirectorRequest, DirectorResult, DirectorWarning } from '@shared/domain/prompt'
import { assetPromptTemplate, stylePromptTemplate } from '@shared/data/prompts'
import { DETAILED_TEXTURE_PX } from '../presets/mapper'
import {
  assetTypeLabels,
  clampFaces,
  limitsFor,
  matchSizeSubtype,
  missingClauses,
  model3dNegative,
  pipelineFor,
  resolveFor,
  saysAlready,
  slugFor,
  topologyFor,
  truncatePrompt,
  wantsTurnaround
} from './compose'
import type { DirectorEnv } from './compose'
import { composeConceptPrompt, conceptNegative, fillSlots } from './expand'

const CJK = /[㐀-鿿豈-﫿]/
const KANA = /[\u3040-\u30ff]/
const NOT_LATIN = /(?!\p{Script=Latin})\p{L}/u

function briefLanguage(brief: string): 'zh' | 'en' | 'other' {
  if (KANA.test(brief)) return 'other'
  if (CJK.test(brief)) return 'zh'
  if (/[A-Za-z]/.test(brief)) return 'en'
  return 'other'
}

// asset type: from the head noun ("骑士的长剑" is a weapon, "一辆马车" a vehicle)

/**
 * Latin words match on word boundaries, Chinese and Japanese words of two or more characters anywhere, a single
 * character at the end of the phrase ("铁剑" names a sword, "剑鞘" does not). The longest match wins.
 */
const ASSET_TYPE_KEYWORDS: ReadonlyArray<{ type: AssetTypeId; zh: string[]; ja: string[]; en: string[] }> = [
  {
    type: 'character_humanoid',
    zh: ['角色', '人物', '战士', '法师', '骑士', '士兵', '少女', '少年', '男孩', '女孩', '剑士', '弓箭手', '忍者', '机器人', '村民', '英雄', '巫师', '国王', '公主', '刺客', '僵尸', '骷髅兵'],
    ja: ['キャラクター', '戦士', '魔法使い', '騎士', '兵士', '少女', '少年', '男の子', '女の子', '剣士', '弓使い', '忍者', 'ロボット', '村人', '勇者', '王様', '姫', '暗殺者', 'ゾンビ'],
    en: ['character', 'warrior', 'knight', 'mage', 'wizard', 'soldier', 'girl', 'boy', 'man', 'woman', 'robot', 'ninja', 'archer', 'humanoid', 'npc', 'hero', 'villager', 'zombie']
  },
  {
    type: 'creature_quadruped',
    zh: ['怪物', '野兽', '生物', '巨龙', '恐龙', '猫咪', '狗狗', '马匹', '狼', '马', '狗', '猫', '熊', '龙', '鹿', '虎', '狮'],
    ja: ['モンスター', '怪物', '生き物', 'ドラゴン', '恐竜', 'オオカミ', '狼', '馬', '犬', '猫', '熊', '竜', '龍', '鹿', '虎', 'ライオン'],
    en: ['creature', 'monster', 'beast', 'dragon', 'dinosaur', 'wolf', 'horse', 'dog', 'cat', 'bear', 'quadruped', 'deer', 'tiger', 'lion']
  },
  {
    type: 'weapon',
    zh: ['武器', '匕首', '长矛', '法杖', '狼牙棒', '棍棒', '弓箭', '斧头', '锤子', '盾牌', '枪械', '剑', '刀', '枪', '弓', '斧', '锤', '盾', '弩'],
    ja: ['武器', '短剣', '杖', '棍棒', 'ハンマー', '拳銃', 'ライフル', '剣', '刀', '槍', '銃', '弓', '斧', '盾'],
    en: [
      'weapon',
      'sword',
      'longsword',
      'greatsword',
      'broadsword',
      'shortsword',
      'katana',
      'blade',
      'dagger',
      'spear',
      'staff',
      'mace',
      'gun',
      'rifle',
      'pistol',
      'shotgun',
      'bow',
      'crossbow',
      'axe',
      'hammer',
      'warhammer',
      'shield'
    ]
  },
  {
    type: 'vehicle',
    zh: ['载具', '飞船', '坦克', '飞机', '摩托', '卡车', '汽车', '马车', '车辆', '船只', '车', '船'],
    ja: ['乗り物', '宇宙船', '戦車', '飛行機', 'バイク', 'トラック', '自動車', '馬車', '車', '船'],
    en: ['vehicle', 'car', 'truck', 'tank', 'spaceship', 'ship', 'boat', 'plane', 'motorcycle', 'bike', 'cart', 'wagon', 'carriage']
  },
  {
    type: 'building',
    zh: ['建筑', '城堡', '房子', '房屋', '小屋', '商店', '寺庙', '塔楼', '风车', '水车', '塔', '庙'],
    ja: ['建物', '城', '家', '小屋', '店', '寺', '神社', '塔', '風車'],
    en: ['building', 'house', 'castle', 'tower', 'temple', 'hut', 'shop', 'cabin', 'barn', 'windmill']
  },
  {
    type: 'furniture',
    zh: ['家具', '椅子', '桌子', '沙发', '柜子', '书架', '床铺', '马桶', '床', '椅', '桌'],
    ja: ['家具', '椅子', 'テーブル', 'ソファ', '本棚', 'ベッド', 'ベンチ', '机', '棚'],
    en: ['furniture', 'chair', 'table', 'desk', 'sofa', 'couch', 'cabinet', 'shelf', 'bed', 'bench', 'toilet']
  },
  {
    type: 'clothing_accessory',
    zh: ['服装', '衣服', '头盔', '盔甲', '披风', '帽子', '鞋子', '靴子', '鞋', '靴'],
    ja: ['衣装', '服', 'ヘルメット', '兜', '鎧', 'マント', '帽子', '靴', 'ブーツ', 'リュック'],
    en: ['clothing', 'helmet', 'armor', 'armour', 'cloak', 'hat', 'boots', 'jacket', 'backpack']
  },
  {
    type: 'food',
    zh: ['食物', '面包', '蛋糕', '水果', '苹果', '汉堡', '披萨'],
    ja: ['食べ物', 'パン', 'ケーキ', '果物', 'りんご', 'ハンバーガー', 'ピザ'],
    en: ['food', 'bread', 'cake', 'fruit', 'apple', 'burger', 'pizza']
  },
  {
    type: 'foliage',
    zh: ['植物', '灌木', '蘑菇', '岩石', '石头', '树木', '花朵', '花卉', '树', '花'],
    ja: ['植物', '樹木', 'キノコ', '岩', '石', '木', '花'],
    en: ['plant', 'tree', 'bush', 'flower', 'mushroom', 'rock', 'boulder']
  },
  {
    type: 'env_modular',
    zh: ['模块', '围墙', '栏杆', '地板', '柱子', '桥梁', '墙壁', '桥', '墙'],
    ja: ['モジュール', '柵', '床', '柱', '階段', '橋', '壁'],
    en: ['modular', 'wall', 'fence', 'floor', 'pillar', 'bridge', 'stairs']
  },
  { type: 'prop_large', zh: ['雕像', '喷泉', '纪念碑'], ja: ['像', '噴水', '記念碑'], en: ['statue', 'fountain', 'monument'] },
  {
    type: 'prop_small',
    zh: ['钥匙', '药水', '瓶子', '花瓶', '硬币', '宝石', '戒指', '餐刀', '餐具', '叉子', '勺子', '水龙头'],
    ja: ['鍵', 'ポーション', '瓶', '花瓶', 'コイン', '宝石', '指輪', 'フォーク', 'スプーン', '蛇口'],
    en: ['key', 'potion', 'bottle', 'vase', 'coin', 'gem', 'ring', 'fork', 'spoon', 'faucet']
  }
]

const STYLE_KEYWORDS: ReadonlyArray<{ style: StyleId; zh: string[]; ja: string[]; en: string[] }> = [
  { style: 'lowpoly_flat', zh: ['低多边形', '低模', '低面'], ja: ['ローポリ'], en: ['low poly', 'low-poly', 'lowpoly'] },
  { style: 'voxel', zh: ['体素', '方块风'], ja: ['ボクセル'], en: ['voxel', 'blocky'] },
  { style: 'anime_toon', zh: ['动漫', '二次元', '赛璐璐', '日系'], ja: ['アニメ', 'セル画', 'トゥーン'], en: ['anime', 'cel shaded', 'cel-shaded', 'toon'] },
  { style: 'realistic', zh: ['写实', '真实感', '照片级'], ja: ['リアル', '写実', 'フォトリアル'], en: ['realistic', 'photoreal', 'photorealistic', 'pbr'] },
  { style: 'stylized', zh: ['风格化', '手绘', '卡通'], ja: ['スタイライズ', '手描き', 'デフォルメ', 'カートゥーン'], en: ['stylized', 'stylised', 'hand-painted', 'hand painted', 'cartoon'] }
]

function latinWord(word: string): string {
  return word.replace(/[-\s]/g, '[-\\s]?')
}

function mentions(brief: string, cjk: readonly string[], en: readonly string[]): boolean {
  const lower = brief.toLowerCase()
  if (cjk.some((word) => brief.includes(word))) return true
  return en.some((word) => new RegExp(`(^|[^a-z])${latinWord(word)}s?($|[^a-z])`).test(lower))
}

interface TypeHit {
  type: AssetTypeId
  start: number
  end: number
}

/** Owner in front of the object: "X的…", "Xの…", "X's …", "Xs' …". */
function isOwner(text: string, end: number): boolean {
  return /^(?:的|の|['’](?:s(?![a-z])|(?![a-z])))/.test(text.slice(end))
}

function typeHits(phrase: string, japanese: boolean): TypeHit[] {
  const lower = phrase.toLowerCase()
  const lastChar = lower.replace(/[\s\p{P}]+$/u, '').length
  const found: TypeHit[] = []
  for (const row of ASSET_TYPE_KEYWORDS) {
    for (const word of japanese ? row.ja : [...row.zh, ...row.ja.filter((word) => word.length > 1)]) {
      if (word.length === 1) {
        if (lastChar > 0 && lower.charAt(lastChar - 1) === word) found.push({ type: row.type, start: lastChar - 1, end: lastChar })
        continue
      }
      for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + 1)) found.push({ type: row.type, start: at, end: at + word.length })
    }
    for (const word of row.en) {
      const pattern = new RegExp(`(?<![a-z])${latinWord(word)}s?(?![a-z])`, 'g')
      for (const match of lower.matchAll(pattern)) found.push({ type: row.type, start: match.index, end: match.index + match[0].length })
    }
  }
  return found.filter(
    (hit) => !isOwner(lower, hit.end) && !found.some((other) => other !== hit && other.end - other.start > hit.end - hit.start && other.start <= hit.start && other.end >= hit.end)
  )
}

/** Chinese verbs that end the subject ("战士手持长剑"). */
const ZH_AFTER_SUBJECT = /手持|拿着|握着|举着|骑着|骑在|穿着|戴着|背着|带着|站在|坐在|趴在|躺在|正在|在/
const EN_AFTER_SUBJECT = /\s(?:with|holding|wielding|carrying|riding|wearing|on|in|of|for|from|under|beside|near|atop|inside|that|which|made)\s/

/** Chinese puts the head noun after the last 的, Japanese after the last の, English before the first preposition. */
function headPhrase(clause: string): string {
  let phrase = clause
  const de = Math.max(phrase.lastIndexOf('的'), phrase.lastIndexOf('の'))
  if (de >= 0 && de < phrase.length - 1) phrase = phrase.slice(de + 1)
  const verb = ZH_AFTER_SUBJECT.exec(phrase)
  if (verb && verb.index > 0) phrase = phrase.slice(0, verb.index)
  const preposition = EN_AFTER_SUBJECT.exec(phrase.toLowerCase())
  if (preposition && preposition.index > 0) phrase = phrase.slice(0, preposition.index)
  return phrase
}

/**
 * The first clause with a hit decides, its head phrase before the whole clause. The hit nearest the end wins
 * ("dragon statue", "机器人狗"), then the longer keyword.
 */
function guessAssetType(brief: string): AssetTypeId {
  const japanese = KANA.test(brief)
  for (const clause of brief.split(/[,，。.;；:：!！?？、\n()（）]/)) {
    if (clause.trim().length === 0) continue
    for (const phrase of [headPhrase(clause), clause]) {
      const hits = typeHits(phrase, japanese)
      if (hits.length === 0) continue
      const best = hits.reduce((a, b) => (b.end > a.end || (b.end === a.end && b.end - b.start > a.end - a.start) ? b : a))
      return best.type
    }
  }
  return 'prop_medium'
}

function guessStyle(brief: string): StyleId | null {
  return STYLE_KEYWORDS.find((row) => mentions(brief, [...row.zh, ...row.ja], row.en))?.style ?? null
}

function shortName(brief: string, maxChars: number): string {
  const first = brief.split(/[\n。.!！?？;；]/)[0] ?? ''
  return first.trim().replace(/[\s,，、:：]+$/u, '').slice(0, maxChars).trim()
}

/** Cuts only the subject to fit `max`. Clauses the subject already contains are left out. */
function model3dPrompt(template: string, subject: string, style: StyleId, max: number): string {
  const flat = subject.replace(/\s+/g, ' ').trim()
  // template: "{SUBJECT}, <type words>, {STYLE}"
  const kept = template
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && (part.includes('{') || !saysAlready(flat, part)))
  const said = [flat, ...kept.filter((part) => !part.includes('{'))].join(', ')
  const suffix = missingClauses(said, stylePromptTemplate(style).model3dSuffixEn).join(', ')
  const lean = (suffix.length > 0 ? kept : kept.filter((part) => part !== '{STYLE}')).join(', ')
  const overhead = fillSlots(lean, { SUBJECT: 'x', STYLE: suffix }).length - 1
  const room = max - overhead
  const full = fillSlots(lean, { SUBJECT: room > 0 ? truncatePrompt(flat, room) : flat, STYLE: suffix })
  return truncatePrompt(full, max)
}

export function composeOffline(request: DirectorRequest, env: DirectorEnv): DirectorResult {
  const brief = request.brief.trim()
  const language = briefLanguage(brief)
  const assetType = request.assetType ?? guessAssetType(brief)
  const style = request.style ?? guessStyle(brief) ?? env.defaultStyle()
  const resolved = resolveFor(env, assetType, request.platform, style)
  const row = assetPromptTemplate(assetType)
  const limits = limitsFor(request.provider, env)
  const labels = assetTypeLabels(env, assetType)

  const nameZh = language === 'zh' && brief.length > 0 ? shortName(brief, 16) : labels.zh
  const nameEn = language === 'en' && brief.length > 0 ? shortName(brief, 40) : labels.en
  const subtype = matchSizeSubtype(env, assetType, nameEn, brief)

  const lowPoly = style === 'lowpoly_flat' || style === 'voxel'
  const wantTurnaround = wantsTurnaround(assetType)
  // square when the row's canvas is none of the director's four ratios
  const ratio = row.aspectRatio
  const aspectRatio = ratio === '1:1' || ratio === '3:4' || ratio === '4:3' || ratio === '16:9' ? ratio : '1:1'

  const subject3d = brief.length > 0 ? brief : labels.en

  const warnings: DirectorWarning[] = []
  if (brief.length < 2 && request.imageIds.length === 0) {
    warnings.push({
      code: 'too_vague',
      message: { zh: '描述为空或过短，提示词仅包含通用模板。请补充物体的形状、材质和颜色。', en: 'The brief is empty or too short, so the prompts only contain the generic template. Describe the shape, materials and colors.', ja: '説明が空か短すぎるため、プロンプトは汎用テンプレートのみになっています。物体の形、素材、色を補足してください。' }
    })
  }
  if (NOT_LATIN.test(brief)) {
    warnings.push({
      code: 'other',
      message: {
        zh: '离线模板不翻译描述，英文提示词将保留原文。配置大模型后可自动翻译并补全细节。',
        en: 'Offline templates do not translate, so the English prompts keep the original text. Set up an LLM to translate it and fill in detail.',
        ja: 'オフラインのテンプレートは説明を翻訳しないため、英語のプロンプトに原文がそのまま残ります。LLM を設定すると、翻訳と詳細の補完が自動で行われます。'
      }
    })
  }

  return {
    requestId: request.requestId,
    source: 'offline',
    fallback: null,
    llm: null,
    asset: {
      nameZh,
      nameEn,
      slug: slugFor([nameEn], labels.en),
      assetType,
      style,
      sizeMeters: subtype?.meters ?? null,
      sizeSubtype: subtype?.subtype ?? null
    },
    image: {
      promptEn: composeConceptPrompt('en', brief, assetType, style, row.view, row.pose),
      promptZh: composeConceptPrompt('zh', brief, assetType, style, row.view, row.pose),
      negativeEn: conceptNegative(assetType, null),
      aspectRatio
    },
    model3d: {
      promptEn: model3dPrompt(row.model3dPromptEn, subject3d, style, limits.promptMax),
      negativeEn: model3dNegative(limits, null)
    },
    params: {
      pipeline: pipelineFor(request, wantTurnaround ? 'multiview_to_3d' : 'image_to_3d'),
      topology: topologyFor(request, env, resolved, resolved.topology, resolved.rig.apply),
      targetFaces: clampFaces(resolved.tris.target, resolved.tris.target, limits.faces(lowPoly)),
      lowPoly,
      texture: true,
      pbr: resolved.texture.pbr,
      textureQuality: resolved.texture.px >= DETAILED_TEXTURE_PX ? 'detailed' : 'standard',
      autoRig: resolved.rig.apply
    },
    splitSuggestions: [],
    warnings,
    imageReviews: []
  }
}
