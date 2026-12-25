export const zh = {
  title: '预设表',
  description: '预设将「资产类型 × 目标平台 × 美术风格」换算为面数、贴图尺寸、LOD、碰撞体等参数。常用的表可在此修改。',
  tabs: {
    tris: '三角面预算',
    platforms: '平台：贴图与 LOD',
    assetTypes: '资产类型',
    styles: '美术风格',
    scale: '真实尺寸'
  },
  readOnly: '只读',
  edits_one: '{{count}} 处改动',
  edits_other: '{{count}} 处改动',
  noEdits: '均为内置默认值',
  resetAll: '全部恢复默认',
  resetAllConfirm: {
    title: '将预设表全部恢复为默认值？',
    description_one: '{{count}} 处改动将丢失，无法撤销。',
    description_other: '{{count}} 处改动将丢失，无法撤销。',
    confirm: '全部恢复默认'
  },
  resetRow: '将「{{name}}」行恢复默认',
  rowReset: '「{{name}}」行已恢复默认',
  undo: '撤销',
  edited: '已改动',
  builtin: '内置默认：{{value}}',
  loadFailed: '读取预设表失败',
  tris: {
    intro: 'LOD0 的三角面预算。「目标」提交给服务商，结果超过「上限」时由本地后处理减面。',
    layer: { label: '正在编辑', target: '目标', min: '下限', max: '上限' },
    rule: '须满足 下限 ≤ 目标 ≤ 上限。',
    assetType: '资产类型',
    cell: '{{asset}}，{{platform}}，{{layer}}',
    cellTip: '下限 {{min}} · 目标 {{target}} · 上限 {{max}}',
    elsewhere: '此格的其他数值已修改：下限 {{min}} · 目标 {{target}} · 上限 {{max}}',
    name: { target: '目标', min: '下限', max: '上限' },
    refused: {
      range: '{{typed}} 未保存：三角面数须为 {{min}}–{{max}}。',
      above: '未保存：{{layer}} {{typed}} 超过{{bound}} {{limit}}。',
      below: '未保存：{{layer}} {{typed}} 低于{{bound}} {{limit}}。',
      fix: '将{{bounds}}也改为 {{typed}}',
      and: '和'
    }
  },
  platforms: {
    intro: '贴图上限按资产体量取值（小件 S、中件 M、大件 L）。LOD 屏占比为切换到下一级的阈值。',
    platform: '平台',
    tex: '贴图上限（像素）',
    texCell: '{{platform}}，{{size}} 档贴图上限',
    lod: 'LOD 切换屏占比',
    lodStep: 'LOD{{from}}→{{to}}',
    cull: '剔除',
    lodCell: '{{platform}}，{{step}}',
    lodRule: '屏占比为模型高度占屏幕高度的百分比，从左到右依次减小。最后一项为停止绘制的阈值，0 表示永不剔除。',
    lodOrder: '须小于左侧值、大于右侧值',
    details: '平台的其他属性',
    frame: '每帧三角面',
    drawCalls: 'Draw Call',
    maps: '贴图通道',
    materials: '材质上限',
    bones: '骨骼上限',
    influences: '每顶点权重',
    maxVerts: '单网格顶点',
    unlimited: '不限',
    compression: '网格压缩',
    texel: '纹素密度',
    texelValue: '{{value}} px/m'
  },
  assetTypes: {
    intro: '资产类型决定输入图建议、是否绑骨、轴心位置、碰撞体类型、LOD 级数和默认尺寸。',
    name: '类型',
    size: '体量',
    views: '建议视图',
    rig: '绑骨',
    topology: '拓扑',
    parts: '分件',
    pivot: '轴心',
    collider: '碰撞体',
    lod: 'LOD 级数',
    scale: '默认尺寸'
  },
  styles: {
    intro: '美术风格按倍率修正面数和贴图尺寸，并决定材质做法和提示词中的风格片段。',
    name: '风格',
    triMul: '面数',
    texMul: '贴图',
    pbr: 'PBR',
    normal: '法线贴图',
    delight: '去光照',
    shading: '着色',
    prompt: '提示词片段'
  },
  scale: {
    intro: '未指定尺寸时，使用资产类型的默认真实尺寸；识别出具体物件时，使用该物件的尺寸。',
    name: '类型',
    axis: '测量项',
    default: '默认',
    subtypes: '常见物件（米）',
    grid: '吸附网格 {{value}}'
  },
  enum: {
    sizeClass: { S: '小件 S', M: '中件 M', L: '大件 L' },
    rig: { none: '不绑骨', humanoid: '人形骨骼', generic: '通用骨骼' },
    topology: { 'quad-preferred': '优先四边面', triangle: '三角面', quad: '四边面' },
    parts: {
      recommended: '建议分件',
      optional: '可分件',
      no: '不分件',
      'required-for-wheels': '车轮需分件',
      'generate-with-body': '随身体一起生成'
    },
    pivot: { 'bottom-center': '底部中心', center: '中心', grip: '握持点', 'grid-corner': '网格角点', 'keep-origin': '保持原点' },
    collider: {
      none: '无',
      box: '盒体',
      capsule: '胶囊体',
      'capsule-z': '横向胶囊体',
      'capsule-trunk': '树干胶囊体',
      sphere: '球体',
      convex: '凸包',
      'mesh-simplified': '简化网格'
    },
    axis: { height: '高度', longest: '最长边' },
    maps: { baseColor: '基础色', normal: '法线', mask: '遮罩', 'mask@half': '遮罩（半尺寸）', 'emissive?': '自发光（如有）' },
    shading: { smooth: '平滑', flat: '平直' },
    normalMap: { yes: '有', no: '无', pcOnly: '仅 PC' },
    view: { front: '正', left: '左', back: '背', right: '右' },
    yes: '是',
    no: '否'
  },
  describe: {
    asset: {
      lodNone: '无 LOD',
      lod_one: '最多 {{count}} 级 LOD',
      lod_other: '最多 {{count}} 级 LOD',
      pivot: '轴心在{{pivot}}',
      pivotKept: '轴心保持原样',
      collider: '{{collider}}碰撞体',
      noCollider: '无碰撞体',
      height: '默认高 {{size}}',
      longest: '默认最长边 {{size}}'
    },
    platform: {
      frame: '每帧三角面 {{tris}}',
      tex: '贴图上限 {{s}} / {{m}} / {{l}}',
      pbr: 'PBR',
      noPbr: '不使用 PBR',
      normal: '带法线贴图',
      noNormal: '不使用法线贴图'
    },
    style: {
      tri: '面数 ×{{value}}',
      tex: '贴图 ×{{value}}',
      pbr: 'PBR 材质',
      noPbr: '不使用 PBR',
      normalPc: '法线贴图仅 PC',
      normal: '带法线贴图',
      flat: '平直着色'
    }
  }
}

