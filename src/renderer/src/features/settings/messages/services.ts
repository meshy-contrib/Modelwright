export const zh = {
  regionNotice: {
    title: '关于地区限制',
    body: 'Anthropic（Claude）、OpenAI、Google Gemini 等服务商的官方接口不向中国大陆等部分地区提供服务，支持的地区见下方链接。',
    anthropic: 'Anthropic 支持的地区',
    openai: 'OpenAI 支持的国家和地区',
    gemini: 'Gemini API 可用地区'
  },
  title: '概念图与提示词',
  description: '两项均为可选：概念图服务根据文字生成参考图，大模型扩写提示词并检查参考图。',
  tabs: { image: '概念图服务', llm: '提示词大模型' },
  field: {
    key: 'API 密钥',
    keyOptional: 'API 密钥（选填）',
    keyOptionalHint: '此接口无需密钥。使用自己的网关且需要密钥时填写。',
    baseUrl: '接口地址',
    baseUrlOptional: '接口地址（选填）',
    model: '模型',
    baseUrlRequired: '请填写接口地址',
    baseUrlOfficial: '留空则使用官方地址。使用兼容的其他服务或自己的网关时，请填写其地址。',
    modelRequired: '请填写模型 ID'
  },
  model: {
    custom: '手动填写模型 ID…',
    customPlaceholder: '服务商文档中的模型 ID',
    customHint: '填写服务商文档中的模型 ID，区分大小写。',
    recommended: '推荐'
  },
  image: {
    default: {
      title: '默认概念图服务',
      none: '不使用',
      noneDescription: '关闭概念图功能',
      offHint: '未启用：生成面板中不显示「先生成概念图」。',
      onHint: '生成面板中的概念图由此服务生成。',
      brokenHint: '所选服务缺少密钥。请在下方填写，或改选其他服务。',
      needsSetup: '未配置'
    },
    dialect: {
      label: '接口类型',
      openai: 'GPT Image 系列，2.5 支持原生透明背景。',
      ark: '中文提示词效果较好，推荐使用。',
      dashscope: 'Qwen-Image 系列。',
      siliconflow: '国内聚合平台，可使用 Qwen-Image、FLUX Kontext 等模型。每次仅生成 1 张，默认添加「AI 生成」水印。',
      zhipu: 'GLM-Image 和 CogView，仅支持文生图。',
      custom: '其他兼容 OpenAI 图像接口的服务，需自行填写地址和模型。'
    },
    facts: {
      refs_one: '最多 {{count}} 张参考图',
      refs_other: '最多 {{count}} 张参考图',
      textOnly: '仅文生图',
      transparent: '原生透明背景',
      promptZh: '中文提示词',
      promptEn: '英文提示词',
      perImage: '{{price}}/张',
      perImageFrom: '{{price}}/张起',
      retires: '{{date}} 起停用',
      deprecated: '{{date}} 起已弃用，仍可使用',
      deprecatedFor: '{{date}} 起已弃用，建议改用 {{replacement}}'
    },
    tripo: {
      reuse: '使用 Tripo 的 API 密钥和区域，按 Tripo 积分计费。',
      keyReady: '正在使用的 Tripo 密钥',
      keyMissing: '尚未填写 Tripo 密钥',
      goProviders: '前往填写 Tripo 密钥',
      testKey: '测试 Tripo 密钥'
    }
  },
  llm: {
    default: {
      title: '默认大模型',
      none: '不使用',
      noneDescription: '仅使用离线模板',
      offHint: '未启用：使用内置模板组合提示词，不检查参考图。',
      onHint: '此模型用于扩写提示词和检查参考图，每次调用由服务商计费。',
      brokenHint: '所选大模型缺少密钥。请在下方填写，或改选其他模型。',
      brokenEndpointHint: '所选大模型缺少接口地址或模型。请在下方填写，或改选其他模型。',
      needsSetup: '未配置'
    },
    profile: {
      label: '服务商',
      custom: '自定义',
      customDescription: '其他兼容 OpenAI Chat Completions 的服务'
    },
    vision: {
      label: '识图模型（选填）',
      none: '不单独指定',
      noneDescription: '使用上方模型识图。该模型不支持图片时，跳过参考图检查',
      hint: '主模型不支持图片时，可另选一个模型检查参考图。'
    },
    caps: {
      vision: '可识图',
      noVision: '不识图',
      structured: {
        json_schema: '结构化输出：JSON Schema',
        json_object: '结构化输出：JSON 模式',
        none: '无结构化输出'
      }
    },
    unlisted: {
      title: '未收录模型的能力',
      hint: '此模型不在内置目录中，请按服务商文档选择其能力。',
      vision: '支持图片输入',
      structured: '结构化输出',
      structuredOption: {
        json_schema: 'JSON Schema（严格）',
        json_object: 'JSON 模式',
        none: '不支持'
      },
      structuredDescription: {
        json_schema: '按给定的 Schema 输出，最可靠',
        json_object: '输出合法 JSON，字段由提示词约束',
        none: '仅由提示词约束，偶尔需要重试'
      }
    }
  }
}

