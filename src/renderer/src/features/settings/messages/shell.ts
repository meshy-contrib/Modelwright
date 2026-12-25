export const zh = {
  title: '设置',
  nav: {
    label: '设置分区',
    group: { services: '服务与网络', workflow: '资产与工作流', app: '应用' },
    providers: '生成服务',
    services: '概念图与提示词',
    network: '网络代理',
    library: '资产库',
    defaults: '默认与一键',
    naming: '命名规范',
    presets: '预设表',
    general: '语言与关于',
    needsKey: '默认生成服务尚未填写密钥',
    keyRejected: '默认生成服务的密钥在上次测试中被拒绝'
  },
  save: {
    failed: '设置保存失败',
    auto: '更改将立即保存'
  },
  state: {
    configured: '已配置',
    notConfigured: '未配置',
    keyRejected: '密钥无效',
    noKeyNeeded: '无需密钥',
    isDefault: '默认'
  },
  number: {
    outOfRange: '{{typed}} 未保存：取值范围为 {{min}}–{{max}}。'
  },
  url: {
    lanConfirm: {
      title: '使用未加密的局域网地址？',
      body: '{{host}} 使用 http://，密钥将以明文传输，局域网内的其他设备可能获取。',
      confirm: '确认使用'
    }
  },
  action: {
    copyPath: '复制路径',
    pathCopied: '路径已复制',
    copyFailed: '复制到剪贴板失败',
    restoreDefault: '恢复默认'
  },
  secret: {
    placeholder: '在此粘贴',
    placeholderPrefix: '在此粘贴，通常以 {{prefix}} 开头',
    save: '保存',
    replace: '更换',
    cancelReplace: '取消',
    delete: '删除',
    show: '显示内容',
    hide: '隐藏内容',
    hint: '····{{hint}}',
    hintLabel: '已保存的密钥，末四位 {{hint}}',
    updated: '{{time}}保存',
    prefixWarning: '{{label}}通常以 {{prefix}} 开头，请确认粘贴的内容正确。',
    needsReentry: '此密钥保存于其他电脑或 Windows 账户，无法在此使用。请重新粘贴。',
    saved: '{{label}}已保存',
    saveFailed: '{{label}}保存失败',
    deleted: '{{label}}已删除',
    deleteFailed: '{{label}}删除失败',
    tooLong: '内容过长：当前 {{length}} 个字符，最多 {{max}} 个。请检查粘贴的内容。',
    confirmDelete: {
      title: '删除{{label}}？',
      description: '删除后，使用此密钥的服务将变为「未配置」。已提交到云端的任务不受影响。',
      confirm: '删除密钥'
    },
    password: {
      hintLabel: '已保存的密码，末四位 {{hint}}',
      confirmDelete: {
        description: '删除后，需重新填写密码才能连接需要验证身份的代理。',
        confirm: '删除密码'
      }
    }
  },
  test: {
    run: '测试',
    lastOk: '上次测试通过',
    lastFailed: '上次测试未通过',
    ok: '测试通过',
    auth: '密钥被拒绝',
    endpoint: '测试接口',
    network: '连接失败',
    networkHint: '密钥尚未验证。',
    openNetwork: '代理设置',
    insufficientCredits: '密钥有效，余额不足',
    other: '测试未完成',
    failedToRun: '测试无法运行',
    rejectedHint: '密钥在上次测试中被拒绝，请更换密钥或重新测试',
    region: '区域 {{region}}',
    balance: '余额 {{amount}}',
    frozen: '冻结 {{amount}}',
    latency: '{{ms}} 毫秒'
  },
  mainland: {
    badge: '中国大陆未开放',
    short: '大陆需代理',
    shortUnavailable: '大陆未开放',
    direct: '国内直连',
    unavailable: '该服务商的官方接口不向中国大陆提供服务。',
    proxy: '在中国大陆访问官方接口通常需要代理。'
  },
  loading: {
    catalogsFailed: '读取服务目录失败',
    statusFailed: '读取服务状态失败'
  }
}