export const en: typeof zh = {
  title: 'Preset tables',
  description:
    'Presets turn “asset type × target platform × art style” into triangle counts, texture sizes, LODs, colliders and more. The most used tables can be edited here.',
  tabs: {
    tris: 'Triangle budget',
    platforms: 'Platforms: textures & LOD',
    assetTypes: 'Asset types',
    styles: 'Art styles',
    scale: 'Real-world size'
  },
  readOnly: 'Read-only',
  edits_one: '{{count}} change',
  edits_other: '{{count}} changes',
  noEdits: 'All built-in defaults',
  resetAll: 'Restore all defaults',
  resetAllConfirm: {
    title: 'Restore every preset table to its defaults?',
    description_one: 'Your {{count}} change will be lost. This cannot be undone.',
    description_other: 'Your {{count}} changes will be lost. This cannot be undone.',
    confirm: 'Restore all defaults'
  },
  resetRow: 'Restore the “{{name}}” row to its defaults',
  rowReset: 'The “{{name}}” row was restored to its defaults',
  undo: 'Undo',
  edited: 'Changed',
  builtin: 'Built-in: {{value}}',
  loadFailed: 'Could not load the preset tables',
  tris: {
    intro: 'Triangle budget for LOD0. The “target” is sent to the provider; a result above the “max” is reduced by local post-processing.',
    layer: { label: 'Editing', target: 'Target', min: 'Min', max: 'Max' },
    rule: 'min ≤ target ≤ max must hold.',
    assetType: 'Asset type',
    cell: '{{asset}}, {{platform}}, {{layer}}',
    cellTip: 'min {{min}} · target {{target}} · max {{max}}',
    elsewhere: 'Other numbers in this cell were changed: min {{min}} · target {{target}} · max {{max}}',
    name: { target: 'target', min: 'min', max: 'max' },
    refused: {
      range: '{{typed}} was not saved: the triangle count must be between {{min}} and {{max}}.',
      above: 'Not saved: {{layer}} {{typed}} is above the {{bound}} of {{limit}}.',
      below: 'Not saved: {{layer}} {{typed}} is below the {{bound}} of {{limit}}.',
      fix: 'Set the {{bounds}} to {{typed}} as well',
      and: ' and '
    }
  },
  platforms: {
    intro: 'Texture caps depend on the asset’s size class (S, M, L). LOD screen heights are the thresholds for switching to the next level.',
    platform: 'Platform',
    tex: 'Texture cap (px)',
    texCell: '{{platform}}, texture cap for size {{size}}',
    lod: 'LOD screen heights',
    lodStep: 'LOD{{from}}→{{to}}',
    cull: 'Cull',
    lodCell: '{{platform}}, {{step}}',
    lodRule: 'Screen height is the model’s height as a percentage of the screen, getting smaller from left to right. Below the last value the model is not drawn; 0 means it is never culled.',
    lodOrder: 'Must be smaller than the value on its left and larger than the one on its right',
    details: 'Other platform properties',
    frame: 'Tris per frame',
    drawCalls: 'Draw calls',
    maps: 'Texture maps',
    materials: 'Max materials',
    bones: 'Max bones',
    influences: 'Weights per vertex',
    maxVerts: 'Verts per mesh',
    unlimited: 'Unlimited',
    compression: 'Mesh compression',
    texel: 'Texel density',
    texelValue: '{{value}} px/m'
  },
  assetTypes: {
    intro: 'The asset type sets the input image advice, rigging, pivot position, collider type, number of LODs and default size.',
    name: 'Type',
    size: 'Size class',
    views: 'Views',
    rig: 'Rig',
    topology: 'Topology',
    parts: 'Parts',
    pivot: 'Pivot',
    collider: 'Collider',
    lod: 'LOD levels',
    scale: 'Default size'
  },
  styles: {
    intro: 'The art style scales triangle counts and texture sizes, and sets the material approach and the style fragment in prompts.',
    name: 'Style',
    triMul: 'Triangles',
    texMul: 'Textures',
    pbr: 'PBR',
    normal: 'Normal map',
    delight: 'De-light',
    shading: 'Shading',
    prompt: 'Prompt fragment'
  },
  scale: {
    intro: 'If no size is given, the default real-world size of the asset type is used. When a specific object is recognized, its own size is used.',
    name: 'Type',
    axis: 'Measured',
    default: 'Default',
    subtypes: 'Common objects (m)',
    grid: 'grid snap {{value}}'
  },
  enum: {
    sizeClass: { S: 'Small (S)', M: 'Medium (M)', L: 'Large (L)' },
    rig: { none: 'No rig', humanoid: 'Humanoid', generic: 'Generic' },
    topology: { 'quad-preferred': 'Quads preferred', triangle: 'Triangles', quad: 'Quads' },
    parts: {
      recommended: 'Recommended',
      optional: 'Optional',
      no: 'None',
      'required-for-wheels': 'For wheels',
      'generate-with-body': 'With the body'
    },
    pivot: { 'bottom-center': 'Bottom center', center: 'Center', grip: 'Grip', 'grid-corner': 'Grid corner', 'keep-origin': 'Keep origin' },
    collider: {
      none: 'None',
      box: 'Box',
      capsule: 'Capsule',
      'capsule-z': 'Horizontal capsule',
      'capsule-trunk': 'Trunk capsule',
      sphere: 'Sphere',
      convex: 'Convex hull',
      'mesh-simplified': 'Simplified mesh'
    },
    axis: { height: 'Height', longest: 'Longest side' },
    maps: { baseColor: 'Base color', normal: 'Normal', mask: 'Mask', 'mask@half': 'Mask (half size)', 'emissive?': 'Emission (if any)' },
    shading: { smooth: 'Smooth', flat: 'Flat' },
    normalMap: { yes: 'Yes', no: 'No', pcOnly: 'PC only' },
    view: { front: 'Front', left: 'Left', back: 'Back', right: 'Right' },
    yes: 'Yes',
    no: 'No'
  },
  describe: {
    asset: {
      lodNone: 'no LODs',
      lod_one: 'up to {{count}} LOD level',
      lod_other: 'up to {{count}} LOD levels',
      pivot: 'pivot at {{pivot}}',
      pivotKept: 'pivot left as it is',
      collider: '{{collider}} collider',
      noCollider: 'no collider',
      height: '{{size}} tall by default',
      longest: '{{size}} longest side by default'
    },
    platform: {
      frame: 'tris per frame: {{tris}}',
      tex: 'textures up to {{s}} / {{m}} / {{l}}',
      pbr: 'PBR',
      noPbr: 'no PBR',
      normal: 'normal maps',
      noNormal: 'no normal maps'
    },
    style: {
      tri: 'triangles ×{{value}}',
      tex: 'textures ×{{value}}',
      pbr: 'PBR materials',
      noPbr: 'no PBR',
      normalPc: 'normal maps on PC only',
      normal: 'normal maps',
      flat: 'flat shading'
    }
  }
}

