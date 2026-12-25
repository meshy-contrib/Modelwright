// Pre-flight and acceptance checklists, and the image findings and mesh issue codes that map to their rows.
// Severities here are defaults, src/main/core/preflight refines some of them.
// Chinese wording: 「服务商」 is the generation provider, 「目标平台」 the platform profile, a Unity project is a 「项目」.

import type { LocalizedText } from '../common'
import type { QualityIssueCode } from '../domain/asset'
import { capital } from '../naming'
import type { ImageAutofixId, ImageFinding, ImageFindingId, ViewSlot } from '../domain/image'
import type {
  AcceptanceGate,
  AcceptanceRuleId,
  CheckSeverity,
  PreflightGroup,
  PreflightRuleId
} from '../domain/preflight'

// pre-flight

export interface PreflightRuleRow {
  id: PreflightRuleId
  group: PreflightGroup
  severity: CheckSeverity
  label: LocalizedText
}

export const PREFLIGHT_RULES: readonly PreflightRuleRow[] = [
  {
    id: 'PF-IMG-01',
    group: 'image',
    severity: 'block',
    label: { zh: '图片分辨率：短边不低于 512 像素（建议 1024 以上）', en: 'Image resolution: shortest side at least 512 px (1024+ recommended)', ja: '画像の解像度：短辺 512 px 以上（1024 px 以上を推奨）' }
  },
  {
    id: 'PF-IMG-02',
    group: 'image',
    severity: 'block',
    label: { zh: '图片格式与大小符合所选服务商的限制', en: "Image format and size within the provider's limits", ja: '画像の形式とサイズが選択したプロバイダーの制限内' }
  },
  {
    id: 'PF-IMG-03',
    group: 'image',
    severity: 'block',
    label: { zh: '画面中只有一个主体', en: 'Exactly one subject in the image', ja: '画像に被写体が 1 つだけ' }
  },
  {
    id: 'PF-IMG-04',
    group: 'image',
    severity: 'warn',
    label: { zh: '主体完整，未被裁切，不贴边', en: 'Subject fully visible, not cropped, not touching the border', ja: '被写体全体が写っていて、切れておらず、端に接していない' }
  },
  {
    id: 'PF-IMG-05',
    group: 'image',
    severity: 'warn',
    label: { zh: '背景已去除或为纯色', en: 'Background removed or plain', ja: '背景が除去済み、または無地' }
  },
  {
    id: 'PF-IMG-06',
    group: 'image',
    severity: 'info',
    label: { zh: '主体大小合适（建议占画面 60%-85%）', en: 'Subject size (60-85% of the frame recommended)', ja: '被写体の大きさ（画面の 60〜85% を推奨）' }
  },
  {
    id: 'PF-IMG-07',
    group: 'image',
    severity: 'warn',
    label: {
      zh: '视角为正面或 3/4 侧面，非俯拍或仰拍，透视畸变小',
      en: 'Front or 3/4 view, not top-down or bottom-up, low perspective distortion',
      ja: '正面または 3/4 の角度で、俯瞰・あおりではなく、パースの歪みが小さい'
    }
  },
  {
    id: 'PF-IMG-08',
    group: 'image',
    severity: 'warn',
    label: {
      zh: '光照均匀，无强烈阴影与高光，或已开启去光照',
      en: 'Even lighting, no hard shadows or highlights, or de-lighting is on',
      ja: '光が均一で強い影やハイライトがない、またはライティング除去がオン'
    }
  },
  {
    id: 'PF-IMG-09',
    group: 'image',
    severity: 'warn',
    label: {
      zh: '不含大面积透明或镜面材质（玻璃、液体、镜子）',
      en: 'No dominant transparent or mirror materials (glass, liquid, mirror)',
      ja: '大きな透明素材や鏡面素材（ガラス、液体、鏡）を含まない'
    }
  },
  {
    id: 'PF-IMG-10',
    group: 'image',
    severity: 'warn',
    label: { zh: '不含过细结构（线、链、天线、发丝）', en: 'No very thin structures (wires, chains, antennas, hair strands)', ja: '極端に細い構造（線、鎖、アンテナ、髪の毛）を含まない' }
  },
  {
    id: 'PF-IMG-11',
    group: 'image',
    severity: 'warn',
    label: { zh: '不依赖可读文字或标志（建议后期贴花）', en: 'No legible text or logos required (add as decals later)', ja: '読める文字やロゴに頼らない（後からデカールで追加を推奨）' }
  },
  {
    id: 'PF-IMG-12',
    group: 'image',
    severity: 'block',
    label: {
      zh: '需要绑骨的角色：A 或 T 姿势，四肢分离，双手空置，无外挂物件',
      en: 'Characters to be rigged: A or T pose, limbs separated, empty hands, no attached props',
      ja: 'リギングするキャラクター：A ポーズまたは T ポーズで、手足が離れ、手に何も持たず、付属物がない'
    }
  },
  {
    id: 'PF-IMG-13',
    group: 'image',
    severity: 'block',
    label: {
      zh: '多视图：顺序为 前/左/后/右，且为同一物体、同一风格与比例',
      en: 'Multi-view: order front/left/back/right, same object, style and scale',
      ja: 'マルチビュー：順番は 正面 / 左 / 背面 / 右 で、同じ物体・同じスタイル・同じ比率'
    }
  },
  {
    id: 'PF-TXT-01',
    group: 'prompt',
    severity: 'block',
    label: { zh: '提示词长度在服务商的限制内', en: "Prompt within the provider's length limit", ja: 'プロンプトの長さがプロバイダーの制限内' }
  },
  {
    id: 'PF-TXT-02',
    group: 'prompt',
    severity: 'warn',
    label: { zh: '只描述单个物体，不是场景；不含表情符号', en: 'Describes one object, not a scene; no emoji', ja: '1 つの物体だけを記述し、シーンではない。絵文字を含まない' }
  },
  {
    id: 'PF-TXT-03',
    group: 'prompt',
    severity: 'info',
    label: { zh: '已附加风格与资产类型的提示词', en: 'Style and asset-type prompt text added', ja: 'スタイルとアセットの種類のプロンプトを追加済み' }
  },
  {
    id: 'PF-CFG-01',
    group: 'preset',
    severity: 'block',
    label: { zh: '已选择资产类型、目标平台与美术风格', en: 'Asset type, target platform and art style selected', ja: 'アセットの種類、対象プラットフォーム、アートスタイルを選択済み' }
  },
  {
    id: 'PF-CFG-02',
    group: 'params',
    severity: 'warn',
    label: {
      zh: '目标面数在所选服务商与模型的支持范围内，或将在本地减面',
      en: 'Triangle target within the range of the provider and model, or reduced locally',
      ja: '目標ポリゴン数が選択したプロバイダーとモデルの対応範囲内、またはローカルで削減'
    }
  },
  {
    id: 'PF-CFG-03',
    group: 'params',
    severity: 'block',
    label: { zh: '参数组合有效', en: 'Parameter combination is valid', ja: 'パラメーターの組み合わせが有効' }
  },
  {
    id: 'PF-CFG-04',
    group: 'preset',
    severity: 'warn',
    label: { zh: '已设置真实尺寸（米），且在该类型的合理范围内', en: 'Real-world size (meters) set and in range for the type', ja: '実寸（メートル）を設定済みで、その種類の妥当な範囲内' }
  },
  {
    id: 'PF-CFG-05',
    group: 'preset',
    severity: 'block',
    label: {
      zh: '引擎名称有效，发送到 Unity 后的文件路径不超过长度上限',
      en: 'Engine name valid; file paths inside the Unity project within the length limit',
      ja: 'エンジン名が有効で、Unity に送信したあとのファイルパスが長さの上限以内'
    }
  },
  {
    id: 'PF-CFG-06',
    group: 'params',
    severity: 'warn',
    label: { zh: '模型版本已锁定（不使用 latest）', en: "Model version pinned (not 'latest')", ja: 'モデルのバージョンを固定済み（latest は使わない）' }
  },
  {
    id: 'PF-ACC-01',
    group: 'account',
    severity: 'block',
    label: { zh: 'API 密钥有效，余额足够', en: 'API key valid and balance sufficient', ja: 'API キーが有効で、残高が十分' }
  },
  {
    id: 'PF-ACC-02',
    group: 'account',
    severity: 'info',
    label: { zh: '并发与排队情况', en: 'Concurrency and queue position', ja: '同時実行数と待機状況' }
  },
  {
    id: 'PF-ACC-03',
    group: 'cost',
    severity: 'block',
    label: { zh: '已确认本次预计消耗', en: 'Estimated cost confirmed', ja: '今回の想定消費を確認済み' }
  },
  {
    id: 'PF-ACC-04',
    group: 'account',
    severity: 'warn',
    label: { zh: '真人肖像、他人 IP 和品牌标识已获授权', en: 'Permission for real people, third-party IP and brand marks', ja: '実在の人物の肖像、他者の IP、ブランドマークの許諾を取得済み' }
  },
  {
    id: 'PF-ACC-05',
    group: 'engine',
    severity: 'warn',
    label: { zh: 'Unity 项目已连接，插件在线，渲染管线已识别', en: 'Unity project linked, plugin online, render pipeline detected', ja: 'Unity プロジェクトに接続済みで、プラグインがオンライン、レンダーパイプラインを認識済み' }
  }
]

