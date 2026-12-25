export const zh = {
  rail: {
    label: '资产与属性',
    collapse: '收起侧栏',
    expand: '展开侧栏',
    tabs: {
      assets: '资产',
      properties: '属性',
      history: '历史'
    },
    assets: {
      search: '搜索名称、提示词、标签',
      searchShort: '搜索',
      folder: '文件夹',
      allFolders: '全部文件夹',
      import: '导入',
      importHint: '导入本地模型（GLB / glTF / FBX / OBJ）',
      link: '从链接导入',
      linkTitle: '从链接导入模型',
      linkNote: '仅支持 .glb / .fbx 文件的 https 直链。',
      linkSubmit: '导入',
      count_one: '共 {{count}} 个资产',
      count_other: '共 {{count}} 个资产',
      triangles: '{{value}} 三角面',
      loadFailed: '资产列表加载失败',
      empty: {
        title: '资产库为空',
        description: '生成或导入的模型将显示在此处。'
      },
      noMatch: {
        title: '未找到匹配的资产',
        description: '请尝试其他关键词。'
      }
    },
    properties: {
      none: {
        title: '尚未打开模型',
        description: '打开模型后，此处将显示其统计数据、质量评级和来源。'
      },
      name: '名称',
      slug: '引擎名称',
      category: '分类',
      tags: '标签',
      addTag: '添加',
      addTagHint: '回车确认',
      removeTag: '移除标签「{{tag}}」',
      saveFailed: '保存失败',
      stats: {
        title: '网格统计',
        pending: '统计数据正在生成。',
        triangles: '三角面',
        vertices: '顶点',
        size: '尺寸',
        meshes: '网格 / 绘制调用',
        meshesValue: '{{meshes}} / {{drawCalls}}',
        materials: '材质',
        textures: '贴图',
        lods: 'LOD 三角面',
        colliders: '碰撞体节点',
        bones: '骨骼',
        bonesValue: '{{bones}} 根 · 每顶点最多 {{influences}} 个权重',
        animations: '动画',
        fileSize: '文件大小'
      },
      quality: {
        title: '质量评级',
        scope: {
          unprocessed: '未进行本地后处理：尺寸、轴心、LOD 和碰撞体尚未检查。',
          unprocessable: '此模型不进行本地后处理，尺寸、LOD 和碰撞体不参与检查。',
          unmeasured: '模型尚未测量，此评级为暂定。'
        },
        motionCheck: {
          title: '动作检查',
          glb: '在视口下方播放待机和行走。如肩部、裆部等处开裂，请使用「接缝权重统一」。',
          other: '请先在动作设计台点击「补全基础动作（本地）」生成 GLB 版本，再检查动作和接缝。',
          openSeams: '前往接缝权重统一',
          openMotion: '前往动作设计台'
        }
      },
      technical: {
        title: '技术检查',
        findings_one: '{{count}} 项发现',
        findings_other: '{{count}} 项发现',
        noFindings: '无发现',
        pending: '此版本尚未进行网格分析。',
        notGltf: 'FBX / OBJ 模型不进行本地网格分析。',
        clean: '网格分析未发现问题',
        fixed: '已自动修复',
        fixable: '后处理可修复',
        topology: '开放边 {{boundary}} · 非流形边 {{nonManifold}} · 连通块 {{components}}',
        texelDensity: '纹素密度 {{value}} px/m'
      },
      acceptance: {
        title: '验收清单',
        against: '对照',
        ownPreset: '此版本的预设 · {{platform}}',
        assumedPreset: '默认预设 · {{platform}}',
        noPreset: '不对照预设',
        judged: {
          asset_type: '未选择预设，面数按资产类型和默认平台（{{preset}}）评估。',
          defaults: '未选择预设，面数按默认预设（{{preset}}）评估。',
          none: '此版本没有可对照的预设，不检查面数预算等项目。'
        },
        whatIf: '按「{{platform}}」评估的结果为 {{grade}}。',
        summary: '通过 {{pass}} · 警告 {{warn}} · 未通过 {{fail}} · 待确认 {{manual}}',
        passCount: '{{count}} 项通过',
        warnCount_one: '{{count}} 项警告',
        warnCount_other: '{{count}} 项警告',
        failCount: '{{count}} 项未通过',
        measured: {
          triangles: '{{value}} 三角面，预算上限 {{limit}}',
          vertices: '单个网格最多 {{value}} 个顶点，上限 {{limit}}',
          size: '实测 {{value}}，目标 {{limit}}',
          materials: '{{value}} 个材质，上限 {{limit}}',
          texture: '最大贴图 {{value}} px，上限 {{limit}} px',
          bonesMin: '{{value}} 根骨骼，至少需要 {{limit}} 根',
          bonesMax: '{{value}} 根骨骼，上限 {{limit}} 根',
          lodRatio: '相邻层级的面数比 {{value}}，应在 {{limit}} 之间',
          colliders_one: '{{count}} 个碰撞体',
          colliders_other: '{{count}} 个碰撞体'
        },
        purpose: {
          label: '评级用途',
          hint: '面数预算按此用途和目标平台（{{platform}}）计算。'
        },
        goRemesh: '改用重拓扑',
        goRepair: '局部修色（免费）',
        manual: '需要人工确认',
        inUnity: '需要在 Unity 中确认',
        confirm: '确认：{{label}}',
        confirmedByYou: '已确认',
        confirmFailed: '保存确认失败',
        afterDelivery: '发送到 Unity 后检查',
        afterImport: 'Unity 导入后检查',
        sendToUnity: '发送到 Unity',
        unity: {
          notDelivered: '此版本尚未发送到 Unity，以下各项将在 Unity 导入后检查。',
          importing: '已发送到「{{project}}」，正在等待 Unity 导入。以下各项将在导入后检查。',
          delivered: '已发送到「{{project}}」，但未收到导入结果（未安装插件或编辑器未连接）。请在 Unity 中确认后在此勾选。',
          receipt: '根据「{{project}}」{{time}} 的 Unity 导入结果检查。',
          receiptOld: '「{{project}}」中的插件版本较旧，导入结果中没有检查数据。请升级插件后重新发送，或在 Unity 中确认后在此勾选。',
          failed_one: '最近一次导入 Unity 有 {{count}} 项未通过，详见下方。',
          failed_other: '最近一次导入 Unity 有 {{count}} 项未通过，详见下方。',
          warned_one: '最近一次导入 Unity 有 {{count}} 项警告，详见下方。',
          warned_other: '最近一次导入 Unity 有 {{count}} 项警告，详见下方。'
        },
        afterPostprocess: '本地后处理后检查',
        pending_one: '另有 {{count}} 项需在本地后处理后检查。',
        pending_other: '另有 {{count}} 项需在本地后处理后检查。',
        pendingNotProcessable_one: '{{count}} 项不参与检查。',
        pendingNotProcessable_other: '{{count}} 项不参与检查。',
        goPostprocess: '前往后处理',
        goPostprocessFor: '按此平台后处理',
        allSkipped: '没有适用的检查项',
        showSkipped: '显示不适用的 {{count}} 项',
        showSkippedPending: '显示未检查和不适用的 {{count}} 项',
        hideSkipped: '隐藏不适用的项',
        showAll: "查看全部 {{count}} 项检查",
        loadFailed: '验收清单加载失败',
        status: {
          pass: '通过',
          warn: '警告',
          fail: '未通过',
          manual: '待确认',
          skipped: '不适用',
          pending: '后处理后检查',
          waiting: '发送到 Unity 后检查',
          confirmed: '已确认'
        }
      }
    }
  },
  recipe: {
    title: '生成方式',
    method: '来源',
    local: '本地后处理',
    imported: '本地导入',
    localConvert: '由 {{from}} 在本地转换为 GLB',
    textureEdit: '手动修色，替换了 {{count}} 张贴图',
    provider: '生成服务',
    model: '模型',
    file: '来源文件',
    preset: '预设',
    faces: '目标面数',
    adaptive: '自动',
    topology: '拓扑',
    lowPoly: '原生低模',
    textureRow: '贴图',
    texture: {
      none: '无贴图',
      color: '基础色',
      pbr: 'PBR'
    },
    geometry: '几何精度',
    geometryDetailed: '超精细',
    seed: '随机种子',
    format: '目标格式',
    credits: '消耗',
    created: '创建时间',
    prompt: '提示词',
    negative: '反向提示词',
    images: '输入图片',
    regenerate: '用相同设置再生成',
    regenerateHint: '将此次生成的输入、预设和参数填入生成面板'
  },
  topology: {
    triangle: '三角面',
    quad: '四边面'
  },
  quality: {
    texture: {
      fast: '极速',
      standard: '标准',
      detailed: '精细',
      extreme: '极致'
    }
  },
  deliveries: {
    title: '发送记录',
    none: '尚未发送到 Unity。',
    reveal: '在 Unity 中定位',
    revealed: '已在 Unity 中选中「{{name}}」',
    revealedHint: '请切换到 Unity 编辑器，该资产已在 Project 窗口中高亮显示。',
    revealUnavailable: 'Unity 导入完成后可定位',
    revealOffline: '该项目的 Unity 编辑器未连接，请先打开项目',
    revealFailed: '无法在 Unity 中定位',
    gaveUp: '未选择格式，发送已取消',
    gaveUpAsked: '需要选择的原因：{{reason}}',
    resend: '重新发送',
    loadFailed: '发送记录加载失败',
    more_one: '另有 {{count}} 条更早的记录。',
    more_other: '另有 {{count}} 条更早的记录。',
    openHistory: '在引擎页查看全部'
  },
  history: {
    none: {
      title: '尚未打开模型',
      description: '打开模型后，此处将列出其所有版本。'
    },
    hintOne: '仅有 1 个版本，每次处理都会生成新版本',
    hintMany: '{{count}} 个版本，点击查看，或与当前版本对比',
    current: '当前',
    comparing: '对比中',
    setCurrent: '设为当前',
    setCurrentDone: 'v{{index}} 已设为当前版本',
    setCurrentFailed: '切换当前版本失败',
    compare: '对比',
    stopCompare: '退出对比',
    label: '版本备注',
    labelPlaceholder: '例如：减面到 5000，可用于引擎',
    addLabel: '添加备注',
    editLabel: '修改备注',
    labelFailed: '保存备注失败',
    delete: '删除此版本',
    deleteLast: '至少需要保留一个版本。',
    deleteTitle: '删除版本 v{{index}}？',
    deleteBody: '此版本的文件将从资产库永久删除，无法恢复。其他版本不受影响。',
    deleteCurrentToParent: '这是当前版本，删除后无法恢复。它的来源版本 v{{index}} 将成为当前版本。',
    deleteCurrentToNewest: '这是当前版本，删除后无法恢复。剩余版本中最新的 v{{index}} 将成为当前版本。',
    deleteFailed: '删除版本失败'
  },
  import: {
    linkFailed: '从链接导入失败'
  }
}