export const ja: typeof zh = {
  title: 'プリセット表',
  description: 'プリセットは「アセットの種類 × 対象プラットフォーム × アートスタイル」を、ポリゴン数、テクスチャサイズ、LOD、コライダーなどのパラメーターに換算します。よく使う表はここで編集できます。',
  tabs: {
    tris: 'ポリゴン数の予算',
    platforms: 'プラットフォーム：テクスチャと LOD',
    assetTypes: 'アセットの種類',
    styles: 'アートスタイル',
    scale: '実寸サイズ'
  },
  readOnly: '読み取り専用',
  edits_one: '{{count}} 件の変更',
  edits_other: '{{count}} 件の変更',
  noEdits: 'すべて組み込みの初期値',
  resetAll: 'すべて初期値に戻す',
  resetAllConfirm: {
    title: 'プリセット表をすべて初期値に戻しますか？',
    description_one: '行った {{count}} 件の変更は失われ、元に戻せません。',
    description_other: '行った {{count}} 件の変更は失われ、元に戻せません。',
    confirm: 'すべて初期値に戻す'
  },
  resetRow: '「{{name}}」の行を初期値に戻す',
  rowReset: '「{{name}}」の行を初期値に戻しました',
  undo: '元に戻す',
  edited: '変更済み',
  builtin: '組み込みの初期値：{{value}}',
  loadFailed: 'プリセット表を読み込めませんでした',
  tris: {
    intro: 'LOD0 のポリゴン数の予算です。「目標」をプロバイダーに渡し、結果が「上限」を超えた場合はローカルの後処理で削減します。',
    layer: {
      label: '編集中',
      target: '目標',
      min: '下限',
      max: '上限'
    },
    rule: '下限 ≤ 目標 ≤ 上限 を満たす必要があります。',
    assetType: 'アセットの種類',
    cell: '{{asset}}、{{platform}}、{{layer}}',
    cellTip: '下限 {{min}} · 目標 {{target}} · 上限 {{max}}',
    elsewhere: 'このセルの他の数値が変更されています：下限 {{min}} · 目標 {{target}} · 上限 {{max}}',
    name: {
      target: '目標',
      min: '下限',
      max: '上限'
    },
    refused: {
      range: '{{typed}} は保存されませんでした。ポリゴン数は {{min}}–{{max}} の範囲で入力してください。',
      above: '保存されませんでした：{{layer}}の {{typed}} が{{bound}}の {{limit}} を超えています。',
      below: '保存されませんでした：{{layer}}の {{typed}} が{{bound}}の {{limit}} を下回っています。',
      fix: '{{bounds}}も {{typed}} に変更',
      and: 'と'
    }
  },
  platforms: {
    intro: 'テクスチャの上限はアセットのサイズ区分（小 S、中 M、大 L）ごとに決まります。LOD の画面占有率は、次のレベルに切り替わるしきい値です。',
    platform: 'プラットフォーム',
    tex: 'テクスチャ上限（px）',
    texCell: '{{platform}}、サイズ {{size}} のテクスチャ上限',
    lod: 'LOD 切り替えの画面占有率',
    lodStep: 'LOD{{from}}→{{to}}',
    cull: 'カリング',
    lodCell: '{{platform}}、{{step}}',
    lodRule: '画面占有率は、モデルの高さが画面の高さに占める割合（％）です。左から右へ順に小さくします。最後の値は描画をやめるしきい値で、0 にすると常に描画されます。',
    lodOrder: '左の値より小さく、右の値より大きくしてください',
    details: 'プラットフォームのその他のプロパティ',
    frame: '1 フレームあたりの三角ポリゴン',
    drawCalls: 'Draw Call',
    maps: 'テクスチャマップ',
    materials: 'マテリアル上限',
    bones: 'ボーン上限',
    influences: '頂点あたりのウェイト数',
    maxVerts: 'メッシュあたりの頂点数',
    unlimited: '無制限',
    compression: 'メッシュ圧縮',
    texel: 'テクセル密度',
    texelValue: '{{value}} px/m'
  },
  assetTypes: {
    intro: 'アセットの種類によって、入力画像の推奨、リギングの要否、ピボットの位置、使用するコライダー、LOD の段数、デフォルトのサイズが決まります。',
    name: '種類',
    size: 'サイズ区分',
    views: '推奨ビュー',
    rig: 'リギング',
    topology: 'トポロジー',
    parts: 'パーツ分け',
    pivot: 'ピボット',
    collider: 'コライダー',
    lod: 'LOD の段数',
    scale: 'デフォルトのサイズ'
  },
  styles: {
    intro: 'アートスタイルは、ポリゴン数とテクスチャサイズに倍率を掛けて補正し、マテリアルの作り方とプロンプトのスタイル部分を決めます。',
    name: 'スタイル',
    triMul: 'ポリゴン数',
    texMul: 'テクスチャ',
    pbr: 'PBR',
    normal: '法線マップ',
    delight: 'ライティング除去',
    shading: 'シェーディング',
    prompt: 'プロンプトの断片'
  },
  scale: {
    intro: 'サイズを指定しない場合は、アセットの種類ごとの既定の実寸を使います。具体的な物体を認識できたときは、その物体のサイズを使います。',
    name: '種類',
    axis: '計測する部分',
    default: 'デフォルト',
    subtypes: 'よくある物体（m）',
    grid: 'グリッドスナップ {{value}}'
  },
  enum: {
    sizeClass: {
      S: '小 S',
      M: '中 M',
      L: '大 L'
    },
    rig: {
      none: 'リギングなし',
      humanoid: 'Humanoid ボーン',
      generic: 'Generic ボーン'
    },
    topology: {
      'quad-preferred': '四角ポリゴン優先',
      triangle: '三角ポリゴン',
      quad: '四角ポリゴン'
    },
    parts: {
      recommended: 'パーツ分け推奨',
      optional: 'パーツ分け可',
      no: 'パーツ分けなし',
      'required-for-wheels': '車輪はパーツ分け',
      'generate-with-body': '本体と一緒に生成'
    },
    pivot: {
      'bottom-center': '底面の中心',
      center: '中心',
      grip: '握る位置',
      'grid-corner': 'グリッドの角',
      'keep-origin': '原点を維持'
    },
    collider: {
      none: 'なし',
      box: 'ボックス',
      capsule: 'カプセル',
      'capsule-z': '横向きカプセル',
      'capsule-trunk': '幹用カプセル',
      sphere: '球',
      convex: '凸包',
      'mesh-simplified': '簡略化メッシュ'
    },
    axis: {
      height: '高さ',
      longest: '最長辺'
    },
    maps: {
      baseColor: 'ベースカラー',
      normal: '法線',
      mask: 'マスク',
      'mask@half': 'マスク（半分のサイズ）',
      'emissive?': 'エミッション（ある場合のみ）'
    },
    shading: {
      smooth: 'スムーズ',
      flat: 'フラット'
    },
    normalMap: {
      yes: 'あり',
      no: 'なし',
      pcOnly: 'PC のみ'
    },
    view: {
      front: '正',
      left: '左',
      back: '背',
      right: '右'
    },
    yes: 'はい',
    no: 'いいえ'
  },
  describe: {
    asset: {
      lodNone: 'LOD なし',
      lod_one: '最大 {{count}} 段の LOD',
      lod_other: '最大 {{count}} 段の LOD',
      pivot: 'ピボットは{{pivot}}',
      pivotKept: 'ピボットはそのまま',
      collider: '{{collider}}コライダー',
      noCollider: 'コライダーなし',
      height: 'デフォルトの高さ {{size}}',
      longest: 'デフォルトの最長辺 {{size}}'
    },
    platform: {
      frame: '1 フレームの三角ポリゴン {{tris}}',
      tex: 'テクスチャ上限 {{s}} / {{m}} / {{l}}',
      pbr: 'PBR',
      noPbr: 'PBR なし',
      normal: '法線マップあり',
      noNormal: '法線マップなし'
    },
    style: {
      tri: 'ポリゴン数 ×{{value}}',
      tex: 'テクスチャ ×{{value}}',
      pbr: 'PBR マテリアル',
      noPbr: 'PBR なし',
      normalPc: '法線マップは PC のみ',
      normal: '法線マップあり',
      flat: 'フラットシェーディング'
    }
  }
}