export const PREFLIGHT_GROUPS: ReadonlyArray<{ id: PreflightGroup; label: LocalizedText }> = [
  { id: 'image', label: { zh: '参考图', en: 'Reference image', ja: '参考画像' } },
  { id: 'prompt', label: { zh: '提示词', en: 'Prompt', ja: 'プロンプト' } },
  { id: 'preset', label: { zh: '预设', en: 'Preset', ja: 'プリセット' } },
  { id: 'params', label: { zh: '参数', en: 'Parameters', ja: 'パラメーター' } },
  { id: 'cost', label: { zh: '费用', en: 'Cost', ja: '費用' } },
  { id: 'account', label: { zh: '账号', en: 'Account', ja: 'アカウント' } },
  { id: 'engine', label: { zh: '引擎', en: 'Engine', ja: 'エンジン' } }
]

export const PROMPT_RULE_ISSUE_CODES: Readonly<Record<string, 'prompt' | 'negative'>> = {
  prompt_empty: 'prompt',
  prompt_too_long: 'prompt',
  negative_prompt_too_long: 'negative'
}

export const VISION_MAX_SEVERITY: CheckSeverity = 'warn'

export const PREFLIGHT_THRESHOLDS = {
  /** PF-IMG-01 warns below this and blocks below the provider's minimum. */
  recommendedMinSidePx: 512,
  slugMaxChars: 48,
  balanceCacheSec: 60
} as const

// image findings

export interface ImageFindingText {
  rule: LocalizedText
  found: LocalizedText
}

/** null = the finding gets its own `img:<id>` row. */
export const IMAGE_FINDING_RULE: Record<ImageFindingId, PreflightRuleId | null> = {
  'res.below_min': 'PF-IMG-01',
  'res.subject_low': 'PF-IMG-01',
  'file.over_limit': 'PF-IMG-02',
  'subject.touches_edge': 'PF-IMG-04',
  'subject.too_small': 'PF-IMG-06',
  'subject.multiple': 'PF-IMG-03',
  'mask.empty': 'PF-IMG-03',
  'mask.full': 'PF-IMG-05',
  'mask.uncertain': 'PF-IMG-05',
  'bg.busy': 'PF-IMG-05',
  'bg.low_separation': 'PF-IMG-05',
  'sharpness.blurry': null,
  'exposure.under': 'PF-IMG-08',
  'exposure.over': 'PF-IMG-08',
  'exposure.low_contrast': 'PF-IMG-08',
  'lighting.cast_shadow': 'PF-IMG-08',
  'input.looks_like_sheet': null,
  'subject.extreme_aspect': null,
  'color.grayscale': null,
  'geometry.perspective': 'PF-IMG-07',
  'pose.not_a_or_t': 'PF-IMG-12',
  'material.transparent_or_reflective': 'PF-IMG-09',
  'content.text_or_watermark': 'PF-IMG-11',
  'multiview.front_missing': 'PF-IMG-13',
  'multiview.too_few': 'PF-IMG-13',
  'multiview.duplicate': 'PF-IMG-13',
  'multiview.lookalike': null,
  'multiview.height_mismatch': 'PF-IMG-13',
  'multiview.width_mismatch': 'PF-IMG-13',
  'multiview.silhouette_mismatch': 'PF-IMG-13',
  'multiview.color_drift': 'PF-IMG-13',
  'multiview.swapped': 'PF-IMG-13',
  'multiview.same_side': 'PF-IMG-13'
}

