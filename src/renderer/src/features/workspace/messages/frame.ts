export const zh = {
  modules: {
    label: '工作台模块',
    generate: { name: '生成', rail: '生成', hint: '用文字或图片生成新模型' },
    parts: { name: '拆件建模', rail: '拆件', hint: '将角色拆分为头、头发、身体等部件，分别生成后组装' },
    assemble: { name: '组装台', rail: '组装台', hint: '摆放各部件的位置，再合并为一个模型' },
    texture: { name: '贴图', rail: '贴图', hint: '修正颜色错误的区域（免费），或重新生成贴图' },
    remesh: { name: '重拓扑', rail: '重拓扑', hint: '重建网格或减面' },
    rig: { name: '绑骨动画', rail: '绑骨动画', hint: '为角色添加骨骼和动作' },
    motion: { name: '动作设计台', rail: '动作设计', hint: '调整和添加待机、行走、奔跑等动作' },
    postprocess: { name: '后处理', rail: '后处理', hint: '减面、LOD、碰撞体、轴心和尺寸（免费）' },
    playground: { name: '试机场', rail: '试机场', hint: '在小场景中操控模型，检验操作手感' },
    range: { name: '靶场', rail: '靶场', hint: '为角色配备武器进行射击，检验骨骼和动作' },
    more: '更多',
    less: '收起',
    moreHint: '拆件、组装台、重拓扑、动作设计、后处理、靶场',
    lessHint: '仅显示常用模块',
    advanced: '高级',
    advancedOff: '高级模式：关',
    advancedOffHint: '开启后显示全部模块、参数和检查明细。',
    advancedOn: '高级模式：开',
    advancedOnHint: '关闭后仅显示常用项。'
  },
  panel: {
    noModel: {
      title: '请先打开模型',
      description: '请从右侧资产库中选择，或先生成模型。',
      openAssets: '打开资产库',
      goGenerate: '前往生成'
    },
    target: '处理对象',
    loading: '正在读取模型信息…'
  },
  actionBar: {
    empty: '尚未打开模型',
    version: 'v{{index}}',
    current: '当前版本',
    notCurrent: '历史版本',
    export: '导出',
    exportHint: '导出模型文件到本地文件夹',
    send: '发送到 Unity',
    sendHint: {
      connected: '编辑器已连接：发送后立即导入',
      offline: '编辑器未连接：文件将写入项目，下次打开或刷新时导入',
      none: '尚未选择 Unity 项目，可在发送时选择'
    },
    rigSkippedHint: '绑骨失败，已按静态角色处理。可在「绑骨动画」面板重试。'
  },
  op: {
    generate: '生成',
    texture: '贴图',
    remesh: '重拓扑',
    rig: '绑骨',
    animate: '动画',
    convert: '格式转换',
    segment: '部件分割',
    postprocess: '后处理',
    import: '导入',
    texture_edit: '局部修色'
  },
  grade: {
    label: '质量评级 {{grade}}',
    none: '未评级',
    scope: {
      unprocessed: '未进行后处理，LOD 与碰撞体未检查',
      unmeasured: '尚未测量，评级为暂定'
    }
  },
  missing: {
    title: '找不到该资产',
    description: '该资产可能已被删除，或链接已失效。',
    back: '关闭'
  },
  trashed: {
    title: '「{{name}}」在回收站中',
    description: '恢复后才能继续查看、处理、导出和发送。',
    restore: '恢复',
    restored: '已恢复「{{name}}」',
    restoreFailed: '恢复失败',
    actionHint: '此资产在回收站中，请先恢复'
  },
  loadFailed: '读取资产失败'
}

