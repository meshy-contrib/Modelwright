// Prompt templates of the prompt director and the concept-image edits.
// Slots are {SUBJECT} {STYLE} {VIEW} {POSE}. A sentence with an empty slot is dropped as a whole, so it holds no other
// instruction and no full stop before its end. Without a subject "Weapon: {SUBJECT}." becomes "Weapon.".

import { AppFailure, appError } from '../common'
import type { ConceptTemplateId, ViewSlot } from '../domain/image'
import type { AssetTypeId, StyleId } from '../domain/preset'
import type {
  AssetPromptTemplate,
  ConceptPose,
  ConceptTemplate,
  ConceptView,
  PromptTemplateSet,
  StylePromptTemplate
} from '../domain/prompt'

// 3D-ready framing and negatives

export const BASE_3D_READY_EN =
  'One isolated subject, shown whole and centred, filling roughly 80% of the canvas with an even margin on every side. ' +
  'Seamless pure white (#FFFFFF) background with no floor line, no ground shadow, no props and no scenery. ' +
  'Soft, flat, even studio light with no hard highlights, no rim light and no deep shadows, so colours read as plain surface colour. ' +
  'Long-lens, near-orthographic view without perspective distortion, sharp from edge to edge. ' +
  'No text, watermark, logo, border or interface elements.'

export const BASE_3D_READY_ZH =
  '画面中只有一个独立主体，完整入镜并居中，约占画面 80%，四周留白均匀。' +
  '纯白色（#FFFFFF）无缝背景，没有地面线、没有落地阴影、没有道具和场景。' +
  '柔和均匀的平光照明，没有强高光、轮廓光和深色阴影，颜色呈现物体本身的固有色。' +
  '长焦近似正交视角，无透视畸变，整体清晰锐利。' +
  '不要出现文字、水印、标志、边框或界面元素。'

const NEGATIVE_IMAGE_EN =
  'text, watermark, logo, signature, border, frame, multiple objects, duplicates, cropped, cut off, background scenery, ' +
  'floor, ground shadow, cast shadow, dramatic lighting, rim light, lens flare, depth of field, blur, motion blur, ' +
  'perspective distortion, fisheye, smoke, particles, glow effects'

/** Turnaround sheets: leaves out terms that contradict four views side by side (duplicates, border, frame). */
export const NEGATIVE_SHEET_EN =
  'text, watermark, logo, signature, labels, arrows, grid lines, close-ups, overlapping views, cropped, cut off, ' +
  'background scenery, floor, ground shadow, cast shadow, dramatic lighting, rim light, lens flare, depth of field, blur, ' +
  'motion blur, perspective distortion, fisheye, smoke, particles, glow effects'

/** null = only the user's own list. `delight` keeps the framing of the reference, `custom` is sent verbatim. */
export const CONCEPT_NEGATIVE_EN: Record<ConceptTemplateId, string | null> = {
  text_to_concept: NEGATIVE_IMAGE_EN,
  clean_up: NEGATIVE_IMAGE_EN,
  extract_subject: NEGATIVE_IMAGE_EN,
  turnaround_sheet: NEGATIVE_SHEET_EN,
  single_view: NEGATIVE_IMAGE_EN,
  repose: NEGATIVE_IMAGE_EN,
  delight: null,
  restyle: NEGATIVE_IMAGE_EN,
  multiview_native: null,
  custom: null
}

/** For text-to-3D, under the tightest provider limit of 255 characters. */
export const NEGATIVE_3D_EN =
  'low quality, blurry, noisy surface, floating parts, fused limbs, extra limbs, holes, thin fragile parts, background, ' +
  'ground plane, text, multiple objects'

// view / pose wording

export const VIEW_PROMPT_TEXT: Record<ConceptView, { en: string; zh: string }> = {
  front: {
    en: "Straight front view with the camera level at the subject's mid-height",
    zh: '正面视角，镜头与主体中部等高并保持水平'
  },
  front_three_quarter: {
    en: 'Front three-quarter view seen from slightly above',
    zh: '正面四分之三视角，略微俯视'
  },
  side_profile: {
    en: 'Full side profile with the longest axis running across the canvas',
    zh: '完整的正侧面视角，最长的一边横向铺开'
  },
  top_three_quarter: {
    en: 'Three-quarter view from above at about 45 degrees',
    zh: '约 45 度俯视的四分之三视角'
  }
}

