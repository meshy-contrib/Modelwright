export const zh = {
  viewport: {
    label: '3D 视口',
    loading: '正在加载模型…',
    loadError: {
      title: '模型加载失败',
      network: '无法读取模型文件，文件可能已被移动或删除。',
      unsupported: '无法识别该文件的格式。',
      parse: '模型文件已损坏，或包含无法解码的数据。',
      timeout: '加载超时，模型可能过大。',
      context: '显卡的 3D 渲染环境已丢失，请重试。',
      aborted: '加载已中断，请重试。',
      disposed: '查看器已关闭，请重试。'
    },
    contextLost: '3D 渲染环境暂时不可用，恢复后将自动重绘。',
    mode: {
      label: '显示模式',
      pbr: { name: 'PBR', hint: '按模型自带的材质渲染' },
      clay: { name: '白模', hint: '隐藏贴图，仅显示形体' },
      matcap: { name: 'Matcap', hint: '材质球光照，突出表面起伏' },
      normal: { name: '法线', hint: '用颜色表示法线方向' },
      basecolor: { name: '基础色', hint: '仅显示基础色，无光照' },
      uv: { name: 'UV', hint: '棋盘格贴图，检查 UV 拉伸与接缝' }
    },
    overlay: {
      label: '视图辅助',
      wireframe: '线框',
      wireframeQuad: '线框（四边面）',
      triangulated: '显示三角剖分',
      flat: '平直着色',
      grid: '地面网格',
      shadow: '地面阴影',
      lighting: '环境光',
      autoRotate: '自动旋转'
    },
    lighting: {
      title: '环境光',
      rotation: '旋转',
      intensity: '亮度',
      reset: '恢复默认'
    },
    camera: {
      label: '视角与截图',
      presets: '视角（世界坐标轴）',
      front: '正面 · 从 +Z 看',
      back: '背面 · 从 −Z 看',
      left: '左侧 · 从 −X 看',
      right: '右侧 · 从 +X 看',
      top: '顶部 · 从 +Y 看',
      threeQuarter: '四分之三',
      fit: '适应窗口',
      reset: '重置视角',
      screenshot: '截图并复制到剪贴板'
    },
    screenshot: {
      copied: '截图已复制到剪贴板',
      detail: '{{width}} × {{height}} · 透明背景 PNG',
      failed: '截图失败',
      denied: '无法写入剪贴板，请确认窗口处于前台后重试。'
    },
    model: {
      label: '模型预览',
      lodGroup: 'LOD 层级',
      lod: 'LOD{{level}}',
      lodHint: 'LOD{{level}} · {{triangles}} 三角面',
      paintLocked: '保存或结束修色后可切换',
      colliders: '碰撞体预览',
      skeleton: '显示骨骼',
      skirt: { auto: '裙摆保形：自动', off: '裙摆保形：关闭', legacy: '裙摆保形：按网格检测' }
    },
    stats: {
      title: '模型信息',
      expand: '展开模型信息',
      collapse: '收起模型信息',
      triangles: '三角面',
      vertices: '顶点',
      size: '尺寸',
      materials: '材质',
      textures: '贴图',
      textureDetail: '{{count}} 张 · 最大 {{size}} px',
      none: '无',
      fileSize: '文件大小',
      polygons: '多边形',
      polygonDetail: '四边 {{quads}} · 三角 {{triangles}}',
      polygonNgons: ' · 多边 {{ngons}}',
      bones: '骨骼',
      animations: '动画',
      lodLevels: 'LOD',
      lodRange: 'LOD0 – LOD{{last}}',
      missingTextures_one: '{{count}} 张贴图加载失败',
      missingTextures_other: '{{count}} 张贴图加载失败'
    },
    animation: {
      label: '动画播放',
      paintLocked: '结束修色后可播放动作',
      clip: '动画片段',
      play: '播放',
      pause: '暂停',
      scrub: '播放进度',
      speed: '播放速度',
      speedValue: '{{speed}}×',
      unnamed: '动画 {{index}}',
      stop: '停止并恢复绑定姿势',
      previewOf: '设计台预览：{{name}}',
      pick: '选择片段',
      source: {
        designed: '{{name}} · 已保存的动作',
        file: '{{name}} · 文件附带'
      },
      standIn: {
        badge: '文件附带',
        title: '这不是已保存的「{{name}}」',
        description: '已保存的动作无法用于此骨架，当前播放的是模型文件自带的同名片段。原因见动作设计台。',
        open: '前往动作设计台'
      },
      pose: {
        rest: '绑定姿势',
        preview: '设计台预览中',
        paused: '暂停在动画帧上',
        ended: '已播完，停在最后一帧'
      }
    },
    empty: {
      title: '从一个模型开始',
      description: '生成新模型或打开已有模型，检查网格、贴图和骨骼后发送到 Unity。',
      generate: { title: '生成新模型', description: '在左侧输入文字或拖入图片' },
      library: { title: '打开已有模型', description: '在右侧资产库中选择' },
      import: '导入本地模型',
      importHint: '支持 GLB、glTF、FBX、OBJ，也可以直接拖入文件',
      drop: '松开鼠标，导入模型或图片',
      dropFormats: '支持 GLB、glTF、FBX、OBJ 模型和图片。'
    },
    compare: {
      older: '对比版本',
      current: '当前版本',
      exit: '退出对比',
      triangles: '{{value}} 三角面'
    },
    pinned: {
      note: '正在查看历史版本 v{{index}}',
      back: '回到当前版本'
    }
  },
  job: {
    title: {
      generate: '正在生成',
      modelOp: '正在处理模型',
      postprocess: '正在本地后处理',
      deliver: '正在发送到 Unity',
      import: '正在导入模型'
    },
    queued: '排队中，即将开始',
    held: '所属批量任务已暂停，继续批量后开始',
    free: '本地处理，不消耗积分',
    cannotCancel: '此步骤即将完成，无法中断',
    failed: '任务失败',
    viewQueue: '查看任务',
    dismiss: '关闭',
    show: '查看',
    stage: {
      read: '读取模型',
      grade_before: '检查原始网格',
      clean: '清理网格',
      face: '面部平滑',
      fix_topology: '修复拓扑',
      clamp_budget: '减面',
      normalize: '调整轴心与尺寸',
      textures: '处理贴图',
      skin: '处理蒙皮权重',
      lods: '生成 LOD',
      colliders: '生成碰撞体',
      finalize: '整理节点',
      write: '写入文件',
      grade_after: '质量评级',
      exports: '导出附加格式',
      copying: '复制文件',
      inspecting: '分析模型',
      rendering: '渲染缩略图',
      wrapper: '已保留骨骼，未减面',
      kept_morphs: '已保留表情，未减面'
    }
  }
}

