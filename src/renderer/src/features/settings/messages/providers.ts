export const zh = {
  title: '生成服务',
  description: '填写各服务的 API 密钥，并选择区域和默认模型。',
  default: {
    title: '默认生成服务',
    hint: '新任务默认使用此服务，可在顶栏切换。仅可选择已配置的服务。',
    label: '默认生成服务'
  },
  tagline: {
    tripo: '推荐：提供中国区，可生成高精度模型和原生低模，支持贴图、重拓扑、绑骨和动画。',
    meshy: '细节表现好，支持贴图、重拓扑、绑骨和动画，排队中的任务可以取消。API 需要 Pro 会员。',
    hunyuan: '腾讯云 TokenHub 上的混元生 3D：生成、贴图、智能拓扑、绑骨、动作和格式转换；需按模型开通。',
    demo: '离线演示，无需密钥。'
  },
  demo: {
    title: '关于演示服务',
    body: '用内置的示例模型模拟生成，可体验完整流程。结果与输入内容无关，不消耗积分。'
  },
  card: {
    getKey: '获取密钥',
    key: 'API 密钥',
    balance: '余额',
    region: '区域',
    model: '默认模型',
    ops: '支持的操作',
    opsNow: '当前可用的操作',
    advanced: '高级',
    advancedSummary: '接口地址、并发上限',
    advancedSummaryOffline: '并发上限'
  },
  credential: {
    satisfied: '已填写',
    incomplete: '未填写',
    unlocksAll: '解锁全部操作',
    unlocks: '解锁：{{ops}}',
    models: '可用模型：{{models}}',
    testPair: '测试此组密钥'
  },
  ops: {
    unavailable: '当前密钥不支持此操作',
    notConfigured: '填写密钥后可用',
    cancel: {
      none: '提交后云端任务无法取消，将照常计费。',
      pending_only: '排队中的任务可以取消并退回积分，开始生成后无法取消。',
      any: '任务可以随时取消。'
    },
    price: '100 {{unit}} ≈ {{money}}。'
  },
  balance: {
    refresh: '刷新余额',
    needsKey: '填写密钥后显示',
    failed: '查询余额失败',
    frozen: '冻结 {{amount}}',
    updated: '{{time}}更新',
    worth: '约合 {{money}}'
  },
  region: {
    auto: '自动识别',
    autoHint: '使用密钥所属的区域；两个区域均已填写密钥时，使用默认区域',
    recommended: '推荐',
    effective: '当前生效：{{region}}',
    unknown: '尚未识别区域，请测试密钥。',
    rejected: '无法识别区域：所有区域均拒绝了此密钥。',
    needsKey: '填写密钥后将自动识别区域。',
    needsKeyBound: '各区域的密钥和积分相互独立，请在对应区域填写密钥。',
    pinned: '已固定为{{region}}，新任务均提交到该区域。',
    pinnedMissing: '已固定为{{region}}，但尚未填写该区域的密钥。请填写密钥，或改选其他区域。',
    both: '两个区域均已填写密钥，新任务默认提交到{{region}}。如需使用另一区域的积分，请在此选择。',
    custom: '自定义地址',
    customAddress: '当前使用下方「高级」中的接口地址，区域设置不生效。'
  },
  model: {
    auto: '跟随推荐（当前为 {{name}}）',
    recommended: '推荐',
    preview: '预览版',
    deprecated: '不推荐',
    locked: '当前密钥不可用',
    family: {
      high_detail: '高精度网格，细节丰富，适合展示，或重拓扑后用于游戏',
      low_poly: '原生低模，布线整洁，可直接用于游戏'
    },
    faces: '{{min}}–{{max}} 面',
    facesAuto: '面数由服务决定',
    onlyOps: '仅支持{{ops}}',
    presetNote: '预设可按资产类型改用其他模型。'
  },
  advanced: {
    baseUrl: '接口地址',
    baseUrlHint: '留空则使用官方地址。仅接入私有网关时需要填写。',
    baseUrlEffective: '当前使用：{{url}}',
    pools: '并发上限',
    poolsHint: '同时提交给此服务的任务数，请勿超过账户配额。',
    poolDefault: '默认 {{count}}',
    poolLabel: '{{pool}}的并发上限'
  }
}

