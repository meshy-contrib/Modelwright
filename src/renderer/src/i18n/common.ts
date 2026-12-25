export const zh = {
  app: {
    name: 'Modelwright',
    tagline: '一键生成 3D 模型，直接导入游戏引擎'
  },
  nav: {
    home: '首页',
    workspace: '工作台',
    assets: '资产',
    engine: '引擎',
    settings: '设置',
    onboarding: '开始使用'
  },
  action: {
    confirm: '确定',
    cancel: '取消',
    close: '关闭',
    retry: '重试',
    delete: '删除',
    remove: '移除',
    save: '保存',
    open: '打开',
    done: '完成',
    more: '更多',
    details: '查看详情',
    hideDetails: '收起详情',
    browse: '浏览…',
    showInFolder: '在资源管理器中显示',
    clear: '清空'
  },
  toast: {
    region: '通知',
    close: '关闭通知'
  },
  // defaults of the UI kit (ui/text.ts)
  ui: {
    close: '关闭',
    confirm: '确定',
    cancel: '取消',
    dismiss: '关闭提示',
    increase: '增加',
    decrease: '减少',
    selectPlaceholder: '请选择',
    overLimit: '已超出字数上限',
    dropTitle: '拖入文件，或点击选择',
    auto: '自动',
    autoHint: '由预设自动填入',
    notifications: '通知',
    closeNotification: '关闭通知',
    estimated: '约 {{value}}'
  },
  state: {
    loading: '加载中…',
    yes: '是',
    no: '否',
    comingSoon: '即将支持'
  },
  unit: {
    credits: '积分',
    triangles: '三角面',
    faces: '面',
  },
  format: {
    approx: '约 {{value}}',
    credits: '{{amount}} 积分',
    creditsOne: '{{amount}} 积分',
    duration: {
      h: '{{h}} 小时',
      hm: '{{h}} 小时 {{m}} 分',
      m: '{{m}} 分',
      ms: '{{m}} 分 {{s}} 秒',
      s: '{{s}} 秒'
    },
    ago: {
      now: '刚刚',
      minutes: '{{count}} 分钟前',
      hours: '{{count}} 小时前',
      days: '{{count}} 天前'
    }
  },
  cost: {
    used: '已用 {{amount}}',
    usedPartial: '已知 {{amount}}，其余费用未返回',
    unreported: '费用未返回',
    free: '免费',
    money: '约合 {{amount}}',
    moneyBasis: '按 {{rate}} / 积分估算，实际以服务商账单为准',
    unknown: '费用未知',
    balance: '余额 {{amount}}',
    noBalanceApi: '该服务商不提供余额查询'
  },
  job: {
    status: {
      queued: '排队中',
      held: '已暂缓',
      running: '进行中',
      waiting_stopped: '已停止等待',
      needs_attention: '需要处理',
      succeeded: '已完成',
      failed: '失败',
      cancelled: '已取消'
    },
    kind: {
      generate: '生成',
      modelOp: '模型处理',
      postprocess: '后处理',
      deliver: '发送到 Unity',
      import: '导入'
    },
    step: {
      upload: '上传输入',
      generate: '云端生成',
      texture: '生成贴图',
      remesh: '重拓扑',
      rig: '绑定骨骼',
      animate: '生成动画',
      convert: '格式转换',
      segment: '部件分割',
      download: '下载结果',
      postprocess: '本地后处理',
      thumbnail: '渲染缩略图',
      deliver: '发送到 Unity',
      import: '导入文件',
      motions: '保存基础动作',
      bake: '烘焙动作'
    },
    stepStatus: {
      pending: '等待中',
      running: '进行中',
      waiting_stopped: '已停止等待',
      succeeded: '完成',
      failed: '失败',
      skipped: '已跳过',
      cancelled: '已取消'
    },
    stage: {
      queued: '云端排队中',
      preview: '生成预览',
      refine: '精修',
      rig_check: '检查能否绑骨',
      rig_failed: '绑骨失败，已跳过',
      upgrading: '升级 Unity 插件',
      writing: '写入文件',
      reading: '读取骨架',
      saving: '保存动作',
      saved: '已保存',
      already_saved: '版本中已有',
      baking: '烘焙动作',
      no_skeleton: '无骨架，未保存',
      not_gltf: 'FBX 绑骨，未自动保存',
      not_humanoid: '非标准人形，未保存',
      nothing_moves: '模板无法驱动此骨架，未保存',
      no_motions: '无已保存的动作，未烘焙',
      held_back: '结果未设为当前版本'
    },
    retrying: {
      timeout: '连接超时（{{host}}），正在重试（第 {{attempt}} / {{total}} 次）…',
      server: '服务器暂时无法响应（HTTP {{status}}，{{host}}），正在重试（第 {{attempt}} / {{total}} 次）…',
      network: '连接中断（{{host}}），正在重试（第 {{attempt}} / {{total}} 次）…'
    },
    queuePosition_one: '前面还有 {{count}} 个任务',
    queuePosition_other: '前面还有 {{count}} 个任务',
    stepOf: '第 {{index}}/{{total}} 步'
  },
  op: {
    text_to_3d: '文生 3D',
    image_to_3d: '图生 3D',
    multiview_to_3d: '多视图生 3D',
    texture: '贴图',
    remesh: '重拓扑',
    rig: '绑骨',
    animate: '动画',
    convert: '格式转换',
    segment: '部件分割'
  },
  delivery: {
    status: {
      pending: '等待中',
      needs_choice: '等待选择格式',
      preparing: '准备文件',
      writing: '写入项目',
      written: '已写入项目',
      notified: '已通知 Unity',
      deferred: 'Unity 稍后导入',
      imported: '已导入 Unity',
      failed: '发送失败',
      cancelled: '已取消'
    },
    level: {
      A0: '仅写入文件',
      A1: '下次刷新时导入',
      B: '实时导入'
    }
  },
  provider: {
    model3d: {
      tripo: 'Tripo',
      meshy: 'Meshy',
      hunyuan: '腾讯混元 3D',
      demo: '演示模式'
    },
    notConfigured: '未配置密钥',
    noKeyNeeded: '无需密钥'
  },
  history: {
    label: '撤销历史',
    undo: '撤销',
    redo: '重做',
    undoThat: '撤销：{{step}}',
    redoThat: '重做：{{step}}',
    steps: '历史记录',
    start: '起点',
    earlier_one: '更早的 {{count}} 步',
    earlier_other: '更早的 {{count}} 步'
  },
  folder: {
    all: '全部',
    general: '通用',
    inbox: '未归类'
  },
  category: {
    all: '全部',
    character: '角色',
    vehicle: '载具',
    creature: '生物',
    building: '建筑',
    furniture: '家具',
    prop: '道具',
    weapon: '武器',
    clothing: '服饰',
    machine: '机械',
    food: '食物',
    nature: '自然',
    abstract: '抽象'
  },
  asset: {
    flag: {
      rigged: '已绑骨',
      quad: '四边面',
      lods: 'LOD',
      collider: '碰撞体',
      rigSkipped: '未绑骨'
    },
    origin: { text: '文字生成', image: '图片生成', multiview: '多视图生成', import: '本地导入' },
    versions_one: '{{count}} 个版本',
    versions_other: '{{count}} 个版本',
    thumbnail: {
      rendering: '缩略图渲染中',
      failed: '无法渲染缩略图',
      failedHint: '无法渲染缩略图，在工作台中打开可查看原因。'
    },
    favourite: '收藏',
    unfavourite: '取消收藏'
  },
  error: {
    kind: {
      auth: { title: '密钥无效或权限不足', message: '服务商拒绝了当前密钥，请在设置中检查密钥和区域。' },
      insufficient_credits: { title: '积分不足', message: '账户余额不足，请充值后重试。' },
      rate_limited: { title: '请求过于频繁', message: '服务商限制了请求频率，稍后将自动继续。' },
      concurrency_limited: { title: '并发任务已满', message: '服务商的并发任务数已达上限，有空余名额后将自动继续。' },
      invalid_input: { title: '输入不符合要求', message: '服务商未接受本次输入，请检查图片、提示词或参数。' },
      content_policy: { title: '内容未通过审核', message: '输入内容未通过服务商的审核，请修改后重试。' },
      not_found: { title: '未找到', message: '请求的任务、文件或资产不存在，可能已被删除或已过期。' },
      expired: { title: '已过期', message: '云端任务或下载链接已过期，请重新提交。' },
      provider: { title: '服务商出错', message: '服务商返回错误，请稍后重试。' },
      network: { title: '网络连接失败', message: '无法连接服务商，请检查网络或代理设置。' },
      timeout: { title: '请求超时', message: '等待服务商响应超时，请稍后重试。' },
      submit_indeterminate: {
        title: '提交结果未知',
        message: '任务可能已提交并计费。请先在服务商控制台核对，再决定是否重新提交。'
      },
      validation: { title: '参数有误', message: '提交的内容有误，请检查后重试。' },
      io: { title: '读写文件失败', message: '读取或写入本地文件时出错，请检查磁盘空间和文件夹权限。' },
      cancelled: { title: '已取消', message: '操作已取消。' },
      internal: { title: '程序内部错误', message: '发生意外错误，请重试。如反复出现，请查看日志。' },
      unsupported: { title: '暂不支持', message: '当前版本或配置不支持此操作。' }
    },
    provider: {
      provider: '服务商',
      code: '错误码',
      httpStatus: 'HTTP 状态',
      requestId: '请求 ID',
      message: '原始信息'
    }
  }
}

