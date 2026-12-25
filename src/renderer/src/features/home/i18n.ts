export const zh = {
  hero: {
    titleLead: '一键生成 3D 模型，',
    titleAccent: '直达游戏引擎',
    lead: '输入一句话或一张图片，生成可直接用于游戏的模型，并可自动发送到 Unity。',
    entry: {
      label: '生成入口',
      sample: { lead: '示例', triangles: '{{triangles}} 三角面' },
      hd: { title: '高精度模型', description: '细节优先，最高约 200 万面，适合 3D 打印与主视觉' },
      game: { title: '游戏就绪网格', description: '低面数、干净拓扑，适合游戏与网页' }
    }
  },
  drop: {
    label: '拖入、粘贴或点击选择图片，一键生成并发送到 Unity',
    title: '拖入图片，一键生成并发送到 Unity',
    labelLibrary: '拖入、粘贴或点击选择图片，一键生成模型，保存到资产库',
    titleLibrary: '拖入图片，一键生成模型',
    over: '松开鼠标开始处理',
    hintPaste: '也可以粘贴',
    hintPick: '或点击选择图片',
    rejected: '不支持此文件格式',
    rejectedOne: '「{{name}}」不是图片或模型。请使用 PNG、JPG、WebP 图片，或 GLB、glTF、FBX、OBJ 模型。',
    rejectedMany: '有 {{count}} 个文件不是图片或模型，已跳过。',
    pastedName: '粘贴的图片',
    untitled: '未命名模型',
    listLabel: '一键生成',
    unconfigured: {
      title: '{{provider}} 尚未配置密钥',
      body: '配置密钥后即可生成，也可以先用演示服务体验流程。',
      useDemo: '改用演示服务',
      settings: '前往设置',
      switchFailed: '切换生成服务失败'
    }
  },
  target: {
    library: '仅保存到资产库',
    project: '{{name}} · {{level}}',
    choose: '生成后发送到',
    manage: '管理 Unity 项目…',
    whyOnlyOpen: '未设置默认项目，将发送到当前唯一打开的 Unity 项目',
    whyMissing: '找不到默认项目「{{name}}」。请在引擎页找回其位置，或改为仅保存到资产库',
    whyNoDefault: '尚未设置默认项目，仅保存到资产库',
    whyOff: '已选择仅保存到资产库',
    whyNoProject: '连接 Unity 后，生成的模型将自动发送到项目',
    makeDefault: '设为默认',
    libraryOnly: '仅保存到资产库',
    findAgain: '前往引擎页',
    chooseDefault: '选择默认项目',
    connect: '连接 Unity',
    sendToUnity: '改为发送到 Unity',
    changeFailed: '更改发送位置失败'
  },
  preset: {
    assetType: '资产类型',
    platform: '目标平台',
    style: '美术风格',
    triangles: 'LOD0 约 {{amount}} 三角面',
    texture: '贴图 {{px}} px',
    lods_one: '{{count}} 级 LOD',
    lods_other: '{{count}} 级 LOD',
    scope: '仅影响此图片',
    saveDefault: '设为默认预设',
    saveFailed: '保存默认预设失败'
  },
  prepare: {
    title: '正在准备图片…',
    stage: {
      fetch: '下载图片',
      decode: '读取图片',
      model: '加载抠图模型（仅首次）',
      session: '启动抠图引擎（仅首次）',
      inference: '识别主体',
      flood: '去除背景',
      refine: '优化边缘',
      frame: '构图',
      encode: '编码',
      measure: '检查图片质量',
      store: '保存到资产库'
    }
  },
  refused: {
    title: '无法使用「{{name}}」',
    titlePlain: '无法使用此图片',
    unknown: '图片处理失败。'
  },
  strip: {
    adjust: '前往工作台调整',
    dismiss: '移除',
    thumbAlt: '处理后的图片',
    name: '名称',
    namePlaceholder: '输入模型名称',
    slug: '引擎名称',
    slugHint: '引擎中的文件夹和文件名，仅限英文字母和数字，以字母开头',
    slugPinyin: '· 由名称自动转为拼音，修改名称即可更改',
    slugNumbered: {
      asset: '· 资产库已有 {{base}}，已自动编号',
      job: '· 队列中的任务将占用 {{base}}，已自动编号'
    },
    preset: '预设',
    provider: '生成服务 · 预计消耗',
    target: '发送到',
    checking: '正在预检…',
    blocked: '暂时无法生成：',
    warnings_one: '可以生成 · {{count}} 项提醒：',
    warnings_other: '可以生成 · {{count}} 项提醒：',
    ok: '可以生成',
    reduced: '原图 {{width}} × {{height}} 像素，已缩小至长边 {{side}} 像素',
    billing: {
      noCancel: '提交后云端任务无法取消，将照常计费',
      pendingOnly: '任务开始运行后无法取消，将照常计费',
      spends: '提交后开始计费'
    },
    checkFailed: '预检未完成',
    submitFailed: '提交失败',
    generate: '生成'
  },
  attention: {
    title_one: '{{count}} 个任务需要你决定',
    title_other: '{{count}} 个任务需要你决定',
    name: '「{{title}}」',
    reason: {
      submit_indeterminate: '提交结果未知，可能已计费',
      task_lost: '云端任务状态未知，可能仍在运行并计费',
      format_choice: '发送到 Unity 前需要选择模型格式',
      insufficient_credits: '积分不足，已在「{{step}}」步骤暂停，充值后可继续',
      insufficient_credits_plain: '积分不足，任务已暂停，充值后可继续',
      insufficient_credits_refused: '余额足够，但服务商拒绝了请求，已在「{{step}}」步骤暂停',
      insufficient_credits_refused_plain: '余额足够，但服务商拒绝了请求，任务已暂停'
    },
    more_one: '另有 {{count}} 个在任务队列中',
    more_other: '另有 {{count}} 个在任务队列中',
    resolve: '处理',
    openQueue: '前往任务队列'
  },
  job: {
    held: '任务已暂缓，可在任务队列中继续。',
    queued: '排队中，即将开始…',
    cancelled: '任务已取消。',
    gaveUpDelivery: '模型已保存到资产库。因未选择格式，未发送到 Unity。',
    // quickdrop/result.ts
    result: {
      library: '已保存到资产库',
      not_sent: '已保存到资产库，未发送到 Unity',
      checking: '已保存到资产库，正在核对发送结果…',
      unread: '已保存到资产库。发送结果请在「发送记录」中查看'
    },
    resolve: '处理',
    open: '在工作台打开',
    queue: '查看任务'
  },
  text: {
    placeholder: '或输入一句话描述…',
    label: '用一句话描述要生成的模型',
    submit: '前往工作台'
  },
  gallery: {
    title: '我的资产',
    count_one: '{{amount}} 个',
    count_other: '{{amount}} 个',
    all: '查看全部',
    filter: '按分类筛选',
    loadFailed: '资产列表加载失败',
    noneInCategory: '此分类下暂无资产。',
    more_one: '加载更多（剩余 {{count}} 个）',
    more_other: '加载更多（剩余 {{count}} 个）',
    favouriteFailed: '更新收藏失败',
    triangles: '{{amount}} 三角面',
    delivered_one: '已发送到 Unity {{count}} 次',
    delivered_other: '已发送到 Unity {{count}} 次',
    menu: {
      open: '在工作台打开',
      send: '发送到 Unity',
      export: '导出…',
      moveTo: '移动到文件夹',
      more: '更多操作'
    },
    moveFailed: '移动到文件夹失败',
    empty: {
      title: '资产库为空',
      generating_one: '正在生成 {{count}} 个模型',
      generating_other: '正在生成 {{count}} 个模型',
      description: '生成或导入的模型将显示在此处。',
      importDemo: '导入演示资产',
      generate: '生成第一个模型'
    }
  },
  demo: {
    failed: '导入演示资产失败',
    running: '正在导入演示资产 {{done}} / {{total}}',
    rendering: '演示资产已入库，正在渲染缩略图 {{done}} / {{total}}',
    done_one: '已导入 {{count}} 个演示资产',
    done_other: '已导入 {{count}} 个演示资产',
    someFailed_one: '{{count}} 个导入失败',
    someFailed_other: '{{count}} 个导入失败',
    someNotQueued: '部分模型加入队列失败',
    progress: '演示资产导入进度'
  }
}