export const IMAGE_FINDING_TEXTS: Record<ImageFindingId, ImageFindingText> = {
  'res.below_min': {
    rule: { zh: '图片短边达到服务商的最低要求', en: "Shortest side meets the provider's minimum", ja: '画像の短辺がプロバイダーの最低要件を満たしている' },
    found: { zh: '图片分辨率过低', en: 'Image resolution is too low', ja: '画像の解像度が低すぎます' }
  },
  'res.subject_low': {
    rule: { zh: '主体像素充足', en: 'Subject has enough pixels', ja: '被写体のピクセル数が十分' },
    found: { zh: '主体在原图中的像素偏少，细节可能丢失', en: 'The subject covers few pixels in the source; detail may be lost', ja: '元画像で被写体のピクセル数が少なく、ディテールが失われる可能性があります' }
  },
  'file.over_limit': {
    rule: { zh: '文件大小与尺寸在服务商的限制内', en: "File size and dimensions within the provider's limits", ja: 'ファイルサイズと寸法がプロバイダーの制限内' },
    found: { zh: '文件超出服务商的限制，需要重新编码或缩小', en: "File exceeds the provider's limits; it must be re-encoded or downscaled", ja: 'ファイルがプロバイダーの制限を超えています。再エンコードまたは縮小が必要です' }
  },
  'subject.touches_edge': {
    rule: { zh: '主体完整，不贴边', en: 'Subject complete, not touching the border', ja: '被写体全体が写っていて、端に接していない' },
    found: { zh: '主体贴近或超出画面边缘，可能被裁切', en: 'The subject touches the frame edge and may be cropped', ja: '被写体が画面の端に接している、または端からはみ出しており、切れている可能性があります' }
  },
  'subject.too_small': {
    rule: { zh: '主体占画面比例合适', en: 'Subject fills enough of the frame', ja: '被写体が画面に占める割合が適切' },
    found: { zh: '主体在画面中过小', en: 'The subject is too small in the frame', ja: '被写体が画面内で小さすぎます' }
  },
  'subject.multiple': {
    rule: { zh: '画面中只有一个主体', en: 'Exactly one subject', ja: '被写体が 1 つだけ' },
    found: { zh: '检测到多个主体', en: 'Several subjects detected', ja: '複数の被写体が検出されました' }
  },
  'mask.empty': {
    rule: { zh: '已识别到主体', en: 'A subject was found', ja: '被写体を認識できた' },
    found: { zh: '未识别到主体', en: 'No subject was found', ja: '被写体を認識できませんでした' }
  },
  'mask.full': {
    rule: { zh: '主体与背景已分离', en: 'Subject separated from the background', ja: '被写体と背景が分離できている' },
    found: { zh: '抠图结果几乎覆盖整幅画面，背景可能未去除', en: 'The mask covers almost the whole frame; the background was probably not removed', ja: '切り抜き結果がほぼ画面全体を覆っており、背景が除去されていない可能性があります' }
  },
  'mask.uncertain': {
    rule: { zh: '抠图边缘清晰', en: 'Clean matte edges', ja: '切り抜きの縁がきれい' },
    found: { zh: '抠图边缘半透明区域偏多', en: 'The matte has many semi-transparent pixels', ja: '切り抜きの縁に半透明の領域が多すぎます' }
  },
  'bg.busy': {
    rule: { zh: '背景干净', en: 'Plain background', ja: '背景がすっきりしている' },
    found: { zh: '背景杂乱', en: 'Busy background', ja: '背景が雑然としています' }
  },
  'bg.low_separation': {
    rule: { zh: '主体与背景颜色区分明显', en: 'Subject clearly separated from the background color', ja: '被写体と背景の色がはっきり区別できる' },
    found: { zh: '主体边缘与背景颜色接近', en: 'Subject edge and background have similar colors', ja: '被写体の縁と背景の色が似ています' }
  },
  'sharpness.blurry': {
    rule: { zh: '图片清晰，对焦准确', en: 'Image is sharp and in focus', ja: '画像が鮮明で、ピントが合っている' },
    found: { zh: '图片模糊', en: 'The image is blurry', ja: '画像がぼやけています' }
  },
  'exposure.under': {
    rule: { zh: '曝光正常', en: 'Exposure is normal', ja: '露出が適正' },
    found: { zh: '图片偏暗', en: 'The image is underexposed', ja: '画像が暗すぎます' }
  },
  'exposure.over': {
    rule: { zh: '无过曝', en: 'No overexposure', ja: '露出オーバーなし' },
    found: { zh: '图片过曝，高光细节已丢失', en: 'The image is overexposed; highlight detail is lost', ja: '画像が露出オーバーで、ハイライトのディテールが失われています' }
  },
  'exposure.low_contrast': {
    rule: { zh: '对比度正常', en: 'Contrast is normal', ja: 'コントラストが適正' },
    found: { zh: '对比度偏低', en: 'Low contrast', ja: 'コントラストが低いです' }
  },
  'lighting.cast_shadow': {
    rule: { zh: '无明显投影', en: 'No cast shadow', ja: '目立つ落ち影なし' },
    found: { zh: '检测到地面投影，可能被生成为几何体', en: 'A cast shadow was detected; it may be reconstructed as geometry', ja: '地面の落ち影が検出されました。ジオメトリとして作られる可能性があります' }
  },
  'input.looks_like_sheet': {
    rule: { zh: '输入为单一视图', en: 'Input shows a single view', ja: '入力が単一のビュー' },
    found: { zh: '图片可能是多视图设定图，可拆分为多视图', en: 'The image looks like a turnaround sheet; it can be split into views', ja: '画像が設定画（マルチビュー）のようです。マルチビューに分割できます' }
  },
  'subject.extreme_aspect': {
    rule: { zh: '主体长宽比适中', en: 'Subject aspect ratio is moderate', ja: '被写体の縦横比が適度' },
    found: { zh: '主体长宽比极端，细长部分可能失真', en: 'Extreme subject aspect ratio; long thin parts may distort', ja: '被写体の縦横比が極端で、細長い部分が崩れる可能性があります' }
  },
  'color.grayscale': {
    rule: { zh: '图片为彩色', en: 'Image is in color', ja: '画像がカラー' },
    found: { zh: '线稿 / 灰度图，贴图颜色将缺失', en: 'Line art or grayscale image: the texture will lack color', ja: '線画 / グレースケール画像のため、テクスチャの色が欠けます' }
  },
  'geometry.perspective': {
    rule: { zh: '透视畸变小', en: 'Low perspective distortion', ja: 'パースの歪みが小さい' },
    found: { zh: '视角或透视畸变明显', en: 'Strong perspective or an extreme camera angle', ja: 'アングルまたはパースの歪みが目立ちます' }
  },
  'pose.not_a_or_t': {
    rule: { zh: '角色为 A 或 T 姿势', en: 'Character in A or T pose', ja: 'キャラクターが A または T ポーズ' },
    found: { zh: '角色不是 A / T 姿势，自动绑骨可能失败', en: 'The character is not in an A / T pose; auto-rigging may fail', ja: 'キャラクターが A / T ポーズではないため、自動リギングに失敗する可能性があります' }
  },
  'material.transparent_or_reflective': {
    rule: { zh: '不含大面积透明或镜面材质', en: 'No dominant transparent or mirror materials', ja: '大きな透明素材や鏡面素材を含まない' },
    found: { zh: '含透明或镜面材质，生成结果将是不透明的', en: 'Transparent or mirror materials present; the result will be opaque', ja: '透明素材や鏡面素材を含むため、生成結果は不透明になります' }
  },
  'content.text_or_watermark': {
    rule: { zh: '不含文字、标志或水印', en: 'No text, logos or watermark', ja: '文字、ロゴ、透かしを含まない' },
    found: { zh: '含文字、标志或水印，在贴图上会模糊不清', en: 'Text, logos or a watermark present; they will smear on the texture', ja: '文字、ロゴ、透かしを含むため、テクスチャ上でにじみます' }
  },
  'multiview.front_missing': {
    rule: { zh: '已提供正面视图', en: 'Front view provided', ja: '正面ビューを指定済み' },
    found: { zh: '缺少正面视图', en: 'The front view is missing', ja: '正面ビューがありません' }
  },
  'multiview.too_few': {
    rule: { zh: '视图数量足够', en: 'Enough views', ja: 'ビューの数が十分' },
    found: { zh: '视图数量不足', en: 'Too few views', ja: 'ビューの数が足りません' }
  },
  'multiview.duplicate': {
    rule: { zh: '各视图互不相同', en: 'Views differ from each other', ja: '各ビューがそれぞれ異なる' },
    found: { zh: '有两个视图使用了同一张图', en: 'Two views use the same image', ja: '2 つのビューに同じ画像が使われています' }
  },
  'multiview.lookalike': {
    rule: { zh: '相对视图外观有区别', en: 'Opposite views look different', ja: '向かい合うビューの見た目が異なる' },
    found: { zh: '两个相对的视图外观相似，请确认不是同一张图', en: 'Two opposite views look alike. Check that they are not the same picture', ja: '向かい合う 2 つのビューが似ています。同じ画像でないことを確認してください' }
  },
  'multiview.height_mismatch': {
    rule: { zh: '各视图主体高度一致', en: 'Subject height matches across views', ja: '各ビューで被写体の高さが一致している' },
    found: { zh: '各视图主体高度不一致', en: 'Subject height differs between views', ja: 'ビュー間で被写体の高さが一致していません' }
  },
  'multiview.width_mismatch': {
    rule: { zh: '前后 / 左右视图宽度一致', en: 'Opposite views have matching widths', ja: '正面と背面 / 左と右のビューで幅が一致している' },
    found: { zh: '相对视图的主体宽度不一致', en: 'Subject width differs between opposite views', ja: '向かい合うビューで被写体の幅が一致していません' }
  },
  'multiview.silhouette_mismatch': {
    rule: { zh: '相对视图轮廓互为镜像', en: 'Opposite views have mirrored silhouettes', ja: '向かい合うビューの輪郭が左右反転の関係になっている' },
    found: { zh: '相对视图轮廓不匹配，可能不是同一物体', en: 'Opposite silhouettes do not match; the views may show different objects', ja: '向かい合うビューの輪郭が一致せず、別の物体の可能性があります' }
  },
  'multiview.color_drift': {
    rule: { zh: '各视图色调一致', en: 'Colors match across views', ja: '各ビューの色調が一致している' },
    found: { zh: '各视图色调差异明显', en: 'Colors differ between views', ja: 'ビュー間で色調の差が目立ちます' }
  },
  'multiview.swapped': {
    rule: { zh: '视图位于正确的槽位', en: 'Every view is in the right slot', ja: 'ビューが正しいスロットに入っている' },
    found: { zh: '视图似乎放错了槽位', en: 'A view seems to be in the wrong slot', ja: 'ビューのスロットが間違っているようです' }
  },
  'multiview.same_side': {
    rule: { zh: '相对视图中的尾巴 / 配件互为镜像', en: 'One-sided parts are mirrored between opposite views', ja: '向かい合うビューで、しっぽやアクセサリーが左右反転の関係になっている' },
    found: { zh: '相对视图中的尾巴 / 配件位于同一侧，其中一张视图可能左右颠倒', en: 'A one-sided part is on the same side in both opposite views: one of them is probably mirrored', ja: '向かい合うビューで、しっぽやアクセサリーが同じ側にあります。どちらかが左右反転している可能性があります' }
  }
}