/** Direction phrase per slot. LEFT view = the subject's own left side faces the camera, it looks to the left edge. */
export const VIEW_SLOT_PROMPT_TEXT: Record<ViewSlot, { en: string; zh: string }> = {
  front: { en: 'the FRONT', zh: '正面' },
  left: {
    en: "the LEFT SIDE (the subject's own left side faces the camera, so the subject looks toward the left edge of the image)",
    zh: '左侧（主体自身的左侧朝向镜头，主体面向画面左边缘）'
  },
  back: { en: 'the BACK', zh: '背面' },
  right: {
    en: "the RIGHT SIDE (the subject's own right side faces the camera, so the subject looks toward the right edge of the image)",
    zh: '右侧（主体自身的右侧朝向镜头，主体面向画面右边缘）'
  },
  top: { en: 'directly ABOVE (top view)', zh: '正上方（顶视图）' },
  bottom: { en: 'directly BELOW (bottom view)', zh: '正下方（底视图）' },
  left_front: {
    en: "the FRONT-LEFT at 45 degrees (halfway between the front and the subject's own left side)",
    zh: '左前方 45 度（正面与主体自身左侧之间）'
  },
  right_front: {
    en: "the FRONT-RIGHT at 45 degrees (halfway between the front and the subject's own right side)",
    zh: '右前方 45 度（正面与主体自身右侧之间）'
  }
}

export const POSE_PROMPT_TEXT: Record<ConceptPose, { en: string; zh: string }> = {
  'a-pose': {
    // spread fingers often give the 3D model an extra one
    en: 'Strict A-pose with both arms straight and lowered about 45 degrees from horizontal, palms turned inward, hands relaxed with the fingers together (not spread)',
    zh: '标准 A-pose：双臂伸直并自水平方向向下约 45 度，掌心朝内，双手放松、手指并拢不分开'
  },
  't-pose': {
    en: 'Strict T-pose with both arms straight out sideways at shoulder height, palms facing down',
    zh: '标准 T-pose：双臂在肩部高度水平伸直，掌心朝下'
  },
  neutral_stance: {
    en: 'Neutral standing stance with every limb separated and clearly visible',
    zh: '自然站立的中性姿态，四肢彼此分开且清晰可见'
  },
  not_applicable: { en: '', zh: '' }
}

/** Added for humanoids in A/T pose, against toes turned in and skirts weighted to the hands. */
export const RIGGING_STANCE_TEXT: { en: string; zh: string } = {
  en: 'Knees and toes point roughly forward, without knock-knees or toes turned inward; both feet rest flat on the ground and are fully visible. Leave a visible gap between the hands and the body, skirt or clothing',
  zh: '膝盖和脚尖大致朝前，避免膝盖内扣或脚尖内转；双脚平放在地面并完整可见。双手与身体、裙摆和衣物之间留出可见的间隙'
}

// per asset type