export const en: typeof zh = {
  app: {
    name: 'Modelwright',
    tagline: 'One click to a 3D model, straight into your game engine'
  },
  nav: {
    home: 'Home',
    workspace: 'Workspace',
    assets: 'Assets',
    engine: 'Engine',
    settings: 'Settings',
    onboarding: 'Get started'
  },
  action: {
    confirm: 'OK',
    cancel: 'Cancel',
    close: 'Close',
    retry: 'Retry',
    delete: 'Delete',
    remove: 'Remove',
    save: 'Save',
    open: 'Open',
    done: 'Done',
    more: 'More',
    details: 'Show details',
    hideDetails: 'Hide details',
    browse: 'Browse…',
    showInFolder: 'Show in Explorer',
    clear: 'Clear'
  },
  toast: {
    region: 'Notifications',
    close: 'Dismiss notification'
  },
  ui: {
    close: 'Close',
    confirm: 'OK',
    cancel: 'Cancel',
    dismiss: 'Dismiss',
    increase: 'Increase',
    decrease: 'Decrease',
    selectPlaceholder: 'Select…',
    overLimit: 'Over the character limit',
    dropTitle: 'Drop a file here, or click to choose',
    auto: 'Auto',
    autoHint: 'Filled in by the preset',
    notifications: 'Notifications',
    closeNotification: 'Dismiss notification',
    estimated: '≈ {{value}}'
  },
  state: {
    loading: 'Loading…',
    yes: 'Yes',
    no: 'No',
    comingSoon: 'Coming soon'
  },
  unit: {
    credits: 'credits',
    triangles: 'tris',
    faces: 'faces',
  },
  format: {
    approx: '≈ {{value}}',
    credits: '{{amount}} credits',
    creditsOne: '{{amount}} credit',
    duration: {
      h: '{{h}}h',
      hm: '{{h}}h {{m}}m',
      m: '{{m}}m',
      ms: '{{m}}m {{s}}s',
      s: '{{s}}s'
    },
    ago: {
      now: 'just now',
      minutes: '{{count}} min ago',
      hours: '{{count}} h ago',
      days: '{{count}} d ago'
    }
  },
  cost: {
    used: 'Used {{amount}}',
    usedPartial: '{{amount}} known, other costs not reported',
    unreported: 'Cost not reported',
    free: 'Free',
    money: 'about {{amount}}',
    moneyBasis: 'Estimated at {{rate}} per credit; the provider’s bill has the actual amount',
    unknown: 'Cost unknown',
    balance: 'Balance {{amount}}',
    noBalanceApi: 'This provider does not report a balance'
  },
  job: {
    status: {
      queued: 'Queued',
      held: 'On hold',
      running: 'Running',
      waiting_stopped: 'Stopped waiting',
      needs_attention: 'Needs attention',
      succeeded: 'Done',
      failed: 'Failed',
      cancelled: 'Canceled'
    },
    kind: {
      generate: 'Generate',
      modelOp: 'Model op',
      postprocess: 'Post-process',
      deliver: 'Send to Unity',
      import: 'Import'
    },
    step: {
      upload: 'Upload inputs',
      generate: 'Cloud generation',
      texture: 'Texturing',
      remesh: 'Remeshing',
      rig: 'Rigging',
      animate: 'Animation',
      convert: 'Format conversion',
      segment: 'Part segmentation',
      download: 'Download result',
      postprocess: 'Local post-processing',
      thumbnail: 'Render thumbnail',
      deliver: 'Send to Unity',
      import: 'Import file',
      motions: 'Save base motions',
      bake: 'Bake motions'
    },
    stepStatus: {
      pending: 'Pending',
      running: 'Running',
      waiting_stopped: 'Stopped waiting',
      succeeded: 'Done',
      failed: 'Failed',
      skipped: 'Skipped',
      cancelled: 'Canceled'
    },
    stage: {
      queued: 'Queued at the provider',
      preview: 'Preview pass',
      refine: 'Refine pass',
      rig_check: 'Checking whether it can be rigged',
      rig_failed: 'Rigging failed, skipped',
      writing: 'Writing files',
      reading: 'Reading the skeleton',
      saving: 'Saving motions',
      saved: 'Saved',
      already_saved: 'Already in the version',
      baking: 'Baking motions',
      no_skeleton: 'No skeleton, not saved',
      not_gltf: 'FBX rig, not saved automatically',
      not_humanoid: 'Not a standard humanoid, not saved',
      nothing_moves: 'Templates cannot drive this rig, not saved',
      no_motions: 'No saved motions, nothing baked',
      held_back: 'Result not made current',
      upgrading: 'Upgrading the Unity plugin'
    },
    retrying: {
      timeout: 'Connection timed out ({{host}}), retrying ({{attempt}} / {{total}})…',
      server: 'The server is not responding (HTTP {{status}}, {{host}}), retrying ({{attempt}} / {{total}})…',
      network: 'Connection lost ({{host}}), retrying ({{attempt}} / {{total}})…'
    },
    queuePosition_one: '{{count}} task ahead',
    queuePosition_other: '{{count}} tasks ahead',
    stepOf: 'Step {{index}}/{{total}}'
  },
  op: {
    text_to_3d: 'Text to 3D',
    image_to_3d: 'Image to 3D',
    multiview_to_3d: 'Multi-view to 3D',
    texture: 'Texture',
    remesh: 'Remesh',
    rig: 'Rig',
    animate: 'Animate',
    convert: 'Convert',
    segment: 'Segment'
  },
  delivery: {
    status: {
      pending: 'Pending',
      needs_choice: 'Waiting for a format choice',
      preparing: 'Preparing files',
      writing: 'Writing to project',
      written: 'Written to project',
      notified: 'Unity notified',
      deferred: 'Unity will import later',
      imported: 'Imported in Unity',
      failed: 'Delivery failed',
      cancelled: 'Canceled'
    },
    level: {
      A0: 'Files only',
      A1: 'Imports on next refresh',
      B: 'Live import'
    }
  },
  provider: {
    model3d: {
      tripo: 'Tripo',
      meshy: 'Meshy',
      hunyuan: 'Tencent Hunyuan3D',
      demo: 'Demo mode'
    },
    notConfigured: 'No key configured',
    noKeyNeeded: 'No key needed'
  },
  history: {
    label: 'Undo history',
    undo: 'Undo',
    redo: 'Redo',
    undoThat: 'Undo: {{step}}',
    redoThat: 'Redo: {{step}}',
    steps: 'History',
    start: 'Start',
    earlier_one: '{{count}} earlier step',
    earlier_other: '{{count}} earlier steps'
  },
  folder: {
    all: 'All',
    general: 'General',
    inbox: 'Unfiled'
  },
  category: {
    all: 'All',
    character: 'Characters',
    vehicle: 'Vehicles',
    creature: 'Creatures',
    building: 'Buildings',
    furniture: 'Furniture',
    prop: 'Props',
    weapon: 'Weapons',
    clothing: 'Clothing',
    machine: 'Machines',
    food: 'Food',
    nature: 'Nature',
    abstract: 'Abstract'
  },
  asset: {
    flag: {
      rigged: 'Rigged',
      quad: 'Quads',
      lods: 'LOD',
      collider: 'Collider',
      rigSkipped: 'Not rigged'
    },
    origin: { text: 'From text', image: 'From image', multiview: 'From multi-view', import: 'Imported' },
    versions_one: '{{count}} version',
    versions_other: '{{count}} versions',
    thumbnail: {
      rendering: 'Rendering thumbnail',
      failed: "Can't render thumbnail",
      failedHint: 'Could not render the thumbnail. Open the model in the workspace to see why.'
    },
    favourite: 'Favorite',
    unfavourite: 'Remove favorite'
  },
  error: {
    kind: {
      auth: { title: 'Invalid key or missing permissions', message: 'The provider rejected the key. Check the key and region in Settings.' },
      insufficient_credits: { title: 'Not enough credits', message: 'The account balance is too low. Top up and try again.' },
      rate_limited: { title: 'Too many requests', message: 'The provider is limiting requests. They resume automatically in a moment.' },
      concurrency_limited: {
        title: 'Too many concurrent tasks',
        message: 'The provider’s limit of concurrent tasks is reached. The task continues once a slot is free.'
      },
      invalid_input: { title: 'Input rejected', message: 'The provider did not accept this input. Check the image, prompt or parameters.' },
      content_policy: { title: 'Blocked by content policy', message: 'The provider’s content policy blocked this input. Change it and try again.' },
      not_found: { title: 'Not found', message: 'The task, file or asset does not exist. It may have been deleted or expired.' },
      expired: { title: 'Expired', message: 'The cloud task or download link has expired. Submit it again.' },
      provider: { title: 'Provider error', message: 'The provider returned an error. Try again later.' },
      network: { title: 'Network error', message: 'Could not reach the provider. Check your network or proxy settings.' },
      timeout: { title: 'Timed out', message: 'The provider took too long to answer. Try again later.' },
      submit_indeterminate: {
        title: 'Submission unconfirmed',
        message: 'The task may have been submitted and billed. Check the provider console before submitting again.'
      },
      validation: { title: 'Invalid parameters', message: 'The submitted data is not valid. Check it and try again.' },
      io: { title: 'File error', message: 'Could not read or write a local file. Check disk space and folder permissions.' },
      cancelled: { title: 'Canceled', message: 'The operation was canceled.' },
      internal: { title: 'Internal error', message: 'Something unexpected happened. Try again. If it keeps happening, check the log.' },
      unsupported: { title: 'Not supported', message: 'This version or configuration does not support this operation.' }
    },
    provider: {
      provider: 'Provider',
      code: 'Code',
      httpStatus: 'HTTP status',
      requestId: 'Request ID',
      message: 'Raw message'
    }
  }
}