export const VIEW_SLOT_LABELS: Record<ViewSlot, LocalizedText> = {
  front: { zh: '正面', en: 'front', ja: '正面' },
  left: { zh: '左', en: 'left', ja: '左' },
  back: { zh: '背', en: 'back', ja: '背面' },
  right: { zh: '右', en: 'right', ja: '右' },
  top: { zh: '顶', en: 'top', ja: '上' },
  bottom: { zh: '底', en: 'bottom', ja: '下' },
  left_front: { zh: '左前', en: 'front-left', ja: '左前' },
  right_front: { zh: '右前', en: 'front-right', ja: '右前' }
}

export function viewSlotName(slot: ViewSlot): LocalizedText {
  const label = VIEW_SLOT_LABELS[slot]
  return { zh: `${label.zh}视图`, en: `the ${label.en} view`, ja: `${label.ja}ビュー` }
}

export function formatCount(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

function oneDecimal(value: number): string {
  return String(Math.round(value * 10) / 10)
}

function percent(share: number): string {
  return `${oneDecimal(share * 100)}%`
}

export function megabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1)
}

/** `subject.too_small` compares the longest side (0.35) or the area (0.08); thresholds from here up are the side. */
const SUBJECT_SIDE_SHARE_FLOOR = 0.2

export type DescribedFinding = Pick<ImageFinding, 'id' | 'severity' | 'value' | 'threshold' | 'view'>

