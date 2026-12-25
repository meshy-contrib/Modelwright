// Names of the findings are in IMAGE_FINDING_TEXTS (@shared/data/checklists), `.why` and `.advice` are here.

export const zh = {
  title: '图片处理',
  subtitle: '去除背景、调整构图，并检查图片是否适合生成 3D',
  forView: '{{view}}视图',
  view: {
    front: '正面',
    left: '左',
    back: '背',
    right: '右',
    top: '顶',
    bottom: '底',
    left_front: '左前',
    right_front: '右前'
  },
  stage: {
    decode: '正在读取图片…',
    store: '正在保存…',
    model: '正在加载抠图模型（仅首次）…',
    session: '正在准备抠图模型…',
    inference: 'AI 正在识别主体…',
    flood: '正在去除纯色背景…',
    refine: '正在细化边缘…',
    frame: '正在构图…',
    encode: '正在生成成品图…',
    measure: '正在检查…',
    review: 'AI 正在检查图片…'
  },
  mode: {
    label: '查看方式',
    split: '对比',
    cutout: '抠图',
    original: '原图',
    output: '成品',
    before: '原图',
    after: '抠图结果',
    outputCaption: '{{size}} × {{size}} px · {{background}}底 · 主体占 {{ratio}}',
    outputHint: '此图将发送给生成服务',
    outputStale: '正在更新成品图…',
    backdrop: '浅色棋盘格（便于查看深色主体）'
  },
  tool: {
    label: '工具',
    move: '移动画面',
    restore: '恢复笔刷：涂回误删的部分',
    erase: '擦除笔刷：擦除多余的背景',
    wand: '魔棒：点击去除颜色相近的区域',
    pick: '选主体：点击要保留的物体',
    undo: '撤销',
    redo: '重做',
    size: '笔刷',
    tolerance: '容差',
    wandMode: '魔棒点击后',
    wandSubtract: '去除',
    wandAdd: '保留',
    name: {
      move: '移动',
      restore: '恢复',
      erase: '擦除',
      wand: '魔棒',
      pick: '选主体'
    },
    hint: {
      move: '拖动平移，滚轮缩放',
      restore: '在误删的区域涂抹以恢复，半透明部分为原图',
      erase: '在多余的背景上涂抹以擦除',
      wand: '点击多余的色块或封闭的空隙，去除颜色相近的区域',
      wandAdd: '点击误删的色块，恢复颜色相近的区域',
      pick: '画面中有多个物体时，点击要保留的物体'
    }
  },
  touchUp: {
    model: '手动清理残留的背景：',
    flood: '手动去除被主体围住的空隙（如两腿之间）：',
    wand: '魔棒去除色块',
    gap: '用魔棒去除',
    erase: '擦除多余部分',
    start: '手动修边'
  },
  zoom: {
    in: '放大',
    out: '缩小',
    fit: '适应窗口',
    subject: '放大到主体',
    value: '{{percent}}%'
  },
  matting: {
    title: '抠图',
    method: '抠图方式',
    methods: {
      auto: '自动',
      flood: '纯色背景',
      u2netp: 'AI 模型',
      none: '不抠图'
    },
    methodHint: {
      auto: '纯色背景精确去除，其他背景使用 AI 模型',
      flood: '去除与图片边框同色的背景',
      u2netp: '适合杂乱的背景',
      none: '保留整张图'
    },
    used: {
      'input-alpha': '图片自带透明背景，直接使用',
      flood: '已去除纯色背景',
      u2netp: '已由 AI 模型抠图',
      none: '未抠图，使用整张图'
    },
    refine: '细化边缘',
    refineHint: '使 AI 抠图的边缘贴合轮廓',
    decontaminate: '去除背景色溢出',
    decontaminateHint: '去除边缘残留的原背景颜色',
    threshold: '主体阈值',
    thresholdHint: '不透明度低于此值的像素不计入主体',
    edge: '边缘收放',
    edgeHint: '向左收缩，去除边缘的背景色；向右扩张，恢复被裁掉的边缘',
    feather: '边缘羽化',
    px: '{{value}} px',
    cleanup: '清理碎块',
    cleanupRun: '清理',
    levels: '自动色阶',
    levelsHint: '图片偏暗或对比度低时提亮',
    rerunTitle: '重新抠图？',
    rerunBody: '重新抠图将丢失手动修改的部分。',
    rerunConfirm: '重新抠图',
    failed: '抠图失败',
    useWhole: '不抠图，使用整张图'
  },
  framing: {
    title: '构图与输出',
    auto: '自动裁剪到主体并居中',
    ratio: '主体占比',
    ratioHint: '主体长边占画布的比例。该服务商建议 {{value}}',
    size: '输出尺寸',
    sizeOption: '{{size}} px',
    sizeActual: '原图尺寸不足，实际输出 {{size}} px',
    upscale: '允许放大',
    background: '背景',
    backgrounds: {
      auto: '自动',
      white: '白',
      gray: '灰',
      black: '黑',
      transparent: '透明'
    },
    autoPicked: '已自动选择{{background}}底'
  },
  findings: {
    title: '检查结果',
    summaryNone: '没有问题',
    summaryCount_one: '{{count}} 项需要注意',
    summaryCount_other: '{{count}} 项需要注意',
    none: '未发现问题，此图可直接用于生成。',
    unchanged: '此操作未改变图片',
    pending: '正在检查…',
    fixLabel: {
      upscale: '放大到建议尺寸',
      'split-sheet': '拆分为多视图'
    },
    onView: '{{view}}视图'
  },
  finding: {
    res_below_min: '请更换为短边 1024 px 以上的图片。',
    res_subject_low: '请更换主体更大、更清晰的图片。',
    file_over_limit: '在图片编辑器中点击「完成」，将自动转换为符合要求的文件。',
    subject_touches_edge: '请更换主体完整的图片，或先用概念图的「抠出主体并补全」补全缺失部分。',
    subject_too_small: '成品图已自动裁剪到主体。',
    subject_multiple: '请用「选主体」工具点选要保留的物体，其他物体分别生成。',
    mask_empty: '请更换抠图方式，或选择「不抠图」使用整张图。',
    mask_full: '请更换抠图方式。',
    mask_uncertain: '背景为纯色时，改用「纯色背景」抠图效果更好。',
    bg_busy: '残留的背景会成为模型的一部分。请更换为纯色背景的图片，或用「魔棒」和「擦除」清理主体边缘。',
    bg_low_separation: '模型边缘可能缺失，请在「背景」中更换底色。',
    sharpness_blurry: '模型表面和贴图也会模糊，请更换对焦清晰的图片。',
    exposure_under: '贴图会偏黑，可使用「自动色阶」提亮。',
    exposure_under_levelled: '贴图会偏黑，请更换曝光正常的图片。',
    exposure_over: '过曝区域在贴图上为纯白，请更换曝光正常的图片。',
    exposure_low_contrast: '可使用「自动色阶」增强对比度。',
    lighting_cast_shadow: '点击「硬化底部边缘」去除残留阴影，也可以开启参数中的「去光照」。',
    input_looks_like_sheet: '作为单张图生成会得到多个粘连的模型，请拆分后使用多视图生成。',
    subject_extreme_aspect: '生成后请检查细长部分。',
    color_grayscale: '请先用概念图上色，或只生成不带贴图的白模。',
    geometry_perspective: '模型会随之变形，请更换为正面或 3/4 侧面、接近平视的图片。',
    pose_not_a_or_t: '请先用概念图的「A-pose」或「T-pose」调整姿势，再生成。',
    material_transparent_or_reflective: '可保留不透明的结果，在引擎中替换材质。',
    content_text_or_watermark: '请先去除，之后在引擎中用贴花添加。',
    multiview_front_missing: '请在「正面」槽位放入正面图。',
    multiview_too_few: '请补充其他方向的图片。',
    multiview_duplicate: '请更换为对应方向的图片，或清空其中一个槽位。',
    multiview_lookalike: '如为同一张图，请更换为对应方向的图片。对称角色可忽略此提示。',
    multiview_height_mismatch: '模型会变形。请在编辑器中调整「主体占比」，使各视图高度一致。',
    multiview_width_mismatch: '请检查正面与背面、左侧与右侧是否成对。',
    multiview_silhouette_mismatch: '请拖动图片调整槽位。左视图应为模型自身的左侧朝向镜头。',
    multiview_color_drift: '贴图接缝处会出现色差，请使用同一批生成或拍摄的图片。',
    multiview_swapped: '模型的左右或前后会颠倒，请拖动图片调整槽位。',
    multiview_same_side: '点击「水平镜像此视图」翻转背面或右侧视图。如果反的是正面图，请更换正面图。'
  },
  ai: {
    run: 'AI 检查',
    rerun: '重新检查',
    hint: '由大模型检查姿势、透视、透明或反光材质、文字水印',
    notConfigured: '配置支持图片输入的大模型后，可检查姿势、透视、透明材质和文字水印。',
    openSettings: '前往设置',
    failed: 'AI 检查失败',
    noReview: '大模型未返回图片检查结果，可能不支持图片输入。请在设置中指定视觉模型。',
    score: '适合度 {{score}}',
    verdict: {
      ready: '可以直接使用',
      fix: '建议先修整',
      regenerate: '建议更换图片'
    },
    problem: {
      singleSubject: '不止一个主体',
      fullyInFrame: '主体不完整',
      backgroundClean: '背景不干净',
      lightingFlat: '光照不均匀',
      lowPerspectiveDistortion: '透视畸变明显',
      poseRiggable: '姿势不适合绑骨',
      noText: '有文字或水印',
      noTransparent: '有透明或反光材质',
      noThin: '有过细的结构'
    }
  },
  footer: {
    cancel: '取消',
    done: '完成',
    output: '成品 {{size}} × {{size}} px · {{bytes}}',
    notReady: '暂时无法使用：{{reason}}',
    resumeLost: '未保留此图上次的手动修改，请重新处理。'
  },
  cancelConfirm: {
    title: '放弃本次修改？',
    body: '对抠图和构图的修改将丢失。',
    confirm: '放弃修改',
    keep: '继续编辑'
  },
  error: {
    open: '打开图片失败',
    matting: '抠图失败',
    edit: '操作失败',
    prepare: '生成成品图失败',
    save: '保存失败',
    fix: '自动修复失败'
  }
}