export const en: typeof zh = {
  title: '3D providers',
  description: 'Enter the API key of each service, then choose its region and default model.',
  default: {
    title: 'Default 3D provider',
    hint: 'New jobs use this provider. You can switch in the top bar. Only configured providers can be chosen.',
    label: 'Default 3D provider'
  },
  tagline: {
    tripo: 'Recommended. Has a China region, high-detail and native low-poly models, texturing, retopology, rigging and animation.',
    meshy: 'Strong detail, with texturing, retopology, rigging and animation. Queued tasks can be canceled. The API needs a Pro plan.',
    hunyuan: 'Hunyuan3D on Tencent Cloud TokenHub: generation, texturing, smart topology, rigging, motion and format conversion. Each model must be enabled separately.',
    demo: 'Offline demo. No key needed.'
  },
  demo: {
    title: 'About the demo provider',
    body: 'Simulates a generation with a built-in sample model, so you can try the whole flow. The result is unrelated to your input and costs no credits.'
  },
  card: {
    getKey: 'Get a key',
    key: 'API key',
    balance: 'Balance',
    region: 'Region',
    model: 'Default model',
    ops: 'Supported operations',
    opsNow: 'Available right now',
    advanced: 'Advanced',
    advancedSummary: 'endpoint, concurrency limits',
    advancedSummaryOffline: 'concurrency limits'
  },
  credential: {
    satisfied: 'Set',
    incomplete: 'Not set',
    unlocksAll: 'Unlocks every operation',
    unlocks: 'Unlocks: {{ops}}',
    models: 'Models: {{models}}',
    testPair: 'Test this pair'
  },
  ops: {
    unavailable: 'The current key does not support this operation',
    notConfigured: 'Available once a key is set',
    cancel: {
      none: 'The cloud task cannot be canceled once submitted and is billed as usual.',
      pending_only: 'Queued tasks can be canceled and refunded. Once generation starts, they can’t.',
      any: 'Tasks can be canceled at any time.'
    },
    price: '100 {{unit}} ≈ {{money}}.'
  },
  balance: {
    refresh: 'Refresh balance',
    needsKey: 'Shown once a key is set',
    failed: 'Could not read the balance',
    frozen: '{{amount}} held',
    updated: 'Updated {{time}}',
    worth: 'about {{money}}'
  },
  region: {
    auto: 'Detect automatically',
    autoHint: 'Uses the region the key belongs to. With keys for both regions, uses the default region',
    recommended: 'Recommended',
    effective: 'In effect: {{region}}',
    unknown: 'Region not detected yet. Test the key to detect it.',
    rejected: 'No region detected: every region rejected this key.',
    needsKey: 'The region is detected once a key is set.',
    needsKeyBound: 'Each region has its own key and credits. Enter each key under its region.',
    pinned: 'Pinned to {{region}}. New tasks go to this region.',
    pinnedMissing: 'Pinned to {{region}}, but no key for this region is stored. Enter one, or choose another region.',
    both: 'Both regions have a key. New tasks go to {{region}} by default. To use the credits of the other region, choose it here.',
    custom: 'Custom address',
    customAddress: 'The endpoint under “Advanced” below is in use, so the region setting does not apply.'
  },
  model: {
    auto: 'Recommended: {{name}}',
    recommended: 'Recommended',
    preview: 'Preview',
    deprecated: 'Not recommended',
    locked: 'Not available with the current key',
    family: {
      high_detail: 'High-detail mesh for showcase, or for games after retopology',
      low_poly: 'Native low-poly with clean topology, ready for games'
    },
    faces: '{{min}}–{{max}} faces',
    facesAuto: 'face count decided by the provider',
    onlyOps: '{{ops}} only',
    presetNote: 'A preset can switch to another model for the asset type.'
  },
  advanced: {
    baseUrl: 'Endpoint',
    baseUrlHint: 'Leave empty to use the official endpoint. Only needed for a private gateway.',
    baseUrlEffective: 'In use: {{url}}',
    pools: 'Concurrency limits',
    poolsHint: 'How many tasks are submitted to this provider at once. Do not go over your account’s quota.',
    poolDefault: 'Default {{count}}',
    poolLabel: 'Concurrency limit of {{pool}}'
  }
}