export const ASSET_PROMPT_TEMPLATES: readonly AssetPromptTemplate[] = [
  {
    assetType: 'character_humanoid',
    view: 'front',
    pose: 'a-pose',
    aspectRatio: '3:4',
    imagePromptCoreEn:
      'Full-body humanoid character: {SUBJECT}. Standing upright with empty hands, feet shoulder-width apart, hair and clothing hanging straight down',
    imagePromptCoreZh: '全身人形角色：{SUBJECT}。直立站姿，双手空着，双脚与肩同宽，头发和衣物自然垂落',
    model3dPromptEn: '{SUBJECT}, humanoid character in a neutral A-pose with empty hands, {STYLE}',
    avoidEn: [
      'held weapons or items',
      'capes or cloth draped over the arms',
      'long loose hair covering the shoulders',
      'crossed arms or legs',
      'action or sitting poses'
    ],
    avoidZh: ['手持武器或物品', '披风或布料搭在手臂上', '遮住肩膀的散开长发', '手臂或双腿交叉', '动作姿势或坐姿']
  },
  {
    assetType: 'creature_quadruped',
    view: 'front_three_quarter',
    pose: 'neutral_stance',
    aspectRatio: '4:3',
    imagePromptCoreEn:
      'Four-legged creature: {SUBJECT}. All four legs, the tail and the head are separated and clearly visible, mouth closed',
    imagePromptCoreZh: '四足生物：{SUBJECT}。四条腿、尾巴和头部彼此分开且清晰可见，嘴巴闭合',
    model3dPromptEn: '{SUBJECT}, four-legged creature in a neutral standing pose, {STYLE}',
    avoidEn: [
      'wispy fur strands',
      'overlapping wings or tangled tentacles',
      'an open roaring mouth',
      'breath effects or particles',
      'legs hidden behind each other'
    ],
    avoidZh: ['细碎飘散的毛发', '重叠的翅膀或缠绕的触手', '张嘴咆哮', '吐息特效或粒子', '腿部互相遮挡']
  },
  {
    assetType: 'prop_small',
    view: 'front_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '1:1',
    imagePromptCoreEn:
      'Small hand-sized prop: {SUBJECT}. Closed and in its resting state, compact shape with thick, readable details',
    imagePromptCoreZh: '手持尺寸的小型道具：{SUBJECT}。处于闭合的静置状态，造型紧凑，细节厚实易读',
    model3dPromptEn: '{SUBJECT}, small game prop, {STYLE}',
    avoidEn: ['spilled contents', 'liquids', 'labels with readable text', 'several items together', 'hair-thin parts'],
    avoidZh: ['内容物洒出', '液体', '带可读文字的标签', '多个物品放在一起', '极细的部件']
  },
  {
    assetType: 'prop_medium',
    view: 'front_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '1:1',
    imagePromptCoreEn:
      'Medium-sized prop: {SUBJECT}. Closed and in its resting state, clear overall shape with a few distinct material zones',
    imagePromptCoreZh: '中等尺寸的道具：{SUBJECT}。处于闭合的静置状态，整体造型明确，材质分区清晰',
    model3dPromptEn: '{SUBJECT}, game prop, {STYLE}',
    avoidEn: ['contents spilling out', 'liquids', 'labels with readable text', 'several items together', 'loose cables'],
    avoidZh: ['内容物外溢', '液体', '带可读文字的标签', '多个物品放在一起', '松散的线缆']
  },
  {
    assetType: 'prop_large',
    view: 'front_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '4:3',
    imagePromptCoreEn:
      'Large free-standing prop: {SUBJECT}. Complete from base to top, sturdy construction, resting on its own base',
    imagePromptCoreZh: '大型独立道具：{SUBJECT}。从底座到顶部完整呈现，结构结实，以自身底座站立',
    model3dPromptEn: '{SUBJECT}, large free-standing game prop, {STYLE}',
    avoidEn: ['surrounding scenery', 'people shown for scale', 'debris scattered around it', 'cables trailing out of frame'],
    avoidZh: ['周围的场景', '用作比例参照的人物', '散落在四周的碎块', '延伸出画面的线缆']
  },
  {
    assetType: 'weapon',
    view: 'side_profile',
    pose: 'not_applicable',
    aspectRatio: '16:9',
    imagePromptCoreEn:
      'Weapon: {SUBJECT}. Shown alone with its whole length in frame, no hand and no sheath or holster',
    imagePromptCoreZh: '武器：{SUBJECT}。单独呈现，全长完整入镜，没有手，也没有刀鞘或枪套',
    model3dPromptEn: '{SUBJECT}, game weapon, {STYLE}',
    avoidEn: ['hands or arms', 'motion trails', 'glow or energy effects', 'chains and tassels', 'paper-thin blade edges'],
    avoidZh: ['手或手臂', '挥动拖尾', '发光或能量特效', '链条和流苏', '薄如纸片的刃口']
  },
  {
    assetType: 'vehicle',
    view: 'front_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '4:3',
    imagePromptCoreEn:
      'Vehicle: {SUBJECT}. Doors and hatches closed, wheels straight, opaque dark windows, no driver and no passengers',
    imagePromptCoreZh: '载具：{SUBJECT}。车门和舱盖关闭，车轮摆正，车窗为不透明深色，没有驾驶员和乘客',
    model3dPromptEn: '{SUBJECT}, game vehicle with closed doors and opaque windows, {STYLE}',
    avoidEn: ['a see-through glass cabin', 'mirror-like chrome', 'motion blur', 'exhaust smoke', 'people inside'],
    avoidZh: ['透明玻璃座舱', '镜面般的镀铬', '运动模糊', '尾气烟雾', '车内人物']
  },
  {
    assetType: 'building',
    view: 'top_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '1:1',
    imagePromptCoreEn:
      'Single building: {SUBJECT}. Standing alone on a small plain base slab with no surrounding scenery, doors and windows closed and opaque',
    imagePromptCoreZh: '单栋建筑：{SUBJECT}。独立立在一小块素色底板上，周围没有任何场景，门窗关闭且不透明',
    model3dPromptEn: '{SUBJECT}, single stand-alone building, {STYLE}',
    avoidEn: ['streets', 'trees or people', 'sky', 'interior views', 'see-through windows'],
    avoidZh: ['街道', '树木或人物', '天空', '室内视角', '透明的窗户']
  },
  {
    assetType: 'furniture',
    view: 'front_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '1:1',
    imagePromptCoreEn: 'Piece of furniture: {SUBJECT}. Empty with nothing placed on it, sturdy legs and frame',
    imagePromptCoreZh: '家具：{SUBJECT}。上面不摆放任何物品，腿部和框架结实',
    model3dPromptEn: '{SUBJECT}, furniture piece, {STYLE}',
    avoidEn: ['glass tabletops', 'objects placed on top', 'a room in the background', 'thin wire legs'],
    avoidZh: ['玻璃台面', '摆在上面的物品', '房间背景', '细铁丝般的腿']
  },
  {
    assetType: 'env_modular',
    view: 'front_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '1:1',
    imagePromptCoreEn:
      'Modular environment piece: {SUBJECT}. One compact, self-contained block with a flat bottom and clean ends so copies can sit next to each other',
    imagePromptCoreZh: '模块化场景部件：{SUBJECT}。一个紧凑、自成一体的块体，底部平整、两端干净，便于多个拼接',
    model3dPromptEn: '{SUBJECT}, modular environment piece with a compact self-contained shape, {STYLE}',
    avoidEn: ['terrain running out of frame', 'scattered debris', 'individual grass blades', 'fog'],
    avoidZh: ['延伸出画面的地形', '散落的碎屑', '一根根的草叶', '雾气']
  },
  {
    assetType: 'foliage',
    view: 'front',
    pose: 'not_applicable',
    aspectRatio: '3:4',
    imagePromptCoreEn:
      'Single plant or natural object: {SUBJECT}. Foliage built from large solid clumps, a clearly readable trunk or body, small soil base',
    imagePromptCoreZh: '单株植物或自然物：{SUBJECT}。枝叶由大块实心团簇构成，主干或主体清晰可辨，带一小块泥土底座',
    model3dPromptEn: '{SUBJECT}, single plant or natural object with chunky clustered foliage, {STYLE}',
    avoidEn: ['individual leaves or grass blades', 'thin twigs', 'falling leaves', 'translucent petals'],
    avoidZh: ['一片片的叶子或草叶', '细小的枝条', '飘落的叶子', '半透明的花瓣']
  },
  {
    assetType: 'clothing_accessory',
    view: 'front',
    pose: 'a-pose',
    aspectRatio: '3:4',
    imagePromptCoreEn:
      'Wearable item: {SUBJECT}. Displayed on a plain light-grey featureless mannequin, symmetrical and hanging naturally',
    imagePromptCoreZh: '可穿戴物品：{SUBJECT}。展示在素净的浅灰色无五官人台上，左右对称，自然垂坠',
    model3dPromptEn: '{SUBJECT}, wearable game item, {STYLE}',
    avoidEn: ['flat-lay or folded presentation', 'wind-blown fabric', 'transparent mesh or lace', 'a human face'],
    avoidZh: ['平铺或折叠摆放', '被风吹起的布料', '透明网纱或蕾丝', '真人面孔']
  },
  {
    assetType: 'food',
    view: 'top_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '1:1',
    imagePromptCoreEn:
      'Food item: {SUBJECT}. A single serving with chunky, readable shapes, on a simple plain plate or on its own',
    imagePromptCoreZh: '食物：{SUBJECT}。单人份，形体饱满易读，放在素色盘子上或单独呈现',
    model3dPromptEn: '{SUBJECT}, food item with chunky readable shapes, {STYLE}',
    avoidEn: ['steam', 'dripping sauce', 'crumbs', 'glass cups', 'cutlery and tablecloths'],
    avoidZh: ['热气', '滴落的酱汁', '碎屑', '玻璃杯', '餐具和桌布']
  },
  {
    assetType: 'vfx_mesh',
    view: 'front_three_quarter',
    pose: 'not_applicable',
    aspectRatio: '1:1',
    imagePromptCoreEn:
      'Solid effect shape: {SUBJECT}. Sculpted as one opaque stylised form with thick volumes, like a physical model of the effect',
    imagePromptCoreZh: '实体化的特效造型：{SUBJECT}。塑造成一个不透明的风格化整体，体块厚实，如同特效的实体模型',
    model3dPromptEn: '{SUBJECT}, solid opaque stylised effect shape, {STYLE}',
    avoidEn: ['real transparency', 'glow halos', 'particles', 'smoke wisps', 'motion blur'],
    avoidZh: ['真实的透明效果', '发光光晕', '粒子', '缕缕烟雾', '运动模糊']
  }
]

