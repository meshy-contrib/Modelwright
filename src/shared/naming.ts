// Makes the engine-facing slug (ASCII PascalCase) of an asset. In order:
//  1. A chosen name or file stem, Chinese in pinyin: 木桶 02 -> MuTong02, Boss 战锤 -> BossZhanChui
//  2. The prompt: the last six syllables at most of its first clause that names a thing, after the last 的
//     (一把蓝色护手的骑士长剑 -> QiShiChangJian), or two English words or more (a low poly robot -> LowPolyRobot)
//  3. The English label of the asset type, then `fallback`
// Camera, messenger and screenshot file names, placeholders, bare numbers and hashes are skipped.

import type { AssetNaming, GenerateInput } from './domain/job'
import { HAN, pinyinOf } from './pinyin'

export const SLUG_MAX = 48
const SLUG_FALLBACK = 'Asset'
export const SLUG_RE = /^[A-Za-z][A-Za-z0-9]{0,47}$/
const DEVICE_NAME_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

/** Windows reserves these names in every folder and with any extension (`Aux.glb`). */
export function isDeviceName(name: string): boolean {
  return DEVICE_NAME_RE.test(name)
}

/** ASCII letters and digits of `name` in PascalCase. */
export function toSlug(name: string, fallback = SLUG_FALLBACK): string {
  const ascii = name
    .normalize('NFKD')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
  const pascal = ascii
    .split(' ')
    .filter((w) => w.length > 0)
    .map(capital)
    .join('')
  const s = pascal.length > 0 ? pascal : fallback
  return (/^[A-Za-z]/.test(s) ? s : 'A' + s).slice(0, SLUG_MAX)
}

export function cleanSlugInput(value: string): string {
  const kept = value
    .replace(/[^A-Za-z0-9]/g, '')
    .replace(/^[0-9]+/, '')
    .slice(0, SLUG_MAX)
  return capital(kept)
}

/** One segment of an engine path or file name. */
export function asciiSegment(text: string, fallback: string): string {
  const cleaned = text.replace(/[^A-Za-z0-9_-]+/g, '')
  return cleaned.length > 0 ? cleaned : fallback
}

interface Made {
  slug: string
  pinyin: boolean
}

function fold(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}+/gu, '')
}

function hasHan(text: string): boolean {
  return HAN.test(text)
}

