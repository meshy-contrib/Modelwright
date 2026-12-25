// On Tencent Cloud's TokenHub (Hunyuan) every model is enabled separately and keys are bound to a region.

export const zh = {
  title: '接入指引',
  stepsTitle: '接入步骤',
  openFailed: '无法打开浏览器',
  image: {
    open: '放大查看',
    caption: '示意图：编号的说明见图片底部。'
  },
  tripo: {
    summary: '按量计费，无需订阅会员',
    step1: '打开 Tripo 平台，注册或登录。中国区和国际区的账号相互独立，密钥不通用。',
    step2: '充值积分。',
    step3: '在「API Keys」页创建密钥（以 tsk_ 开头）并复制。',
    step4: '粘贴到下方对应区域的密钥栏并测试。',
    console: '打开 Tripo 平台'
  },
  meshy: {
    summary: '会员制：订阅 Pro 或更高档会员后才能使用 API',
    step1: '注册或登录 Meshy。国内访问可能需要代理。',
    step2: '订阅 Pro 或更高档会员，免费账号的密钥无法使用。',
    step3: '在「API Keys」页创建密钥（以 msy_ 开头）并复制。',
    step4: '粘贴到下方并测试。',
    console: '打开 Meshy API Keys'
  },
  hunyuan: {
    summary: '在腾讯云 TokenHub 开通 HY-3D 模型，再创建 API 密钥，地域选「广州」',
    step1: '登录腾讯云并打开 TokenHub 控制台。使用子账号时，需先授予 QcloudTokenhubFullAccess 权限。',
    step2: '在左侧「开通管理」（截图中为「启用管理」）中，为需要的 HY-3D 模型（生成、纹理、智能拓扑、绑骨、动作、格式转换）逐个领取免费额度或开通后付费。',
    step3: '在左侧「API Key 管理」中，地域选择「广州」，点击「创建 API Key」，访问范围选择「全部模型和服务」，然后复制以 sk- 开头的密钥，见下图。',
    step4: '粘贴到下方并测试，区域保持「自动识别」。',
    console: '打开 TokenHub 控制台',
    keyPage: '打开「API Key 管理」',
    imageTitle: 'TokenHub：创建 API Key',
    imageAlt: 'TokenHub「API Key 管理」页面示意：① 地域选广州 ② 创建 API Key ③ 访问范围选全部模型和服务 ④ 复制密钥 ⑤ 左侧的「开通管理」（截图中为「启用管理」）'
  }
}

export const en: typeof zh = {
  title: 'Getting connected',
  stepsTitle: 'How to connect',
  openFailed: 'Could not open the browser',
  image: {
    open: 'View larger',
    caption: 'Illustration: the numbers are explained at the bottom of the picture.'
  },
  tripo: {
    summary: 'Pay as you go, no subscription needed',
    step1: 'Open the Tripo platform and sign up or log in. The China and global regions are separate accounts; keys are not shared.',
    step2: 'Top up credits.',
    step3: 'Create a key on the “API Keys” page (it starts with tsk_) and copy it.',
    step4: 'Paste it into the key field of your region below and test.',
    console: 'Open the Tripo platform'
  },
  meshy: {
    summary: 'Subscription-based: the API needs a Pro or higher plan',
    step1: 'Sign up or log in to Meshy. From mainland China you may need a proxy.',
    step2: 'Subscribe to Pro or higher. Keys from free accounts do not work.',
    step3: 'Create a key on the “API Keys” page (it starts with msy_) and copy it.',
    step4: 'Paste it below and test.',
    console: 'Open Meshy API keys'
  },
  hunyuan: {
    summary: 'Enable the HY-3D models on Tencent Cloud TokenHub, then create an API key in the Guangzhou region',
    step1: 'Log in to Tencent Cloud and open the TokenHub console. A sub-account needs the QcloudTokenhubFullAccess permission first.',
    step2: 'In the sidebar, open “开通管理” (Activation Management, shown as “启用管理” in the screenshot). Claim the free quota or enable postpaid billing for each HY-3D model you need (generation, texture, smart topology, rigging, motion, format conversion).',
    step3: 'Open “API Key 管理” (API Key management), pick the Guangzhou region, click “创建 API Key” (create), set the scope to “全部模型和服务” (all models and services), then copy the key that starts with sk-. See the picture below.',
    step4: 'Paste it below and test. Leave the region on “Detect automatically”.',
    console: 'Open the TokenHub console',
    keyPage: 'Open API key management',
    imageTitle: 'TokenHub: creating an API key',
    imageAlt: 'The TokenHub API Key management page: ① region Guangzhou ② create API key ③ scope: all models and services ④ copy the key ⑤ Activation Management in the sidebar (“启用管理” in the screenshot)'
  }
}

export const ja: typeof zh = {
  title: '接続ガイド',
  stepsTitle: '接続のしかた',
  openFailed: 'ブラウザーを開けませんでした',
  image: {
    open: '拡大して見る',
    caption: 'イメージ図：番号の説明は画像の下部にあります。'
  },
  tripo: {
    summary: '従量課金で、有料プランへの加入は不要です',
    step1: 'Tripo のプラットフォームを開き、登録またはログインします。中国リージョンとグローバルリージョンは別のアカウントで、API キーは共通ではありません。',
    step2: 'クレジットをチャージします。',
    step3: '「API Keys」ページで API キー（tsk_ で始まります）を作成し、コピーします。',
    step4: '下の、該当するリージョンの API キー欄に貼り付けてテストします。',
    console: 'Tripo のプラットフォームを開く'
  },
  meshy: {
    summary: 'サブスクリプション制：API の利用には Pro 以上のプランが必要です',
    step1: 'Meshy に登録またはログインします。中国本土からはプロキシが必要な場合があります。',
    step2: 'Pro 以上のプランに加入します。無料アカウントの API キーは使えません。',
    step3: '「API Keys」ページで API キー（msy_ で始まります）を作成し、コピーします。',
    step4: '下に貼り付けてテストします。',
    console: 'Meshy の API Keys を開く'
  },
  hunyuan: {
    summary: 'Tencent Cloud TokenHub で HY-3D モデルを有効化し、広州リージョンで API キーを作成します',
    step1: 'Tencent Cloud にログインし、TokenHub コンソールを開きます。サブアカウントには、先に QcloudTokenhubFullAccess 権限を付与してください。',
    step2: '左側の「开通管理」（スクリーンショットでは「启用管理」）で、必要な HY-3D モデル（生成、テクスチャ、スマートトポロジー、リギング、モーション、形式変換）ごとに、無料枠を受け取るか後払いを有効にします。',
    step3: '左側の「API Key 管理」で、リージョンに「广州」（広州）を選び、「创建 API Key」（作成）をクリックします。アクセス範囲は「全部模型和服务」（すべてのモデルとサービス）を選び、sk- で始まるキーをコピーします。下の図を参照してください。',
    step4: '下に貼り付けてテストします。リージョンは「自動判別」のままにします。',
    console: 'TokenHub コンソールを開く',
    keyPage: '「API Key 管理」を開く',
    imageTitle: 'TokenHub：API キーの作成',
    imageAlt: 'TokenHub の「API Key 管理」ページのイメージ図：① リージョンは広州 ② API キーを作成 ③ アクセス範囲はすべてのモデルとサービス ④ キーをコピー ⑤ 左側の「开通管理」（スクリーンショットでは「启用管理」）'
  }
}