export const ja: typeof zh = {
  title: '生成サービス',
  description: '各サービスの API キーを入力し、リージョンとデフォルトのモデルを選んでください。',
  default: {
    title: 'デフォルトの生成サービス',
    hint: '新しいタスクはこのサービスを使います。上部バーで切り替えられます。選べるのは設定済みのサービスだけです。',
    label: 'デフォルトの生成サービス'
  },
  tagline: {
    tripo: '推奨：中国リージョンあり。高精細モデルもネイティブのローポリも生成でき、テクスチャ、リトポロジー、リギング、アニメーションに対応しています。',
    meshy: 'ディテールに強く、テクスチャ、リトポロジー、リギング、アニメーションに対応。待機中のタスクはキャンセルできます。API には Pro プランが必要です。',
    hunyuan: 'Tencent Cloud TokenHub 上の Hunyuan 3D：生成、テクスチャ、スマートトポロジー、リギング、モーション、形式変換に対応。モデルごとに有効化が必要です。',
    demo: 'オフラインデモ。キーは不要です。'
  },
  demo: {
    title: 'デモ用サービスとは',
    body: '内蔵のサンプルモデルで生成を模擬し、一連の流れを試せます。結果は入力内容と無関係で、クレジットはかかりません。'
  },
  card: {
    getKey: 'キーを取得',
    key: 'API キー',
    balance: '残高',
    region: 'リージョン',
    model: 'デフォルトのモデル',
    ops: '対応する操作',
    opsNow: '現在使える操作',
    advanced: '詳細',
    advancedSummary: 'エンドポイント、同時実行数の上限',
    advancedSummaryOffline: '同時実行数の上限'
  },
  credential: {
    satisfied: '入力済み',
    incomplete: '未入力',
    unlocksAll: 'すべての操作が使えるようになります',
    unlocks: '使えるようになる操作：{{ops}}',
    models: '利用可能なモデル：{{models}}',
    testPair: 'このキーの組をテスト'
  },
  ops: {
    unavailable: '現在のキーではこの操作を使えません',
    notConfigured: 'キーを入力すると使えます',
    cancel: {
      none: '送信後はクラウドタスクをキャンセルできず、通常どおり課金されます。',
      pending_only: '待機中のタスクはキャンセルしてクレジットを戻せます。生成が始まるとキャンセルできません。',
      any: 'タスクはいつでもキャンセルできます。'
    },
    price: '100 {{unit}} ≈ {{money}}。'
  },
  balance: {
    refresh: '残高を更新',
    needsKey: 'キーを入力すると表示されます',
    failed: '残高を取得できませんでした',
    frozen: '保留 {{amount}}',
    updated: '更新：{{time}}',
    worth: '約 {{money}}'
  },
  region: {
    auto: '自動判別',
    autoHint: 'キーが属するリージョンを使います。両方のリージョンのキーを入力している場合は、デフォルトのリージョンを使います',
    recommended: '推奨',
    effective: '現在有効：{{region}}',
    unknown: 'リージョンは未判別です。キーをテストすると判別できます。',
    rejected: 'リージョンを判別できませんでした。どのリージョンもこのキーを拒否しました。',
    needsKey: 'キーを入力すると、リージョンを自動で判別します。',
    needsKeyBound: 'キーとクレジットはリージョンごとに別です。対応するリージョンの欄にキーを入力してください。',
    pinned: '{{region}}に固定しました。新しいタスクはすべてこのリージョンに送られます。',
    pinnedMissing: '{{region}}に固定されていますが、このリージョンのキーが入力されていません。キーを入力するか、別のリージョンを選んでください。',
    both: '両方のリージョンのキーがあります。新しいタスクはデフォルトで{{region}}に送信されます。もう一方のクレジットを使うには、ここで選んでください。',
    custom: 'カスタムアドレス',
    customAddress: '下の「詳細」のエンドポイントを使用中のため、リージョンの設定は反映されません。'
  },
  model: {
    auto: '推奨に従う（現在は {{name}}）',
    recommended: '推奨',
    preview: 'プレビュー版',
    deprecated: '非推奨',
    locked: '現在のキーでは使えません',
    family: {
      high_detail: '高精細メッシュ。ディテールが豊かで、展示用や、リトポロジー後のゲーム利用に向いています',
      low_poly: 'ネイティブのローポリ。トポロジーが整っていて、そのままゲームで使えます'
    },
    faces: '{{min}}–{{max}} ポリゴン',
    facesAuto: 'ポリゴン数はサービスが決定',
    onlyOps: '{{ops}}のみ対応',
    presetNote: 'プリセットは、アセットの種類に応じて別のモデルに切り替えることがあります。'
  },
  advanced: {
    baseUrl: 'エンドポイント',
    baseUrlHint: '空欄なら公式のアドレスを使います。プライベートゲートウェイを使う場合のみ入力してください。',
    baseUrlEffective: '現在の使用先：{{url}}',
    pools: '同時実行数の上限',
    poolsHint: 'このサービスに同時に送信するタスクの数です。アカウントの上限を超えないようにしてください。',
    poolDefault: 'デフォルト {{count}}',
    poolLabel: '{{pool}}の同時実行数の上限'
  }
}