export const en: typeof zh = {
  hero: {
    titleLead: 'One click to a 3D model, ',
    titleAccent: 'straight into your game engine',
    lead: 'Generate game-ready models from a sentence or an image, and send them to Unity automatically.',
    entry: {
      label: 'Ways to generate',
      sample: { lead: 'Sample', triangles: '{{triangles}} tris' },
      hd: { title: 'HD model', description: 'Detail first, up to about 2M faces. For 3D printing and key art.' },
      game: { title: 'Game-ready mesh', description: 'Low poly count, clean topology. For games and the web.' }
    }
  },
  drop: {
    label: 'Drop, paste or choose an image to generate a model and send it to Unity',
    title: 'Drop an image: one click to a model in Unity',
    labelLibrary: 'Drop, paste or choose an image to generate a model into your library',
    titleLibrary: 'Drop an image: one click to a model',
    over: 'Release to start',
    hintPaste: 'or paste with',
    hintPick: 'or click to choose an image',
    rejected: 'Unsupported file format',
    rejectedOne: '“{{name}}” is not an image or a model. Use a PNG, JPG or WebP image, or a GLB, glTF, FBX or OBJ model.',
    rejectedMany: '{{count}} files are not images or models and were skipped.',
    pastedName: 'Pasted image',
    untitled: 'Untitled model',
    listLabel: 'One-click generation',
    unconfigured: {
      title: 'No key configured for {{provider}}',
      body: 'Add a key to generate, or switch to the demo provider to try the workflow first.',
      useDemo: 'Use the demo provider',
      settings: 'Open settings',
      switchFailed: 'Could not switch the provider'
    }
  },
  target: {
    library: 'Library only',
    project: '{{name}} · {{level}}',
    choose: 'Send the result to',
    manage: 'Manage Unity projects…',
    whyOnlyOpen: 'No default project is set. Results go to the only project open in Unity',
    whyMissing: 'The default project “{{name}}” cannot be found. Find it again on the Engine page, or save results to the library only',
    whyNoDefault: 'No default project is set. Results are saved to the library only',
    whyOff: 'Set to save to the library only',
    whyNoProject: 'Once Unity is connected, generated models are sent to your project automatically',
    makeDefault: 'Make default',
    libraryOnly: 'Library only',
    findAgain: 'Open the Engine page',
    chooseDefault: 'Choose a default project',
    connect: 'Connect Unity',
    sendToUnity: 'Send to Unity instead',
    changeFailed: 'Could not change where results go'
  },
  preset: {
    assetType: 'Asset type',
    platform: 'Target platform',
    style: 'Art style',
    triangles: 'LOD0 about {{amount}} tris',
    texture: '{{px}} px textures',
    lods_one: '{{count}} LOD level',
    lods_other: '{{count}} LOD levels',
    scope: 'Applies to this image only',
    saveDefault: 'Make default',
    saveFailed: 'Could not save the default preset'
  },
  prepare: {
    title: 'Preparing the image…',
    stage: {
      fetch: 'Downloading the image',
      decode: 'Reading the image',
      model: 'Loading the matting model (first time only)',
      session: 'Starting the matting engine (first time only)',
      inference: 'Finding the subject',
      flood: 'Removing the background',
      refine: 'Refining edges',
      frame: 'Framing',
      encode: 'Encoding',
      measure: 'Checking image quality',
      store: 'Saving to the library'
    }
  },
  refused: {
    title: 'Cannot use “{{name}}”',
    titlePlain: 'Cannot use this image',
    unknown: 'The image could not be processed.'
  },
  strip: {
    adjust: 'Adjust in workspace',
    dismiss: 'Remove',
    thumbAlt: 'Prepared image',
    name: 'Name',
    namePlaceholder: 'Name the model',
    slug: 'Engine name',
    slugHint: 'Folder and file name in the engine: ASCII letters and digits, starting with a letter',
    slugPinyin: '· pinyin of the name. Change the name to change it',
    slugNumbered: {
      asset: '· the library already has {{base}}, so a number was added',
      job: '· a queued task will use {{base}}, so a number was added'
    },
    preset: 'Preset',
    provider: 'Provider · estimated cost',
    target: 'Send to',
    checking: 'Running pre-flight…',
    blocked: 'Cannot generate yet:',
    warnings_one: 'Ready · {{count}} note:',
    warnings_other: 'Ready · {{count}} notes:',
    ok: 'Ready to generate',
    reduced: 'The original is {{width}} × {{height}} px, reduced to {{side}} px on the longer side',
    billing: {
      noCancel: 'The cloud task cannot be canceled once submitted and is billed as usual',
      pendingOnly: 'The task cannot be canceled once it starts running and is billed as usual',
      spends: 'Billing starts on submission'
    },
    checkFailed: 'Pre-flight did not finish',
    submitFailed: 'Could not submit',
    generate: 'Generate'
  },
  attention: {
    title_one: '{{count}} task needs your decision',
    title_other: '{{count}} tasks need your decision',
    name: '“{{title}}”',
    reason: {
      submit_indeterminate: 'the submission result is unknown; it may have been billed',
      task_lost: 'the cloud task status is unknown; it may still be running and billed',
      format_choice: 'a model format has to be chosen before it is sent to Unity',
      insufficient_credits: 'out of credits, paused at “{{step}}”. Top up to continue',
      insufficient_credits_plain: 'out of credits and paused. Top up to continue',
      insufficient_credits_refused: 'refused by the provider although the balance was enough; paused at “{{step}}”',
      insufficient_credits_refused_plain: 'refused by the provider although the balance was enough; paused'
    },
    more_one: '{{count}} more in the task queue',
    more_other: '{{count}} more in the task queue',
    resolve: 'Resolve',
    openQueue: 'Open the task queue'
  },
  job: {
    held: 'The task is on hold. Continue it from the task queue.',
    queued: 'Queued, starting shortly…',
    cancelled: 'The task was canceled.',
    gaveUpDelivery: 'The model is in the library. No format was chosen, so it was not sent to Unity.',
    result: {
      library: 'Saved to the library',
      not_sent: 'Saved to the library, not sent to Unity',
      checking: 'Saved to the library. Checking the delivery result…',
      unread: 'Saved to the library. See the delivery history for the result'
    },
    resolve: 'Resolve',
    open: 'Open in workspace',
    queue: 'View task'
  },
  text: {
    placeholder: 'Or describe it in one sentence…',
    label: 'Describe the model to generate in one sentence',
    submit: 'Open Workspace'
  },
  gallery: {
    title: 'My assets',
    count_one: '{{amount}} asset',
    count_other: '{{amount}} assets',
    all: 'View all',
    filter: 'Filter by category',
    loadFailed: 'Could not load the assets',
    noneInCategory: 'No assets in this category yet.',
    more_one: 'Load more ({{count}} left)',
    more_other: 'Load more ({{count}} left)',
    favouriteFailed: 'Could not update the favorite',
    triangles: '{{amount}} tris',
    delivered_one: 'Sent to Unity {{count}} time',
    delivered_other: 'Sent to Unity {{count}} times',
    menu: {
      open: 'Open in workspace',
      send: 'Send to Unity',
      export: 'Export…',
      moveTo: 'Move to folder',
      more: 'More actions'
    },
    moveFailed: 'Could not move to the folder',
    empty: {
      title: 'The library is empty',
      generating_one: 'Generating {{count}} model',
      generating_other: 'Generating {{count}} models',
      description: 'Models you generate or import show up here.',
      importDemo: 'Import demo assets',
      generate: 'Generate your first model'
    }
  },
  demo: {
    failed: 'Could not import the demo assets',
    running: 'Importing demo assets {{done}} / {{total}}',
    rendering: 'Demo assets are in the library. Rendering thumbnails {{done}} / {{total}}',
    done_one: '{{count}} demo asset imported',
    done_other: '{{count}} demo assets imported',
    someFailed_one: '{{count}} import failed',
    someFailed_other: '{{count}} imports failed',
    someNotQueued: 'Some models could not be queued',
    progress: 'Demo import progress'
  }
}