export const en: typeof zh = {
  regionNotice: {
    title: 'About regional restrictions',
    body: 'The official APIs of Anthropic (Claude), OpenAI, Google Gemini and some other providers are not offered in mainland China and certain other regions. The links below list the supported regions.',
    anthropic: 'Anthropic supported regions',
    openai: 'OpenAI supported countries and territories',
    gemini: 'Gemini API available regions'
  },
  title: 'Images & prompts',
  description:
    'Both are optional: the concept image service creates reference images from text, and the language model expands prompts and checks reference images.',
  tabs: { image: 'Concept images', llm: 'Prompt LLM' },
  field: {
    key: 'API key',
    keyOptional: 'API key (optional)',
    keyOptionalHint: 'This endpoint needs no key. Enter one only if your own gateway requires it.',
    baseUrl: 'Endpoint',
    baseUrlOptional: 'Endpoint (optional)',
    model: 'Model',
    baseUrlRequired: 'Enter the endpoint address',
    baseUrlOfficial: 'Leave empty to use the official endpoint. For a compatible service or your own gateway, enter its address.',
    modelRequired: 'Enter a model ID'
  },
  model: {
    custom: 'Enter a model ID…',
    customPlaceholder: 'Model ID from the provider’s docs',
    customHint: 'Enter the model ID from the provider’s documentation. It is case-sensitive.',
    recommended: 'Recommended'
  },
  image: {
    default: {
      title: 'Default concept image provider',
      none: 'None',
      noneDescription: 'Concept images off',
      offHint: 'Off: “Concept image first” is not shown in the generate panel.',
      onHint: 'This provider creates the concept images in the generate panel.',
      brokenHint: 'The selected provider has no key. Enter it below, or choose another provider.',
      needsSetup: 'Not configured'
    },
    dialect: {
      label: 'API type',
      openai: 'GPT Image family. 2.5 supports native transparent backgrounds.',
      ark: 'Works well with Chinese prompts. Recommended.',
      dashscope: 'Qwen-Image family.',
      siliconflow: 'A platform in mainland China that offers Qwen-Image, FLUX Kontext and other models. One image per request, with an “AI generated” watermark by default.',
      zhipu: 'GLM-Image and CogView, text-to-image only.',
      custom: 'Other services compatible with the OpenAI image API. Enter the address and model yourself.'
    },
    facts: {
      refs_one: 'up to {{count}} reference image',
      refs_other: 'up to {{count}} reference images',
      textOnly: 'text-to-image only',
      transparent: 'native transparency',
      promptZh: 'Chinese prompts',
      promptEn: 'English prompts',
      perImage: '{{price}} per image',
      perImageFrom: 'from {{price}} per image',
      retires: 'retires {{date}}',
      deprecated: 'deprecated since {{date}}, still available',
      deprecatedFor: 'deprecated since {{date}}, use {{replacement}} instead'
    },
    tripo: {
      reuse: 'Uses the Tripo API key and region. Billed in Tripo credits.',
      keyReady: 'Tripo key in use',
      keyMissing: 'No Tripo key yet',
      goProviders: 'Enter the Tripo key',
      testKey: 'Test the Tripo key'
    }
  },
  llm: {
    default: {
      title: 'Default LLM',
      none: 'None',
      noneDescription: 'Offline templates only',
      offHint: 'Off: prompts are built from built-in templates, and reference images are not checked.',
      onHint: 'This model expands prompts and checks reference images. The provider bills each call.',
      brokenHint: 'The selected LLM has no key. Enter it below, or choose another one.',
      brokenEndpointHint: 'The selected LLM has no endpoint or model. Enter it below, or choose another one.',
      needsSetup: 'Not configured'
    },
    profile: {
      label: 'Provider',
      custom: 'Custom',
      customDescription: 'Other services compatible with OpenAI Chat Completions'
    },
    vision: {
      label: 'Vision model (optional)',
      none: 'No separate model',
      noneDescription: 'Uses the model above. If it does not support images, reference images are not checked',
      hint: 'If the main model does not support images, choose another model to check reference images.'
    },
    caps: {
      vision: 'Supports images',
      noVision: 'No image input',
      structured: {
        json_schema: 'Structured output: JSON Schema',
        json_object: 'Structured output: JSON mode',
        none: 'No structured output'
      }
    },
    unlisted: {
      title: 'Capabilities of an unlisted model',
      hint: 'This model is not in the built-in catalog. Choose its capabilities from the provider’s documentation.',
      vision: 'Accepts image input',
      structured: 'Structured output',
      structuredOption: {
        json_schema: 'JSON Schema (strict)',
        json_object: 'JSON mode',
        none: 'Not supported'
      },
      structuredDescription: {
        json_schema: 'Follows the given schema. The most reliable option',
        json_object: 'Outputs valid JSON. Fields are guided by the prompt',
        none: 'Guided by the prompt only. Occasional retries needed'
      }
    }
  }
}

