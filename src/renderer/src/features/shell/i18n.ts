// Route names are in `common:nav.*`.

export const zh = {
  notices: {
    button: '最近更新与公告',
    short: '公告',
    unread: '{{count}} 条未读',
    title: '最近更新与公告',
    providers: '服务商公告',
    updates: '最近更新',
    effective: '{{date}} 生效',
    effectivePast: '{{date}} 起已生效',
    autoShow: '有新公告时启动后自动显示',
    ok: '确定',
    empty: '暂无新公告。'
  },
  nav: {
    label: '主导航'
  },
  back: {
    label: '返回上一页',
    atStart: '已是第一个页面'
  },
  leave: {
    title: '有未保存的内容',
    body: '离开此页面将丢失{{what}}。',
    bodyKept: '{{what}}将保留在工作台中，但尚未保存。',
    closeBody: '关闭窗口将丢失{{what}}。',
    closeConfirm: '放弃并关闭',
    confirm: '离开',
    keep: '留下',
    mapping: '关节映射的修改（未点击「保存修正」）',
    placement: '手动摆放',
    secret: '输入框中未保存的密钥'
  },
  queue: {
    button: '任务',
    tooltip: '任务队列',
    active_one: '{{count}} 个任务进行中',
    active_other: '{{count}} 个任务进行中',
    attention_one: '{{count}} 个任务待处理',
    attention_other: '{{count}} 个任务待处理'
  },
  bridge: {
    disconnected: 'Unity 未连接',
    off: '桥接未启动',
    more: '+{{count}}',
    unity: 'Unity {{version}}',
    tuanjie: '团结引擎 {{version}}',
    pipeline: {
      builtin: '内置管线',
      urp: 'URP',
      hdrp: 'HDRP',
      custom: '自定义管线'
    },
    state: {
      ready: '就绪',
      compiling: '编译中',
      playing: '运行中',
      importing: '导入中'
    },
    tooltip: {
      connected: '已连接 Unity 编辑器',
      disconnected: '暂无 Unity 编辑器连接。请在「引擎」页为项目安装插件，然后打开项目。',
      off: '桥接服务未运行，Unity 插件无法连接模匠。',
      disabled: '桥接服务已在设置中关闭。',
      port: '端口 {{port}}',
      scene: '场景 {{scene}}',
      plugin: '插件 {{version}}',
      needsUpgrade: '插件版本过旧，建议升级',
      open: '打开「引擎」页'
    }
  },
  provider: {
    notConfigured: '未配置密钥',
    noKeyNeeded: '无需密钥',
    balanceFailed: '余额获取失败',
    balance: '余额',
    frozen: '冻结 {{amount}}',
    updated: '{{time}}更新',
    refresh: '刷新余额',
    choose: '默认生成服务',
    manage: '管理密钥与服务…',
    switchFailed: '切换生成服务失败',
    needsKey: '未配置'
  },
  boot: {
    loading: '正在启动…',
    failed: '模匠启动失败',
    hint: '无法读取应用设置。请重试；如仍失败，请重启模匠。'
  },
  crash: {
    title: '界面出错',
    description: '界面遇到意外错误，请重新加载。',
    reload: '重新加载界面',
    copy: '复制错误信息',
    copied: '已复制',
    details: '错误信息'
  },
  routeError: {
    title: '此页面出错',
    description: '页面遇到意外错误，请重试。',
    retry: '重试',
    reload: '重新加载界面',
    home: '返回首页'
  }
}

export const en: typeof zh = {
  notices: {
    button: 'Recent changes and notices',
    short: 'Notices',
    unread: '{{count}} unread',
    title: 'Recent changes and notices',
    providers: 'Provider notices',
    updates: 'Recent changes',
    effective: 'From {{date}}',
    effectivePast: 'In effect since {{date}}',
    autoShow: 'Show new notices when the app starts',
    ok: 'OK',
    empty: 'No new notices.'
  },
  nav: {
    label: 'Main navigation'
  },
  back: {
    label: 'Back',
    atStart: 'This is the first page'
  },
  leave: {
    title: 'Unsaved changes',
    body: 'Leaving this page discards {{what}}.',
    bodyKept: 'Kept in the workspace but not saved: {{what}}.',
    closeBody: 'Closing the window discards {{what}}.',
    closeConfirm: 'Discard and close',
    confirm: 'Leave',
    keep: 'Stay',
    mapping: 'the joint mapping corrections (“Save corrections” not clicked)',
    placement: 'the manual placement',
    secret: 'the unsaved key in the input field'
  },
  queue: {
    button: 'Tasks',
    tooltip: 'Task queue',
    active_one: '{{count}} task in progress',
    active_other: '{{count}} tasks in progress',
    attention_one: '{{count}} task is waiting for you',
    attention_other: '{{count}} tasks are waiting for you'
  },
  bridge: {
    disconnected: 'Unity not connected',
    off: 'Bridge is off',
    more: '+{{count}}',
    unity: 'Unity {{version}}',
    tuanjie: 'Tuanjie {{version}}',
    pipeline: {
      builtin: 'Built-in RP',
      urp: 'URP',
      hdrp: 'HDRP',
      custom: 'Custom RP'
    },
    state: {
      ready: 'Ready',
      compiling: 'Compiling',
      playing: 'Playing',
      importing: 'Importing'
    },
    tooltip: {
      connected: 'Unity editor connected',
      disconnected: 'No Unity editor connected. Install the plugin for a project on the Engine page, then open the project.',
      off: 'The bridge service is not running, so the Unity plugin cannot connect to Modelwright.',
      disabled: 'The bridge service is turned off in Settings.',
      port: 'Port {{port}}',
      scene: 'Scene {{scene}}',
      plugin: 'Plugin {{version}}',
      needsUpgrade: 'The plugin is outdated. Upgrade recommended',
      open: 'Open the Engine page'
    }
  },
  provider: {
    notConfigured: 'No key configured',
    noKeyNeeded: 'No key needed',
    balanceFailed: 'Could not read the balance',
    balance: 'Balance',
    frozen: '{{amount}} held',
    updated: 'Updated {{time}}',
    refresh: 'Refresh balance',
    choose: 'Default 3D provider',
    manage: 'Manage keys and providers…',
    switchFailed: 'Could not switch the provider',
    needsKey: 'No key'
  },
  boot: {
    loading: 'Starting…',
    failed: 'Modelwright failed to start',
    hint: 'Could not read the app settings. Retry, and restart Modelwright if it keeps failing.'
  },
  crash: {
    title: 'The interface ran into a problem',
    description: 'The interface hit an unexpected error. Reload it to continue.',
    reload: 'Reload the interface',
    copy: 'Copy error details',
    copied: 'Copied',
    details: 'Error details'
  },
  routeError: {
    title: 'This page ran into a problem',
    description: 'The page hit an unexpected error. Try again.',
    retry: 'Try again',
    reload: 'Reload the interface',
    home: 'Back to Home'
  }
}

