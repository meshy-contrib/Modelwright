// Built-in presets for asset types, platforms and styles, and the LOD0 triangle matrix.
// The per-asset numbers are house defaults, derived from published per-frame budgets (Meta Quest, Epic mobile, Arm) and
// VRChat's avatar ranks.

import type { Locale, LocalizedText } from '../common'
import type {
  AssetProfile,
  AssetTypeId,
  ColliderRule,
  PivotRule,
  PlatformMap,
  PlatformProfile,
  PresetTables,
  StyleProfile,
  SymmetryHint,
  TriMatrix
} from '../domain/preset'
import { SCALE_TABLE } from './scale'

// asset types

export const ASSET_PROFILES: readonly AssetProfile[] = [
  {
    id: 'character_humanoid',
    zh: '人形角色',
    en: 'Humanoid character',
    ja: '人型キャラクター',
    sizeClass: 'L',
    input: { views: ['front', 'left', 'back', 'right'], minViews: 1, pose: 'a-pose', background: 'transparent', framing: 'full-body' },
    rig: { apply: true, kind: 'humanoid', unityAnimationType: 'Human' },
    topology: 'quad-preferred',
    parts: 'recommended',
    symmetry: 'balanced',
    pivot: 'bottom-center',
    collider: 'capsule',
    staticFlags: [],
    lod: 2,
    scale: { axis: 'height', default: 1.75, min: 0.8, max: 3.0 }
  },
  {
    id: 'creature_quadruped',
    zh: '生物 / 四足',
    en: 'Creature / quadruped',
    ja: 'クリーチャー / 四足',
    sizeClass: 'M',
    input: { views: ['left', 'front', 'back', 'right'], minViews: 1, pose: 'neutral-stand', background: 'transparent', framing: 'full-body' },
    rig: { apply: true, kind: 'generic', unityAnimationType: 'Generic' },
    topology: 'quad-preferred',
    parts: 'optional',
    symmetry: 'balanced',
    pivot: 'bottom-center',
    collider: 'capsule-z',
    staticFlags: [],
    lod: 2,
    scale: { axis: 'height', default: 1.0, min: 0.1, max: 6.0 }
  },
  {
    id: 'prop_small',
    zh: '小型道具',
    en: 'Small prop',
    ja: '小型プロップ',
    sizeClass: 'S',
    input: { views: ['front'], minViews: 1, pose: null, background: 'transparent', framing: 'three-quarter' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'no',
    symmetry: 'unknown',
    pivot: 'bottom-center',
    collider: 'box',
    staticFlags: [],
    lod: 1,
    scale: { axis: 'longest', default: 0.2, min: 0.03, max: 0.5 }
  },
  {
    id: 'prop_medium',
    zh: '中型道具',
    en: 'Medium prop',
    ja: '中型プロップ',
    sizeClass: 'M',
    input: { views: ['front'], minViews: 1, pose: null, background: 'transparent', framing: 'three-quarter' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'optional',
    symmetry: 'unknown',
    pivot: 'bottom-center',
    collider: 'box',
    staticFlags: ['ContributeGI', 'OccludeeStatic', 'ReflectionProbeStatic'],
    lod: 2,
    scale: { axis: 'longest', default: 1.0, min: 0.5, max: 2.0 }
  },
  {
    id: 'prop_large',
    zh: '大型道具',
    en: 'Large prop',
    ja: '大型プロップ',
    sizeClass: 'L',
    input: { views: ['front', 'back'], minViews: 1, pose: null, background: 'transparent', framing: 'three-quarter' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'recommended',
    symmetry: 'unknown',
    pivot: 'bottom-center',
    collider: 'mesh-simplified',
    staticFlags: ['ContributeGI', 'OccluderStatic', 'OccludeeStatic', 'ReflectionProbeStatic'],
    lod: 3,
    scale: { axis: 'longest', default: 3.0, min: 2.0, max: 12.0 }
  },
  {
    id: 'weapon',
    zh: '武器',
    en: 'Weapon',
    ja: '武器',
    sizeClass: 'M',
    input: { views: ['left'], minViews: 1, pose: null, background: 'transparent', framing: 'side-profile' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'recommended',
    symmetry: 'symmetric',
    pivot: 'grip',
    collider: 'none',
    staticFlags: [],
    lod: 2,
    scale: { axis: 'longest', default: 1.0, min: 0.15, max: 2.5 }
  },
  {
    id: 'vehicle',
    zh: '载具',
    en: 'Vehicle',
    ja: '乗り物',
    sizeClass: 'L',
    input: { views: ['front', 'left', 'back', 'right'], minViews: 2, pose: null, background: 'transparent', framing: 'three-quarter' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'required-for-wheels',
    symmetry: 'symmetric',
    pivot: 'bottom-center',
    collider: 'box',
    staticFlags: [],
    lod: 3,
    scale: { axis: 'longest', default: 4.5, min: 1.5, max: 15.0 }
  },
  {
    id: 'building',
    zh: '建筑',
    en: 'Building',
    ja: '建物',
    sizeClass: 'L',
    input: { views: ['front', 'back'], minViews: 1, pose: null, background: 'transparent', framing: 'elevated-three-quarter' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'optional',
    symmetry: 'unknown',
    pivot: 'bottom-center',
    collider: 'mesh-simplified',
    staticFlags: ['ContributeGI', 'OccluderStatic', 'OccludeeStatic', 'ReflectionProbeStatic'],
    lod: 3,
    scale: { axis: 'height', default: 6.0, min: 2.5, max: 60.0 }
  },
  {
    id: 'furniture',
    zh: '家具',
    en: 'Furniture',
    ja: '家具',
    sizeClass: 'M',
    input: { views: ['front'], minViews: 1, pose: null, background: 'transparent', framing: 'three-quarter' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'optional',
    symmetry: 'symmetric',
    pivot: 'bottom-center',
    collider: 'box',
    staticFlags: ['ContributeGI', 'OccludeeStatic', 'ReflectionProbeStatic'],
    lod: 2,
    scale: { axis: 'height', default: 0.9, min: 0.3, max: 2.5 }
  },
  {
    id: 'env_modular',
    zh: '环境 / 模块化部件',
    en: 'Modular environment piece',
    ja: '環境 / モジュラーパーツ',
    sizeClass: 'M',
    input: { views: ['front'], minViews: 1, pose: null, background: 'transparent', framing: 'orthographic-front' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'no',
    symmetry: 'unknown',
    pivot: 'grid-corner',
    collider: 'mesh-simplified',
    staticFlags: ['ContributeGI', 'OccluderStatic', 'OccludeeStatic', 'ReflectionProbeStatic'],
    lod: 2,
    scale: { axis: 'longest', default: 4.0, min: 0.5, max: 8.0, snapToGrid: 0.5 }
  },
  {
    id: 'foliage',
    zh: '植被 / 自然物',
    en: 'Foliage / nature',
    ja: '植物 / 自然物',
    sizeClass: 'M',
    input: { views: ['front'], minViews: 1, pose: null, background: 'transparent', framing: 'full-object-side' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'recommended',
    symmetry: 'asymmetric',
    pivot: 'bottom-center',
    collider: 'capsule-trunk',
    staticFlags: ['ContributeGI', 'OccludeeStatic'],
    lod: 3,
    scale: { axis: 'height', default: 6.0, min: 0.15, max: 25.0 }
  },
  {
    id: 'clothing_accessory',
    zh: '服装 / 配饰',
    en: 'Clothing / accessory',
    ja: '衣装 / アクセサリー',
    sizeClass: 'S',
    input: { views: ['front', 'back'], minViews: 1, pose: null, background: 'transparent', framing: 'front' },
    rig: { apply: false },
    topology: 'quad-preferred',
    parts: 'generate-with-body',
    symmetry: 'symmetric',
    pivot: 'keep-origin',
    collider: 'none',
    staticFlags: [],
    lod: 1,
    scale: { axis: 'longest', default: 0.4, min: 0.05, max: 1.5 }
  },
  {
    id: 'food',
    zh: '食物',
    en: 'Food',
    ja: '食べ物',
    sizeClass: 'S',
    input: { views: ['front'], minViews: 1, pose: null, background: 'transparent', framing: 'three-quarter-above' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'no',
    symmetry: 'unknown',
    pivot: 'bottom-center',
    collider: 'box',
    staticFlags: [],
    lod: 1,
    scale: { axis: 'longest', default: 0.12, min: 0.02, max: 0.6 }
  },
  {
    id: 'vfx_mesh',
    zh: '特效网格',
    en: 'Abstract / VFX mesh',
    ja: 'エフェクトメッシュ',
    sizeClass: 'S',
    input: { views: [], minViews: 0, pose: null, background: 'transparent', framing: 'any' },
    rig: { apply: false },
    topology: 'triangle',
    parts: 'no',
    symmetry: 'unknown',
    pivot: 'center',
    collider: 'none',
    staticFlags: [],
    lod: 0,
    scale: { axis: 'longest', default: 1.0, min: 0.05, max: 10.0 }
  }
]

/** `frameZh` counts in 万. */
export const PLATFORM_PROFILES: readonly PlatformProfile[] = [
  {
    id: 'mobile_low',
    zh: '移动端·低端机',
    en: 'Mobile, low-end',
    ja: 'モバイル・ローエンド',
    frame: { tris: '100k-200k', drawCalls: '<=100' },
    frameZh: { tris: '10 万–20 万', drawCalls: '≤100' },
    texPx: { S: 256, M: 512, L: 1024 },
    texelDensityPxPerM: 128,
    maps: ['baseColor'],
    pbr: false,
    normalMap: false,
    materialsMax: 1,
    bonesMax: 45,
    influencesMax: 2,
    lodScreenHeights: [0.6, 0.3, 0.08],
    maxVertsPerMesh: 65535,
    meshCompression: 'Medium'
  },
  {
    id: 'mobile_mid',
    zh: '移动端·中端机',
    en: 'Mobile, mid-range',
    ja: 'モバイル・ミドルレンジ',
    frame: { tris: '200k-500k', drawCalls: '<=200' },
    frameZh: { tris: '20 万–50 万', drawCalls: '≤200' },
    texPx: { S: 512, M: 1024, L: 1024 },
    texelDensityPxPerM: 256,
    maps: ['baseColor', 'normal', 'mask@half'],
    pbr: true,
    normalMap: true,
    materialsMax: 1,
    bonesMax: 60,
    influencesMax: 4,
    lodScreenHeights: [0.6, 0.3, 0.08],
    maxVertsPerMesh: 65535,
    meshCompression: 'Medium'
  },
  {
    id: 'mobile_high',
    zh: '移动端·高端机',
    en: 'Mobile, high-end',
    ja: 'モバイル・ハイエンド',
    frame: { tris: '500k-1M', drawCalls: '<=400' },
    frameZh: { tris: '50 万–100 万', drawCalls: '≤400' },
    texPx: { S: 512, M: 1024, L: 2048 },
    texelDensityPxPerM: 512,
    maps: ['baseColor', 'normal', 'mask'],
    pbr: true,
    normalMap: true,
    materialsMax: 2,
    bonesMax: 75,
    influencesMax: 4,
    lodScreenHeights: [0.55, 0.25, 0.06],
    maxVertsPerMesh: 65535,
    meshCompression: 'Low'
  },
  {
    id: 'pc_console',
    zh: 'PC / 主机',
    en: 'PC / console',
    ja: 'PC / コンソール',
    frame: { tris: '2M-10M', drawCalls: '1000-3000' },
    frameZh: { tris: '200 万–1000 万', drawCalls: '1000–3000' },
    texPx: { S: 1024, M: 2048, L: 4096 },
    texelDensityPxPerM: 1024,
    maps: ['baseColor', 'normal', 'mask', 'emissive?'],
    pbr: true,
    normalMap: true,
    materialsMax: 3,
    bonesMax: 150,
    influencesMax: 4,
    lodScreenHeights: [0.5, 0.2, 0.08, 0.02],
    maxVertsPerMesh: null,
    meshCompression: 'Off'
  },
  {
    id: 'vr_standalone',
    zh: 'VR 一体机 (Quest)',
    en: 'VR standalone (Quest)',
    ja: 'VR スタンドアロン（Quest）',
    frame: { tris: 'Quest 2: 750k-1M; Quest 3: 1.3M-1.8M', drawCalls: 'Quest 2: 80-200; Quest 3: 200-300 (busy scene)' },
    frameZh: { tris: 'Quest 2：75 万–100 万；Quest 3：130 万–180 万', drawCalls: 'Quest 2：80–200；Quest 3：200–300（复杂场景）' },
    texPx: { S: 512, M: 1024, L: 2048 },
    texelDensityPxPerM: 512,
    maps: ['baseColor', 'normal', 'mask@half'],
    pbr: true,
    normalMap: true,
    materialsMax: 1,
    bonesMax: 75,
    influencesMax: 4,
    lodScreenHeights: [0.5, 0.2, 0.04],
    maxVertsPerMesh: 65535,
    meshCompression: 'Low'
  },
  {
    id: 'vr_pc',
    zh: 'PC VR',
    en: 'PC VR',
    ja: 'PC VR',
    frame: { tris: '1M-2M', drawCalls: '500-1000' },
    frameZh: { tris: '100 万–200 万', drawCalls: '500–1000' },
    texPx: { S: 1024, M: 2048, L: 4096 },
    texelDensityPxPerM: 1024,
    maps: ['baseColor', 'normal', 'mask'],
    pbr: true,
    normalMap: true,
    materialsMax: 2,
    bonesMax: 150,
    influencesMax: 4,
    lodScreenHeights: [0.5, 0.2, 0.04],
    maxVertsPerMesh: null,
    meshCompression: 'Off'
  },
  {
    id: 'webgl',
    zh: 'WebGL / Unity Web',
    en: 'WebGL / Unity Web',
    ja: 'WebGL / Unity Web',
    frame: { tris: '200k-500k', drawCalls: '<=200' },
    frameZh: { tris: '20 万–50 万', drawCalls: '≤200' },
    texPx: { S: 512, M: 1024, L: 2048 },
    texelDensityPxPerM: 256,
    maps: ['baseColor', 'normal', 'mask@half'],
    pbr: true,
    normalMap: true,
    materialsMax: 1,
    bonesMax: 60,
    influencesMax: 4,
    lodScreenHeights: [0.6, 0.3, 0.08],
    maxVertsPerMesh: 65535,
    meshCompression: 'Medium'
  },
  {
    // demos, trailers and offline renders, no runtime budget
    id: 'showcase',
    zh: '展示 / 影视级',
    en: 'Showcase / cinematic',
    ja: 'ショーケース / シネマティック',
    frame: { tris: '10M-50M', drawCalls: 'n/a' },
    frameZh: { tris: '1000 万–5000 万', drawCalls: '不限' },
    texPx: { S: 2048, M: 4096, L: 4096 },
    texelDensityPxPerM: 2048,
    maps: ['baseColor', 'normal', 'mask', 'emissive?'],
    pbr: true,
    normalMap: true,
    materialsMax: 8,
    bonesMax: 300,
    influencesMax: 4,
    lodScreenHeights: [0.5, 0.2, 0.08, 0.02],
    maxVertsPerMesh: null,
    meshCompression: 'Off',
    geometry: 'detailed',
    allowQuads: false
  }
]

export function platformFrameText(row: Pick<PlatformProfile, 'frame' | 'frameZh'>, locale: Locale): { tris: string; drawCalls: string } {
  if (locale === 'zh-CN' && row.frameZh !== undefined) return { tris: row.frameZh.tris, drawCalls: row.frameZh.drawCalls }
  // the draw calls in `frameZh` can hold Chinese words
  if (locale === 'ja' && row.frameZh !== undefined) return { tris: row.frameZh.tris.replace('；', '、'), drawCalls: row.frame.drawCalls }
  return { tris: row.frame.tris, drawCalls: row.frame.drawCalls }
}

export const STYLE_PROFILES: readonly StyleProfile[] = [
  {
    id: 'realistic',
    zh: '写实 PBR',
    en: 'Realistic PBR',
    ja: 'リアル PBR',
    triMul: 1.0,
    texMul: 1.0,
    pbr: true,
    normalMap: true,
    delight: true,
    shading: 'smooth',
    promptEn: 'realistic, physically based materials, neutral studio lighting, high detail',
    promptZh: '写实风格，PBR 材质，中性棚拍光，细节丰富',
    negativeEn: 'cartoon, low poly, blurry, baked shadows'
  },
  {
    id: 'stylized',
    zh: '风格化 / 手绘',
    en: 'Stylized / hand-painted',
    ja: 'スタイライズ / 手描き',
    triMul: 0.7,
    texMul: 1.0,
    pbr: true,
    normalMap: 'pc-only',
    delight: false,
    shading: 'smooth',
    promptEn: 'stylized, hand-painted textures, chunky simplified shapes, clear silhouette, soft colour gradients',
    promptZh: '风格化，手绘贴图，形体概括，轮廓清晰，柔和渐变色',
    negativeEn: 'photorealistic, noisy surface detail, thin fragile parts'
  },
  {
    id: 'lowpoly_flat',
    zh: '低多边形 / 平涂',
    en: 'Low-poly flat-shaded',
    ja: 'ローポリ / フラットシェード',
    triMul: 0.35,
    texMul: 0.25,
    pbr: false,
    normalMap: false,
    delight: false,
    shading: 'flat',
    promptEn: 'low poly, flat shaded, faceted, solid colours, minimal detail',
    promptZh: '低多边形，平面着色，棱角分明，纯色块，极简细节',
    negativeEn: 'smooth, high detail, realistic texture, gradients'
  },
  {
    id: 'anime_toon',
    zh: '二次元 / 卡通渲染',
    en: 'Anime / toon',
    ja: 'アニメ / トゥーン',
    triMul: 0.8,
    texMul: 1.0,
    pbr: false,
    normalMap: false,
    delight: true,
    shading: 'smooth',
    promptEn: 'anime style, cel shaded, clean flat colours, sharp colour boundaries, no baked shadows',
    promptZh: '二次元风格，赛璐璐上色，干净色块，明确色彩分界，无烘焙阴影',
    negativeEn: 'realistic skin, photoreal, gritty, heavy shadows'
  },
  {
    id: 'voxel',
    zh: '体素',
    en: 'Voxel',
    ja: 'ボクセル',
    triMul: 1.0,
    texMul: 0.25,
    pbr: false,
    normalMap: false,
    delight: false,
    shading: 'flat',
    filter: 'point',
    promptEn: 'voxel art, blocky cubes, pixel colours',
    promptZh: '体素风格，方块构成，像素色彩'
  }
]

/**
 * `[min, target, max]` LOD0 triangles; `target` goes to the provider before the style multiplier. VR characters sit in
 * the VRChat rank bands (mobile 7.5k–20k, PC 32k–70k).
 */
export const TRI_MATRIX: TriMatrix = {
  character_humanoid: {
    mobile_low: [3000, 5000, 7000],
    mobile_mid: [7000, 10000, 15000],
    mobile_high: [15000, 20000, 30000],
    pc_console: [30000, 50000, 100000],
    vr_standalone: [7500, 12000, 20000],
    vr_pc: [32000, 40000, 70000],
    webgl: [5000, 8000, 15000],
    showcase: [100000, 250000, 500000]
  },
  creature_quadruped: {
    mobile_low: [2500, 4000, 6000],
    mobile_mid: [5000, 8000, 12000],
    mobile_high: [10000, 15000, 25000],
    pc_console: [25000, 40000, 80000],
    vr_standalone: [6000, 10000, 16000],
    vr_pc: [20000, 32000, 60000],
    webgl: [4000, 6000, 12000],
    showcase: [80000, 200000, 400000]
  },
  prop_small: {
    mobile_low: [100, 300, 500],
    mobile_mid: [300, 800, 1500],
    mobile_high: [500, 1500, 3000],
    pc_console: [1000, 4000, 8000],
    vr_standalone: [300, 1000, 2000],
    vr_pc: [1000, 3000, 6000],
    webgl: [200, 600, 1500],
    showcase: [4000, 20000, 40000]
  },
  prop_medium: {
    mobile_low: [300, 800, 1500],
    mobile_mid: [1000, 2000, 3000],
    mobile_high: [2000, 4000, 6000],
    pc_console: [4000, 10000, 20000],
    vr_standalone: [1000, 2500, 4000],
    vr_pc: [3000, 8000, 15000],
    webgl: [800, 1500, 3000],
    showcase: [16000, 50000, 100000]
  },
  prop_large: {
    mobile_low: [500, 1500, 3000],
    mobile_mid: [2000, 4000, 6000],
    mobile_high: [4000, 8000, 12000],
    pc_console: [10000, 25000, 50000],
    vr_standalone: [2000, 5000, 8000],
    vr_pc: [8000, 20000, 40000],
    webgl: [1500, 3000, 6000],
    showcase: [40000, 120000, 250000]
  },
  weapon: {
    mobile_low: [300, 800, 1500],
    mobile_mid: [1000, 2000, 3000],
    mobile_high: [2000, 4000, 6000],
    pc_console: [5000, 12000, 25000],
    vr_standalone: [1500, 4000, 6000],
    vr_pc: [5000, 12000, 25000],
    webgl: [800, 1500, 3000],
    showcase: [20000, 60000, 120000]
  },
  vehicle: {
    mobile_low: [1500, 3000, 5000],
    mobile_mid: [4000, 7000, 10000],
    mobile_high: [8000, 15000, 25000],
    pc_console: [30000, 60000, 150000],
    vr_standalone: [5000, 10000, 15000],
    vr_pc: [25000, 50000, 100000],
    webgl: [3000, 6000, 10000],
    showcase: [100000, 300000, 600000]
  },
  building: {
    mobile_low: [500, 1500, 3000],
    mobile_mid: [2000, 5000, 8000],
    mobile_high: [5000, 10000, 20000],
    pc_console: [10000, 40000, 80000],
    vr_standalone: [3000, 6000, 12000],
    vr_pc: [10000, 30000, 60000],
    webgl: [2000, 4000, 8000],
    showcase: [40000, 200000, 400000]
  },
  furniture: {
    mobile_low: [200, 600, 1200],
    mobile_mid: [800, 1500, 2500],
    mobile_high: [1500, 3000, 5000],
    pc_console: [3000, 8000, 15000],
    vr_standalone: [800, 2000, 3500],
    vr_pc: [2500, 6000, 12000],
    webgl: [600, 1200, 2500],
    showcase: [12000, 40000, 80000]
  },
  env_modular: {
    mobile_low: [100, 300, 800],
    mobile_mid: [300, 1000, 2000],
    mobile_high: [500, 2000, 4000],
    pc_console: [1000, 5000, 10000],
    vr_standalone: [300, 1200, 2500],
    vr_pc: [1000, 4000, 8000],
    webgl: [300, 800, 2000],
    showcase: [4000, 25000, 50000]
  },
  foliage: {
    mobile_low: [300, 600, 1500],
    mobile_mid: [800, 1500, 3000],
    mobile_high: [1500, 3000, 6000],
    pc_console: [5000, 12000, 30000],
    vr_standalone: [800, 1500, 3000],
    vr_pc: [4000, 8000, 20000],
    webgl: [600, 1200, 2500],
    showcase: [20000, 60000, 150000]
  },
  clothing_accessory: {
    mobile_low: [300, 600, 1500],
    mobile_mid: [800, 1500, 3000],
    mobile_high: [1500, 3000, 5000],
    pc_console: [3000, 8000, 15000],
    vr_standalone: [800, 1500, 3000],
    vr_pc: [3000, 6000, 12000],
    webgl: [600, 1200, 2500],
    showcase: [12000, 40000, 80000]
  },
  food: {
    mobile_low: [100, 200, 400],
    mobile_mid: [200, 500, 1000],
    mobile_high: [400, 1000, 2000],
    pc_console: [1000, 3000, 6000],
    vr_standalone: [300, 800, 1500],
    vr_pc: [1000, 2500, 5000],
    webgl: [200, 400, 1000],
    showcase: [4000, 15000, 30000]
  },
  vfx_mesh: {
    mobile_low: [50, 100, 300],
    mobile_mid: [100, 200, 500],
    mobile_high: [150, 400, 800],
    pc_console: [300, 1000, 2000],
    vr_standalone: [100, 200, 500],
    vr_pc: [300, 800, 1500],
    webgl: [100, 200, 500],
    showcase: [1000, 5000, 10000]
  }
}

// resolver rules

/** Each level halves the previous one, capped by the profile's `lod`. Skinned meshes get no local chain. */
export const LOD_RULES = {
  ratio: 0.5,
  /** LOD0 triangles below which there is no chain */
  noneBelow: 300,
  oneBelow: 1500,
  twoBelow: 10000,
  maxLevels: 3,
  /** meshoptimizer target error per level beyond LOD0 */
  maxErrors: [0.01, 0.03, 0.08]
} as const

/** Screen heights without a known platform: LOD0, LOD1, LOD2, cull. */
export const DEFAULT_LOD_SCREEN_HEIGHTS: readonly number[] = [0.6, 0.3, 0.12, 0.03]

export const LOCAL_RULES = {
  weld: true,
  removeIslandsBelowAreaPct: 0.5,
  /** Largest open loop that gets capped, in edges and as a share of the model's diagonal. */
  capHoles: { maxEdges: 32, maxExtentShare: 0.01 },
  simplifyError: 0.02,
  convexColliderMaxTris: 255,
  meshColliderMaxTris: 1000,
  hullMaxVertices: 64
} as const

export const TEXTURE_PX_LIMITS = { min: 64, max: 8192 } as const

export const NORMAL_MAP_PC_PLATFORMS = ['pc_console', 'vr_pc', 'showcase'] as const

/** LOD0 count up to which the native low-poly path is the default, for models without a face range in the catalog. */
export const LOW_POLY_FALLBACK_CEILING = 20000

/** Tripo's own client offers 分部件生成 from 10 000 faces, its API documents no limit. */
export const SEGMENTED_GENERATION_MIN_FACES = 10000

export const CATEGORY_FOLDERS: Record<AssetTypeId, string> = {
  character_humanoid: 'Characters',
  creature_quadruped: 'Creatures',
  prop_small: 'Props',
  prop_medium: 'Props',
  prop_large: 'Props',
  weapon: 'Weapons',
  vehicle: 'Vehicles',
  building: 'Architecture',
  furniture: 'Props/Furniture',
  env_modular: 'Environment/Modular',
  foliage: 'Environment/Foliage',
  clothing_accessory: 'Characters/Wearables',
  food: 'Props/Food',
  vfx_mesh: 'FX/Meshes'
}

// labels for the preset chips

export const PIVOT_RULE_LABELS: Record<PivotRule, LocalizedText> = {
  'bottom-center': { zh: '底部中心', en: 'Bottom center', ja: '下端中央' },
  center: { zh: '包围盒中心', en: 'Bounds center', ja: 'バウンディングボックスの中心' },
  grip: { zh: '握持点', en: 'Grip point', ja: '握る位置' },
  'grid-corner': { zh: '网格角点', en: 'Grid corner', ja: 'グリッドの角' },
  'keep-origin': { zh: '保持原点', en: 'Keep origin', ja: '原点を維持' }
}

export const COLLIDER_RULE_LABELS: Record<ColliderRule, LocalizedText> = {
  none: { zh: '无碰撞体', en: 'No collider', ja: 'コライダーなし' },
  box: { zh: '盒体', en: 'Box', ja: 'ボックス' },
  capsule: { zh: '胶囊体', en: 'Capsule', ja: 'カプセル' },
  'capsule-z': { zh: '胶囊体（沿 Z 轴）', en: 'Capsule (along Z)', ja: 'カプセル（Z 軸方向）' },
  'capsule-trunk': { zh: '胶囊体（仅树干）', en: 'Capsule (trunk only)', ja: 'カプセル（幹のみ）' },
  sphere: { zh: '球体', en: 'Sphere', ja: '球' },
  convex: { zh: '凸包', en: 'Convex hull', ja: '凸包' },
  'mesh-simplified': { zh: '简化网格', en: 'Simplified mesh', ja: '簡略化メッシュ' }
}

export const PLATFORM_MAP_LABELS: Record<PlatformMap, LocalizedText> = {
  baseColor: { zh: '基础色', en: 'Base color', ja: 'ベースカラー' },
  normal: { zh: '法线', en: 'Normal', ja: '法線' },
  mask: { zh: '遮罩图（金属度 / AO / 光滑度）', en: 'Mask map (metallic / AO / smoothness)', ja: 'マスクマップ（メタリック / AO / スムースネス）' },
  'mask@half': { zh: '遮罩图（半分辨率）', en: 'Mask map (half size)', ja: 'マスクマップ（半分の解像度）' },
  'emissive?': { zh: '自发光（如有）', en: 'Emissive (if present)', ja: 'エミッシブ（ある場合）' }
}

export const SYMMETRY_LABELS: Record<SymmetryHint, LocalizedText> = {
  symmetric: { zh: '左右对称', en: 'Symmetric', ja: '左右対称' },
  balanced: { zh: '大体对称', en: 'Balanced', ja: 'ほぼ対称' },
  asymmetric: { zh: '不对称', en: 'Asymmetric', ja: '非対称' },
  unknown: { zh: '不确定', en: 'Unknown', ja: '不明' }
}

export const PARTS_HINT_LABELS: Record<AssetProfile['parts'], LocalizedText> = {
  recommended: { zh: '建议分部件', en: 'Parts recommended', ja: 'パーツ分けを推奨' },
  optional: { zh: '可选分部件', en: 'Parts optional', ja: 'パーツ分けは任意' },
  no: { zh: '无需分部件', en: 'No parts', ja: 'パーツ分けは不要' },
  'required-for-wheels': { zh: '车轮需要独立部件', en: 'Wheels need separate parts', ja: '車輪は別パーツが必要' },
  'generate-with-body': { zh: '随身体生成后再拆分', en: 'Generate with the body, then split', ja: '本体と一緒に生成してから分割' }
}

export const FRAMING_LABELS: Record<AssetProfile['input']['framing'], LocalizedText> = {
  'full-body': { zh: '全身', en: 'Full body', ja: '全身' },
  'three-quarter': { zh: '3/4 侧视', en: 'Three-quarter view', ja: '3/4 ビュー' },
  'side-profile': { zh: '正侧面', en: 'Side profile', ja: '真横' },
  'elevated-three-quarter': { zh: '俯视 3/4（约 30°）', en: 'Elevated three-quarter (about 30°)', ja: '俯瞰 3/4（約 30°）' },
  'orthographic-front': { zh: '正交正视图', en: 'Orthographic front', ja: '正投影の正面' },
  'full-object-side': { zh: '整体侧视', en: 'Whole object, side view', ja: '全体の側面' },
  front: { zh: '正面', en: 'Front', ja: '正面' },
  'three-quarter-above': { zh: '斜上方 3/4', en: 'Three-quarter from above', ja: '斜め上からの 3/4' },
  any: { zh: '不限', en: 'Any', ja: '指定なし' }
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function builtinPresetTables(): PresetTables {
  return {
    assetTypes: cloneJson([...ASSET_PROFILES]),
    platforms: cloneJson([...PLATFORM_PROFILES]),
    styles: cloneJson([...STYLE_PROFILES]),
    triMatrix: cloneJson(TRI_MATRIX),
    scale: cloneJson(SCALE_TABLE)
  }
}