export const en: typeof zh = {
  rail: {
    label: 'Library and properties',
    collapse: 'Collapse the side rail',
    expand: 'Expand the side rail',
    tabs: {
      assets: 'Assets',
      properties: 'Properties',
      history: 'History'
    },
    assets: {
      search: 'Search name, prompt or tag',
      searchShort: 'Search',
      folder: 'Folder',
      allFolders: 'All folders',
      import: 'Import',
      importHint: 'Import local models (GLB / glTF / FBX / OBJ)',
      link: 'Import from link',
      linkTitle: 'Import a model from a link',
      linkNote: 'Only direct https links to .glb / .fbx files.',
      linkSubmit: 'Import',
      count_one: '{{count}} asset',
      count_other: '{{count}} assets',
      triangles: '{{value}} tris',
      loadFailed: 'Could not load the asset list',
      empty: {
        title: 'The library is empty',
        description: 'Models you generate or import show up here.'
      },
      noMatch: {
        title: 'No matching assets',
        description: 'Try another keyword.'
      }
    },
    properties: {
      none: {
        title: 'No model open',
        description: 'Open a model to see its statistics, quality grade and origin.'
      },
      name: 'Name',
      slug: 'Engine name',
      category: 'Category',
      tags: 'Tags',
      addTag: 'Add',
      addTagHint: 'Enter to add',
      removeTag: 'Remove tag “{{tag}}”',
      saveFailed: 'Could not save',
      stats: {
        title: 'Mesh statistics',
        pending: 'Statistics are being measured.',
        triangles: 'Triangles',
        vertices: 'Vertices',
        size: 'Size',
        meshes: 'Meshes / draw calls',
        meshesValue: '{{meshes}} / {{drawCalls}}',
        materials: 'Materials',
        textures: 'Textures',
        lods: 'LOD triangles',
        colliders: 'Collider nodes',
        bones: 'Bones',
        bonesValue: '{{bones}} · max influences per vertex: {{influences}}',
        animations: 'Animations',
        fileSize: 'File size'
      },
      quality: {
        title: 'Quality grade',
        scope: {
          unprocessed: 'Not post-processed yet. Size, pivot, LODs and collider have not been checked.',
          unprocessable: 'This model is not post-processed locally. Size, LODs and collider are not checked.',
          unmeasured: 'The model has not been measured yet. This grade is provisional.'
        },
        motionCheck: {
          title: 'Motion check',
          glb: 'Play idle and walk under the viewport. If the shoulders or crotch tear, use “Unify seam weights”.',
          other: 'Press “Complete base motions (local)” in the motion studio to get a GLB version, then check motion and seams.',
          openSeams: 'Open Unify seam weights',
          openMotion: 'Open the motion studio'
        }
      },
      technical: {
        title: 'Technical findings',
        findings_one: '{{count}} finding',
        findings_other: '{{count}} findings',
        noFindings: 'None',
        pending: 'This version has not been analyzed yet.',
        notGltf: 'FBX / OBJ models are not analyzed locally.',
        clean: 'The mesh analysis found no problems',
        fixed: 'Auto-fixed',
        fixable: 'Fixable by post-processing',
        topology: '{{boundary}} open edges · {{nonManifold}} non-manifold edges · {{components}} components',
        texelDensity: 'texel density {{value}} px/m'
      },
      acceptance: {
        title: 'Acceptance checklist',
        against: 'Against',
        ownPreset: 'Own preset · {{platform}}',
        assumedPreset: 'Default preset · {{platform}}',
        noPreset: 'No preset',
        judged: {
          asset_type: 'No preset chosen. Triangles are graded for the asset type on the default platform ({{preset}}).',
          defaults: 'No preset chosen. Triangles are graded against the default preset ({{preset}}).',
          none: 'This version has no preset, so the triangle budget and similar checks do not apply.'
        },
        whatIf: 'Graded for “{{platform}}”: {{grade}}.',
        summary: '{{pass}} passed · {{warn}} warned · {{fail}} failed · {{manual}} to confirm',
        passCount: '{{count}} passed',
        warnCount_one: '{{count}} warning',
        warnCount_other: '{{count}} warnings',
        failCount: '{{count}} failed',
        measured: {
          triangles: '{{value}} triangles, budget maximum {{limit}}',
          vertices: 'Largest mesh: {{value}} vertices, limit {{limit}}',
          size: 'Measured {{value}}, target {{limit}}',
          materials: 'Materials: {{value}}, maximum {{limit}}',
          texture: 'Largest texture {{value}} px, cap {{limit}} px',
          bonesMin: 'Bones: {{value}}, at least {{limit}} required',
          bonesMax: 'Bones: {{value}}, maximum {{limit}}',
          lodRatio: 'Triangle ratio between levels {{value}}, expected {{limit}}',
          colliders_one: '{{count}} collider',
          colliders_other: '{{count}} colliders'
        },
        purpose: {
          label: 'Graded as',
          hint: 'The triangle budget depends on this purpose and the target platform ({{platform}}).'
        },
        goRemesh: 'Use Remesh instead',
        goRepair: 'Fix colors (free)',
        manual: 'Check visually',
        inUnity: 'Check in Unity',
        confirm: 'Confirm: {{label}}',
        confirmedByYou: 'Confirmed',
        confirmFailed: 'Could not save this confirmation',
        // short, for the 276 px rail
        afterDelivery: 'After sending',
        afterImport: 'After the import',
        sendToUnity: 'Send to Unity',
        unity: {
          notDelivered: 'This version has not been sent to Unity yet. These rows are checked after the import.',
          importing: 'Sent to “{{project}}”, waiting for Unity to import it. These rows are checked after the import.',
          delivered: 'Sent to “{{project}}”, but no import result came back (no plugin, or the editor is not connected). Check in Unity, then tick the rows here.',
          receipt: 'Checked from the Unity import in “{{project}}” on {{time}}.',
          receiptOld: 'The plugin in “{{project}}” is outdated, so the import has no check results. Upgrade the plugin and send again, or check in Unity and tick the rows here.',
          failed_one: '{{count}} check failed in the latest Unity import. See below.',
          failed_other: '{{count}} checks failed in the latest Unity import. See below.',
          warned_one: '{{count}} check has a warning in the latest Unity import. See below.',
          warned_other: '{{count}} checks have warnings in the latest Unity import. See below.'
        },
        afterPostprocess: 'Checked after local post-processing',
        pending_one: '{{count}} more check runs after local post-processing.',
        pending_other: '{{count}} more checks run after local post-processing.',
        pendingNotProcessable_one: '{{count}} check is skipped.',
        pendingNotProcessable_other: '{{count}} checks are skipped.',
        goPostprocess: 'Post-process',
        goPostprocessFor: 'Post-process for this platform',
        allSkipped: 'No applicable checks',
        showSkipped: 'Show checks that do not apply ({{count}})',
        showSkippedPending: 'Show checks not run yet or not applicable ({{count}})',
        hideSkipped: 'Hide checks that do not apply',
        showAll: "Show all {{count}} checks",
        loadFailed: 'Could not load the acceptance checklist',
        status: {
          pass: 'Passed',
          warn: 'Warning',
          fail: 'Failed',
          manual: 'To confirm',
          skipped: 'Not applicable',
          pending: 'Checked after post-processing',
          waiting: 'Checked after sending to Unity',
          confirmed: 'Confirmed'
        }
      }
    }
  },
  recipe: {
    title: 'How it was made',
    method: 'Origin',
    local: 'Local post-processing',
    imported: 'Imported file',
    localConvert: 'Converted from {{from}} to GLB locally',
    textureEdit: 'Colors fixed by hand (textures replaced: {{count}})',
    provider: 'Provider',
    model: 'Model',
    file: 'Source file',
    preset: 'Preset',
    faces: 'Target faces',
    adaptive: 'Auto',
    topology: 'Topology',
    lowPoly: 'native low-poly',
    textureRow: 'Texture',
    texture: {
      none: 'None',
      color: 'Base color',
      pbr: 'PBR'
    },
    geometry: 'Geometry',
    geometryDetailed: 'Ultra detail',
    seed: 'Seed',
    format: 'Target format',
    credits: 'Cost',
    created: 'Created',
    prompt: 'Prompt',
    negative: 'Negative prompt',
    images: 'Input images',
    regenerate: 'Generate again with these settings',
    regenerateHint: 'Puts the input, preset and parameters of this generation into the generate panel'
  },
  topology: {
    triangle: 'Triangles',
    quad: 'Quads'
  },
  quality: {
    texture: {
      fast: 'Fast',
      standard: 'Standard',
      detailed: 'Detailed',
      extreme: 'Extreme'
    }
  },
  deliveries: {
    title: 'Delivery history',
    none: 'Not sent to Unity yet.',
    reveal: 'Locate in Unity',
    revealed: 'Selected “{{name}}” in Unity',
    revealedHint: 'Switch to the Unity editor. The asset is highlighted in the Project window.',
    revealUnavailable: 'Available once Unity has imported it',
    revealOffline: 'The Unity editor of this project is not connected. Open the project first.',
    revealFailed: 'Could not locate it in Unity',
    gaveUp: 'No format chosen, delivery canceled',
    gaveUpAsked: 'Why a choice was needed: {{reason}}',
    resend: 'Send again',
    loadFailed: 'Could not load the delivery history',
    more_one: '{{count}} older entry is not shown.',
    more_other: '{{count}} older entries are not shown.',
    openHistory: 'Open the full history'
  },
  history: {
    none: {
      title: 'No model open',
      description: 'Open a model to see each of its versions here.'
    },
    hintOne: 'One version so far; every operation adds a new one',
    hintMany: '{{count}} versions; click to view, or compare with the current one',
    current: 'Current',
    comparing: 'Comparing',
    setCurrent: 'Make current',
    setCurrentDone: 'v{{index}} is now the current version',
    setCurrentFailed: 'Could not switch the current version',
    compare: 'Compare',
    stopCompare: 'Stop comparing',
    label: 'Version note',
    labelPlaceholder: 'e.g. decimated to 5000, engine-ready',
    addLabel: 'Add a note',
    editLabel: 'Edit the note',
    labelFailed: 'Could not save the note',
    delete: 'Delete this version',
    deleteLast: 'At least one version must remain.',
    deleteTitle: 'Delete version v{{index}}?',
    deleteBody: 'The files of this version are permanently deleted from the library and cannot be recovered. Other versions are not affected.',
    deleteCurrentToParent: 'This is the current version. Its files cannot be recovered once deleted. The version it was made from, v{{index}}, becomes current.',
    deleteCurrentToNewest: 'This is the current version. Its files cannot be recovered once deleted. The newest remaining version, v{{index}}, becomes current.',
    deleteFailed: 'Could not delete the version'
  },
  import: {
    linkFailed: 'Could not import from the link'
  }
}