export const en: typeof zh = {
  title: 'Settings',
  nav: {
    label: 'Settings sections',
    group: { services: 'Services & network', workflow: 'Assets & workflow', app: 'Application' },
    providers: '3D providers',
    services: 'Images & prompts',
    network: 'Network proxy',
    library: 'Asset library',
    defaults: 'Defaults & one-click',
    naming: 'Naming',
    presets: 'Preset tables',
    general: 'Language & about',
    needsKey: 'The default 3D provider has no key yet',
    keyRejected: 'The key of the default 3D provider was rejected in the last test'
  },
  save: {
    failed: 'Could not save the setting',
    auto: 'Changes are saved at once'
  },
  state: {
    configured: 'Configured',
    notConfigured: 'Not configured',
    keyRejected: 'Key invalid',
    noKeyNeeded: 'No key needed',
    isDefault: 'Default'
  },
  number: {
    outOfRange: '{{typed}} was not saved: enter a value from {{min}} to {{max}}.'
  },
  url: {
    lanConfirm: {
      title: 'Use an unencrypted address on the local network?',
      body: '{{host}} uses http://, so the key is sent in plain text and other devices on the local network may be able to read it.',
      confirm: 'Use it'
    }
  },
  action: {
    copyPath: 'Copy path',
    pathCopied: 'Path copied',
    copyFailed: 'Could not copy to the clipboard',
    restoreDefault: 'Restore default'
  },
  secret: {
    placeholder: 'Paste it here',
    placeholderPrefix: 'Paste it here, usually starts with {{prefix}}',
    save: 'Save',
    replace: 'Replace',
    cancelReplace: 'Cancel',
    delete: 'Delete',
    show: 'Show',
    hide: 'Hide',
    hint: '····{{hint}}',
    hintLabel: 'Stored key ending in {{hint}}',
    updated: 'Saved {{time}}',
    prefixWarning: '{{label}} usually starts with {{prefix}}. Check that you pasted the right value.',
    needsReentry: 'This key was stored on another computer or Windows account and cannot be used here. Paste it again.',
    saved: '{{label}} saved',
    saveFailed: 'Could not save the {{label}}',
    deleted: '{{label}} deleted',
    deleteFailed: 'Could not delete the {{label}}',
    tooLong: 'Too long: {{length}} characters, at most {{max}}. Check what you pasted.',
    confirmDelete: {
      title: 'Delete the {{label}}?',
      description: 'Services that use this key become “not configured”. Tasks already submitted to the cloud are not affected.',
      confirm: 'Delete key'
    },
    password: {
      hintLabel: 'Stored password ending in {{hint}}',
      confirmDelete: {
        description: 'To connect to a proxy that requires authentication, you will have to enter the password again.',
        confirm: 'Delete password'
      }
    }
  },
  test: {
    run: 'Test',
    lastOk: 'Last test passed',
    lastFailed: 'Last test failed',
    ok: 'Test passed',
    auth: 'Key rejected',
    endpoint: 'Test endpoint',
    network: 'Connection failed',
    networkHint: 'The key has not been checked yet.',
    openNetwork: 'Proxy settings',
    insufficientCredits: 'Key valid, balance too low',
    other: 'The test did not finish',
    failedToRun: 'The test could not run',
    rejectedHint: 'The key was rejected in the last test. Replace it or test it again',
    region: 'Region {{region}}',
    balance: 'Balance {{amount}}',
    frozen: '{{amount}} held',
    latency: '{{ms}} ms'
  },
  mainland: {
    badge: 'Not offered in mainland China',
    short: 'Needs a proxy in China',
    shortUnavailable: 'Not offered in China',
    direct: 'No proxy needed in China',
    unavailable: 'This provider does not offer its official API in mainland China.',
    proxy: 'In mainland China, the official API usually needs a proxy.'
  },
  loading: {
    catalogsFailed: 'Could not load the provider catalogs',
    statusFailed: 'Could not load the provider status'
  }
}