export const en: typeof zh = {
  title: 'Image preparation',
  subtitle: 'Remove the background, frame the subject and check whether the picture suits 3D generation',
  forView: '{{view}} view',
  view: {
    front: 'Front',
    left: 'Left',
    back: 'Back',
    right: 'Right',
    top: 'Top',
    bottom: 'Bottom',
    left_front: 'Front-left',
    right_front: 'Front-right'
  },
  stage: {
    decode: 'Reading the picture…',
    store: 'Saving…',
    model: 'Loading the matting model (first time only)…',
    session: 'Preparing the matting model…',
    inference: 'Finding the subject…',
    flood: 'Removing the plain background…',
    refine: 'Refining edges…',
    frame: 'Framing…',
    encode: 'Rendering the result…',
    measure: 'Checking…',
    review: 'The AI is reviewing the picture…'
  },
  mode: {
    label: 'View',
    split: 'Compare',
    cutout: 'Cut-out',
    original: 'Original',
    output: 'Result',
    before: 'Original',
    after: 'Cut-out',
    outputCaption: '{{size}} × {{size}} px · {{background}} background · subject fills {{ratio}}',
    outputHint: 'This is the picture the provider receives',
    outputStale: 'Updating the result…',
    backdrop: 'Light checkerboard (to see dark subjects)'
  },
  tool: {
    label: 'Tools',
    move: 'Move the view',
    restore: 'Restore brush: paint back what was removed by mistake',
    erase: 'Erase brush: wipe away left-over background',
    wand: 'Magic wand: click to remove an area of similar color',
    pick: 'Pick subject: click the object to keep',
    undo: 'Undo',
    redo: 'Redo',
    size: 'Brush',
    tolerance: 'Tolerance',
    wandMode: 'A wand click',
    wandSubtract: 'Remove',
    wandAdd: 'Keep',
    name: {
      move: 'Move',
      restore: 'Restore',
      erase: 'Erase',
      wand: 'Wand',
      pick: 'Pick'
    },
    hint: {
      move: 'Drag to pan, wheel to zoom',
      restore: 'Paint where something was removed by mistake to bring it back. The faint picture is the original',
      erase: 'Paint over left-over background to wipe it away',
      wand: 'Click a left-over patch or an enclosed gap to remove the area of similar color around it',
      wandAdd: 'Click a patch removed by mistake to bring back the area of similar color around it',
      pick: 'With several objects in the picture, click the one to keep'
    }
  },
  touchUp: {
    model: 'Clean up left-over background by hand:',
    flood: 'Remove gaps enclosed by the subject by hand, such as between the legs:',
    wand: 'Remove with the wand',
    gap: 'Remove it with the wand',
    erase: 'Erase the rest',
    start: 'Touch up by hand'
  },
  zoom: {
    in: 'Zoom in',
    out: 'Zoom out',
    fit: 'Fit to window',
    subject: 'Zoom to the subject',
    value: '{{percent}}%'
  },
  matting: {
    title: 'Background removal',
    method: 'Method',
    methods: {
      auto: 'Automatic',
      flood: 'Plain background',
      u2netp: 'AI model',
      none: 'None'
    },
    methodHint: {
      auto: 'Exact removal for a plain background, the AI model for others',
      flood: 'Removes the background that has the color of the border',
      u2netp: 'For busy backgrounds',
      none: 'Keeps the whole picture'
    },
    used: {
      'input-alpha': 'The picture already has a transparent background and is used as is',
      flood: 'Plain background removed',
      u2netp: 'Matted by the AI model',
      none: 'Not matted, the whole picture is used'
    },
    refine: 'Refine edges',
    refineHint: 'Snaps AI-matted edges to the outline',
    decontaminate: 'Remove color spill',
    decontaminateHint: 'Removes what is left of the old background color along the edge',
    threshold: 'Subject threshold',
    thresholdHint: 'Pixels less opaque than this do not count as subject',
    edge: 'Edge',
    edgeHint: 'Left shrinks the edge and trims background color, right grows it and restores a cut-off edge',
    feather: 'Feather',
    px: '{{value}} px',
    cleanup: 'Stray specks',
    cleanupRun: 'Remove',
    levels: 'Auto levels',
    levelsHint: 'Brightens a dark or flat picture',
    rerunTitle: 'Remove the background again?',
    rerunBody: 'Running background removal again discards your manual edits.',
    rerunConfirm: 'Run again',
    failed: 'Background removal failed',
    useWhole: 'Use the whole picture'
  },
  framing: {
    title: 'Framing and output',
    auto: 'Cropped to the subject and centered',
    ratio: 'Subject fill',
    ratioHint: "Share of the canvas the subject's longer side fills. This provider recommends {{value}}",
    size: 'Output size',
    sizeOption: '{{size}} px',
    sizeActual: 'The source is smaller, so the output is {{size}} px',
    upscale: 'Allow upscaling',
    background: 'Background',
    backgrounds: {
      auto: 'Auto',
      white: 'White',
      gray: 'Gray',
      black: 'Black',
      transparent: 'Transparent'
    },
    autoPicked: 'Auto picked: {{background}}'
  },
  findings: {
    title: 'Checks',
    summaryNone: 'No problems',
    summaryCount_one: '{{count}} item to review',
    summaryCount_other: '{{count}} items to review',
    none: 'No problems found. This picture can be used as is.',
    unchanged: 'This did not change the picture',
    pending: 'Checking…',
    fixLabel: {
      upscale: 'Upscale to the recommended size',
      'split-sheet': 'Split into views'
    },
    onView: '{{view}} view'
  },
  finding: {
    res_below_min: 'Use a picture of 1024 px or more on the short side.',
    res_subject_low: 'Use a picture in which the subject is larger and sharper.',
    file_over_limit: 'Click “Done” in the image editor to convert it.',
    subject_touches_edge: 'Use a picture that shows the whole subject, or complete it first with the concept edit “Extract and complete”.',
    subject_too_small: 'The result is already cropped to the subject.',
    subject_multiple: 'Click the object to keep with the “Pick” tool and generate the others separately.',
    mask_empty: 'Choose another removal method, or “None” to use the whole picture.',
    mask_full: 'Choose another removal method.',
    mask_uncertain: 'With a plain background, the “Plain background” method gives a cleaner result.',
    bg_busy: 'Left-over background becomes part of the model. Use a picture with a plain background, or clean the subject’s edge with “Wand” and “Erase”.',
    bg_low_separation: 'Parts of the model’s edge may go missing. Choose another color under “Background”.',
    sharpness_blurry: 'The surface and texture will be blurry too. Use a picture that is in focus.',
    exposure_under: 'The texture will be too dark. Use “Auto levels” to brighten it.',
    exposure_under_levelled: 'The texture will be too dark. Use a picture with normal exposure.',
    exposure_over: 'Blown-out areas are flat white on the texture. Use a picture with normal exposure.',
    exposure_low_contrast: 'Use “Auto levels” to increase the contrast.',
    lighting_cast_shadow: 'Click “Harden the bottom edge” to remove the remaining shadow, or turn on “De-light” in the parameters.',
    input_looks_like_sheet: 'Generated as a single image, it gives several models fused together. Split it and use multi-view generation.',
    subject_extreme_aspect: 'Check the thin parts after generating.',
    color_grayscale: 'Color it with a concept image first, or generate without textures.',
    geometry_perspective: 'The model will be distorted too. Use a front or three-quarter view taken at eye level.',
    pose_not_a_or_t: 'Re-pose it first with the concept edit “A-pose” or “T-pose”.',
    material_transparent_or_reflective: 'Keep the opaque result and replace the material in the engine.',
    content_text_or_watermark: 'Remove them first and add them back as decals in the engine.',
    multiview_front_missing: 'Put a front view into the “Front” slot.',
    multiview_too_few: 'Add views from other directions.',
    multiview_duplicate: 'Replace one of them with a picture of that side, or clear it.',
    multiview_lookalike: 'If they are, replace one with a picture of that side. You can ignore this for a symmetric character.',
    multiview_height_mismatch: 'The model will be distorted. Adjust “Subject fill” in the editor until the heights match.',
    multiview_width_mismatch: 'Check that front and back, and left and right, belong together.',
    multiview_silhouette_mismatch: 'Drag the pictures to the right slots. The left view shows the subject’s own left side.',
    multiview_color_drift: 'The difference will show at the texture seams. Use pictures generated or photographed together.',
    multiview_swapped: 'Left and right, or front and back, of the model would be swapped. Drag the pictures to the right slots.',
    multiview_same_side: 'Click “Mirror this view” to flip the back or right view. If the front view is the mirrored one, replace it.'
  },
  ai: {
    run: 'AI review',
    rerun: 'Review again',
    hint: 'The LLM checks pose, perspective, transparent or reflective materials, text and watermarks',
    notConfigured: 'Configure an LLM that accepts images to check pose, perspective, transparent materials, text and watermarks.',
    openSettings: 'Open settings',
    failed: 'The AI review failed',
    noReview: 'The LLM returned no image review. It may not accept images. Set a vision model in Settings.',
    score: 'Suitability {{score}}',
    verdict: {
      ready: 'Ready to use',
      fix: 'Fix it first',
      regenerate: 'Use another picture'
    },
    problem: {
      singleSubject: 'More than one subject',
      fullyInFrame: 'Subject cut off',
      backgroundClean: 'Background not clean',
      lightingFlat: 'Uneven lighting',
      lowPerspectiveDistortion: 'Strong perspective',
      poseRiggable: 'Pose unsuited to rigging',
      noText: 'Text or watermark',
      noTransparent: 'Transparent or reflective parts',
      noThin: 'Very thin structures'
    }
  },
  footer: {
    cancel: 'Cancel',
    done: 'Done',
    output: 'Result {{size}} × {{size}} px · {{bytes}}',
    notReady: 'Not usable yet: {{reason}}',
    resumeLost: 'The earlier manual edits to this picture were not kept. Process it again.'
  },
  cancelConfirm: {
    title: 'Discard these changes?',
    body: 'Your changes to the cut-out and framing will be lost.',
    confirm: 'Discard',
    keep: 'Keep editing'
  },
  error: {
    open: 'The picture could not be opened',
    matting: 'Background removal failed',
    edit: 'The operation failed',
    prepare: 'The result could not be rendered',
    save: 'Saving failed',
    fix: 'The fix failed'
  }
}