export const ja: typeof zh = {
  hero: {
    titleLead: 'ワンクリックで 3D モデルを生成、',
    titleAccent: 'そのままゲームエンジンへ',
    lead: '一文または一枚の画像から、ゲームにそのまま使えるモデルを生成し、Unity に自動で送信できます。',
    entry: {
      label: '生成の入口',
      sample: {
        lead: 'サンプル',
        triangles: '{{triangles}} ポリゴン'
      },
      hd: {
        title: '高精細モデル',
        description: 'ディテール優先で最大約 200 万ポリゴン。3D プリントやキービジュアル向け'
      },
      game: {
        title: 'ゲーム向けメッシュ',
        description: '低ポリゴン数のきれいなトポロジー。ゲームや Web 向け'
      }
    }
  },
  drop: {
    label: '画像をドロップ、貼り付け、またはクリックして選択すると、生成して Unity に送信します',
    title: '画像をドロップして、ワンクリックで生成し Unity に送信',
    labelLibrary: '画像をドロップ、貼り付け、またはクリックして選択すると、モデルを生成してライブラリに保存します',
    titleLibrary: '画像をドロップして、ワンクリックでモデルを生成',
    over: 'ドロップして処理を開始',
    hintPaste: '貼り付けも可',
    hintPick: 'またはクリックして画像を選択',
    rejected: '対応していないファイル形式です',
    rejectedOne: '「{{name}}」は画像でもモデルでもありません。PNG、JPG、WebP の画像か、GLB、glTF、FBX、OBJ のモデルを使ってください。',
    rejectedMany: '画像でもモデルでもないファイルが {{count}} 件あり、スキップしました。',
    pastedName: '貼り付けた画像',
    untitled: '名称未設定のモデル',
    listLabel: 'ワンクリック生成',
    unconfigured: {
      title: '{{provider}} の API キーが未設定です',
      body: '生成するには API キーの設定が必要です。まずデモに切り替えて流れを試すこともできます。',
      useDemo: 'デモを使う',
      settings: '設定を開く',
      switchFailed: '生成サービスを切り替えられませんでした'
    }
  },
  target: {
    library: 'ライブラリにのみ保存',
    project: '{{name}} · {{level}}',
    choose: '生成後の送信先',
    manage: 'Unity プロジェクトを管理…',
    whyOnlyOpen: '既定のプロジェクトが未設定のため、Unity で開いている唯一のプロジェクトに送信します',
    whyMissing: '既定のプロジェクト「{{name}}」が見つかりません。「エンジン」ページで場所を探し直すか、ライブラリにのみ保存する設定に変えてください',
    whyNoDefault: '既定のプロジェクトが未設定のため、ライブラリにのみ保存します',
    whyOff: 'ライブラリにのみ保存する設定です',
    whyNoProject: 'Unity に接続すると、生成したモデルが自動でプロジェクトに送信されます',
    makeDefault: '既定にする',
    libraryOnly: 'ライブラリにのみ保存',
    findAgain: 'エンジンのページを開く',
    chooseDefault: '既定のプロジェクトを選択',
    connect: 'Unity に接続',
    sendToUnity: 'Unity への送信に切り替え',
    changeFailed: '送信先を変更できませんでした'
  },
  preset: {
    assetType: 'アセットの種類',
    platform: '対象プラットフォーム',
    style: 'アートスタイル',
    triangles: 'LOD0 は約 {{amount}} ポリゴン',
    texture: 'テクスチャ {{px}} px',
    lods_one: 'LOD {{count}} 段階',
    lods_other: 'LOD {{count}} 段階',
    scope: 'この画像にのみ適用されます',
    saveDefault: '既定にする',
    saveFailed: '既定のプリセットを保存できませんでした'
  },
  prepare: {
    title: '画像を準備中…',
    stage: {
      fetch: '画像をダウンロード中',
      decode: '画像を読み込み中',
      model: '切り抜きモデルを読み込み中（初回のみ）',
      session: '切り抜きエンジンを起動中（初回のみ）',
      inference: '被写体を認識中',
      flood: '背景を除去中',
      refine: '輪郭を調整中',
      frame: '構図を調整中',
      encode: 'エンコード中',
      measure: '画像の品質をチェック中',
      store: 'ライブラリに保存中'
    }
  },
  refused: {
    title: '「{{name}}」は使用できません',
    titlePlain: 'この画像は使用できません',
    unknown: '画像を処理できませんでした。'
  },
  strip: {
    adjust: 'ワークスペースで調整',
    dismiss: '取り除く',
    thumbAlt: '処理後の画像',
    name: '名前',
    namePlaceholder: 'モデルに名前を付ける',
    slug: 'エンジン名',
    slugHint: 'エンジン内のフォルダー名とファイル名です。半角英数字のみ、英字で始めてください',
    slugPinyin: '· 名前から自動でピンインに変換されます。名前を変えると変わります',
    slugNumbered: {
      asset: '· ライブラリに {{base}} が既にあるため、番号を付けました',
      job: '· キュー内のタスクが {{base}} を使うため、番号を付けました'
    },
    preset: 'プリセット',
    provider: '生成サービス · 見込み消費',
    target: '送信先',
    checking: '事前チェック中…',
    blocked: 'まだ生成できません：',
    warnings_one: '生成できます · 注意 {{count}} 件：',
    warnings_other: '生成できます · 注意 {{count}} 件：',
    ok: '生成できます',
    reduced: '元の画像は {{width}} × {{height}} px で、長辺 {{side}} px に縮小して使用します',
    billing: {
      noCancel: '送信後はクラウドタスクをキャンセルできず、通常どおり課金されます',
      pendingOnly: 'タスクは実行が始まるとキャンセルできず、通常どおり課金されます',
      spends: '送信すると課金が始まります'
    },
    checkFailed: '事前チェックが完了しませんでした',
    submitFailed: '送信できませんでした',
    generate: '生成'
  },
  attention: {
    title_one: '判断が必要なタスクが {{count}} 件あります',
    title_other: '判断が必要なタスクが {{count}} 件あります',
    name: '「{{title}}」',
    reason: {
      submit_indeterminate: '送信結果が不明で、課金されている可能性があります',
      task_lost: 'クラウドのタスクの状態が不明です。実行と課金が続いている可能性があります',
      format_choice: 'Unity に送信する前に、モデルの形式を選ぶ必要があります',
      insufficient_credits: 'クレジット不足のため「{{step}}」のステップで停止しています。チャージすると続行できます',
      insufficient_credits_plain: 'クレジット不足でタスクが一時停止しています。チャージすると続行できます',
      insufficient_credits_refused: '残高は足りていましたが、プロバイダーに拒否されたため「{{step}}」のステップで停止しています',
      insufficient_credits_refused_plain: '残高は足りていましたが、プロバイダーに拒否されたためタスクが一時停止しています'
    },
    more_one: 'ほかに {{count}} 件がタスクキューにあります',
    more_other: 'ほかに {{count}} 件がタスクキューにあります',
    resolve: '対応する',
    openQueue: 'タスクキューを開く'
  },
  job: {
    held: 'タスクは保留中です。タスクキューから続行できます。',
    queued: '待機中です。まもなく開始します…',
    cancelled: 'タスクをキャンセルしました。',
    gaveUpDelivery: 'モデルをライブラリに保存しました。形式が選択されなかったため、Unity には送信していません。',
    result: {
      library: 'ライブラリに保存しました',
      not_sent: 'ライブラリに保存しました。Unity には送信していません',
      checking: 'ライブラリに保存しました。送信結果を確認しています…',
      unread: 'ライブラリに保存しました。送信結果は「送信履歴」で確認してください'
    },
    resolve: '対応する',
    open: 'ワークスペースで開く',
    queue: 'タスクを表示'
  },
  text: {
    placeholder: 'または一文で説明してください…',
    label: '生成したいモデルを一文で説明',
    submit: 'ワークスペースへ'
  },
  gallery: {
    title: 'マイアセット',
    count_one: '{{amount}} 件',
    count_other: '{{amount}} 件',
    all: 'すべて表示',
    filter: 'カテゴリで絞り込み',
    loadFailed: 'アセットを読み込めませんでした',
    noneInCategory: 'このカテゴリにはまだアセットがありません。',
    more_one: 'さらに読み込む（残り {{count}} 件）',
    more_other: 'さらに読み込む（残り {{count}} 件）',
    favouriteFailed: 'お気に入りを更新できませんでした',
    triangles: '{{amount}} ポリゴン',
    delivered_one: 'Unity に {{count}} 回送信済み',
    delivered_other: 'Unity に {{count}} 回送信済み',
    menu: {
      open: 'ワークスペースで開く',
      send: 'Unity に送信',
      export: 'エクスポート…',
      moveTo: 'フォルダーに移動',
      more: 'その他の操作'
    },
    moveFailed: 'フォルダーに移動できませんでした',
    empty: {
      title: 'ライブラリは空です',
      generating_one: 'モデルを {{count}} 件生成しています',
      generating_other: 'モデルを {{count}} 件生成しています',
      description: '生成またはインポートしたモデルがここに表示されます。',
      importDemo: 'デモアセットをインポート',
      generate: '最初のモデルを生成'
    }
  },
  demo: {
    failed: 'デモアセットをインポートできませんでした',
    running: 'デモアセットをインポート中 {{done}} / {{total}}',
    rendering: 'デモアセットをライブラリに追加しました。サムネイルを描画中 {{done}} / {{total}}',
    done_one: 'デモアセットを {{count}} 件インポートしました',
    done_other: 'デモアセットを {{count}} 件インポートしました',
    someFailed_one: '{{count}} 件のインポートに失敗しました',
    someFailed_other: '{{count}} 件のインポートに失敗しました',
    someNotQueued: 'キューに追加できなかったモデルがあります',
    progress: 'デモアセットのインポート進捗'
  }
}