export const ja: typeof zh = {
  title: '設定',
  nav: {
    label: '設定のセクション',
    group: {
      services: 'サービスとネットワーク',
      workflow: 'アセットとワークフロー',
      app: 'アプリ'
    },
    providers: '生成サービス',
    services: '画像とプロンプト',
    network: 'ネットワークプロキシ',
    library: 'ライブラリ',
    defaults: 'デフォルトとワンクリック',
    naming: '命名規則',
    presets: 'プリセット表',
    general: '言語とバージョン情報',
    needsKey: 'デフォルトの生成サービスのキーがまだ入力されていません',
    keyRejected: 'デフォルトの生成サービスのキーは、前回のテストで拒否されました'
  },
  save: {
    failed: '設定を保存できませんでした',
    auto: '変更はすぐに保存されます'
  },
  state: {
    configured: '設定済み',
    notConfigured: '未設定',
    keyRejected: 'キーが無効',
    noKeyNeeded: 'キー不要',
    isDefault: 'デフォルト'
  },
  number: {
    outOfRange: '{{typed}} は保存されませんでした。{{min}}–{{max}} の範囲で入力してください。'
  },
  url: {
    lanConfirm: {
      title: '暗号化されていないローカルネットワークのアドレスを使いますか？',
      body: '{{host}} は http:// を使うため、キーは平文で送信され、ローカルネットワーク内のほかの機器に読み取られる可能性があります。',
      confirm: '使う'
    }
  },
  action: {
    copyPath: 'パスをコピー',
    pathCopied: 'パスをコピーしました',
    copyFailed: 'クリップボードにコピーできませんでした',
    restoreDefault: '初期値に戻す'
  },
  secret: {
    placeholder: 'ここに貼り付け',
    placeholderPrefix: 'ここに貼り付け（通常は {{prefix}} で始まります）',
    save: '保存',
    replace: '変更',
    cancelReplace: 'キャンセル',
    delete: '削除',
    show: '内容を表示',
    hide: '内容を非表示',
    hint: '····{{hint}}',
    hintLabel: '保存済みのキー（末尾 4 文字 {{hint}}）',
    updated: '保存：{{time}}',
    prefixWarning: '{{label}}は通常 {{prefix}} で始まります。貼り付けた内容が正しいか確認してください。',
    needsReentry: 'このキーは別の PC または別の Windows アカウントで保存されたため、ここでは使用できません。もう一度貼り付けてください。',
    saved: '{{label}}を保存しました',
    saveFailed: '{{label}}を保存できませんでした',
    deleted: '{{label}}を削除しました',
    deleteFailed: '{{label}}を削除できませんでした',
    tooLong: '長すぎます。現在 {{length}} 文字で、上限は {{max}} 文字です。貼り付けた内容を確認してください。',
    confirmDelete: {
      title: '{{label}}を削除しますか？',
      description: '削除すると、このキーを使うサービスは「未設定」になります。すでにクラウドに送信したタスクには影響しません。',
      confirm: 'キーを削除'
    },
    password: {
      hintLabel: '保存済みのパスワード（末尾 4 文字 {{hint}}）',
      confirmDelete: {
        description: '削除後に、認証が必要なプロキシに接続するには、パスワードをもう一度入力する必要があります。',
        confirm: 'パスワードを削除'
      }
    }
  },
  test: {
    run: 'テスト',
    lastOk: '前回のテストは成功',
    lastFailed: '前回のテストは失敗',
    ok: 'テスト成功',
    auth: 'キーが拒否されました',
    endpoint: 'エンドポイントをテスト',
    network: '接続できませんでした',
    networkHint: 'キーはまだ検証されていません。',
    openNetwork: 'プロキシ設定',
    insufficientCredits: 'キーは有効ですが、残高が不足しています',
    other: 'テストが完了しませんでした',
    failedToRun: 'テストを実行できませんでした',
    rejectedHint: '前回のテストでキーが拒否されました。キーを変更するか、再テストしてください',
    region: 'リージョン {{region}}',
    balance: '残高 {{amount}}',
    frozen: '保留 {{amount}}',
    latency: '{{ms}} ms'
  },
  mainland: {
    badge: '中国本土では提供されていません',
    short: '中国本土ではプロキシが必要',
    shortUnavailable: '中国本土では未提供',
    direct: '中国国内から直接接続可',
    unavailable: 'このサービスの公式 API は、中国本土では提供されていません。',
    proxy: '中国本土から公式 API に接続するには、通常プロキシが必要です。'
  },
  loading: {
    catalogsFailed: 'サービスのカタログを読み込めませんでした',
    statusFailed: 'サービスの状態を読み込めませんでした'
  }
}