export const en: typeof zh = {
  modules: {
    label: 'Workspace modules',
    generate: { name: 'Generate', rail: 'Generate', hint: 'Make a new model from text or an image' },
    parts: { name: 'Part-wise modeling', rail: 'Parts', hint: 'Split a character into head, hair, body and other parts, generate each, then assemble them' },
    assemble: { name: 'Assembly bench', rail: 'Assemble', hint: 'Place the parts, then join them into one model' },
    texture: { name: 'Texture', rail: 'Texture', hint: 'Fix wrong colors (free), or generate the texture again' },
    remesh: { name: 'Remesh', rail: 'Remesh', hint: 'Rebuild the mesh or reduce faces' },
    rig: { name: 'Rig & animate', rail: 'Rig', hint: 'Give a character a skeleton and motions' },
    motion: { name: 'Motion studio', rail: 'Motion', hint: 'Adjust and add idle, walk, run and other motions' },
    postprocess: { name: 'Post-process', rail: 'Process', hint: 'Fewer faces, LODs, collider, pivot and size (free)' },
    playground: { name: 'Playground', rail: 'Play', hint: 'Control the model in a small scene to test how it handles' },
    range: { name: 'Shooting range', rail: 'Range', hint: 'Arm the character and shoot targets to test the rig and motions' },
    more: 'More',
    less: 'Less',
    moreHint: 'Parts, Assemble, Remesh, Motion, Process, Range',
    lessHint: 'Keep only the common modules',
    advanced: 'Advanced',
    advancedOff: 'Advanced mode: off',
    advancedOffHint: 'Turn on to show every module, parameter and check.',
    advancedOn: 'Advanced mode: on',
    advancedOnHint: 'Turn off to show only common items.'
  },
  panel: {
    noModel: {
      title: 'Open a model first',
      description: 'Pick one from the library on the right, or generate one.',
      openAssets: 'Open the library',
      goGenerate: 'Generate'
    },
    target: 'Working on',
    loading: 'Reading the model…'
  },
  actionBar: {
    empty: 'No model open',
    version: 'v{{index}}',
    current: 'Current version',
    notCurrent: 'Older version',
    export: 'Export',
    exportHint: 'Export model files to a local folder',
    send: 'Send to Unity',
    sendHint: {
      connected: 'Editor connected: imported right away',
      offline: 'Editor not connected: files are written and imported on the next open or refresh',
      none: 'No Unity project chosen yet; you can pick one when sending'
    },
    rigSkippedHint: 'Rigging failed, so the model was handled as a static character. Retry it in the “Rig & animate” panel.'
  },
  op: {
    generate: 'Generate',
    texture: 'Texture',
    remesh: 'Remesh',
    rig: 'Rig',
    animate: 'Animate',
    convert: 'Convert',
    segment: 'Segment',
    postprocess: 'Post-process',
    import: 'Import',
    texture_edit: 'Color fix'
  },
  grade: {
    label: 'Quality grade {{grade}}',
    none: 'Not graded',
    scope: {
      unprocessed: 'not post-processed: LODs and collider unchecked',
      unmeasured: 'not measured yet: provisional'
    }
  },
  missing: {
    title: 'This asset cannot be found',
    description: 'It may have been deleted, or the link is no longer valid.',
    back: 'Close'
  },
  trashed: {
    title: '“{{name}}” is in the recycle bin',
    description: 'Restore it to view, process, export or send it again.',
    restore: 'Restore',
    restored: 'Restored “{{name}}”',
    restoreFailed: 'Could not restore it',
    actionHint: 'This asset is in the recycle bin; restore it first'
  },
  loadFailed: 'Could not read the asset'
}