/** One sentence, with the measured value where it has a plain unit. */
export function describeImageFinding(finding: DescribedFinding): LocalizedText {
  const { id, value: v, threshold: t } = finding
  const found = IMAGE_FINDING_TEXTS[id].found
  const view = finding.view !== null ? viewSlotName(finding.view) : null
  // shares are 0..1, some ids also carry another quantity
  const share = v !== null && t !== null && v <= 1 && t <= 1

  switch (id) {
    case 'res.below_min':
      if (v === null || t === null) return found
      return finding.severity === 'block'
        ? { zh: `处理后的图片短边 ${formatCount(v)} 像素，低于服务商的最低要求 ${formatCount(t)} 像素`, en: `The prepared picture's shortest side is ${formatCount(v)} px, below the provider's minimum of ${formatCount(t)} px`, ja: `処理後の画像の短辺は ${formatCount(v)} px で、プロバイダーの最低要件 ${formatCount(t)} px を下回っています` }
        : { zh: `处理后的图片短边 ${formatCount(v)} 像素，细节可能不足，建议不低于 ${formatCount(t)} 像素`, en: `The prepared picture's shortest side is ${formatCount(v)} px, so detail may be lost; at least ${formatCount(t)} px is recommended`, ja: `処理後の画像の短辺が ${formatCount(v)} px のため、ディテールが不足する可能性があります。${formatCount(t)} px 以上を推奨します` }
    case 'res.subject_low':
      if (v === null || t === null) return found
      return {
        zh: `主体最长边仅 ${formatCount(v)} 像素，细节可能丢失，建议不低于 ${formatCount(t)} 像素`,
        en: `The subject is only ${formatCount(v)} px on its longest side, so detail may be lost; at least ${formatCount(t)} px is recommended`,
        ja: `被写体の最長辺が ${formatCount(v)} px しかなく、ディテールが失われる可能性があります。${formatCount(t)} px 以上を推奨します`
      }
    case 'file.over_limit':
      if (v === null || t === null) return { zh: '服务商不支持该图片格式，需要重新编码', en: 'The provider does not support this image format; it must be re-encoded', ja: 'プロバイダーがこの画像形式に対応していないため、再エンコードが必要です' }
      // pixel limits are a few thousand, byte limits megabytes
      return t <= 32_768
        ? { zh: `图片长边 ${formatCount(v)} 像素，超过服务商上限 ${formatCount(t)} 像素`, en: `Longest side is ${formatCount(v)} px, over the provider's limit of ${formatCount(t)} px`, ja: `画像の長辺は ${formatCount(v)} px で、プロバイダーの上限 ${formatCount(t)} px を超えています` }
        : { zh: `文件 ${megabytes(v)} MB，超过服务商上限 ${megabytes(t)} MB`, en: `File is ${megabytes(v)} MB, over the provider's limit of ${megabytes(t)} MB`, ja: `ファイルは ${megabytes(v)} MB で、プロバイダーの上限 ${megabytes(t)} MB を超えています` }
    case 'subject.too_small':
      if (!share) return found
      // longest side against the frame's, or bounding box against the frame's area
      return t >= SUBJECT_SIDE_SHARE_FLOOR
        ? { zh: `主体最长边仅为画面的 ${percent(v)}，建议不低于 ${percent(t)}`, en: `The subject's longest side is only ${percent(v)} of the frame's; at least ${percent(t)} is recommended`, ja: `被写体の最長辺が画面の ${percent(v)} しかありません。${percent(t)} 以上を推奨します` }
        : { zh: `主体仅占画面面积的 ${percent(v)}，建议不低于 ${percent(t)}`, en: `The subject covers only ${percent(v)} of the frame's area; at least ${percent(t)} is recommended`, ja: `被写体が画面の面積の ${percent(v)} しか占めていません。${percent(t)} 以上を推奨します` }
    case 'subject.multiple':
      if (v === null) return found
      return { zh: `画面中有 ${formatCount(v)} 个主体，请仅保留 1 个`, en: `${formatCount(v)} subjects in the image; keep only one`, ja: `画像に被写体が ${formatCount(v)} 個あります。1 つだけにしてください` }
    case 'mask.full':
      if (!share) return found
      return {
        zh: `抠图结果覆盖了画面的 ${percent(v)}，背景可能未去除`,
        en: `The mask covers ${percent(v)} of the frame; the background was probably not removed`,
        ja: `切り抜き結果が画面の ${percent(v)} を覆っており、背景が除去されていない可能性があります`
      }
    case 'mask.uncertain':
      if (!share) return found
      return {
        zh: `抠图结果中有 ${percent(v)} 的像素为半透明，边缘不清晰`,
        en: `${percent(v)} of the cut-out is semi-transparent and its edge is not clean`,
        ja: `切り抜き結果の ${percent(v)} が半透明で、縁がきれいではありません`
      }
    case 'exposure.over':
      if (v === null || t === null) return found
      return share
        ? { zh: `有 ${percent(v)} 的像素过曝，高光细节已丢失`, en: `${percent(v)} of the pixels are blown out and their detail is lost`, ja: `ピクセルの ${percent(v)} が露出オーバーで、ハイライトのディテールが失われています` }
        : { zh: '图片过亮', en: 'The image is too bright', ja: '画像が明るすぎます' }
    case 'input.looks_like_sheet':
      if (v === null) return found
      return { zh: `图片中似乎并排包含 ${formatCount(v)} 个视图，可拆分为多视图`, en: `The image seems to hold ${formatCount(v)} views side by side; it can be split into views`, ja: `画像に ${formatCount(v)} 個のビューが横に並んでいるようです。マルチビューに分割できます` }
    case 'subject.extreme_aspect':
      if (v === null || t === null) return found
      return {
        zh: `主体长宽比约 ${oneDecimal(v)}:1，细长部分容易失真`,
        en: `The subject's aspect ratio is about ${oneDecimal(v)}:1; long thin parts may distort`,
        ja: `被写体の縦横比は約 ${oneDecimal(v)}:1 で、細長い部分が崩れる可能性があります`
      }
    case 'multiview.too_few':
      if (v === null || t === null) return found
      return { zh: `仅有 ${formatCount(v)} 个视图，至少需要 ${formatCount(t)} 个`, en: `Views provided: ${formatCount(v)}; at least ${formatCount(t)} are needed`, ja: `ビューが ${formatCount(v)} 個しかありません。少なくとも ${formatCount(t)} 個必要です` }
    case 'multiview.duplicate':
      if (view === null) return found
      return { zh: `${view.zh}与另一个视图为同一张图`, en: `${capital(view.en)} is the same picture as another view`, ja: `${view.ja}が別のビューと同じ画像です` }
    case 'multiview.lookalike':
      if (view === null) return found
      return {
        zh: `${view.zh}与相对视图外观相似，请确认不是同一张图`,
        en: `${capital(view.en)} looks like its opposite view. Check that they are not the same picture`,
        ja: `${view.ja}が向かい合うビューと似ています。同じ画像でないことを確認してください`
      }
    case 'multiview.height_mismatch':
      if (!share) return found
      return {
        zh: `${view?.zh ?? '某个视图'}中主体的高度与其他视图相差 ${percent(v)}`,
        en: `The subject's height in ${view?.en ?? 'one view'} differs from the other views by ${percent(v)}`,
        ja: `${view?.ja ?? 'いずれかのビュー'}の被写体の高さが、ほかのビューと ${percent(v)} ずれています`
      }
    case 'multiview.width_mismatch':
      if (!share) return found
      return {
        zh: `${view?.zh ?? '某个视图'}与相对视图中的主体宽度相差 ${percent(v)}`,
        en: `The subject's width in ${view?.en ?? 'one view'} differs from the opposite view by ${percent(v)}`,
        ja: `${view?.ja ?? 'いずれかのビュー'}と向かい合うビューで、被写体の幅が ${percent(v)} ずれています`
      }
    case 'multiview.silhouette_mismatch':
      if (!share) return found
      return {
        zh: `${view?.zh ?? '某个视图'}与相对视图的轮廓仅重合 ${percent(v)}，可能不是同一物体`,
        en: `The silhouette in ${view?.en ?? 'one view'} overlaps its opposite view by only ${percent(v)}; the views may show different objects`,
        ja: `${view?.ja ?? 'いずれかのビュー'}と向かい合うビューの輪郭が ${percent(v)} しか重なっておらず、別の物体の可能性があります`
      }
    case 'multiview.same_side':
      if (v === null) return found
      return {
        zh: `${view?.zh ?? '某个视图'}与相对视图中，尾巴 / 配件位于画面同一侧，${view?.zh ?? '该视图'}可能左右颠倒`,
        en: `In ${view?.en ?? 'one view'} and its opposite, a one-sided part sits on the same side of the picture. ${capital(view?.en ?? 'this view')} is probably mirrored`,
        ja: `${view?.ja ?? 'いずれかのビュー'}と向かい合うビューで、しっぽやアクセサリーが画面の同じ側にあります。${view?.ja ?? 'このビュー'}が左右反転している可能性があります`
      }
    case 'subject.touches_edge':
    case 'mask.empty':
    case 'bg.busy':
    case 'bg.low_separation':
    case 'sharpness.blurry':
    case 'exposure.under':
    case 'exposure.low_contrast':
    case 'lighting.cast_shadow':
    case 'color.grayscale':
    case 'multiview.color_drift':
    case 'geometry.perspective':
    case 'pose.not_a_or_t':
    case 'material.transparent_or_reflective':
    case 'content.text_or_watermark':
    case 'multiview.front_missing':
    case 'multiview.swapped':
      return found
  }
}