export const ja: typeof zh = {
  title: '画像の調整',
  subtitle: '背景を除去して構図を整え、この画像が 3D 生成に向いているかチェックします',
  forView: '{{view}}ビュー',
  view: {
    front: '正面',
    left: '左',
    back: '背面',
    right: '右',
    top: '上',
    bottom: '下',
    left_front: '左前',
    right_front: '右前'
  },
  stage: {
    decode: '画像を読み込み中…',
    store: '保存中…',
    model: '切り抜きモデルを読み込み中（初回のみ）…',
    session: '切り抜きモデルを準備中…',
    inference: 'AI が被写体を認識中…',
    flood: '単色の背景を除去中…',
    refine: 'エッジを調整中…',
    frame: '構図を調整中…',
    encode: '完成画像を作成中…',
    measure: 'チェック中…',
    review: 'AI が画像をチェック中…'
  },
  mode: {
    label: '表示',
    split: '比較',
    cutout: '切り抜き',
    original: '元画像',
    output: '完成',
    before: '元画像',
    after: '切り抜き結果',
    outputCaption: '{{size}} × {{size}} px · 背景 {{background}} · 被写体の占有率 {{ratio}}',
    outputHint: '生成サービスに送信される画像です',
    outputStale: '完成画像を更新中…',
    backdrop: '明るい市松模様（暗い被写体を見やすくします）'
  },
  tool: {
    label: 'ツール',
    move: '表示を移動',
    restore: '復元ブラシ：誤って消した部分を塗り戻します',
    erase: '消去ブラシ：残った背景を消します',
    wand: '魔法の杖：クリックして色の近い領域を除去します',
    pick: '被写体を選択：残したいオブジェクトをクリックします',
    undo: '元に戻す',
    redo: 'やり直す',
    size: 'ブラシ',
    tolerance: '許容値',
    wandMode: '魔法の杖でクリックしたとき',
    wandSubtract: '除去',
    wandAdd: '残す',
    name: {
      move: '移動',
      restore: '復元',
      erase: '消去',
      wand: '魔法の杖',
      pick: '被写体を選択'
    },
    hint: {
      move: 'ドラッグで移動、ホイールで拡大縮小',
      restore: '誤って消した部分をなぞると元に戻ります。薄く表示されているのが元画像です',
      erase: '残った背景をなぞって消します',
      wand: '余分な色のかたまりや閉じた隙間をクリックすると、色の近い領域が除去されます',
      wandAdd: '誤って消した色のかたまりをクリックすると、色の近い領域が元に戻ります',
      pick: '画像内に複数のオブジェクトがあるときは、残したいものをクリックします'
    }
  },
  touchUp: {
    model: '残った背景を手動で取り除きます：',
    flood: '被写体に囲まれた隙間（両脚のあいだなど）を手動で除去します：',
    wand: '魔法の杖で色のかたまりを除去',
    gap: '魔法の杖で除去',
    erase: '残りを消去',
    start: '手動で修正'
  },
  zoom: {
    in: '拡大',
    out: '縮小',
    fit: 'ウィンドウに合わせる',
    subject: '被写体に拡大',
    value: '{{percent}}%'
  },
  matting: {
    title: '背景除去',
    method: '方式',
    methods: {
      auto: '自動',
      flood: '単色の背景',
      u2netp: 'AI モデル',
      none: '切り抜かない'
    },
    methodHint: {
      auto: '単色の背景は正確に除去し、それ以外は AI モデルを使います',
      flood: '画像の外周と同じ色の背景を除去します',
      u2netp: '雑多な背景向けです',
      none: '画像全体を残します'
    },
    used: {
      'input-alpha': '画像にもともと透明な背景があるため、そのまま使います',
      flood: '単色の背景を除去しました',
      u2netp: 'AI モデルで切り抜きました',
      none: '切り抜きなし。画像全体を使います'
    },
    refine: 'エッジを調整',
    refineHint: 'AI で切り抜いたエッジを輪郭に沿わせます',
    decontaminate: '背景色のにじみを除去',
    decontaminateHint: 'エッジに残った元の背景色を取り除きます',
    threshold: '被写体のしきい値',
    thresholdHint: '不透明度がこの値より低いピクセルは被写体に含めません',
    edge: 'エッジの伸縮',
    edgeHint: '左に動かすと縮んで背景色の縁を削り、右に動かすと広がって削れたエッジを戻します',
    feather: 'エッジのぼかし',
    px: '{{value}} px',
    cleanup: '小さな破片',
    cleanupRun: '除去',
    levels: '自動レベル補正',
    levelsHint: '暗い画像やコントラストの低い画像を明るくします',
    rerunTitle: '背景除去をやり直しますか？',
    rerunBody: '背景除去をやり直すと、手動で修正した部分が失われます。',
    rerunConfirm: 'やり直す',
    failed: '背景除去に失敗しました',
    useWhole: '切り抜かず、画像全体を使う'
  },
  framing: {
    title: '構図と出力',
    auto: '被写体に合わせて自動でトリミングし、中央に配置します',
    ratio: '被写体の占有率',
    ratioHint: '被写体の長辺がキャンバスに占める割合です。このプロバイダーの推奨は {{value}} です',
    size: '出力サイズ',
    sizeOption: '{{size}} px',
    sizeActual: '元画像が小さいため、実際の出力は {{size}} px です',
    upscale: '拡大を許可',
    background: '背景',
    backgrounds: {
      auto: '自動',
      white: '白',
      gray: 'グレー',
      black: '黒',
      transparent: '透明'
    },
    autoPicked: '自動で{{background}}を選びました'
  },
  findings: {
    title: 'チェック結果',
    summaryNone: '問題なし',
    summaryCount_one: '{{count}} 件に注意が必要です',
    summaryCount_other: '{{count}} 件に注意が必要です',
    none: '問題は見つかりませんでした。この画像はそのまま生成に使えます。',
    unchanged: 'この操作では画像は変わりませんでした',
    pending: 'チェック中…',
    fixLabel: {
      upscale: '推奨サイズに拡大',
      'split-sheet': 'マルチビューに分割'
    },
    onView: '{{view}}ビュー'
  },
  finding: {
    res_below_min: '短辺が 1024 px 以上の画像に差し替えてください。',
    res_subject_low: '被写体がより大きく鮮明な画像に差し替えてください。',
    file_over_limit: '画像エディターで「完了」を押すと、要件に合うファイルに変換されます。',
    subject_touches_edge: '被写体全体が写っている画像に差し替えるか、先にコンセプト画像の「被写体を切り出して補完」で足りない部分を補ってください。',
    subject_too_small: '完成画像は被写体に合わせて自動でトリミング済みです。',
    subject_multiple: '「被写体を選択」ツールで残すものをクリックし、ほかは別々に生成してください。',
    mask_empty: '別の背景除去の方式に変えるか、「切り抜かない」を選んで画像全体を使ってください。',
    mask_full: '別の背景除去の方式に変えてください。',
    mask_uncertain: '背景が単色なら、「単色の背景」で切り抜くときれいになります。',
    bg_busy: '残った背景はモデルの一部になります。単色の背景の画像に差し替えるか、「魔法の杖」と「消去」で被写体のエッジを整えてください。',
    bg_low_separation: 'モデルのエッジが欠ける可能性があります。「背景」で別の色を選んでください。',
    sharpness_blurry: 'モデルの表面もテクスチャもぼやけます。ピントが合った画像に差し替えてください。',
    exposure_under: 'テクスチャが黒くなります。「自動レベル補正」で明るくできます。',
    exposure_under_levelled: 'テクスチャが黒くなります。露出が適正な画像に差し替えてください。',
    exposure_over: '白飛びした部分はテクスチャ上で真っ白になります。露出が適正な画像に差し替えてください。',
    exposure_low_contrast: '「自動レベル補正」でコントラストを広げられます。',
    lighting_cast_shadow: '「下端をくっきりさせる」で残った影を取り除けます。パラメーターの「ライティング除去」も有効です。',
    input_looks_like_sheet: '1 枚の画像として生成すると、複数のモデルがくっついた結果になります。分割して、マルチビューで生成してください。',
    subject_extreme_aspect: '生成後に細長い部分を確認してください。',
    color_grayscale: '先にコンセプト画像で色を付けるか、テクスチャなしで生成してください。',
    geometry_perspective: 'モデルも歪みます。正面または斜め 45 度から、ほぼ目の高さで撮った画像に差し替えてください。',
    pose_not_a_or_t: '先にコンセプト画像の「A-pose」または「T-pose」で姿勢を調整してから生成してください。',
    material_transparent_or_reflective: '不透明な結果を残し、エンジンでマテリアルを差し替えてください。',
    content_text_or_watermark: '先に取り除き、あとでエンジン側でデカールとして加えてください。',
    multiview_front_missing: '「正面」の枠に正面の画像を入れてください。',
    multiview_too_few: '別の方向の画像を追加してください。',
    multiview_duplicate: '対応する方向の画像に差し替えるか、どちらかを空にしてください。',
    multiview_lookalike: '同じ画像の場合は、対応する方向の画像に差し替えてください。左右対称のキャラクターなら、このままで構いません。',
    multiview_height_mismatch: 'モデルが歪みます。エディターで「被写体の占有率」を調整して、各ビューの高さをそろえてください。',
    multiview_width_mismatch: '正面と背面、左と右が正しい組み合わせか確認してください。',
    multiview_silhouette_mismatch: '画像をドラッグして正しい枠に入れ替えてください。左ビューは、被写体自身の左側をカメラに向けた画像です。',
    multiview_color_drift: 'テクスチャのつなぎ目に色の違いが出ます。同じ時に生成または撮影した画像をそろえてください。',
    multiview_swapped: 'モデルの左右または前後が反転します。画像をドラッグして正しい枠に入れ替えてください。',
    multiview_same_side: '「このビューを左右反転」で背面または右のビューを反転してください。正面のほうが反転している場合は、正面の画像を差し替えてください。'
  },
  ai: {
    run: 'AI チェック',
    rerun: '再チェック',
    hint: 'LLM で姿勢、パース、透明や反射のある素材、文字や透かしをチェックします',
    notConfigured: '画像入力に対応した LLM を設定すると、姿勢、パース、透明な素材、文字や透かしをチェックできます。',
    openSettings: '設定を開く',
    failed: 'AI チェックに失敗しました',
    noReview: 'LLM から画像のチェック結果が返ってきませんでした。画像入力に対応していない可能性があります。設定でビジョンモデルを指定してください。',
    score: '適合度 {{score}}',
    verdict: {
      ready: 'そのまま使えます',
      fix: '先に修正をおすすめします',
      regenerate: '別の画像への差し替えをおすすめします'
    },
    problem: {
      singleSubject: '被写体が複数あります',
      fullyInFrame: '被写体が途切れています',
      backgroundClean: '背景がきれいではありません',
      lightingFlat: 'ライティングにムラがあります',
      lowPerspectiveDistortion: 'パースの歪みが目立ちます',
      poseRiggable: 'リギングに向かない姿勢です',
      noText: '文字や透かしがあります',
      noTransparent: '透明や反射のある素材があります',
      noThin: '細すぎる構造があります'
    }
  },
  footer: {
    cancel: 'キャンセル',
    done: '完了',
    output: '完成 {{size}} × {{size}} px · {{bytes}}',
    notReady: 'まだ使えません：{{reason}}',
    resumeLost: 'この画像の前回の手動修正は保持されていません。もう一度処理してください。'
  },
  cancelConfirm: {
    title: 'この変更を破棄しますか？',
    body: '切り抜きと構図への変更は失われます。',
    confirm: '変更を破棄',
    keep: '編集を続ける'
  },
  error: {
    open: '画像を開けませんでした',
    matting: '背景除去に失敗しました',
    edit: '操作に失敗しました',
    prepare: '完成画像を作成できませんでした',
    save: '保存に失敗しました',
    fix: '自動修正に失敗しました'
  }
}