export const ja: typeof zh = {
  modules: {
    label: 'ワークスペースのモジュール',
    generate: {
      name: '生成',
      rail: '生成',
      hint: '文章や画像から新しいモデルを作る'
    },
    parts: {
      name: 'パーツ別モデリング',
      rail: 'パーツ分け',
      hint: 'キャラクターを頭、髪、体などのパーツに分け、それぞれ生成してから組み立てる'
    },
    assemble: {
      name: '組み立て台',
      rail: '組み立て',
      hint: '各パーツを配置してから、1 つのモデルに結合する'
    },
    texture: {
      name: 'テクスチャ',
      rail: 'テクスチャ',
      hint: '色の違う部分を修正する（無料）、またはテクスチャを再生成する'
    },
    remesh: {
      name: 'リトポロジー',
      rail: 'リトポ',
      hint: 'メッシュの再構築またはポリゴン削減'
    },
    rig: {
      name: 'リグとアニメーション',
      rail: 'リグ',
      hint: 'キャラクターにボーンとモーションを付ける'
    },
    motion: {
      name: 'モーションスタジオ',
      rail: 'モーション',
      hint: '待機、歩行、走りなどのモーションを調整・追加する'
    },
    postprocess: {
      name: '後処理',
      rail: '後処理',
      hint: 'ポリゴン削減、LOD、コライダー、ピボット、サイズ（無料）'
    },
    playground: {
      name: 'プレイグラウンド',
      rail: 'プレイ',
      hint: '小さなシーンでモデルを操作して、操作感を試す'
    },
    range: {
      name: '射撃場',
      rail: '射撃場',
      hint: 'キャラクターに武器を持たせて的を撃ち、ボーンとモーションを検証する'
    },
    more: 'その他',
    less: '閉じる',
    moreHint: 'パーツ分け、組み立て台、リトポロジー、モーション、後処理、射撃場',
    lessHint: 'よく使うモジュールだけを表示',
    advanced: '詳細',
    advancedOff: '詳細モード：オフ',
    advancedOffHint: 'オンにすると、すべてのモジュール、パラメーター、チェック項目の詳細を表示します。',
    advancedOn: '詳細モード：オン',
    advancedOnHint: 'オフにすると、よく使うものだけを表示します。'
  },
  panel: {
    noModel: {
      title: '先にモデルを開いてください',
      description: '右側のライブラリから選ぶか、新しく生成してください。',
      openAssets: 'ライブラリを開く',
      goGenerate: '生成へ'
    },
    target: '処理対象',
    loading: 'モデル情報を読み込み中…'
  },
  actionBar: {
    empty: 'モデルが開かれていません',
    version: 'v{{index}}',
    current: '現在のバージョン',
    notCurrent: '過去のバージョン',
    export: 'エクスポート',
    exportHint: 'モデルファイルをローカルのフォルダーにエクスポート',
    send: 'Unity に送信',
    sendHint: {
      connected: 'エディターに接続済み：送信するとすぐにインポートされます',
      offline: 'エディターに未接続：ファイルはプロジェクトに書き込まれ、次に開いたときか更新したときにインポートされます',
      none: 'Unity プロジェクトがまだ選ばれていません。送信時に選べます'
    },
    rigSkippedHint: 'リギングに失敗したため、静的なキャラクターとして扱いました。「リグとアニメーション」パネルで再試行できます。'
  },
  op: {
    generate: '生成',
    texture: 'テクスチャ',
    remesh: 'リトポロジー',
    rig: 'リギング',
    animate: 'アニメーション',
    convert: '形式変換',
    segment: 'パーツ分割',
    postprocess: '後処理',
    import: 'インポート',
    texture_edit: '色の部分修正'
  },
  grade: {
    label: '品質評価 {{grade}}',
    none: '未評価',
    scope: {
      unprocessed: '後処理未実施：LOD とコライダーは未チェック',
      unmeasured: '未計測のため、暫定の評価です'
    }
  },
  missing: {
    title: 'このアセットが見つかりません',
    description: '削除されたか、リンクが無効になっている可能性があります。',
    back: '閉じる'
  },
  trashed: {
    title: '「{{name}}」はごみ箱にあります',
    description: '復元すると、再び表示、処理、エクスポート、送信ができるようになります。',
    restore: '復元',
    restored: '「{{name}}」を復元しました',
    restoreFailed: '復元できませんでした',
    actionHint: 'このアセットはごみ箱にあります。先に復元してください'
  },
  loadFailed: 'アセットを読み込めませんでした'
}