// per style

export const STYLE_PROMPT_TEMPLATES: readonly StylePromptTemplate[] = [
  {
    style: 'realistic',
    imageClauseEn:
      'Photorealistic product-style render with physically plausible materials that read clearly as metal, leather, wood or fabric, neutral true colours and fine surface detail without noise',
    imageClauseZh: '写实的产品级渲染，材质符合物理规律，金属、皮革、木头、布料一眼可辨，颜色中性真实，表面细节精细但不杂乱',
    model3dSuffixEn: 'realistic, physically based materials'
  },
  {
    style: 'stylized',
    imageClauseEn:
      'Stylized hand-painted game art with slightly exaggerated proportions, chunky readable shapes, painterly colour blocks, soft gradients and a clean silhouette',
    imageClauseZh: '风格化手绘游戏美术，比例略微夸张，形体厚实易读，色块带有手绘笔触和柔和渐变，轮廓干净',
    model3dSuffixEn: 'stylized hand-painted game asset'
  },
  {
    style: 'lowpoly_flat',
    imageClauseEn:
      'Low-poly 3D look with large flat-shaded facets, simple geometric forms, a limited colour palette, no fine texture detail and no outlines',
    imageClauseZh: '低多边形三维风格，大块平直着色的面片，几何形体简洁，配色有限，没有细碎的纹理细节，也没有描边',
    model3dSuffixEn: 'low poly, flat shaded, simple geometric shapes'
  },
  {
    style: 'anime_toon',
    imageClauseEn:
      'Anime cel-shaded design with clean line art, flat colours, two-tone shading and large simple shapes, no painterly texture',
    imageClauseZh: '日式动画赛璐璐风格，线稿干净，平涂上色，二值明暗，形体大而简洁，没有手绘笔触肌理',
    model3dSuffixEn: 'anime style, cel shaded, clean flat colours'
  },
  {
    style: 'voxel',
    imageClauseEn:
      'Voxel art built from uniform cubes on a regular grid, blocky silhouette, one flat colour per cube and no smooth curves',
    imageClauseZh: '体素风格，由规则网格上的等大方块构成，轮廓呈块状，每个方块一个平涂颜色，没有平滑曲线',
    model3dSuffixEn: 'voxel art, blocky cubes, flat colours'
  }
]