export const en: typeof zh = {
  viewport: {
    label: '3D viewport',
    loading: 'Loading the model…',
    loadError: {
      title: 'The model could not be loaded',
      network: 'The model file cannot be read. It may have been moved or deleted.',
      unsupported: 'The format of this file is not recognized.',
      parse: 'The model file is damaged or contains data that cannot be decoded.',
      timeout: 'Loading timed out. The model may be too large.',
      context: 'The 3D rendering context was lost. Try again.',
      aborted: 'Loading was interrupted. Try again.',
      disposed: 'The viewer was closed. Try again.'
    },
    contextLost: '3D rendering is temporarily unavailable. The view redraws once it is back.',
    mode: {
      label: 'Display mode',
      pbr: { name: 'PBR', hint: "Rendered with the model's own materials" },
      clay: { name: 'Clay', hint: 'Textures hidden, shape only' },
      matcap: { name: 'Matcap', hint: 'Material-capture lighting that brings out surface detail' },
      normal: { name: 'Normals', hint: 'Normal directions as colors' },
      basecolor: { name: 'Base color', hint: 'Base color only, unlit' },
      uv: { name: 'UV', hint: 'Checker texture for spotting UV stretching and seams' }
    },
    overlay: {
      label: 'View aids',
      wireframe: 'Wireframe',
      wireframeQuad: 'Wireframe (quads)',
      triangulated: 'Show triangulation',
      flat: 'Flat shading',
      grid: 'Ground grid',
      shadow: 'Ground shadow',
      lighting: 'Lighting',
      autoRotate: 'Auto-rotate'
    },
    lighting: {
      title: 'Lighting',
      rotation: 'Rotation',
      intensity: 'Intensity',
      reset: 'Reset'
    },
    camera: {
      label: 'View and screenshot',
      presets: 'View (world axes)',
      front: 'Front · from +Z',
      back: 'Back · from −Z',
      left: 'Left · from −X',
      right: 'Right · from +X',
      top: 'Top · from +Y',
      threeQuarter: 'Three-quarter',
      fit: 'Fit to window',
      reset: 'Reset view',
      screenshot: 'Copy a screenshot to the clipboard'
    },
    screenshot: {
      copied: 'Screenshot copied to the clipboard',
      detail: '{{width}} × {{height}} · transparent PNG',
      failed: 'The screenshot failed',
      denied: 'Could not write to the clipboard. Make sure the window is in front and try again.'
    },
    model: {
      label: 'Model preview',
      lodGroup: 'LOD level',
      lod: 'LOD{{level}}',
      lodHint: 'LOD{{level}} · {{triangles}} tris',
      paintLocked: 'Save or finish the color fix to switch',
      colliders: 'Collider preview',
      skeleton: 'Show skeleton',
      skirt: { auto: 'Skirt stabilizer: auto', off: 'Skirt stabilizer: off', legacy: 'Skirt stabilizer: detect from the mesh' }
    },
    stats: {
      title: 'Model info',
      expand: 'Show model info',
      collapse: 'Hide model info',
      triangles: 'Triangles',
      vertices: 'Vertices',
      size: 'Size',
      materials: 'Materials',
      textures: 'Textures',
      textureDetail: '{{count}} · up to {{size}} px',
      none: 'None',
      fileSize: 'File size',
      polygons: 'Polygons',
      polygonDetail: '{{quads}} quads · {{triangles}} tris',
      polygonNgons: ' · {{ngons}} n-gons',
      bones: 'Bones',
      animations: 'Animations',
      lodLevels: 'LOD',
      lodRange: 'LOD0 – LOD{{last}}',
      missingTextures_one: '{{count}} texture failed to load',
      missingTextures_other: '{{count}} textures failed to load'
    },
    animation: {
      label: 'Animation playback',
      paintLocked: 'Finish the color fix to play motions',
      clip: 'Clip',
      play: 'Play',
      pause: 'Pause',
      scrub: 'Position',
      speed: 'Playback speed',
      speedValue: '{{speed}}×',
      unnamed: 'Animation {{index}}',
      stop: 'Stop and return to the bind pose',
      previewOf: 'Studio preview: {{name}}',
      pick: 'Pick a clip',
      source: {
        designed: '{{name}} · saved motion',
        file: '{{name}} · from the file'
      },
      standIn: {
        badge: 'From the file',
        title: 'This is not the saved “{{name}}”',
        description: 'The saved motion cannot be used on this skeleton. The clip playing now has the same name and comes from the model file. See the motion studio for the reason.',
        open: 'Open the motion studio'
      },
      pose: {
        rest: 'Bind pose',
        preview: 'Studio preview',
        paused: 'Paused on a frame',
        ended: 'Played once, holding the last frame'
      }
    },
    empty: {
      title: 'Start with a model',
      description: 'Generate a model or open one you have, check its mesh, textures and skeleton, then send it to Unity.',
      generate: { title: 'Generate a model', description: 'Type a prompt or drop an image on the left' },
      library: { title: 'Open a model', description: 'Pick one from the library on the right' },
      import: 'Import a local model',
      importHint: 'GLB, glTF, FBX and OBJ. You can also drop files here',
      drop: 'Drop to add the model or image',
      dropFormats: 'Use a GLB, glTF, FBX or OBJ model, or an image.'
    },
    compare: {
      older: 'Compared version',
      current: 'Current version',
      exit: 'Stop comparing',
      triangles: '{{value}} tris'
    },
    pinned: {
      note: 'Older version v{{index}}',
      back: 'Back to current'
    }
  },
  job: {
    title: {
      generate: 'Generating',
      modelOp: 'Processing the model',
      postprocess: 'Post-processing locally',
      deliver: 'Sending to Unity',
      import: 'Importing the model'
    },
    queued: 'Queued, starting shortly',
    held: 'Its batch is paused; it starts once the batch resumes',
    free: 'Runs locally, no credits used',
    cannotCancel: 'This step is finishing and cannot be interrupted',
    failed: 'The task failed',
    viewQueue: 'View task',
    dismiss: 'Close',
    show: 'Show',
    stage: {
      read: 'Reading the model',
      grade_before: 'Checking the source mesh',
      clean: 'Cleaning the mesh',
      face: 'Smoothing the face',
      fix_topology: 'Repairing topology',
      clamp_budget: 'Reducing triangles',
      normalize: 'Setting pivot and size',
      textures: 'Processing textures',
      skin: 'Processing skin weights',
      lods: 'Building LODs',
      colliders: 'Building colliders',
      finalize: 'Tidying nodes',
      write: 'Writing files',
      grade_after: 'Grading quality',
      exports: 'Writing extra formats',
      copying: 'Copying the file',
      inspecting: 'Analyzing the model',
      rendering: 'Rendering the thumbnail',
      wrapper: 'Rig kept, triangles not reduced',
      kept_morphs: 'Expressions kept, triangles not reduced'
    }
  }
}