export const IMAGE_AUTOFIX_LABELS: Record<ImageAutofixId, LocalizedText> = {
  'crop-reframe': { zh: '自动裁剪并重新构图', en: 'Crop and re-frame', ja: '自動で切り取って構図を整える' },
  'keep-largest': { zh: '仅保留最大主体', en: 'Keep the largest subject only', ja: '最大の被写体だけを残す' },
  'remove-islands': { zh: '移除零散碎块', en: 'Remove small islands', ja: '散らばった小さな破片を取り除く' },
  'auto-levels': { zh: '自动色阶', en: 'Auto levels', ja: '自動レベル補正' },
  'harden-bottom-edge': { zh: '硬化底部边缘', en: 'Harden the bottom edge', ja: '下端をくっきりさせる' },
  reencode: { zh: '重新编码以符合服务商的限制', en: "Re-encode to fit the provider's limits", ja: 'プロバイダーの制限に合わせて再エンコード' },
  'split-sheet': { zh: '拆分为多视图', en: 'Split into views', ja: 'マルチビューに分割' },
  'use-flood': { zh: '改用纯色背景抠图', en: 'Use the plain-background remover', ja: '無地背景用の切り抜きに切り替える' },
  mirror: { zh: '水平镜像此视图', en: 'Mirror this view', ja: 'このビューを左右反転' },
  'strip-outline': { zh: '去除外轮廓勾线', en: 'Strip the outer contour line', ja: '外側の輪郭線を取り除く' }
}

// acceptance

export interface AcceptanceRuleRow {
  id: AcceptanceRuleId
  gate: AcceptanceGate
  severity: CheckSeverity
  label: LocalizedText
}