// concept / edit templates

export const CONCEPT_TEMPLATES: readonly ConceptTemplate[] = [
  {
    id: 'text_to_concept',
    textEn: '{SUBJECT}. {STYLE}. {VIEW}. {POSE}.',
    textZh: '{SUBJECT}。{STYLE}。{VIEW}。{POSE}。',
    appendBase: true
  },
  {
    id: 'clean_up',
    textEn:
      'Redraw the subject of the reference image as one clean game-asset concept render. ' +
      'Keep its design, silhouette, proportions, colours and materials, and finish rough, cropped or missing parts so they match the rest of the design. ' +
      'Subject notes: {SUBJECT}. {STYLE}. {VIEW}. {POSE}. ' +
      'Remove the original background, hands, stands, text and every other object.',
    textZh:
      '把参考图中的主体重新绘制成一张干净的游戏资产概念图。' +
      '保持原有的设计、轮廓、比例、颜色和材质，并把粗糙、被裁切或缺失的部分按整体设计补全。' +
      '主体说明：{SUBJECT}。{STYLE}。{VIEW}。{POSE}。' +
      '去掉原图的背景、手、支架、文字以及其他所有物体。',
    appendBase: true
  },
  {
    id: 'extract_subject',
    textEn:
      'Take the single main object out of the reference image and show it alone. ' +
      'Object to extract: {SUBJECT}. ' +
      'Rebuild every part that is hidden, overlapped or cropped in the reference so the object is complete. ' +
      'Keep its design, colours and materials unchanged. {STYLE}. {VIEW}.',
    textZh:
      '从参考图中取出唯一的主要物体，单独呈现。' +
      '要提取的物体：{SUBJECT}。' +
      '把参考图中被遮挡、重叠或裁切的部分补全，使物体完整。' +
      '保持其设计、颜色和材质不变。{STYLE}。{VIEW}。',
    appendBase: true
  },
  {
    id: 'turnaround_sheet',
    textEn:
      'Orthographic turnaround sheet of the subject in the reference image. ' +
      "Exactly four views of the same subject side by side in one horizontal row, evenly spaced, at identical scale, feet at the same height, never overlapping, with no ground line or baseline drawn under them: 1) FRONT view, 2) LEFT SIDE view with the subject's own left side toward the camera, 3) BACK view, 4) RIGHT SIDE view with the subject's own right side toward the camera. " +
      'Camera level at mid-height with no perspective and no tilt. ' +
      'Design, proportions, colours, materials and every detail stay identical across all four views. ' +
      'Subject notes: {SUBJECT}. {POSE}. {STYLE}. ' +
      'Pure white background, flat even lighting, no shadows. ' +
      'No text, labels, arrows, grid lines, extra views or close-ups.',
    textZh:
      '为参考图中的主体绘制一张正交视图的转面设定图。' +
      '同一主体恰好四个视图，在一行内横向并排，间距均匀、比例一致、脚底在同一高度、互不重叠，不要在脚下画地面线或基线：1）正视图，2）左视图（主体自身的左侧朝向镜头），3）背视图，4）右视图（主体自身的右侧朝向镜头）。' +
      '镜头位于主体中部高度并保持水平，无透视、无倾斜。' +
      '四个视图中的设计、比例、颜色、材质和所有细节完全一致。' +
      '主体说明：{SUBJECT}。{POSE}。{STYLE}。' +
      '纯白背景，均匀平光，没有阴影。' +
      '不要文字、标注、箭头、网格线、多余的视图或特写。',
    appendBase: false
  },
  {
    id: 'single_view',
    textEn:
      'Use the reference image as the exact design and draw the same subject seen from {VIEW}, in strict orthographic projection. ' +
      'Keep the scale, framing, pose, colours, materials and details of the reference. ' +
      'A side view must be a true profile, a back view must show what the front hides, and a top or bottom view must show the outline and layout as seen along the vertical axis, designed consistently with the rest. ' +
      'Subject notes: {SUBJECT}. {STYLE}.',
    textZh:
      '以参考图为唯一设计依据，绘制同一主体从{VIEW}看到的样子，采用严格的正交投影。' +
      '保持与参考图相同的比例、构图、姿势、颜色、材质和细节。' +
      '侧视图必须是标准正侧面，背视图要画出正面看不到的部分，顶视图和底视图要画出沿竖直方向看到的轮廓与布局，并与整体设计保持一致。' +
      '主体说明：{SUBJECT}。{STYLE}。',
    appendBase: true
  },
  {
    id: 'repose',
    textEn:
      'Re-pose the character from the reference image. {POSE}. ' +
      'Standing upright with straight legs, knees facing forward, feet shoulder-width apart and pointing forward, head facing forward, neutral face with the mouth closed, fingers straight and held together. ' +
      'Whole body from head to toe, front view. ' +
      'Keep the face, hair, body proportions, outfit, colours and accessories exactly as in the reference. ' +
      'Hands are empty, so take away held weapons and items. ' +
      'Leave a visible gap between the hands and the body, skirt or clothing. ' +
      'Hair, cloth and straps hang straight down and never cover the arms or legs. ' +
      'Subject notes: {SUBJECT}. {STYLE}.',
    textZh:
      '为参考图中的角色重新摆姿势。{POSE}。' +
      '身体直立，双腿伸直，膝盖朝前，双脚与肩同宽且脚尖朝前，头部正对前方，表情自然、嘴巴闭合，手指伸直并拢。' +
      '从头到脚完整入镜，正面视角。' +
      '面部、发型、身体比例、服装、颜色和配饰与参考图完全一致。' +
      '双手空着，去掉手持的武器和物品。' +
      '双手与身体、裙摆和衣物之间留出可见的间隙。' +
      '头发、布料和带子自然垂直下落，不遮挡手臂和腿。' +
      '主体说明：{SUBJECT}。{STYLE}。',
    appendBase: true
  },
  {
    id: 'delight',
    textEn:
      'Keep the subject, viewpoint and framing of the reference image exactly as they are. ' +
      'Remove directional light, cast shadows, specular highlights and coloured light, and show the true surface colours under perfectly even, diffuse white light. ' +
      'Subject notes: {SUBJECT}. ' +
      'Pure white background.',
    textZh:
      '参考图中的主体、视角和构图保持完全不变。' +
      '去掉方向光、投影、高光和有色光，呈现主体在完全均匀的白色漫射光下的固有色。' +
      '主体说明：{SUBJECT}。' +
      '纯白背景。',
    appendBase: false
  },
  {
    id: 'restyle',
    textEn:
      'Redraw the subject of the reference image in a new art style. ' +
      'Target style: {STYLE}. ' +
      'Keep the same object, silhouette, proportions and viewpoint. ' +
      'Subject notes: {SUBJECT}.',
    textZh:
      '用新的美术风格重新绘制参考图中的主体。' +
      '目标风格：{STYLE}。' +
      '保持物体、轮廓、比例和视角不变。' +
      '主体说明：{SUBJECT}。',
    appendBase: true
  },
  {
    id: 'multiview_native',
    textEn: '',
    textZh: '',
    appendBase: false
  },
  {
    id: 'custom',
    textEn: '{SUBJECT}',
    textZh: '{SUBJECT}',
    appendBase: false
  }
]