export const ja: typeof zh = {
  app: {
    name: 'Modelwright',
    tagline: 'ワンクリックで 3D モデルを生成し、そのままゲームエンジンへ'
  },
  nav: {
    home: 'ホーム',
    workspace: 'ワークスペース',
    assets: 'アセット',
    engine: 'エンジン',
    settings: '設定',
    onboarding: '使い始める'
  },
  action: {
    confirm: 'OK',
    cancel: 'キャンセル',
    close: '閉じる',
    retry: '再試行',
    delete: '削除',
    remove: '取り除く',
    save: '保存',
    open: '開く',
    done: '完了',
    more: 'その他',
    details: '詳細を表示',
    hideDetails: '詳細を閉じる',
    browse: '参照…',
    showInFolder: 'エクスプローラーで表示',
    clear: 'クリア'
  },
  toast: {
    region: '通知',
    close: '通知を閉じる'
  },
  ui: {
    close: '閉じる',
    confirm: 'OK',
    cancel: 'キャンセル',
    dismiss: '通知を閉じる',
    increase: '増やす',
    decrease: '減らす',
    selectPlaceholder: '選択してください',
    overLimit: '文字数の上限を超えています',
    dropTitle: 'ファイルをドロップするか、クリックして選択',
    auto: '自動',
    autoHint: 'プリセットから自動入力',
    notifications: '通知',
    closeNotification: '通知を閉じる',
    estimated: '約 {{value}}'
  },
  state: {
    loading: '読み込み中…',
    yes: 'はい',
    no: 'いいえ',
    comingSoon: '近日対応'
  },
  unit: {
    credits: 'クレジット',
    triangles: 'ポリゴン',
    faces: '面',
  },
  format: {
    approx: '約 {{value}}',
    credits: '{{amount}} クレジット',
    creditsOne: '{{amount}} クレジット',
    duration: {
      h: '{{h}} 時間',
      hm: '{{h}} 時間 {{m}} 分',
      m: '{{m}} 分',
      ms: '{{m}} 分 {{s}} 秒',
      s: '{{s}} 秒'
    },
    ago: {
      now: 'たった今',
      minutes: '{{count}} 分前',
      hours: '{{count}} 時間前',
      days: '{{count}} 日前'
    }
  },
  cost: {
    used: '使用済み {{amount}}',
    usedPartial: '判明分 {{amount}}（その他の費用は未報告）',
    unreported: '費用は未報告',
    free: '無料',
    money: '約 {{amount}} 相当',
    moneyBasis: '1 クレジットあたり {{rate}} での概算です。実際の金額はプロバイダーの請求をご確認ください。',
    unknown: '費用不明',
    balance: '残高 {{amount}}',
    noBalanceApi: 'このプロバイダーは残高照会に対応していません'
  },
  job: {
    status: {
      queued: '待機中',
      held: '保留中',
      running: '実行中',
      waiting_stopped: '待機を停止',
      needs_attention: '対応が必要',
      succeeded: '完了',
      failed: '失敗',
      cancelled: 'キャンセル済み'
    },
    kind: {
      generate: '生成',
      modelOp: 'モデル処理',
      postprocess: '後処理',
      deliver: 'Unity に送信',
      import: 'インポート'
    },
    step: {
      upload: '入力をアップロード',
      generate: 'クラウド生成',
      texture: 'テクスチャ生成',
      remesh: 'リトポロジー',
      rig: 'リギング',
      animate: 'アニメーション生成',
      convert: '形式変換',
      segment: 'パーツ分割',
      download: '結果をダウンロード',
      postprocess: 'ローカル後処理',
      thumbnail: 'サムネイルを描画',
      deliver: 'Unity に送信',
      import: 'ファイルをインポート',
      motions: '基本モーションを保存',
      bake: 'モーションをベイク'
    },
    stepStatus: {
      pending: '待機中',
      running: '実行中',
      waiting_stopped: '待機を停止',
      succeeded: '完了',
      failed: '失敗',
      skipped: 'スキップ済み',
      cancelled: 'キャンセル済み'
    },
    stage: {
      queued: 'クラウドで待機中',
      preview: 'プレビュー生成',
      refine: '仕上げ',
      rig_check: 'リギング可否をチェック中',
      rig_failed: 'リギングに失敗したためスキップしました',
      writing: 'ファイルを書き込み中',
      reading: 'スケルトンを読み込み中',
      saving: 'モーションを保存中',
      saved: '保存済み',
      already_saved: 'バージョンに保存済み',
      baking: 'モーションをベイク中',
      no_skeleton: 'スケルトンがないため保存しませんでした',
      not_gltf: 'FBX のリグのため、自動保存しませんでした',
      not_humanoid: '標準の人型ではないため保存しませんでした',
      nothing_moves: 'テンプレートでこのスケルトンを動かせないため保存しませんでした',
      no_motions: '保存済みのモーションがないためベイクしませんでした',
      held_back: '結果は現在のバージョンに設定していません',
      upgrading: 'Unity プラグインを更新中'
    },
    retrying: {
      timeout: '接続がタイムアウトしました（{{host}}）。再試行中（{{attempt}} / {{total}} 回目）…',
      server: 'サーバーが応答しません（HTTP {{status}}、{{host}}）。再試行中（{{attempt}} / {{total}} 回目）…',
      network: '接続が切れました（{{host}}）。再試行中（{{attempt}} / {{total}} 回目）…'
    },
    queuePosition_one: '前に {{count}} 件のタスクがあります',
    queuePosition_other: '前に {{count}} 件のタスクがあります',
    stepOf: 'ステップ {{index}}/{{total}}'
  },
  op: {
    text_to_3d: 'テキストから 3D',
    image_to_3d: '画像から 3D',
    multiview_to_3d: 'マルチビューから 3D',
    texture: 'テクスチャ',
    remesh: 'リトポロジー',
    rig: 'リギング',
    animate: 'アニメーション',
    convert: '形式変換',
    segment: 'パーツ分割'
  },
  delivery: {
    status: {
      pending: '待機中',
      needs_choice: '形式の選択待ち',
      preparing: 'ファイルを準備中',
      writing: 'プロジェクトに書き込み中',
      written: 'プロジェクトに書き込み済み',
      notified: 'Unity に通知済み',
      deferred: 'Unity で後からインポート',
      imported: 'Unity にインポート済み',
      failed: '送信失敗',
      cancelled: 'キャンセル済み'
    },
    level: {
      A0: 'ファイルの書き込みのみ',
      A1: 'Unity の再読み込み時にインポート',
      B: 'リアルタイムインポート'
    }
  },
  provider: {
    model3d: {
      tripo: 'Tripo',
      meshy: 'Meshy',
      hunyuan: 'Tencent Hunyuan3D',
      demo: 'デモモード'
    },
    notConfigured: 'API キー未設定',
    noKeyNeeded: 'API キー不要'
  },
  history: {
    label: '元に戻す履歴',
    undo: '元に戻す',
    redo: 'やり直す',
    undoThat: '元に戻す：{{step}}',
    redoThat: 'やり直す：{{step}}',
    steps: '履歴',
    start: '開始時点',
    earlier_one: 'それ以前の {{count}} 手順',
    earlier_other: 'それ以前の {{count}} 手順'
  },
  folder: {
    all: 'すべて',
    general: '汎用',
    inbox: '未分類'
  },
  category: {
    all: 'すべて',
    character: 'キャラクター',
    vehicle: '乗り物',
    creature: 'クリーチャー',
    building: '建物',
    furniture: '家具',
    prop: 'プロップ',
    weapon: '武器',
    clothing: '衣装',
    machine: '機械',
    food: '食べ物',
    nature: '自然',
    abstract: '抽象'
  },
  asset: {
    flag: {
      rigged: 'リギング済み',
      quad: '四角ポリゴン',
      lods: 'LOD',
      collider: 'コライダー',
      rigSkipped: 'リギングなし'
    },
    origin: {
      text: 'テキストから生成',
      image: '画像から生成',
      multiview: 'マルチビューから生成',
      import: 'ローカルからインポート'
    },
    versions_one: '{{count}} 個のバージョン',
    versions_other: '{{count}} 個のバージョン',
    thumbnail: {
      rendering: 'サムネイルを描画中',
      failed: 'サムネイルを描画できません',
      failedHint: 'サムネイルを描画できません。ワークスペースで開くと原因を確認できます。'
    },
    favourite: 'お気に入り',
    unfavourite: 'お気に入りを解除'
  },
  error: {
    kind: {
      auth: {
        title: 'API キーが無効、または権限が不足しています',
        message: 'プロバイダーが API キーを拒否しました。設定で API キーとリージョンを確認してください。'
      },
      insufficient_credits: {
        title: 'クレジット不足',
        message: 'アカウントの残高が不足しています。チャージしてからもう一度お試しください。'
      },
      rate_limited: {
        title: 'リクエストが多すぎます',
        message: 'プロバイダーがリクエスト頻度を制限しています。しばらくすると自動で再開します。'
      },
      concurrency_limited: {
        title: '同時実行タスク数の上限です',
        message: 'プロバイダーの同時実行タスク数が上限に達しました。空きができると自動で続行します。'
      },
      invalid_input: {
        title: '入力が要件を満たしていません',
        message: 'プロバイダーがこの入力を受け付けませんでした。画像、プロンプト、パラメーターを確認してください。'
      },
      content_policy: {
        title: 'コンテンツが審査を通過しませんでした',
        message: '入力内容がプロバイダーの審査を通過しませんでした。内容を変更してもう一度お試しください。'
      },
      not_found: {
        title: '見つかりません',
        message: '要求されたタスク、ファイル、アセットが存在しません。削除されたか、期限切れの可能性があります。'
      },
      expired: {
        title: '期限切れ',
        message: 'クラウドタスクまたはダウンロードリンクの期限が切れました。もう一度送信してください。'
      },
      provider: {
        title: 'プロバイダーのエラー',
        message: 'プロバイダーからエラーが返されました。しばらくしてから再試行してください。'
      },
      network: {
        title: 'ネットワーク接続エラー',
        message: 'プロバイダーに接続できません。ネットワークまたはプロキシの設定を確認してください。'
      },
      timeout: {
        title: 'リクエストがタイムアウトしました',
        message: 'プロバイダーの応答待ちがタイムアウトしました。しばらくしてから再試行してください。'
      },
      submit_indeterminate: {
        title: '送信結果が不明です',
        message: 'タスクが送信され、課金された可能性があります。プロバイダーのコンソールで確認してから、再送信するか決めてください。'
      },
      validation: {
        title: 'パラメーターが正しくありません',
        message: '送信内容に誤りがあります。確認してからもう一度お試しください。'
      },
      io: {
        title: 'ファイルの読み書きに失敗しました',
        message: 'ローカルファイルを読み書きできませんでした。ディスクの空き容量とフォルダーの権限を確認してください。'
      },
      cancelled: {
        title: 'キャンセル済み',
        message: '操作はキャンセルされました。'
      },
      internal: {
        title: '内部エラー',
        message: '予期しないエラーが発生しました。再試行してください。繰り返し発生する場合はログを確認してください。'
      },
      unsupported: {
        title: '非対応',
        message: '現在のバージョンまたは設定では、この操作に対応していません。'
      }
    },
    provider: {
      provider: 'プロバイダー',
      code: 'エラーコード',
      httpStatus: 'HTTP ステータス',
      requestId: 'リクエスト ID',
      message: '元のメッセージ'
    }
  }
}