export function capital(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

interface Unit {
  text: string
  han: boolean
}

function unitsOf(text: string): Unit[] {
  const chars = Array.from(text)
  const syllables = pinyinOf(text)
  const units: Unit[] = []
  let word = ''
  const flush = (): void => {
    if (word.length > 0) units.push({ text: capital(word), han: false })
    word = ''
  }
  chars.forEach((char, index) => {
    const syllable = syllables[index] ?? null
    if (syllable !== null) {
      flush()
      units.push({ text: capital(syllable), han: true })
    } else if (/^[A-Za-z0-9]$/.test(char)) {
      word += char
    } else {
      flush()
    }
  })
  flush()
  return units
}

function joinUnits(units: readonly Unit[]): Made | null {
  let slug = ''
  let pinyin = false
  for (const unit of units) {
    const next = slug.length === 0 && !/^[A-Za-z]/.test(unit.text) ? `A${unit.text}` : unit.text
    if (slug.length + next.length > SLUG_MAX) {
      if (slug.length === 0) slug = next.slice(0, SLUG_MAX)
      break
    }
    slug += next
    pinyin = pinyin || unit.han
  }
  return slug.length > 0 ? { slug, pinyin } : null
}

// names that name nothing

const MACHINE_NAMES: readonly RegExp[] = [
  /^[\d\s_\-.:()+,]*$/,
  // UUID or hash, but "facade01" is a name
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  /^(?=(?:[a-f]*\d){3})[0-9a-f]{8,}$/,
  /^(?=[a-f]*\d)[0-9a-f]{16,}$/,
  // cameras, phones and messengers with a number of three digits or more ("Sam 2" and "P40" are names)
  /^(?:img|img_e|image|dsc|dscn|dscf|_mg|pxl|mvimg|vid|mov|gopr|dji|sam|cimg|pano|pict|photo|picture|pic|scan|capture|snap|wx_camera|mmexport|wechatimg|file)[\s_\-.()]*\d{3}[\d\s_\-.:()]*(?:wa\d+)?$/,
  /^p\d{6,}$/,
  /^(?:img|image|images|photo|photos|picture|pictures|snapshot|download|downloads|temp|tmp)[\s_\-.()\d]*$/,
  /^(?:微信图片|qq图片|tim图片|图片|照片|相片|图像|扫描|扫描件|下载|新建|新建文件夹)[\s_\-.()\d]*$/,
  /^(?:screenshot|screen ?shot|screen ?recording|screen ?capture|screencapture|snipaste|clipboard|屏幕截图|屏幕快照|屏幕录制|截图|截屏|微信截图|qq截图|企业微信截图|钉钉截图|飞书截图)(?:$|[\s_\-.(]*\d)/,
  /^(?:untitled|unnamed|noname|pasted)(?: (?:model|image|asset|picture|file))?[\s_\-.()\d]*$/,
  /^(?:未命名|未标题|无标题|未命名模型|未命名资产|粘贴的图片)[\s_\-.()\d]*$/,
  // after `fold`, which takes the voiced mark off デ
  /^(?:貼り付けた画像|無題|名称未設定(?:のモテル)?)[\s_\-.()\d]*$/
]

export function isMachineName(text: string): boolean {
  const plain = fold(text).trim().toLowerCase()
  return MACHINE_NAMES.some((pattern) => pattern.test(plain))
}

function nameSlug(name: string): Made | null {
  const text = fold(name).trim()
  if (text.length === 0 || isMachineName(text)) return null
  if (!hasHan(text)) {
    if (text.replace(/[^A-Za-z]/g, '').length < 2) return null
    return { slug: toSlug(text.replace(/^(?:a|an|the)\s+/i, '')), pinyin: false }
  }
  const made = joinUnits(unitsOf(text))
  return made !== null && (made.pinyin || made.slug.replace(/[^A-Za-z]/g, '').length >= 2) ? made : null
}

const STOP_WORDS = new Set(['a', 'an', 'the', 'of', 'with', 'and', 'or', 'in', 'on', 'for', 'to', 'by', 'at', 'from', 'model', 'asset', '3d'])

/** ASCII words about making the model ("一个木桶 low poly PBR" is a 木桶). */
const JARGON = new Set([
  'pose', 'tpose', 'apose', 'pbr', 'lod', 'lods', 'uv', 'uvs', 'hd', 'uhd', 'hdr', 'fbx', 'glb', 'gltf', 'obj', 'png', 'jpg', 'jpeg',
  'low', 'high', 'mid', 'poly', 'lowpoly', 'highpoly', 'game', 'ready', 'asset', 'assets', 'model', 'mesh', 'prop', 'unity', 'unreal', 'blender'
])

const DESCRIBING = new Set([
  'style', 'styled', 'stylized', 'stylised', 'render', 'rendering', 'rendered', 'lighting', 'background', 'quality', 'detail', 'details', 'detailed',
  'resolution', 'texture', 'textures', 'textured', 'material', 'materials', 'topology', 'view', 'views'
])

const LOOKS = new Set([
  'realistic', 'photorealistic', 'cartoon', 'cartoony', 'toon', 'anime', 'chibi', 'pixel', 'voxel', 'handpainted', 'hand', 'painted', 'cute', 'simple', 'clean',
  'full', 'body', 'front', 'side', 'back', 'white', 'isolated', 'symmetrical', 'symmetric'
])

function englishWords(text: string, alsoSkip: ReadonlySet<string> | null = null): string[] {
  return text
    .replace(/[^\x20-\x7e]/g, ' ')
    .split(/[^A-Za-z0-9]+/)
    .filter((word) => /^[A-Za-z]/.test(word) && word.length > 1 && !STOP_WORDS.has(word.toLowerCase()) && alsoSkip?.has(word.toLowerCase()) !== true)
}

/** Clause separators after `fold`. Quotation marks do not count: 一把名为“霜之哀伤”的长剑. */
const CLAUSE_END = /[\n\r,;:!?。、()[\]{}<>【】|/\\~—]+|\.{2,}|\.(?=\s|$)/u

const NUMERAL = '[几幾数數半每某这這那]|[一二两兩三四五六七八九十百]+|\\d+'
const MEASURES = '个個把只隻座辆輛张張件条條台臺匹棵块塊顶頂双雙对對套艘架扇本支枝根颗顆瓶杯间間栋棟幢朵片盏盞尊柄副枚位名款种種类類组組堆群束串些'
/** Part of a noun after other numerals (三头犬, 九头蛇), dropped after 一. */
const MEASURES_AFTER_ONE = '头頭面口门門道堵幅所卷册冊封床盒箱桶袋包碗盘盤盆壶壺罐筐篮籃捆株丛叢簇团團滴粒'
/** Opening of a prompt: "请帮我生成一个…", "做一把…", "两只…". */
const LEAD = new RegExp(
  `^(?:请|請)?(?:帮我|幫我|给我|給我|为我|為我)?我?(?:想要|需要|要)?(?:生成|制作|製作|创建|創建|创造|創造|设计|設計|建造|做|画|畫|来|來)?\\s*(?:(?:${NUMERAL})\\s*[${MEASURES}]|一\\s*[${MEASURES_AFTER_ONE}])\\s*`,
  'u'
)

const DESCRIPTORS = new Set([
  '低模', '高模', '中模', '白模', '素模', '低多边形', '高多边形', '低面数', '高面数', '高精度', '高清', '超清', '写实', '卡通', '像素', '体素', '手绘', '风格化',
  '全身', '半身', '正面', '侧面', '背面', '正视图', '三视图', '白底', '无背景', '对称', '游戏资产', '游戏道具', '游戏模型', '三维模型', '模型', '资产', '素材',
  '大型', '小型', '中型', '巨型', '微型', '迷你', '木质', '铁质', '石质', '铜质', '木制', '铁制', '石制', '金属',
  'Q版', 'q版', '二次元', '日系', '欧美', '科幻', '奇幻', '魔幻', '玄幻', '武侠', '仙侠', '赛博朋克', '蒸汽朋克', '中世纪', '复古', '可爱', '简约', '精致', '精细'
])
const DESCRIPTOR_ENDINGS =
  /(?:的|风格|画风|背景|材质|质感|贴图|纹理|渲染|光照|灯光|视角|视图|姿势|姿态|分辨率|精度|细节|(?:中国|国|古|日式|和|欧式|美式|中式|欧美|日系|东方|像素|卡通|写实|赛博|朋克|科幻|奇幻|魔幻|西幻|暗黑|哥特|复古|简约|极简|手绘|水墨|低模|二次元|可爱|童话|未来|工业|机械|末日|废土|武侠|仙侠)风|(?:深|浅|暗|亮|淡|纯)?(?:红|橙|黄|绿|青|蓝|紫|黑|白|灰|金|银|铜|棕|褐|粉|彩)色)$/u

function isDescriptor(word: string): boolean {
  return DESCRIPTORS.has(word) || DESCRIPTOR_ENDINGS.test(word)
}

function isJargon(word: string): boolean {
  return word
    .split(/[^A-Za-z0-9]+/)
    .filter((part) => part.length > 0)
    .some((part) => JARGON.has(part.toLowerCase()) || /^\d+[kd]$/i.test(part) || /^lod\d*$/i.test(part))
}

const HEAD_SYLLABLES = 6

/** `weak`: says only how the thing looks ("低多边形", "low poly"), used when no other clause names it. */
interface ClauseName {
  made: Made
  weak: boolean
}

function chineseClauseSlug(raw: string): ClauseName | null {
  const opened = raw.replace(LEAD, '')
  if (!hasHan(opened)) {
    const named = englishWords(opened, JARGON).slice(0, 3)
    if (opened !== raw && named.length > 0) return { made: { slug: toSlug(named.join(' ')), pinyin: false }, weak: false }
    if (opened !== raw) return null
  }
  const clause = hasHan(opened) ? opened : raw
  const words = clause.split(/[\s_]+/).filter((word) => word.length > 0)

  for (let start = 0; start < words.length; start++) {
    if (hasHan(words[start] ?? '')) continue
    let end = start
    while (end < words.length && !hasHan(words[end] ?? '')) end++
    const run = words.slice(start, end).join(' ')
    const meaningful = englishWords(run, JARGON)
    if (meaningful.length >= 2 && !englishWords(run).some((word) => DESCRIBING.has(word.toLowerCase()))) {
      return { made: { slug: toSlug(meaningful.slice(0, 3).join(' ')), pinyin: false }, weak: false }
    }
    start = end
  }

  const chinese = words.map((word, index) => ({ word, index })).filter((entry) => hasHan(entry.word))
  const naming = chinese.filter((entry) => !isDescriptor(entry.word))
  // Keywords ("木桶 低多边形 卡通风格") put the thing first. When spaces only surround English words
  // ("一把带 PBR 材质的长剑") it is one sentence and the noun comes last.
  const sentence = chinese.length >= 2 && chinese.every((entry, at) => at === 0 || entry.index - (chinese[at - 1]?.index ?? 0) > 1)
  const head = (sentence ? naming[naming.length - 1] : naming[0]) ?? chinese[0]
  if (head === undefined) return null
  // a single ASCII word or number beside it belongs to it ("Boss 战锤", "木桶 02")
  const beside = (from: number, step: 1 | -1): string[] => {
    const run: string[] = []
    for (let index = from; index >= 0 && index < words.length && !hasHan(words[index] ?? ''); index += step) run.push(words[index] ?? '')
    const labels = run.every((word) => /^(?:\d+|[A-Za-z]|v\d+)$/i.test(word))
    const word = (run[0] ?? '').toLowerCase()
    const one = run.length === 1 && !isJargon(word) && !DESCRIBING.has(word) && !STOP_WORDS.has(word)
    return labels || one ? (step === 1 ? run : run.reverse()) : []
  }

  // "蓝色护手的骑士长剑" is a 骑士长剑, "勇者的盾" stays whole
  const cut = head.word.lastIndexOf('的')
  const tail = cut < 0 ? '' : head.word.slice(cut + 1)
  const headed = Array.from(tail).length >= 2
  const noun = headed ? tail : head.word
  // "90 年代的跑车": what stands before belongs to the part cut off
  const before = headed ? [] : beside(head.index - 1, -1)
  const after = beside(head.index + 1, 1)
  let units = unitsOf(noun)
  let lead = before.flatMap(unitsOf)
  const syllables = units.filter((unit) => unit.han).length
  if (syllables > HEAD_SYLLABLES) {
    let kept = 0
    let from = units.length
    while (from > 0 && kept < HEAD_SYLLABLES) if (units[--from]?.han === true) kept++
    units = units.slice(from)
    lead = []
  }
  const made = joinUnits([...lead, ...units, ...after.flatMap(unitsOf)])
  return made === null ? null : { made, weak: naming.length === 0 }
}

const DESCRIBING_NOUNS = new Set([
  'style', 'render', 'rendering', 'lighting', 'background', 'quality', 'detail', 'details', 'resolution', 'texture', 'textures', 'material', 'materials', 'topology',
  'view', 'views'
])

function englishClauseSlug(clause: string): ClauseName | null {
  const words = englishWords(clause)
  if (words.length === 0) return null
  const look = (word: string): boolean => JARGON.has(word) || LOOKS.has(word) || DESCRIBING.has(word)
  // the noun stands before any "with …": "a barrel with a wood texture" is a thing
  const noun = englishWords(clause.split(/\s+(?:with|in|on|for|by|at|from)\s+/i)[0] ?? '').pop() ?? ''
  const weak = words.every((word) => look(word.toLowerCase())) || DESCRIBING_NOUNS.has(noun.toLowerCase())
  return { made: { slug: toSlug(words.slice(0, 3).join(' ')), pinyin: false }, weak }
}

/** Number of a pasted list: "1.木桶", "①木桶". */
export const LIST_MARK = /^\s*(?:[\u2460-\u249b]\s*|\d{1,3}\.(?=[^\s\d]))/u

function clauseNames(brief: string): ClauseName[] {
  const text = fold(brief.replace(LIST_MARK, '')).trim()
  if (text.length === 0 || isMachineName(text)) return []
  const chinese = hasHan(text)
  const names: ClauseName[] = []
  for (const part of text.split(CLAUSE_END)) {
    const clause = part.trim()
    if (clause.length === 0 || (chinese && !hasHan(clause))) continue
    const read = chinese ? chineseClauseSlug(clause) : englishClauseSlug(clause)
    if (read !== null) names.push(read)
  }
  return names
}

function briefSlug(brief: string): Made | null {
  const names = clauseNames(brief)
  return (names.find((name) => !name.weak) ?? names[0])?.made ?? null
}

export function namesTheItem(text: string): boolean {
  return clauseNames(text).some((name) => !name.weak)
}

export interface SlugParts {
  name: string
  /** As the user wrote it, without style lock, presets or rewrite. */
  prompt?: string | null
  typeLabelEn?: string | null
}

export interface SlugSuggestion {
  slug: string
  pinyin: boolean
}

export function describeSlug(parts: SlugParts, fallback = SLUG_FALLBACK): SlugSuggestion {
  const named = nameSlug(parts.name) ?? briefSlug(parts.prompt ?? '')
  if (named !== null) return named
  const fromType = toSlug(parts.typeLabelEn ?? '', '')
  return { slug: fromType.length > 1 ? fromType : toSlug('', fallback), pinyin: false }
}

export function suggestSlug(parts: SlugParts, fallback = SLUG_FALLBACK): string {
  return describeSlug(parts, fallback).slug
}

function plain(text: string): string {
  return fold(text).replace(/\s+/g, ' ').trim().toLowerCase()
}

/** Slug for a generate request without one. A Chinese name that opens the brief is the automatic display name, then
 *  the brief is read instead. */
export function requestSlug(naming: Pick<AssetNaming, 'name' | 'brief'>, input: GenerateInput, typeLabelEn: string | null): string {
  const brief = naming.brief ?? (input.mode === 'text' ? input.prompt : null)
  const name = naming.name.trim()
  const automatic = input.mode === 'text' && brief !== null && hasHan(name) && opensAClause(brief, name)
  return suggestSlug({ name: automatic ? '' : name, prompt: brief, typeLabelEn })
}

function opensAClause(brief: string, name: string): boolean {
  const whole = plain(brief)
  const start = plain(name)
  return start.length > 0 && (whole.startsWith(start) || whole.split(CLAUSE_END).some((clause) => clause.trim().startsWith(start)))
}

export function importSlug(name: string, fileStem: string, typeLabelEn: string | null): string {
  const given = hasHan(name) ? null : nameSlug(name)
  return given?.slug ?? nameSlug(fileStem)?.slug ?? suggestSlug({ name, typeLabelEn })
}

// uniqueness

function variant(n: number): string {
  return n < 100 ? String(n).padStart(2, '0') : String(n)
}

function slugOfAnything(wanted: string): string {
  return nameSlug(wanted)?.slug ?? joinUnits(unitsOf(fold(wanted)))?.slug ?? SLUG_FALLBACK
}

/** `wanted`, else its first free variant: Rock, Rock01 … Rock99, Rock100. `isTaken` has to ignore case, as Windows
 *  folders and Unity asset paths do. */
export function uniqueSlug(wanted: string, isTaken: (candidate: string) => boolean): string {
  const base = slugOfAnything(wanted)
  const taken = (candidate: string): boolean => isTaken(candidate) || isDeviceName(candidate)
  if (!taken(base)) return base
  for (let n = 1; ; n++) {
    const suffix = variant(n)
    const candidate = base.slice(0, SLUG_MAX - suffix.length) + suffix
    if (!taken(candidate)) return candidate
  }
}

export interface SlugWish {
  slug: string
  typed: boolean
}

/** Distinct slugs for a batch. Suggestions are numbered around the typed ones, `clash` marks equal typed slugs. */
export function assignSlugs(wishes: readonly SlugWish[]): Array<{ slug: string; clash: boolean }> {
  const typed = new Map<string, number>()
  for (const wish of wishes) if (wish.typed) typed.set(wish.slug.toLowerCase(), (typed.get(wish.slug.toLowerCase()) ?? 0) + 1)
  const taken = new Set(typed.keys())
  return wishes.map((wish) => {
    if (wish.typed) return { slug: wish.slug, clash: (typed.get(wish.slug.toLowerCase()) ?? 0) > 1 }
    const slug = uniqueSlug(wish.slug, (candidate) => taken.has(candidate.toLowerCase()))
    taken.add(slug.toLowerCase())
    return { slug, clash: false }
  })
}

/** `slug` comes from `name`, with or without a variant number, or from its ASCII letters alone, the rule of older
 *  versions (石头 / Asset, 旧木桶 Barrel / Barrel). */
export function isDerivedSlug(slug: string, name: string): boolean {
  const bases = new Set([slugOfAnything(name), briefSlug(name)?.slug ?? null, toSlug(name, SLUG_FALLBACK)])
  const digits = /\d+$/.exec(slug)?.[0].length ?? 0
  for (const base of bases) {
    if (base === null) continue
    if (slug === base) return true
    for (let k = 2; k <= digits; k++) {
      if (slug.slice(0, slug.length - k) === base.slice(0, SLUG_MAX - k)) return true
    }
  }
  return false
}

export function canNameSlug(name: string): boolean {
  return joinUnits(unitsOf(fold(name))) !== null
}