export const ja: typeof zh = {
  notices: {
    button: '最近の更新とお知らせ',
    short: 'お知らせ',
    unread: '未読 {{count}} 件',
    title: '最近の更新とお知らせ',
    providers: 'プロバイダーからのお知らせ',
    updates: '最近の更新',
    effective: '{{date}} から',
    effectivePast: '{{date}} から適用中',
    autoShow: '新しいお知らせがあれば起動時に表示する',
    ok: 'OK',
    empty: '新しいお知らせはありません。'
  },
  nav: {
    label: 'メインナビゲーション'
  },
  back: {
    label: '前のページに戻る',
    atStart: '最初のページです'
  },
  leave: {
    title: '保存されていない内容があります',
    body: 'このページを離れると{{what}}が失われます。',
    bodyKept: '{{what}}はワークスペースに残りますが、まだ保存されていません。',
    closeBody: 'ウィンドウを閉じると{{what}}が失われます。',
    closeConfirm: '破棄して閉じる',
    confirm: '離れる',
    keep: 'とどまる',
    mapping: 'ジョイントマッピングの変更（「修正を保存」を押していません）',
    placement: '手動の配置',
    secret: '入力欄の未保存の API キー'
  },
  queue: {
    button: 'タスク',
    tooltip: 'タスクキュー',
    active_one: '実行中のタスク {{count}} 件',
    active_other: '実行中のタスク {{count}} 件',
    attention_one: '対応待ちのタスク {{count}} 件',
    attention_other: '対応待ちのタスク {{count}} 件'
  },
  bridge: {
    disconnected: 'Unity 未接続',
    off: 'ブリッジ停止中',
    more: '+{{count}}',
    unity: 'Unity {{version}}',
    tuanjie: 'Tuanjie {{version}}',
    pipeline: {
      builtin: 'ビルトイン RP',
      urp: 'URP',
      hdrp: 'HDRP',
      custom: 'カスタム RP'
    },
    state: {
      ready: '準備完了',
      compiling: 'コンパイル中',
      playing: 'Play 中',
      importing: 'インポート中'
    },
    tooltip: {
      connected: 'Unity エディターに接続済み',
      disconnected: '接続中の Unity エディターはありません。「エンジン」ページでプロジェクトにプラグインをインストールし、プロジェクトを開いてください。',
      off: 'ブリッジサービスが動作していないため、Unity プラグインから Modelwright に接続できません。',
      disabled: 'ブリッジサービスは設定でオフになっています。',
      port: 'ポート {{port}}',
      scene: 'シーン {{scene}}',
      plugin: 'プラグイン {{version}}',
      needsUpgrade: 'プラグインが古いため、アップグレードをおすすめします',
      open: '「エンジン」ページを開く'
    }
  },
  provider: {
    notConfigured: 'API キー未設定',
    noKeyNeeded: 'API キー不要',
    balanceFailed: '残高を取得できません',
    balance: '残高',
    frozen: '保留 {{amount}}',
    updated: '更新：{{time}}',
    refresh: '残高を更新',
    choose: 'デフォルトの生成サービス',
    manage: 'API キーとサービスを管理…',
    switchFailed: '生成サービスを切り替えられませんでした',
    needsKey: '未設定'
  },
  boot: {
    loading: '起動中…',
    failed: 'Modelwright を起動できませんでした',
    hint: 'アプリの設定を読み込めませんでした。再試行してください。失敗が続く場合は Modelwright を再起動してください。'
  },
  crash: {
    title: '画面でエラーが発生しました',
    description: '画面で予期しないエラーが発生しました。再読み込みしてください。',
    reload: '画面を再読み込み',
    copy: 'エラー情報をコピー',
    copied: 'コピーしました',
    details: 'エラー情報'
  },
  routeError: {
    title: 'このページでエラーが発生しました',
    description: 'ページで予期しないエラーが発生しました。再試行してください。',
    retry: '再試行',
    reload: '画面を再読み込み',
    home: 'ホームに戻る'
  }
}