export const ACCEPTANCE_RULES: readonly AcceptanceRuleRow[] = [
  { id: 'QG-GEO-01', gate: 'A', severity: 'block', label: { zh: '模型文件可正常解析', en: 'Model file parses', ja: 'モデルファイルを正常に解析できる' } },
  {
    id: 'QG-GEO-02',
    gate: 'B',
    severity: 'block',
    label: { zh: 'LOD0 三角面数不超过预算上限', en: 'LOD0 triangle count within the budget maximum', ja: 'LOD0 のポリゴン数が予算の上限以内' }
  },
  {
    id: 'QG-GEO-03',
    gate: 'B',
    severity: 'block',
    label: { zh: '移动端/一体机/Web：单个网格顶点数不超过 65,535', en: 'Mobile / standalone VR / Web: at most 65,535 vertices per mesh', ja: 'モバイル / スタンドアロン VR / Web：1 メッシュあたりの頂点数が 65,535 以下' }
  },
  {
    id: 'QG-GEO-04',
    gate: 'A',
    severity: 'warn',
    label: { zh: '无零面积面、无 NaN 顶点', en: 'No degenerate triangles, no NaN vertices', ja: '面積ゼロのポリゴンや NaN の頂点がない' }
  },
  {
    id: 'QG-GEO-05',
    gate: 'A',
    severity: 'warn',
    label: { zh: '无漂浮碎片（小连通块已清理）', en: 'No floating fragments (small islands removed)', ja: '浮いた破片がない（小さな連結部分は除去済み）' }
  },
  {
    id: 'QG-GEO-06',
    gate: 'A',
    severity: 'warn',
    label: { zh: '法线朝向一致，无翻转面', en: 'Consistent normals, no flipped faces', ja: '法線の向きが揃っていて、反転した面がない' }
  },
  {
    id: 'QG-GEO-07',
    gate: 'A',
    severity: 'info',
    label: { zh: '开放边与非流形边数量', en: 'Open-edge and non-manifold-edge counts', ja: '開いたエッジと非多様体エッジの数' }
  },
  { id: 'QG-GEO-08', gate: 'B', severity: 'info', label: { zh: '细长三角形比例', en: 'Share of long thin triangles', ja: '細長い三角形の割合' } },
  {
    id: 'QG-GEO-09',
    gate: 'A',
    severity: 'warn',
    label: { zh: '应对称的物体：左右对称', en: 'For nominally symmetric objects: left and right match', ja: '左右対称であるべき物体：左右が一致' }
  },
  {
    id: 'QG-XF-01',
    gate: 'B',
    severity: 'block',
    label: {
      zh: '尺寸正确：包围盒与目标真实尺寸一致（误差 5% 内），单位为米',
      en: 'Scale correct: bounding box matches the target size within 5%, in meters',
      ja: 'サイズが正しい：バウンディングボックスが目標の実寸と一致（誤差 5% 以内）、単位はメートル'
    }
  },
  {
    id: 'QG-XF-02',
    gate: 'B',
    severity: 'block',
    label: { zh: '朝向正确：Y 轴向上，正面朝 +Z', en: 'Orientation correct: +Y up, front facing +Z', ja: '向きが正しい：Y 軸が上、正面が +Z 向き' }
  },
  {
    id: 'QG-XF-03',
    gate: 'B',
    severity: 'block',
    label: { zh: '轴心位置符合规则（底部中心 / 握持点 / 网格角点）', en: 'Pivot placed by rule (bottom center / grip / grid corner)', ja: 'ピボットが規則どおりの位置（下端中央 / 握る位置 / グリッドの角）' }
  },
  {
    id: 'QG-XF-04',
    gate: 'B',
    severity: 'warn',
    label: { zh: '落地物体底部贴地（最低点 Y=0）且底面平整', en: 'Ground objects sit on the ground (min Y = 0) with a flat base', ja: '地面に置く物体は底が接地し（最下点 Y=0）、底面が平ら' }
  },
  {
    id: 'QG-XF-05',
    gate: 'B',
    severity: 'warn',
    label: { zh: '模块化部件：尺寸对齐网格', en: 'Modular pieces: dimensions snapped to the grid', ja: 'モジュラーパーツ：寸法がグリッドに揃っている' }
  },
  { id: 'QG-TEX-01', gate: 'A', severity: 'block', label: { zh: '存在 UV0 且位于 0-1 范围', en: 'UV0 exists and lies in 0-1', ja: 'UV0 があり、0〜1 の範囲内にある' } },
  {
    id: 'QG-TEX-02',
    gate: 'B',
    severity: 'block',
    label: { zh: '材质数量不超过目标平台上限', en: 'Material count within the platform maximum', ja: 'マテリアル数が対象プラットフォームの上限以内' }
  },
  {
    id: 'QG-TEX-03',
    gate: 'B',
    severity: 'block',
    label: { zh: '贴图为 2 的幂且不超过目标平台分辨率上限', en: 'Textures are power-of-two and within the platform cap', ja: 'テクスチャが 2 のべき乗で、対象プラットフォームの解像度上限以内' }
  },
  {
    id: 'QG-TEX-04',
    gate: 'B',
    severity: 'warn',
    label: {
      zh: '所需贴图齐全（基础色、法线、金属度/光滑度或遮罩图）',
      en: 'Required maps present (base color, normal, metallic/smoothness or mask map)',
      ja: '必要なマップが揃っている（ベースカラー、法線、メタリック/スムースネスまたはマスクマップ）'
    }
  },
  {
    id: 'QG-TEX-05',
    gate: 'B',
    severity: 'warn',
    label: { zh: '法线贴图有效；非金属物体金属度不过高', en: 'Normal map valid; metallic not excessive on non-metal objects', ja: '法線マップが有効で、非金属の物体でメタリックが高すぎない' }
  },
  {
    id: 'QG-TEX-06',
    gate: 'B',
    severity: 'warn',
    label: { zh: '基础色中无明显烘焙光影', en: 'No obvious baked lighting in the base color', ja: 'ベースカラーに目立つベイク済みの光と影がない' }
  },
  {
    id: 'QG-TEX-07',
    gate: 'B',
    severity: 'warn',
    label: {
      zh: '背面与侧面贴图无明显模糊、接缝或拉伸',
      en: 'No visible blur, seams or stretching on back and sides',
      ja: '背面と側面のテクスチャに目立つぼやけ、シーム、伸びがない'
    }
  },
  {
    id: 'QG-RIG-01',
    gate: 'B',
    severity: 'block',
    label: { zh: '人形角色：有蒙皮且骨骼数不少于 15', en: 'Humanoid: skinned, with at least 15 bones', ja: '人型キャラクター：スキンがあり、ボーン数が 15 以上' }
  },
  {
    id: 'QG-RIG-02',
    gate: 'B',
    severity: 'warn',
    label: { zh: '骨骼数与每顶点权重数不超过目标平台上限', en: 'Bone count and influences per vertex within platform limits', ja: 'ボーン数と頂点あたりのウェイト数が対象プラットフォームの上限以内' }
  },
  {
    id: 'QG-RIG-03',
    gate: 'B',
    severity: 'warn',
    label: { zh: '静止姿势为 A 或 T 姿势，面朝 +Z', en: 'Rest pose is A or T, facing +Z', ja: '静止ポーズが A または T ポーズで、+Z を向いている' }
  },
  {
    id: 'QG-RIG-04',
    gate: 'C',
    severity: 'warn',
    label: { zh: '测试动画播放正常，无明显穿插与撕裂', en: 'Test animation plays without obvious intersection or tearing', ja: 'テストアニメーションが正常に再生され、目立つ貫通や破れがない' }
  },
  {
    id: 'QG-LOD-01',
    gate: 'B',
    severity: 'warn',
    label: { zh: 'LOD 链已生成，每级约为上一级的 50%', en: 'LOD chain generated, each level about 50% of the previous', ja: 'LOD チェーンを生成済みで、各段階が前の段階の約 50%' }
  },
  {
    id: 'QG-COL-01',
    gate: 'B',
    severity: 'warn',
    label: { zh: '碰撞体已生成并贴合模型；凸包不超过 255 面', en: 'Collider generated and fitted; convex hull at most 255 triangles', ja: 'コライダーが生成され、モデルに合っている。凸包は 255 ポリゴン以下' }
  },
  {
    id: 'QG-FILE-01',
    gate: 'B',
    severity: 'block',
    label: { zh: '文件命名符合规范，纯 ASCII', en: 'File names follow the convention, ASCII only', ja: 'ファイル名が命名規則に沿っていて、ASCII のみ' }
  },
  { id: 'QG-FILE-02', gate: 'B', severity: 'info', label: { zh: '文件体积', en: 'File size', ja: 'ファイルサイズ' } },
  {
    id: 'QG-FILE-03',
    gate: 'B',
    severity: 'block',
    label: { zh: '已写入后处理清单与来源信息（含 AI 生成标记）', en: 'Post-processing manifest and source information written (including the AI-generated flag)', ja: '後処理マニフェストと出所の情報を書き込み済み（AI 生成フラグを含む）' }
  },
  {
    id: 'QG-VIS-01',
    gate: 'A',
    severity: 'block',
    label: { zh: '外观与参考图一致', en: 'Looks like the reference', ja: '見た目が参考画像と一致' }
  },
  {
    id: 'QG-U-01',
    gate: 'C',
    severity: 'block',
    label: { zh: 'Unity 中材质显示正常（无洋红色）', en: 'Materials render correctly in Unity (no magenta)', ja: 'Unity でマテリアルが正常に表示される（マゼンタにならない）' }
  },
  {
    id: 'QG-U-02',
    gate: 'C',
    severity: 'block',
    label: { zh: '预制体位置与旋转为 0，缩放为 1', en: 'Prefab position and rotation 0, scale 1', ja: 'プレハブの位置と回転が 0、スケールが 1' }
  },
  { id: 'QG-U-03', gate: 'C', severity: 'block', label: { zh: '导入后尺寸与预期一致', en: 'Imported size matches the expected size', ja: 'インポート後のサイズが想定と一致' } },
  { id: 'QG-U-04', gate: 'C', severity: 'warn', label: { zh: '人形 Avatar 有效', en: 'Humanoid avatar is valid', ja: 'Humanoid Avatar が有効' } },
  {
    id: 'QG-U-05',
    gate: 'C',
    severity: 'warn',
    label: { zh: '静态模型带有碰撞体，静态标记已设置', en: 'Static models have colliders and static flags set', ja: '静的モデルにコライダーがあり、Static フラグが設定済み' }
  }
]