export const ja: typeof zh = {
  viewport: {
    label: '3D ビューポート',
    loading: 'モデルを読み込んでいます…',
    loadError: {
      title: 'モデルを読み込めませんでした',
      network: 'モデルファイルを読み取れません。移動または削除された可能性があります。',
      unsupported: 'このファイルの形式を認識できません。',
      parse: 'モデルファイルが壊れているか、デコードできないデータが含まれています。',
      timeout: '読み込みがタイムアウトしました。モデルが大きすぎる可能性があります。',
      context: 'グラフィックスの 3D レンダリング環境が失われました。再試行してください。',
      aborted: '読み込みが中断されました。再試行してください。',
      disposed: 'ビューアーが閉じられました。再試行してください。'
    },
    contextLost: '3D レンダリングが一時的に使用できません。復旧すると自動で再描画します。',
    mode: {
      label: '表示モード',
      pbr: {
        name: 'PBR',
        hint: 'モデル付属のマテリアルでレンダリング'
      },
      clay: {
        name: 'クレイ',
        hint: 'テクスチャを隠し、形状だけを表示'
      },
      matcap: {
        name: 'Matcap',
        hint: 'マテリアルキャプチャのライティングで、表面の凹凸を強調'
      },
      normal: {
        name: '法線',
        hint: '法線の向きを色で表示'
      },
      basecolor: {
        name: 'ベースカラー',
        hint: 'ベースカラーのみを表示（ライティングなし）'
      },
      uv: {
        name: 'UV',
        hint: 'チェッカーテクスチャで UV の伸びやシームを確認'
      }
    },
    overlay: {
      label: '表示補助',
      wireframe: 'ワイヤーフレーム',
      wireframeQuad: 'ワイヤーフレーム（四角ポリゴン）',
      triangulated: '三角形分割を表示',
      flat: 'フラットシェーディング',
      grid: '地面のグリッド',
      shadow: '地面の影',
      lighting: '環境ライト',
      autoRotate: '自動回転'
    },
    lighting: {
      title: '環境ライト',
      rotation: '回転',
      intensity: '明るさ',
      reset: '初期設定に戻す'
    },
    camera: {
      label: '視点とスクリーンショット',
      presets: '視点（ワールド座標軸）',
      front: '正面 · +Z から見る',
      back: '背面 · −Z から見る',
      left: '左側 · −X から見る',
      right: '右側 · +X から見る',
      top: '上面 · +Y から見る',
      threeQuarter: '斜め 45°',
      fit: 'ウィンドウに合わせる',
      reset: '視点をリセット',
      screenshot: 'スクリーンショットをクリップボードにコピー'
    },
    screenshot: {
      copied: 'スクリーンショットをクリップボードにコピーしました',
      detail: '{{width}} × {{height}} · 背景透過の PNG',
      failed: 'スクリーンショットに失敗しました',
      denied: 'クリップボードに書き込めませんでした。ウィンドウが前面にあることを確認して、再試行してください。'
    },
    model: {
      label: 'モデルのプレビュー',
      lodGroup: 'LOD レベル',
      lod: 'LOD{{level}}',
      lodHint: 'LOD{{level}} · {{triangles}} ポリゴン',
      paintLocked: '保存するか色の修正を終えると切り替えられます',
      colliders: 'コライダーのプレビュー',
      skeleton: 'ボーンを表示',
      skirt: {
        auto: 'スカートの形状維持：自動',
        off: 'スカートの形状維持：オフ',
        legacy: 'スカートの形状維持：メッシュから検出'
      }
    },
    stats: {
      title: 'モデル情報',
      expand: 'モデル情報を表示',
      collapse: 'モデル情報を閉じる',
      triangles: '三角ポリゴン',
      vertices: '頂点',
      size: 'サイズ',
      materials: 'マテリアル',
      textures: 'テクスチャ',
      textureDetail: '{{count}} 枚 · 最大 {{size}} px',
      none: 'なし',
      fileSize: 'ファイルサイズ',
      polygons: 'ポリゴン',
      polygonDetail: '四角 {{quads}} · 三角 {{triangles}}',
      polygonNgons: ' · N 角 {{ngons}}',
      bones: 'ボーン',
      animations: 'アニメーション',
      lodLevels: 'LOD',
      lodRange: 'LOD0 – LOD{{last}}',
      missingTextures_one: '{{count}} 枚のテクスチャを読み込めませんでした',
      missingTextures_other: '{{count}} 枚のテクスチャを読み込めませんでした'
    },
    animation: {
      label: 'アニメーション再生',
      paintLocked: '色の修正を終えるとモーションを再生できます',
      clip: 'クリップ',
      play: '再生',
      pause: '一時停止',
      scrub: '再生の位置',
      speed: '再生速度',
      speedValue: '{{speed}}×',
      unnamed: 'アニメーション {{index}}',
      stop: '停止してバインドポーズに戻す',
      previewOf: 'スタジオのプレビュー：{{name}}',
      pick: 'クリップ',
      source: {
        designed: '{{name}} · 保存済みのモーション',
        file: '{{name}} · ファイル付属'
      },
      standIn: {
        badge: 'ファイル付属',
        title: '保存済みの「{{name}}」ではありません',
        description: '保存済みのモーションはこのスケルトンでは使えないため、モデルファイル付属の同名クリップを再生しています。理由はモーションスタジオで確認できます。',
        open: 'モーションスタジオへ'
      },
      pose: {
        rest: 'バインドポーズ',
        preview: 'スタジオのプレビュー中',
        paused: 'アニメーションのフレームで一時停止中',
        ended: '再生が終わり、最後のフレームで停止中'
      }
    },
    empty: {
      title: 'モデルから始めましょう',
      description: '新しいモデルを生成するか既存のモデルを開き、メッシュ、テクスチャ、ボーンを確認してから Unity に送信します。',
      generate: {
        title: '新しいモデルを生成',
        description: '左側にテキストを入力するか、画像をドラッグします'
      },
      library: {
        title: '既存のモデルを開く',
        description: '右側のライブラリから選びます'
      },
      import: 'ローカルのモデルをインポート',
      importHint: 'GLB、glTF、FBX、OBJ に対応。ファイルをここにドラッグすることもできます',
      drop: 'マウスを離すとモデルまたは画像を取り込みます',
      dropFormats: 'GLB、glTF、FBX、OBJ のモデルと画像に対応しています。'
    },
    compare: {
      older: '比較するバージョン',
      current: '現在のバージョン',
      exit: '比較を終了',
      triangles: '{{value}} ポリゴン'
    },
    pinned: {
      note: '過去の v{{index}} を表示中',
      back: '現在に戻る'
    }
  },
  job: {
    title: {
      generate: '生成中',
      modelOp: 'モデルを処理中',
      postprocess: 'ローカルで後処理中',
      deliver: 'Unity に送信中',
      import: 'モデルをインポート中'
    },
    queued: '待機中です。まもなく開始します',
    held: '所属する一括タスクが一時停止中のため、再開後に開始します',
    free: 'ローカルで処理し、クレジットは消費しません',
    cannotCancel: 'このステップは仕上げ中のため、中断できません',
    failed: 'タスクが失敗しました',
    viewQueue: 'タスクを表示',
    dismiss: '閉じる',
    show: '表示',
    stage: {
      read: 'モデルを読み取り中',
      grade_before: '元のメッシュをチェック中',
      clean: 'メッシュをクリーンアップ中',
      face: '顔をスムージング中',
      fix_topology: 'トポロジーを修復中',
      clamp_budget: 'ポリゴンを削減中',
      normalize: 'ピボットとサイズを調整中',
      textures: 'テクスチャを処理中',
      skin: 'スキンウェイトを処理中',
      lods: 'LOD を生成中',
      colliders: 'コライダーを生成中',
      finalize: 'ノードを整理中',
      write: 'ファイルを書き込み中',
      grade_after: '品質を評価中',
      exports: '追加の形式を書き出し中',
      copying: 'ファイルをコピー中',
      inspecting: 'モデルを分析中',
      rendering: 'サムネイルをレンダリング中',
      wrapper: 'ボーンを保持、ポリゴン削減なし',
      kept_morphs: '表情を保持、ポリゴン削減なし'
    }
  }
}