export const ja: typeof zh = {
  regionNotice: {
    title: '提供地域の制限について',
    body: 'Anthropic（Claude）、OpenAI、Google Gemini などの公式 API は、中国本土をはじめ一部の地域では提供されていません。対応地域は下のリンクで確認できます。',
    anthropic: 'Anthropic の対応地域',
    openai: 'OpenAI の対応国・地域',
    gemini: 'Gemini API の提供地域'
  },
  title: '画像とプロンプト',
  description: 'どちらも任意です。コンセプト画像サービスはテキストから参考画像を生成し、大規模言語モデルはプロンプトを膨らませて参考画像をチェックします。',
  tabs: {
    image: 'コンセプト画像サービス',
    llm: 'プロンプト用 LLM'
  },
  field: {
    key: 'API キー',
    keyOptional: 'API キー（任意）',
    keyOptionalHint: 'このエンドポイントにキーは不要です。独自のゲートウェイでキーが必要な場合に入力してください。',
    baseUrl: 'エンドポイント',
    baseUrlOptional: 'エンドポイント（任意）',
    model: 'モデル',
    baseUrlRequired: 'エンドポイントのアドレスを入力してください',
    baseUrlOfficial: '空欄なら公式のアドレスを使います。互換性のある別のサービスや独自のゲートウェイを使う場合は、そのアドレスを入力してください。',
    modelRequired: 'モデル ID を入力してください'
  },
  model: {
    custom: 'モデル ID を手入力…',
    customPlaceholder: 'プロバイダーのドキュメントにあるモデル ID',
    customHint: 'プロバイダーのドキュメントにあるモデル ID を入力してください。大文字と小文字は区別されます。',
    recommended: '推奨'
  },
  image: {
    default: {
      title: 'デフォルトのコンセプト画像サービス',
      none: '使用しない',
      noneDescription: 'コンセプト画像機能をオフにします',
      offHint: '無効：生成パネルに「先にコンセプト画像」は表示されません。',
      onHint: '生成パネルのコンセプト画像は、このサービスで生成します。',
      brokenHint: '選択中のサービスのキーがありません。下で入力するか、別のサービスを選んでください。',
      needsSetup: '未設定'
    },
    dialect: {
      label: 'API の種類',
      openai: 'GPT Image シリーズ。2.5 はネイティブの透過背景に対応しています。',
      ark: '中国語のプロンプトに強く、推奨です。',
      dashscope: 'Qwen-Image シリーズ。',
      siliconflow: '中国国内のアグリゲーターで、Qwen-Image や FLUX Kontext などのモデルが使えます。1 回につき 1 枚のみで、既定で「AI 生成」の透かしが入ります。',
      zhipu: 'GLM-Image と CogView。テキストから画像への生成のみ対応です。',
      custom: 'OpenAI の画像 API と互換性のあるその他のサービス。アドレスとモデルを入力してください。'
    },
    facts: {
      refs_one: '参考画像は最大 {{count}} 枚',
      refs_other: '参考画像は最大 {{count}} 枚',
      textOnly: 'テキストから画像のみ',
      transparent: 'ネイティブの透過',
      promptZh: '中国語プロンプト',
      promptEn: '英語プロンプト',
      perImage: '1 枚あたり {{price}}',
      perImageFrom: '1 枚あたり {{price}}〜',
      retires: '{{date}} に終了',
      deprecated: '{{date}} から非推奨（引き続き使えます）',
      deprecatedFor: '{{date}} から非推奨、{{replacement}} への切り替えを推奨'
    },
    tripo: {
      reuse: 'Tripo の API キーとリージョンを使います。Tripo のクレジットで課金されます。',
      keyReady: '使用中の Tripo の API キー',
      keyMissing: 'Tripo の API キーが未入力です',
      goProviders: 'Tripo の API キーを入力',
      testKey: 'Tripo の API キーをテスト'
    }
  },
  llm: {
    default: {
      title: 'デフォルトの LLM',
      none: '使用しない',
      noneDescription: 'オフラインのテンプレートのみ',
      offHint: '無効：プロンプトは組み込みのテンプレートで組み立て、参考画像のチェックは行いません。',
      onHint: 'このモデルでプロンプトを膨らませ、参考画像をチェックします。呼び出しごとにプロバイダーから課金されます。',
      brokenHint: '選択中の LLM のキーがありません。下で入力するか、別の LLM を選んでください。',
      brokenEndpointHint: '選択中の LLM のエンドポイントまたはモデルが未入力です。下で入力するか、別の LLM を選んでください。',
      needsSetup: '未設定'
    },
    profile: {
      label: 'プロバイダー',
      custom: 'カスタム',
      customDescription: 'OpenAI Chat Completions と互換性のあるその他のサービス'
    },
    vision: {
      label: '画像認識モデル（任意）',
      none: '個別に指定しない',
      noneDescription: '上のモデルを使います。画像に対応していない場合、参考画像のチェックは行いません',
      hint: 'メインのモデルが画像に対応していない場合に、参考画像のチェックに使う別のモデルを選べます。'
    },
    caps: {
      vision: '画像認識可',
      noVision: '画像入力なし',
      structured: {
        json_schema: '構造化出力：JSON Schema',
        json_object: '構造化出力：JSON モード',
        none: '構造化出力なし'
      }
    },
    unlisted: {
      title: '未登録モデルの機能',
      hint: 'このモデルは組み込みのカタログにありません。プロバイダーのドキュメントに従って機能を選択してください。',
      vision: '画像入力に対応',
      structured: '構造化出力',
      structuredOption: {
        json_schema: 'JSON Schema（厳密）',
        json_object: 'JSON モード',
        none: '非対応'
      },
      structuredDescription: {
        json_schema: '指定した Schema どおりに出力します。最も確実です',
        json_object: '有効な JSON を出力し、フィールドはプロンプトで制御します',
        none: 'プロンプトだけで制御するため、ときどき再試行が必要です'
      }
    }
  }
}