export const PROMPT_TEMPLATES: PromptTemplateSet = {
  base3dReadyEn: BASE_3D_READY_EN,
  base3dReadyZh: BASE_3D_READY_ZH,
  negativeImageEn: NEGATIVE_IMAGE_EN,
  negative3dEn: NEGATIVE_3D_EN,
  assetTypes: [...ASSET_PROMPT_TEMPLATES],
  styles: [...STYLE_PROMPT_TEMPLATES]
}

export function assetPromptTemplate(assetType: AssetTypeId): AssetPromptTemplate {
  const row = ASSET_PROMPT_TEMPLATES.find((t) => t.assetType === assetType)
  if (!row) throw new AppFailure(appError('internal', `No prompt template for asset type ${assetType}`))
  return row
}

export function stylePromptTemplate(style: StyleId): StylePromptTemplate {
  const row = STYLE_PROMPT_TEMPLATES.find((t) => t.style === style)
  if (!row) throw new AppFailure(appError('internal', `No prompt template for style ${style}`))
  return row
}

export function conceptTemplate(id: ConceptTemplate['id']): ConceptTemplate {
  const row = CONCEPT_TEMPLATES.find((t) => t.id === id)
  if (!row) throw new AppFailure(appError('internal', `No concept template ${id}`))
  return row
}