export const ACCEPTANCE_STATS_RULES: readonly AcceptanceRuleId[] = [
  'QG-GEO-02',
  'QG-GEO-03',
  'QG-TEX-02',
  'QG-TEX-03',
  'QG-TEX-04',
  'QG-RIG-01',
  'QG-RIG-02',
  'QG-FILE-01',
  'QG-FILE-02'
]

/** Rows judged from the post-processing manifest, open while a report is `provisional`. */
export const ACCEPTANCE_MANIFEST_RULES: readonly AcceptanceRuleId[] = [
  'QG-XF-01',
  'QG-XF-03',
  'QG-XF-04',
  'QG-XF-05',
  'QG-LOD-01',
  'QG-COL-01',
  'QG-FILE-03'
]

export const ACCEPTANCE_GATE_LABELS: Record<AcceptanceGate, LocalizedText> = {
  A: { zh: '关卡 A · 生成后', en: 'Gate A · after generation', ja: 'ゲート A · 生成後' },
  B: { zh: '关卡 B · 本地后处理后', en: 'Gate B · after local post-processing', ja: 'ゲート B · ローカル後処理後' },
  C: { zh: '关卡 C · Unity 内', en: 'Gate C · inside Unity', ja: 'ゲート C · Unity 内' }
}

/** Acceptance row of each mesh issue code; null = technical report only. */
export const QUALITY_ISSUE_RULE: Record<QualityIssueCode, AcceptanceRuleId | null> = {
  'triangles.over_budget': 'QG-GEO-02',
  'vertices.high_ratio': null,
  'vertices.over_mesh_limit': 'QG-GEO-03',
  'materials.over_limit': 'QG-TEX-02',
  'materials.blend': null,
  'topology.boundary_edges': 'QG-GEO-07',
  'topology.non_manifold': 'QG-GEO-07',
  'topology.inconsistent_winding': 'QG-GEO-06',
  'topology.degenerate': 'QG-GEO-04',
  'topology.inverted': 'QG-GEO-06',
  'topology.floaters': 'QG-GEO-05',
  'attributes.missing_normals': null,
  'attributes.missing_uv': 'QG-TEX-01',
  'attributes.nan': 'QG-GEO-04',
  'uv.out_of_range': 'QG-TEX-01',
  'texture.over_size': 'QG-TEX-03',
  'texture.npot': 'QG-TEX-03',
  'texture.low_texel_density': null,
  'texture.uneven_texel_density': null,
  'bounds.implausible': null,
  'skin.too_many_bones': 'QG-RIG-02',
  'skin.too_many_influences': 'QG-RIG-02',
  'validator.errors': 'QG-GEO-01'
}

export const ACCEPTANCE_THRESHOLDS = {
  /** QG-XF-01: relative deviation from the target size */
  scaleTolerance: 0.05,
  /** QG-XF-03 / -04: pivot offset as a share of the bounding-box diagonal, and its floor in metres */
  pivotToleranceShare: 0.01,
  pivotToleranceMinMeters: 0.001,
  /** QG-XF-05: distance from a grid multiple */
  gridToleranceMeters: 0.01,
  /** QG-TEX-01: share of vertices outside 0..1 */
  uvOutOfRangeShare: 0.01,
  /** QG-RIG-01: Unity's minimum for a humanoid avatar */
  humanoidMinBones: 15,
  /** QG-RIG-02 without a preset: Unity's standard skin weights and the VRChat PC "medium" bone rank */
  genericInfluencesMax: 4,
  genericBonesMax: 256,
  /** QG-LOD-01: triangle ratio between consecutive levels */
  lodRatioMin: 0.4,
  lodRatioMax: 0.6,
  /** QG-COL-01: Unity's limit for convex mesh colliders */
  convexColliderMaxTris: 255,
  /** QG-COL-01: primitive collider size relative to the model bounds */
  colliderOversize: 1.25
} as const