export const ja: typeof zh = {
  rail: {
    label: 'アセットとプロパティ',
    collapse: 'サイドバーを閉じる',
    expand: 'サイドバーを開く',
    tabs: {
      assets: 'アセット',
      properties: 'プロパティ',
      history: '履歴'
    },
    assets: {
      search: '名前、プロンプト、タグで検索',
      searchShort: '検索',
      folder: 'フォルダー',
      allFolders: 'すべてのフォルダー',
      import: 'インポート',
      importHint: 'ローカルのモデルをインポート（GLB / glTF / FBX / OBJ）',
      link: 'リンクからインポート',
      linkTitle: 'リンクからモデルをインポート',
      linkNote: '.glb / .fbx ファイルへの https 直リンクのみ対応です。',
      linkSubmit: 'インポート',
      count_one: 'アセット {{count}} 件',
      count_other: 'アセット {{count}} 件',
      triangles: '{{value}} ポリゴン',
      loadFailed: 'アセット一覧を読み込めませんでした',
      empty: {
        title: 'ライブラリは空です',
        description: '生成またはインポートしたモデルがここに表示されます。'
      },
      noMatch: {
        title: '一致するアセットがありません',
        description: '別のキーワードをお試しください。'
      }
    },
    properties: {
      none: {
        title: 'モデルが開かれていません',
        description: 'モデルを開くと、統計データ、品質評価、生成元がここに表示されます。'
      },
      name: '名前',
      slug: 'エンジン名',
      category: 'カテゴリ',
      tags: 'タグ',
      addTag: '追加',
      addTagHint: 'Enter で追加',
      removeTag: 'タグ「{{tag}}」を外す',
      saveFailed: '保存できませんでした',
      stats: {
        title: 'メッシュ統計',
        pending: '統計データを作成中です。',
        triangles: '三角ポリゴン',
        vertices: '頂点',
        size: 'サイズ',
        meshes: 'メッシュ / ドローコール',
        meshesValue: '{{meshes}} / {{drawCalls}}',
        materials: 'マテリアル',
        textures: 'テクスチャ',
        lods: 'LOD のポリゴン数',
        colliders: 'コライダーノード',
        bones: 'ボーン',
        bonesValue: '{{bones}} 本 · 頂点あたり最大 {{influences}} ウェイト',
        animations: 'アニメーション',
        fileSize: 'ファイルサイズ'
      },
      quality: {
        title: '品質評価',
        scope: {
          unprocessed: 'ローカル後処理は未実施です。サイズ、ピボット、LOD、コライダーはまだチェックしていません。',
          unprocessable: 'このモデルはローカル後処理の対象外です。サイズ、LOD、コライダーはチェックしません。',
          unmeasured: 'モデルがまだ測定されていないため、この評価は暫定です。'
        },
        motionCheck: {
          title: 'モーションチェック',
          glb: 'ビューポート下で待機と歩行を再生し、肩や股などが裂ける場合は「シームのウェイト統一」を使ってください。',
          other: '先にモーションスタジオの「基本モーションを補完（ローカル）」で GLB バージョンを作り、モーションとシームをチェックしてください。',
          openSeams: 'シームのウェイト統一へ',
          openMotion: 'モーションスタジオへ'
        }
      },
      technical: {
        title: '技術チェック',
        findings_one: '検出 {{count}} 件',
        findings_other: '検出 {{count}} 件',
        noFindings: 'なし',
        pending: 'このバージョンはまだメッシュ解析されていません。',
        notGltf: 'FBX / OBJ モデルはローカルのメッシュ解析の対象外です。',
        clean: 'メッシュ解析で問題は見つかりませんでした',
        fixed: '自動修復済み',
        fixable: '後処理で修復可能',
        topology: '開いたエッジ {{boundary}} · 非多様体エッジ {{nonManifold}} · 連結成分 {{components}}',
        texelDensity: 'テクセル密度 {{value}} px/m'
      },
      acceptance: {
        title: 'チェックリスト',
        against: '照合先',
        ownPreset: 'このバージョンのプリセット · {{platform}}',
        assumedPreset: 'デフォルトのプリセット · {{platform}}',
        noPreset: 'プリセットと照合しない',
        judged: {
          asset_type: 'プリセットが未選択のため、ポリゴン数はアセットの種類と既定のプラットフォーム（{{preset}}）で評価します。',
          defaults: 'プリセットが未選択のため、ポリゴン数はデフォルトのプリセット（{{preset}}）で評価します。',
          none: 'このバージョンには照合するプリセットがないため、ポリゴン数の予算などはチェックしません。'
        },
        whatIf: '「{{platform}}」での評価は {{grade}} です。',
        summary: '合格 {{pass}} · 警告 {{warn}} · 不合格 {{fail}} · 要確認 {{manual}}',
        passCount: '{{count}} 件合格',
        warnCount_one: '警告 {{count}} 件',
        warnCount_other: '警告 {{count}} 件',
        failCount: '{{count}} 件不合格',
        measured: {
          triangles: '{{value}} ポリゴン、予算の上限 {{limit}}',
          vertices: '最大のメッシュは {{value}} 頂点、上限 {{limit}}',
          size: '実測 {{value}}、目標 {{limit}}',
          materials: 'マテリアル {{value}} 個、上限 {{limit}}',
          texture: '最大テクスチャ {{value}} px、上限 {{limit}} px',
          bonesMin: 'ボーン {{value}} 本、最低 {{limit}} 本必要',
          bonesMax: 'ボーン {{value}} 本、上限 {{limit}} 本',
          lodRatio: '隣り合うレベルのポリゴン数比 {{value}}、{{limit}} の範囲が目安',
          colliders_one: 'コライダー {{count}} 個',
          colliders_other: 'コライダー {{count}} 個'
        },
        purpose: {
          label: '評価の用途',
          hint: 'ポリゴン数の予算は、この用途と対象プラットフォーム（{{platform}}）で計算します。'
        },
        goRemesh: '代わりにリトポロジーを使う',
        goRepair: '色の部分修正（無料）',
        manual: '目視での確認が必要です',
        inUnity: 'Unity で確認してください',
        confirm: '確認：{{label}}',
        confirmedByYou: '確認済み',
        confirmFailed: 'この確認を保存できませんでした',
        afterDelivery: 'Unity に送信後にチェック',
        afterImport: 'Unity へのインポート後にチェック',
        sendToUnity: 'Unity に送信',
        unity: {
          notDelivered: 'このバージョンはまだ Unity に送信されていません。以下の項目は Unity へのインポート後にチェックします。',
          importing: '「{{project}}」に送信済みで、Unity のインポートを待っています。以下の項目はインポート後にチェックします。',
          delivered: '「{{project}}」に送信しましたが、インポート結果を受け取っていません（プラグインが未導入、またはエディターが未接続）。Unity で確認してから、ここでチェックを付けてください。',
          receipt: '「{{project}}」での {{time}} の Unity インポート結果でチェックしました。',
          receiptOld: '「{{project}}」のプラグインが古いため、インポート結果にチェックのデータがありません。プラグインを更新して再送信するか、Unity で確認してからここでチェックを付けてください。',
          failed_one: '直近の Unity インポートで {{count}} 件が不合格でした。下の一覧をご覧ください。',
          failed_other: '直近の Unity インポートで {{count}} 件が不合格でした。下の一覧をご覧ください。',
          warned_one: '直近の Unity インポートで {{count}} 件に警告があります。下の一覧をご覧ください。',
          warned_other: '直近の Unity インポートで {{count}} 件に警告があります。下の一覧をご覧ください。'
        },
        afterPostprocess: 'ローカル後処理のあとにチェック',
        pending_one: 'ローカル後処理のあとにチェックする項目があと {{count}} 件あります。',
        pending_other: 'ローカル後処理のあとにチェックする項目があと {{count}} 件あります。',
        pendingNotProcessable_one: '{{count}} 件はチェックしません。',
        pendingNotProcessable_other: '{{count}} 件はチェックしません。',
        goPostprocess: '後処理へ',
        goPostprocessFor: 'このプラットフォームで後処理',
        allSkipped: '該当するチェック項目はありません',
        showSkipped: '対象外の {{count}} 件を表示',
        showSkippedPending: '未チェックと対象外の {{count}} 件を表示',
        hideSkipped: '対象外の項目を隠す',
        showAll: 'すべての {{count}} 件のチェックを表示',
        loadFailed: 'チェックリストを読み込めませんでした',
        status: {
          pass: '合格',
          warn: '警告',
          fail: '不合格',
          manual: '要確認',
          skipped: '対象外',
          pending: '後処理後にチェック',
          waiting: 'Unity に送信後にチェック',
          confirmed: '確認済み'
        }
      }
    }
  },
  recipe: {
    title: '生成方法',
    method: '生成元',
    local: 'ローカル後処理',
    imported: 'ローカルからインポート',
    localConvert: '{{from}} からローカルで GLB に変換',
    textureEdit: '手作業で色を修正、テクスチャ {{count}} 枚を差し替え',
    provider: '生成サービス',
    model: 'モデル',
    file: '元ファイル',
    preset: 'プリセット',
    faces: '目標ポリゴン数',
    adaptive: '自動',
    topology: 'トポロジー',
    lowPoly: 'ネイティブローポリ',
    textureRow: 'テクスチャ',
    texture: {
      none: 'テクスチャなし',
      color: 'ベースカラー',
      pbr: 'PBR'
    },
    geometry: 'ジオメトリ精度',
    geometryDetailed: '超高精細',
    seed: 'シード',
    format: '対象フォーマット',
    credits: '消費',
    created: '作成日時',
    prompt: 'プロンプト',
    negative: 'ネガティブプロンプト',
    images: '入力画像',
    regenerate: '同じ設定で再生成',
    regenerateHint: 'この生成の入力、プリセット、パラメーターを生成パネルに設定します'
  },
  topology: {
    triangle: '三角ポリゴン',
    quad: '四角ポリゴン'
  },
  quality: {
    texture: {
      fast: '高速',
      standard: '標準',
      detailed: '高精細',
      extreme: '最高'
    }
  },
  deliveries: {
    title: '送信履歴',
    none: 'まだ Unity に送信していません。',
    reveal: 'Unity で表示',
    revealed: 'Unity で「{{name}}」を選択しました',
    revealedHint: 'Unity エディターに切り替えてください。Project ウィンドウでアセットがハイライトされています。',
    revealUnavailable: 'Unity へのインポートが完了すると表示できます',
    revealOffline: 'このプロジェクトの Unity エディターが接続されていません。先にプロジェクトを開いてください。',
    revealFailed: 'Unity で表示できませんでした',
    gaveUp: '形式が未選択のため送信をキャンセル',
    gaveUpAsked: '選択が必要だった理由：{{reason}}',
    resend: '再送信',
    loadFailed: '送信履歴を読み込めませんでした',
    more_one: 'これより古い履歴が {{count}} 件あります。',
    more_other: 'これより古い履歴が {{count}} 件あります。',
    openHistory: 'エンジンのページですべて見る'
  },
  history: {
    none: {
      title: 'モデルが開かれていません',
      description: 'モデルを開くと、各バージョンがここに一覧表示されます。'
    },
    hintOne: 'バージョンは 1 つだけで、処理のたびに新しいバージョンが追加されます',
    hintMany: '{{count}} 個のバージョン：クリックで表示、または現在のバージョンと比較',
    current: '現在',
    comparing: '比較中',
    setCurrent: '現在のバージョンにする',
    setCurrentDone: 'v{{index}} を現在のバージョンにしました',
    setCurrentFailed: '現在のバージョンを切り替えられませんでした',
    compare: '比較',
    stopCompare: '比較を終了',
    label: 'バージョンのメモ',
    labelPlaceholder: '例：ポリゴンを 5000 に削減、エンジンで使用可',
    addLabel: 'メモを追加',
    editLabel: 'メモを編集',
    labelFailed: 'メモを保存できませんでした',
    delete: 'このバージョンを削除',
    deleteLast: 'バージョンは少なくとも 1 つ残す必要があります。',
    deleteTitle: 'バージョン v{{index}} を削除しますか？',
    deleteBody: 'このバージョンのファイルはライブラリから完全に削除され、元に戻せません。ほかのバージョンには影響しません。',
    deleteCurrentToParent: 'これは現在のバージョンです。削除すると元に戻せません。作成元のバージョン v{{index}} が現在のバージョンになります。',
    deleteCurrentToNewest: 'これは現在のバージョンです。削除すると元に戻せません。残りの中で最新のバージョン v{{index}} が現在のバージョンになります。',
    deleteFailed: 'バージョンを削除できませんでした'
  },
  import: {
    linkFailed: 'リンクからインポートできませんでした'
  }
}
