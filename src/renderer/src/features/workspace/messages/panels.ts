export const zh = {
  cloud: {
    unavailable: {
      noKey: {
        title: '尚未配置密钥',
        description: '此操作需要 Tripo、Meshy 或腾讯混元的密钥。'
      },
      unsupported: {
        title: '已配置的服务商均不支持此操作',
        description: '请更换服务商，或检查密钥是否已开通「{{op}}」。'
      },
      openSettings: '前往生成服务设置'
    },
    provider: {
      label: '服务商',
      own: '生成此模型的服务商',
      only: '仅此一个可用',
      sameHint: '沿用原云端任务，无需上传。',
      sameHintUntil: '沿用原云端任务，{{provider}} 预计保留至 {{date}}。',
      sameHintUntilOnly: '沿用原云端任务，{{provider}} 预计保留至 {{date}}，过期后需重新生成该结果。',
      chainLate: '原云端任务的预计保留期已于 {{date}} 结束。提交失败时，请先重新生成该结果。',
      expiredHint: '原云端任务已超过预计保留期，将上传本地模型文件。',
      importHint: '模型文件将先上传到此服务商。',
      linkHint: '将使用导入此版本时的公网链接，链接内容须与本地文件一致。',
      otherHint: '此模型来自 {{provider}}，将作为文件上传到所选服务商。'
    },
    rules: {
      fixed: '已按服务商要求自动调整'
    },
    source: {
      needsTask: '{{provider}} 的此操作仅支持其自身的云端任务，不支持上传文件。',
      needsLink: '{{provider}} 仅支持公网链接。请通过「从链接导入」导入模型的 https 直链，或使用其自身的云端任务。',
      format: '{{provider}} 不支持 {{format}} 文件，仅支持 {{accepted}}。',
      tooLarge: '模型文件大小为 {{size}}，超过 {{provider}} 的上传上限 {{max}}。',
      blocked: '所选服务商无法处理此版本，原因见上方。'
    },
    checking: '正在检查参数和费用',
    running: '云端任务进行中…',
    runningHint: '此资产已有云端任务在进行，请等待任务结束后再提交。',
    checkFailed: '参数检查失败',
    cost: {
      label: '预计消耗'
    },
    billing: {
      none: '提交后云端任务无法取消，将照常计费。',
      pending_only: '任务开始运行后无法取消，将照常计费。',
      any: '提交后开始计费。取消时，已完成的部分照常计费。'
    },
    extras: {
      title: '高级参数',
      changed: '已修改 {{count}} 项',
      providerDefault: '服务商默认'
    }
  },
  repair: {
    mode: {
      label: '修改方式',
      repair: '局部修色 · 免费',
      cloud: '整体重贴图 · 云端'
    },
    preparing: '正在准备贴图…',
    waitingModel: '等待模型加载…',
    intro: '在模型上直接涂抹，修正颜色有误的区域。',
    controls: '左键涂 · 右键转动 · 滚轮缩放 · 按住空格临时转动 · Alt + 点击取色',
    tool: {
      label: '工具',
      heal: '修复',
      healHint: '涂抹小块错色，松开后用周围的颜色填补',
      paint: '上色',
      paintHint: '用所选颜色覆盖原有纹理',
      erase: '还原',
      eraseHint: '将涂抹过的区域恢复原样',
      navigate: '转动',
      navigateHint: '使用左键转动视角'
    },
    colour: {
      label: '上色颜色',
      pick: '从模型上取色',
      pickHint: '点击模型上颜色正确的位置',
      picking: '点击模型取色…'
    },
    size: { label: '笔刷大小', hint: '也可按 [ 和 ] 调整' },
    opacity: { label: '不透明度 · {{percent}}%', hint: '每一笔覆盖原颜色的程度，再次涂抹可叠加' },
    hardness: { label: '边缘硬度 · {{percent}}%', hint: '数值越低，边缘越柔和' },
    undo: '撤销',
    redo: '重做',
    compare: '按住查看原图',
    comparing: '正在显示原图',
    working: '正在补色…',
    notice: {
      not_paintable: '此部位无法修色，请更换位置。',
      pick_narrow: '此处较窄，请点击同一部位较宽的区域取色。',
      shared: '此处无法单独修色，已跳过。',
      too_large: '单笔范围过大。请放大模型，分多笔涂抹。',
      no_surroundings: '部分区域周围没有可参考的颜色。请缩小涂抹范围，或改用「上色」。',
      two_colours: '此处有两种差异较大的颜色。颜色不对时请撤销（Ctrl+Z），按住 Alt 点击正确的颜色后再涂抹。',
      unchanged: '填补的颜色与原色几乎相同。请按住 Alt 点击所需的颜色后再涂抹。'
    },
    target: '正在修改 v{{index}}，保存后生成新版本。',
    pictures: '此模型有 {{total}} 张颜色贴图，其中 {{editable}} 张可修改。',
    image: {
      choose: '选择要修改的颜色贴图',
      chooseHint: '每次修改一张（共 {{total}} 张，可选 {{editable}} 张），保存后可继续修改其他贴图。',
      fallback: '贴图 {{index}}',
      materialFallback: '材质 {{index}}',
      materials: '用于：{{names}}',
      current: '本次修改：{{name}} · {{width}} × {{height}}',
      currentHint: '只能涂抹使用此贴图的部位。',
      change: '更换贴图'
    },
    blocked: {
      title: '此模型无法修色',
      none: '模型中没有颜色贴图。',
      external: '贴图未内嵌在模型文件中。',
      format: '贴图不是 PNG、JPEG 或 WebP 格式。',
      not_base_colour: '此贴图不是颜色贴图。',
      other_slot: '此贴图同时用作法线等其他贴图，无法单独修色。',
      shared_image: '多张贴图共用同一份图片数据。请在建模软件中拆分后重新导入。',
      uv_set: '使用第二套 UV 的贴图无法修色。',
      uv_transform: '带有缩放或偏移的贴图无法修色。',
      sampler: '使用夹取或镜像平铺的贴图无法修色。请在建模软件中烘焙为重复平铺后重新导入。',
      transparent: '透明或镂空的材质无法修色。',
      extension_source: 'KTX2、AVIF 等压缩格式的贴图无法修色。',
      unreadable: '无法读取贴图。',
      too_large: '大于 4096 像素的贴图无法修色。',
      bit_depth: '16 位贴图无法修色。',
      orientation: '带有旋转标记的贴图无法修色。'
    },
    lost: '模型已更换，未保存的修色已丢失。',
    save: '保存修复版本',
    saving: '正在保存…',
    saveHint: '尚无改动',
    discard: '放弃修改',
    discardConfirm: { title: '放弃未保存的修色？', description: '未保存的涂抹将全部丢失。', confirm: '放弃', cancel: '返回' },
    closeConfirm: { title: '关闭前放弃修色？', description: '修色尚未保存，关闭窗口后将丢失。', confirm: '放弃修色并关闭', cancel: '返回' },
    saveBusy: { title: '正在保存修色', description: '请等待保存完成后再离开或关闭窗口。', confirm: '继续等待' },
    saved: {
      title: '已保存为 v{{index}} · 局部修色',
      body: '文件大小 {{before}} → {{after}}',
      branch: '修色版本未设为当前版本，可在右侧「历史」中查看。',
      again: '继续修色',
      compare: '与修色前（v{{index}}）对比'
    },
    failed: '保存失败',
    leave: '尚未保存的修色'
  },
  texture: {
    source: {
      label: '贴图依据',
      text: '文字描述',
      image: '参考图',
      original: '沿用原参考'
    },
    prompt: {
      label: '贴图描述',
      hint: '写明材质、颜色和新旧程度，例如「做旧的黄铜，边角有磨损」。',
      placeholder: '描述想要的表面效果'
    },
    image: {
      label: '参考图',
      hint: '贴图将参照此图的颜色和材质。',
      pick: '选择图片',
      failed: '无法读取参考图',
      fromAsset: '生成时用的图片',
      reuse: '或使用生成此模型时的图片：',
      useThis: '使用此图'
    },
    original: {
      hint: '使用生成此模型时的参考，重新生成贴图。'
    },
    model: {
      label: '贴图模型'
    },
    quality: {
      label: '贴图质量',
      hint: {
        fast: '速度最快，适合预览大致效果。',
        standard: '兼顾速度与细节，适用于大多数情况。',
        detailed: '分辨率更高，耗时更长，消耗积分更多。',
        extreme: '最高分辨率，适合特写镜头。'
      }
    },
    pbr: {
      label: 'PBR 贴图',
      hint: '同时生成法线、金属度和粗糙度贴图。',
      unsupported: '此服务商的贴图生成不支持 PBR。'
    },
    incomplete: {
      text: '请先填写贴图描述。',
      image: '请先选择参考图。'
    },
    submit: '开始生成贴图'
  },
  remesh: {
    mode: {
      label: '方式',
      retopology: { name: '智能重拓扑', description: '重建布线，生成整洁的低模，适合导入引擎' },
      decimate: { name: '减面', description: '保持外形，仅减少面数' }
    },
    topology: {
      label: '拓扑',
      triangleHint: '结果为 GLB，可继续进行本地后处理。',
      quadHint: '四边面结果为 FBX 格式，无法进行本地后处理。'
    },
    faces: {
      label: '目标面数',
      unitTriangle: '三角面',
      unitQuad: '四边面',
      budgetMark: '预设 {{value}}',
      currentHint: '当前模型 {{current}} 三角面。',
      aboveCurrent: '当前模型仅 {{current}} 三角面，更高的目标只增加面数，不增加细节。',
      auto: '由服务商决定面数',
      autoSwitchHint: '按模型复杂度自动确定。',
      autoValue: '自适应',
      autoHint: '不指定面数时，结果可能超出预设的面数预算。',
      none: '{{provider}} 的重拓扑不支持指定面数，可在下方「高级参数」中选择档位。'
    },
    bake: {
      label: '烘焙贴图',
      hint: '将原模型的贴图烘焙到新网格上。',
      unsupported: '此方式不支持烘焙贴图，结果将不含贴图。',
      untextured: '当前模型没有贴图，无需烘焙。'
    },
    submit: '开始重拓扑',
    submitDecimate: '开始减面'
  },
  rig: {
    step: '① 绑骨',
    order: {
      title: '先改网格，再绑骨',
      description: '请在绑骨前完成重拓扑、减面和本地后处理。绑骨后修改网格会丢失骨骼和权重。'
    },
    tooDense: '当前模型有 {{triangles}} 三角面，超过此服务商的绑骨上限 {{max}}。请先重拓扑或减面。',
    needsTexture: '此服务商仅支持为带贴图的模型绑骨。请先生成贴图。',
    alreadyRigged: '此模型已带有骨骼，重新绑骨将替换原有骨骼。',
    weightFix: {
      label: '权重整理（本地、免费）',
      hint: '按部件整理组装角色的权重：尾巴跟随一根骨骼，裙摆与手臂分离。',
      readFailed: '读取部件对应关系失败',
      failed: '无法开始权重整理',
      unmatched: '未对应',
      unclaimed: '未对应到部件的网格：{{nodes}}',
      none: '此角色没有尾巴类挂件或外层服装，无需整理。',
      anchor: '「{{part}}」整件跟随',
      skirt: '「{{part}}」的裙摆区域',
      topY: '裙摆顶部高度（m）',
      sleeve: '袖子保护半径（m）',
      skeleton: '髋部高 {{hips}} m，腿长 {{leg}} m。低于裙摆顶部、且在袖子保护半径之外的部分视为裙摆。',
      left: '未对应到网格的部件：{{parts}}',
      run: '整理权重并保存为新版本',
      note: '之后新增的动作需重新烘焙，裙摆才能随之运动。',
      done: '已整理 {{anchors}} 个部件和 {{skirt}} 个裙摆顶点。',
      // 接缝权重统一 (workers/mesh/seams.ts)
      seams: {
        label: '接缝权重统一',
        description: '检查待机、行走、挥手等动作中的接缝，修复裂开超过 {{gap}} mm 的位置。',
        gapField: '允许的开缝宽度（mm）',
        run: '检查并统一接缝权重，保存为新版本',
        done: '已检查 {{detected}} 处接缝，其中 {{confirmed}} 处裂开超过 {{gap}} mm，已修复 {{repaired}} 处。',
        gap: '最大开缝：{{before}} mm → {{after}} mm',
        bones: '涉及骨骼：{{bones}}',
        left: '其余 {{count}} 处未修复，可在建模软件中处理。',
        clean: '已检查 {{detected}} 处接缝，没有超过 {{gap}} mm 的裂缝。'
      }
    },
    hunyuanLimit: {
      title: '推荐使用 Tripo 或 Meshy 绑骨',
      description: '混元绑骨的角色活动时，腰部和背包处容易拉伸。'
    },
    lastFailed: {
      title: '上次自动绑骨失败',
      description: '已按静态角色继续处理，可在此重新绑骨。原因：{{reason}}'
    },
    type: {
      label: '骨架类型',
      auto: '自动识别',
      autoHint: '免费检查能否绑骨，并判断骨架类型',
      biped: '双足人形',
      quadruped: '四足',
      hexapod: '六足',
      octopod: '八足',
      avian: '鸟类',
      serpentine: '蛇形',
      aquatic: '水生',
      others: '其他'
    },
    precheck: {
      label: '绑骨预检（免费）',
      run: '检查能否绑骨（免费）',
      again: '重新检查（免费）',
      unchecked: '尚未检查。',
      pass: '预检通过，推荐骨架：{{type}} · {{at}}',
      fail: '此模型无法绑骨，识别的骨架：{{type}} · {{at}}。常见原因是姿势复杂或手臂贴近身体。',
      noType: '未给出',
      error: '预检未完成',
      blockedFail: '预检未通过，此模型无法付费绑骨',
      pending: '上次检查未得到结果，请重新检查。',
      noVerdict: '上次检查未给出结论，请重新检查。',
      history: '此前通过：{{at}}'
    },
    skeleton: {
      label: '骨骼命名',
      mixamo: { name: 'Mixamo 命名', description: '适用于 Unity Humanoid 和 Mixamo 动作' },
      provider: { name: '服务商原生命名', description: '适用于服务商的动作库' }
    },
    format: {
      label: '输出格式',
      hint: {
        fbx: 'Unity 可以直接导入带骨骼的 FBX。',
        glb: '带骨骼的 GLB 需要项目中已安装 glTF 导入器。'
      }
    },
    model: {
      label: '绑骨模型'
    },
    submit: '开始绑骨'
  },
  neuron: {
    step: '③ 神经元绑定',
    intro: {
      title: '本地部件骨骼',
      description: '识别身体和可活动的部件并生成动作，适合非人形模型。人形角色请使用「① 绑骨」。'
    },
    onlyGlb: '仅 GLB 版本支持神经元绑定。FBX / OBJ 版本请在建模软件中转换为 GLB 后重新导入。',
    humanoidAsset: '此资产为人形角色，请使用「① 绑骨」。',
    propAsset: '此资产为道具 / 场景。不需要活动的部件，请将「动作」设为「不动」。',
    alreadyRigged: '此版本已带有骨骼，无需神经元绑定。',
    analyzing: '正在分析部件…',
    analyzeFailed: '分析失败',
    verdict: {
      ok_one: '找到 {{count}} 个可动部件。',
      ok_other: '找到 {{count}} 个可动部件。',
      humanoid: '此形状接近人形，推荐使用「① 绑骨」。',
      rigid: '未找到可动部件：模型为一个整体，或部件紧贴身体。',
      already_rigged: '此版本已带有骨骼。',
      unreadable: {
        not_closed: '网格未封闭，无法分析部件。',
        no_triangles: '模型没有可分析的三角面。',
        other: '无法分析此网格。'
      }
    },
    facing: '模型朝向未知。动作前后颠倒时，请先在「后处理」中旋转 180°，再重新绑定。',
    list: { label: '神经元', hint: '每个部件对应一个控制节点，可逐个修改动作和幅度。' },
    role: { label: '部位', head: '头', arm: '臂', leg: '腿', tail: '尾', ear: '耳 / 触角', other: '其他', floating: '悬浮部件' },
    side: { left: '左', right: '右', center: '' },
    motion: { label: '动作', auto: '按部位默认', swing: '前后摆', flap: '上下扇', wag: '左右摆', none: '不动' },
    amplitude: { label: '幅度（行走）', unit: '°' },
    segments_one: '{{count}} 段 · 长 {{length}}',
    segments_other: '{{count}} 段 · 长 {{length}}',
    resolution: { label: '分析精度', hint: '数值越高，可识别的部件越小，耗时越长。', coarse: '粗略 48', normal: '标准 64', fine: '精细 96' },
    blend: { label: '过渡圈数', hint: '部件边界两侧混合权重的顶点圈数，0 为硬绑定。' },
    clips: { label: '动作片段', idle: '待机 idle', walk: '行走 walk', action: '动作 action' },
    submit: '绑定并生成动作',
    submitHint: '生成带骨骼和动作的新版本，发送到 Unity 时自动配置 Animator。',
    failed: '无法开始神经元绑定'
  },
  animate: {
    step: '② 动画',
    local: {
      title: '本地动作（免费）',
      has_one: '此模型已有 {{count}} 个动作：{{names}}。可在「动作设计台」中播放、调整和保存。',
      has_other: '此模型已有 {{count}} 个动作：{{names}}。可在「动作设计台」中播放、调整和保存。',
      none: '使用模板添加待机、行走、挥手等动作。',
      open: '前往动作设计台',
      cloud: '云端动作（消耗积分）'
    },
    external: {
      label: '外部动作文件（Mixamo 等）',
      hint: '随 FBX 发送到 Unity，文件名即动作名。',
      add: '添加 FBX 动作…',
      remove: '移除',
      removeTitle: '移除动作文件「{{name}}」？',
      removeBody: '文件将从此版本中删除，无法恢复。',
      failed: '添加动作文件失败',
      skipped: '已跳过：{{names}}。支持 {{accepted}}。',
      removeFailed: '移除动作文件失败',
      mixamo: {
        title: 'Mixamo 的下载方式',
        steps: '登录 https://www.mixamo.com/#/ → 选择动作 → Download：Format 选择「FBX for Unity」，Skin 选择「Without Skin」→ 将下载的 FBX 添加到此处。仅适用于人形骨架。'
      }
    },
    presets: {
      label: '动作',
      hint: '一次最多 {{max}} 个，按动作数量计费。',
      selected: '已选 {{count}} / {{max}}',
      search: '搜索动作',
      none: '没有匹配的动作',
      more: '再显示 {{count}} 个',
      loadFailed: '动作列表加载失败',
      wrongSkeleton: '骨架不符，请移除'
    },
    category: {
      basic: '基础',
      locomotion: '移动',
      combat: '战斗',
      creature: '生物',
      emotion: '情绪',
      social: '社交',
      sport: '运动',
      dance: '舞蹈',
      daily: '日常'
    },
    inPlace: {
      label: '原地动画',
      hint: '去除位移，移动由角色控制器驱动。',
      unsupported: '此服务商不支持去除位移。'
    },
    needsRig: {
      title: '请先完成绑骨',
      description: '{{provider}} 仅支持为其自身绑骨的模型添加动作。请先完成「① 绑骨」，再选择动作。'
    },
    riggedVersion: {
      title: '此版本不支持云端动作',
      open: '前往已绑骨的 v{{index}}'
    },
    incomplete: '请至少选择一个动作。',
    submit: '开始生成动画',
    mode: {
      label: '动作来源',
      presets: '预设动作',
      text: '文字生成动作'
    },
    text: {
      prompt: '动作描述',
      promptHint: '用一句话描述角色的动作，最多 {{max}} 个字符。使用英文效果更稳定。',
      placeholder: '例如：a person waves with the right hand, then bows',
      duration: '时长（秒）',
      durationHint: '{{min}}–{{max}} 秒，步长 {{step}} 秒。',
      incomplete: '请先填写动作描述。',
      submit: '生成文字动作'
    }
  },
  postprocess: {
    auto: '跟随预设',
    autoHint: '跟随预设，可手动修改',
    reset: {
      preset: '恢复为预设值',
      default: '恢复默认'
    },
    seeded: '已按验收建议填写',
    seededPlatform: '已切换为对照平台',
    seededPlatformBody: '预设的目标平台已改为「{{platform}}」。',
    seededTolerance: '已放宽形变容差',
    seededToleranceBody: '形变容差已改为 {{percent}}，点击「开始后处理」重新处理。',
    from: {
      label: '处理对象',
      original: '原始 v{{index}}',
      shown: '当前显示 v{{index}}',
      hint: {
        original: '从未经后处理的版本重新处理，保留更多细节。',
        shown: '在已处理的版本上继续处理。'
      }
    },
    preset: {
      title: '预设',
      off: '不使用预设',
      use: '按预设处理',
      useHint: '面数预算、LOD、碰撞体、轴心和尺寸均按预设设置。',
      offHint: '仅清理：不减面、不生成 LOD，自动选择碰撞体。',
      assetType: '资产类型',
      platform: '目标平台',
      style: '美术风格'
    },
    mesh: {
      title: '网格'
    },
    triangles: {
      label: '三角面目标',
      placeholder: '不减面',
      budget: '当前 {{current}}，超过 {{max}} 时才减面。',
      none: '当前 {{current}}，未设预算，不减面。',
      explicit: '当前 {{current}}，将减至此数值。',
      alreadyBelow: '当前 {{current}}，已低于目标，不减面。',
      wontReach: '上次减至 {{reached}} 时停止（形变容差 {{bound}}）。如需更少面数，请放宽形变容差或改用「重拓扑」。',
      wontReachWidest: '上次已使用最大形变容差（{{bound}}），减至 {{reached}} 时停止。如需更少面数，请使用「重拓扑」。',
      ratio: '{{percent}}%'
    },
    tolerance: {
      label: '形变容差',
      name: {
        strict: '严格',
        standard: '标准',
        loose: '宽松',
        looser: '很宽松',
        widest: '最大'
      },
      hint: '{{name}}：减面时表面最多偏离原模型最长边的 {{percent}}。',
      custom: '减面时表面最多偏离原模型最长边的 {{percent}}。',
      idle: '当前面数在预算内，无需减面。'
    },
    lods: {
      label: 'LOD 层级',
      off: '不生成',
      preview: 'LOD{{level}} ≈ {{triangles}}'
    },
    collider: {
      label: '碰撞体',
      auto: { name: '自动', hint: '按模型形状选择最合适的类型', summary: '自动碰撞体' },
      box: { name: '盒体', hint: '开销最小，适合箱子、家具等方正物体', summary: '盒体碰撞体' },
      sphere: { name: '球体', hint: '适合接近球形的物体', summary: '球体碰撞体' },
      capsule: { name: '胶囊体', hint: '适合角色和细长的物体', summary: '胶囊体碰撞体' },
      convex: { name: '凸包', hint: '贴合外形的凸多面体，最多 64 个顶点', summary: '凸包碰撞体' },
      mesh: { name: '简化网格', hint: '保留凹陷，只能用于静态物体', summary: '简化网格碰撞体' },
      none: { name: '不生成', hint: '不带碰撞体', summary: '无碰撞体' }
    },
    transform: {
      title: '轴心与尺寸'
    },
    pivot: {
      label: '轴心',
      hint: {
        'bottom-center': '放在地面上的物体',
        center: '悬空或需要绕中心旋转的物体',
        grip: '手持物：先置于中心，导入引擎后再微调',
        'grid-corner': '按网格拼接的模块化部件',
        'keep-origin': '保留原有原点'
      }
    },
    size: {
      label: {
        height: '高度',
        longest: '最长边'
      },
      current: '当前 {{size}}',
      keep: '保持原尺寸'
    },
    yaw: {
      label: '朝向旋转',
      hint: '绕竖直轴旋转，使正面朝向 +Z。'
    },
    textures: {
      title: '贴图',
      label: '贴图尺寸上限',
      follow: '跟随预设',
      followValue: '跟随预设（{{size}} px）',
      keep: '保持原尺寸'
    },
    summary: {
      title: '将要执行',
      noBudget: '不减面',
      budget: '面数预算 {{target}} 三角面',
      decimate: '减面到 {{target}} 三角面',
      keepTriangles: '面数不变（{{triangles}}）',
      // morph targets of a static model
      keepExpressions_one: '保留 {{count}} 个表情',
      keepExpressions_other: '保留 {{count}} 个表情',
      dropExpressions_one: '移除 {{count}} 个表情',
      dropExpressions_other: '移除 {{count}} 个表情',
      dropExpressionsNote_one: '将移除此模型的 {{count}} 个表情（形态键）。关闭减面和 LOD 可保留表情。',
      dropExpressionsNote_other: '将移除此模型的 {{count}} 个表情（形态键）。关闭减面和 LOD 可保留表情。',
      tolerance: '形变容差 {{percent}}',
      textures: '贴图不超过 {{size}} px',
      lods_one: '{{count}} 级 LOD',
      lods_other: '{{count}} 级 LOD',
      noLods: '不生成 LOD',
      keepPivot: '保持原点',
      pivot: '轴心在{{rule}}',
      keepSize: '保持原尺寸',
      size: {
        height: '高 {{size}}',
        longest: '最长边 {{size}}'
      },
      resize: {
        height: '高 {{from}} → {{size}}',
        longest: '最长边 {{from}} → {{size}}'
      },
      yaw: '旋转 {{degrees}}°',
      repeat: '形变容差 {{bound}} 下最多减至 {{reached}}，无法达到 {{target}}。'
    },
    submit: '开始后处理',
    submitAgain: '仍然重新处理',
    same: {
      title: 'v{{index}} 已是此组设置的结果',
      view: '查看 v{{index}}'
    },
    many: {
      own: {
        assetType: '各自的类型',
        platform: '各自的平台',
        style: '各自的风格'
      },
      ownPreset: '各自的预设',
      followOwn: '按各自预设',
      followOwnHint: '每个模型按各自的预设处理；选择一个预设后，全部按该预设处理。',
      triangles: {
        mixed: '按各自的预设减至 {{min}} 到 {{max}} 三角面。填写数值后，超过该数值的模型均减至此数值。',
        budget: '超过 {{max}} 三角面的模型将减至 {{target}}。',
        none: '未设面数预算，均不减面。',
        explicit: '超过此数值的模型均将减至此数值。'
      },
      size: {
        label: '尺寸（高度或最长边）',
        hint: '按各自预设的方向缩放；留空则按各自预设。'
      }
    },
    running: '正在处理…',
    free: '在本机完成，不消耗积分。',
    failed: '无法开始后处理',
    optionsFailed: '读取后处理选项失败',
    result: {
      title: '处理结果',
      summary: 'v{{from}} → v{{to}}',
      before: '处理前 v{{index}}',
      after: '处理后 v{{index}}',
      texture: '最大贴图',
      lods: 'LOD',
      lodLevels_one: '{{count}} 级',
      lodLevels_other: '{{count}} 级',
      expressions: '表情（形态键）',
      collider: '碰撞体',
      none: '无',
      compare: '与处理前对比',
      missed: {
        title: '未达到目标面数',
        over: '目标 {{target}} 三角面，实际减至 {{actual}}，超过预算上限 {{max}}（形变容差 {{bound}}）。',
        overExact: '目标 {{target}} 三角面，实际减至 {{actual}}（形变容差 {{bound}}）。',
        within: '目标 {{target}} 三角面，实际减至 {{actual}}，在预算上限 {{max}} 以内（形变容差 {{bound}}）。',
        rigged: '带骨骼的模型不支持本地减面。当前 {{actual}} 三角面，预算上限 {{max}}。如需更少面数，请使用「重拓扑」。',
        widen: '可放宽形变容差后重新处理，或改用「重拓扑」。',
        widest: '形变容差已为最大档。如需更少面数，请使用「重拓扑」。',
        widenTo: '放宽到 {{percent}} 再处理',
        remesh: '改用重拓扑'
      },
      seams: '接缝附近的贴图可能拉伸，可在 UV 显示模式中检查。',
      gradeWhy: '评级由 {{from}} 变为 {{to}}，原因：',
      gradeRepaired: '评级 B：发现的问题均已自动修复。',
      checklist: '在验收清单中查看',
      checklistMore_one: '还有 {{count}} 项，在验收清单中查看',
      checklistMore_other: '还有 {{count}} 项，在验收清单中查看'
    },
    blocked: {
      notGltf: {
        title: '此版本无法在本地后处理',
        description: '本地后处理仅支持 GLB 文件。',
        next: '如需调整面数，请使用「重拓扑」在云端处理；尺寸和轴心将在导入 Unity 时按预设设置。'
      },
      rigged: {
        title: '带骨骼的模型不支持本地后处理',
        description: '减面和 LOD 生成需在绑骨前完成。',
        next: '如需修改网格，请返回绑骨前的版本处理，再重新绑骨。'
      }
    }
  }
}

export const en: typeof zh = {
  cloud: {
    unavailable: {
      noKey: {
        title: 'No API key yet',
        description: 'This needs a Tripo, Meshy or Tencent Hunyuan API key.'
      },
      unsupported: {
        title: 'None of your configured providers supports this',
        description: 'Use another provider, or check that your API key includes “{{op}}”.'
      },
      openSettings: 'Open 3D provider settings'
    },
    provider: {
      label: 'Provider',
      own: 'made this model',
      only: 'Only one available',
      sameHint: 'Continues from the original cloud task. No upload needed.',
      sameHintUntil: 'Continues from the original cloud task. {{provider}} is expected to keep it until {{date}}.',
      sameHintUntilOnly: 'Continues from the original cloud task. {{provider}} is expected to keep it until {{date}}. After that, generate the result again.',
      chainLate: 'The original cloud task was expected to be kept until {{date}}. If submitting fails, generate the result again first.',
      expiredHint: 'The original cloud task is past its expected retention time, so the local model file is uploaded.',
      importHint: 'The model file is uploaded to this provider first.',
      linkHint: 'Uses the public link this version was imported from. Its content must match the local file.',
      otherHint: 'This model comes from {{provider}} and is uploaded to the chosen provider as a file.'
    },
    rules: {
      fixed: 'Adjusted to the provider’s requirements'
    },
    source: {
      needsTask: '{{provider}} can only run this on its own cloud tasks, not on uploaded files.',
      needsLink: '{{provider}} only reads public links. Use “Import from link” with an https link to the model, or continue from its own cloud task.',
      format: '{{provider}} doesn’t accept {{format}} files, only {{accepted}}.',
      tooLarge: 'The model file is {{size}}, above the {{max}} upload limit of {{provider}}.',
      blocked: 'The chosen provider can’t process this version. See above.'
    },
    checking: 'Checking parameters and cost',
    running: 'A cloud task is running…',
    runningHint: 'A cloud task is already running for this asset. Submit again when it has finished.',
    checkFailed: 'The parameter check failed',
    cost: {
      label: 'Estimated cost'
    },
    billing: {
      none: 'The cloud task cannot be canceled once submitted and is billed as usual.',
      pending_only: 'The task cannot be canceled once it starts running and is billed as usual.',
      any: 'Billing starts on submission. If you cancel, the part already done is billed.'
    },
    extras: {
      title: 'Advanced',
      changed: '{{count}} changed',
      providerDefault: 'Provider default'
    }
  },
  repair: {
    mode: {
      label: 'Method',
      repair: 'Fix colors · free',
      cloud: 'Re-texture · cloud'
    },
    preparing: 'Preparing the texture…',
    waitingModel: 'Waiting for the model…',
    intro: 'Paint on the model to fix wrong colors.',
    controls: 'Left button paints · right button turns · wheel zooms · hold Space to turn · Alt + click picks a color',
    tool: {
      label: 'Tool',
      heal: 'Fix',
      healHint: 'Paint over a small wrong patch. It is filled from the colors around it when you release',
      paint: 'Paint',
      paintHint: 'Covers the texture with the chosen color',
      erase: 'Erase',
      eraseHint: 'Paint to bring the original back',
      navigate: 'Turn',
      navigateHint: 'The left button turns the view'
    },
    colour: {
      label: 'Paint color',
      pick: 'Pick from the model',
      pickHint: 'Click a spot on the model with the right color',
      picking: 'Click the model…'
    },
    size: { label: 'Brush size', hint: '[ and ] change it too' },
    opacity: { label: 'Opacity · {{percent}}%', hint: 'How strongly a stroke covers the original color. Paint again to build it up' },
    hardness: { label: 'Edge hardness · {{percent}}%', hint: 'Lower values give a softer edge' },
    undo: 'Undo',
    redo: 'Redo',
    compare: 'Hold to see the original',
    comparing: 'Showing the original',
    working: 'Filling…',
    notice: {
      not_paintable: 'This part can’t be painted. Try another spot.',
      pick_narrow: 'This area is narrow. Pick the color from a wider area of the same part.',
      shared: 'Skipped: this area can’t be painted on its own.',
      too_large: 'This stroke covers too much. Zoom in and use several smaller strokes.',
      no_surroundings: 'Part of this area has no surrounding color to use. Paint a smaller area or switch to “Paint”.',
      two_colours: 'Two very different colors meet here. If the fill is wrong, undo (Ctrl+Z), Alt + click the right color and paint.',
      unchanged: 'The fill is almost the same as the original color. Alt + click the color you want, then paint.'
    },
    target: 'Editing v{{index}}. Saving creates a new version.',
    pictures: 'Color textures: {{total}}. Editable: {{editable}}.',
    image: {
      choose: 'Choose a color texture to edit',
      chooseHint: 'You edit one at a time ({{total}} in all, {{editable}} available). After saving, continue with another.',
      fallback: 'Texture {{index}}',
      materialFallback: 'Material {{index}}',
      materials: 'Used by: {{names}}',
      current: 'Editing: {{name}} · {{width}} × {{height}}',
      currentHint: 'Only the parts that use this texture can be painted.',
      change: 'Choose another texture'
    },
    blocked: {
      title: 'The colors of this model can’t be edited',
      none: 'The model has no color texture.',
      external: 'The texture isn’t embedded in the model file.',
      format: 'The texture isn’t a PNG, JPEG or WebP image.',
      not_base_colour: 'This isn’t a color texture.',
      other_slot: 'This texture is also used as a normal map or another map, so its colors can’t be edited separately.',
      shared_image: 'Several textures share the same image data. Separate them in your 3D software, then import the model again.',
      uv_set: 'Textures on the second UV set can’t be edited.',
      uv_transform: 'Textures with a scale or offset can’t be edited.',
      sampler: 'Textures with clamp or mirror wrapping can’t be edited. Bake them with repeat wrapping in your 3D software, then import the model again.',
      transparent: 'Transparent and cutout materials can’t be edited.',
      extension_source: 'Textures in compressed formats such as KTX2 or AVIF can’t be edited.',
      unreadable: 'The texture can’t be read.',
      too_large: 'Textures larger than 4096 pixels can’t be edited.',
      bit_depth: 'Textures with 16 bits per channel can’t be edited.',
      orientation: 'Textures with a rotation flag can’t be edited.'
    },
    lost: 'The model was changed. Unsaved color fixes were lost.',
    save: 'Save the fixed version',
    saving: 'Saving…',
    saveHint: 'Nothing changed yet',
    discard: 'Discard',
    discardConfirm: { title: 'Discard unsaved color fixes?', description: 'All unsaved painting will be lost.', confirm: 'Discard', cancel: 'Go back' },
    closeConfirm: { title: 'Discard color fixes before closing?', description: 'Your color fixes aren’t saved and will be lost when the window closes.', confirm: 'Discard fixes and close', cancel: 'Go back' },
    saveBusy: { title: 'Saving color fixes', description: 'Wait until saving has finished before leaving or closing the window.', confirm: 'Keep waiting' },
    saved: {
      title: 'Saved as v{{index}} · Color fix',
      body: 'File size {{before}} → {{after}}',
      branch: 'The fix isn’t the current version. Find it in “History” on the right.',
      again: 'Fix more',
      compare: 'Compare with v{{index}}'
    },
    failed: 'Saving failed',
    leave: 'the unsaved color fix'
  },
  texture: {
    source: {
      label: 'Texture from',
      text: 'Text',
      image: 'Reference image',
      original: 'Original reference'
    },
    prompt: {
      label: 'Texture prompt',
      hint: 'Describe the material, color and wear, e.g. “aged brass with worn edges”.',
      placeholder: 'Describe the surface you want'
    },
    image: {
      label: 'Reference image',
      hint: 'The texture follows the colors and materials of this picture.',
      pick: 'Choose an image',
      failed: 'The reference image could not be read',
      fromAsset: 'Image used for generation',
      reuse: 'Or use a picture this model was generated from:',
      useThis: 'Use this image'
    },
    original: {
      hint: 'Generates a new texture from the same reference as the model.'
    },
    model: {
      label: 'Texture model'
    },
    quality: {
      label: 'Texture quality',
      hint: {
        fast: 'Fastest: good for a first look.',
        standard: 'Balances speed and detail. Fine for most cases.',
        detailed: 'Higher resolution, takes longer and uses more credits.',
        extreme: 'Highest resolution, for close-ups.'
      }
    },
    pbr: {
      label: 'PBR maps',
      hint: 'Also generates normal, metallic and roughness maps.',
      unsupported: 'This provider’s texturing doesn’t support PBR.'
    },
    incomplete: {
      text: 'Write a texture prompt first.',
      image: 'Choose a reference image first.'
    },
    submit: 'Generate textures'
  },
  remesh: {
    mode: {
      label: 'Method',
      retopology: { name: 'Smart retopology', description: 'Rebuilds the edge flow into a clean low-poly mesh for the engine' },
      decimate: { name: 'Decimate', description: 'Keeps the shape and only reduces the face count' }
    },
    topology: {
      label: 'Topology',
      triangleHint: 'The result is a GLB that can be post-processed locally.',
      quadHint: 'A quad result is an FBX file and can’t be post-processed locally.'
    },
    faces: {
      label: 'Target faces',
      unitTriangle: 'tris',
      unitQuad: 'quads',
      budgetMark: 'Preset {{value}}',
      currentHint: 'The model has {{current}} triangles now.',
      aboveCurrent: 'The model has only {{current}} triangles. A higher target adds faces, not detail.',
      auto: 'Let the provider decide',
      autoSwitchHint: 'Based on the complexity of the model.',
      autoValue: 'Adaptive',
      autoHint: 'Without a target, the result may exceed the preset budget.',
      none: '{{provider}} doesn’t take a face count for retopology. Choose a level under “Advanced” below.'
    },
    bake: {
      label: 'Bake textures',
      hint: 'Bakes the textures of the source onto the new mesh.',
      unsupported: 'This method can’t bake textures. The result will be untextured.',
      untextured: 'The model has no textures to bake.'
    },
    submit: 'Start remeshing',
    submitDecimate: 'Start decimating'
  },
  rig: {
    step: '① Rig',
    order: {
      title: 'Edit the mesh first, rig last',
      description: 'Finish remeshing, decimation and local post-processing before rigging. Editing the mesh afterwards loses the skeleton and weights.'
    },
    tooDense: 'The model has {{triangles}} triangles, above this provider’s rigging limit of {{max}}. Remesh or decimate it first.',
    needsTexture: 'This provider can only rig textured models. Texture it first.',
    alreadyRigged: 'This model is already rigged; rigging again replaces the skeleton.',
    weightFix: {
      label: 'Weight fix (local, free)',
      hint: 'Fixes the weights of an assembled character part by part: the tail follows one bone, and the skirt separates from the arms.',
      readFailed: 'Could not read which part each mesh belongs to',
      failed: 'Could not start the weight fix',
      unmatched: 'no match',
      unclaimed: 'Meshes without a part: {{nodes}}',
      none: 'Nothing to fix: this character has no tail-like accessory or outer garment.',
      anchor: 'Attach “{{part}}” to one bone',
      skirt: 'Skirt region of “{{part}}”',
      topY: 'Skirt top (m)',
      sleeve: 'Sleeve radius (m)',
      skeleton: 'Hips at {{hips}} m, leg {{leg}} m. Everything below the skirt top and outside the sleeve radius counts as skirt.',
      left: 'Parts without a mesh: {{parts}}',
      run: 'Fix weights and save as a new version',
      note: 'Motions added later have to be baked again to move the skirt.',
      done: 'Parts fixed: {{anchors}}. Skirt vertices fixed: {{skirt}}.',
      seams: {
        label: 'Unify seam weights',
        description: 'Checks the seams in idle, walk, wave and similar motions and repairs those that open more than {{gap}} mm.',
        gapField: 'Allowed gap (mm)',
        run: 'Check and unify seam weights as a new version',
        done: 'Checked {{detected}} seams: {{confirmed}} opened more than {{gap}} mm, {{repaired}} repaired.',
        gap: 'Largest gap: {{before}} mm → {{after}} mm',
        bones: 'Bones involved: {{bones}}',
        left: 'Not repaired: {{count}}. You can fix them in your 3D software.',
        clean: 'Checked {{detected}} seams. None opens more than {{gap}} mm.'
      }
    },
    hunyuanLimit: {
      title: 'Tripo or Meshy is recommended for rigging',
      description: 'With a Hunyuan rig, the waist and backpack areas tend to stretch when the character moves.'
    },
    lastFailed: {
      title: 'The last automatic rig failed',
      description: 'The task continued with a static character. You can rig it again here. Reason: {{reason}}'
    },
    type: {
      label: 'Rig type',
      auto: 'Detect automatically',
      autoHint: 'Checks for free whether the model can be rigged, and with which skeleton',
      biped: 'Biped',
      quadruped: 'Quadruped',
      hexapod: 'Hexapod',
      octopod: 'Octopod',
      avian: 'Avian',
      serpentine: 'Serpentine',
      aquatic: 'Aquatic',
      others: 'Other'
    },
    precheck: {
      label: 'Rig pre-check (free)',
      run: 'Check if it can be rigged (free)',
      again: 'Check again (free)',
      unchecked: 'Not checked yet.',
      pass: 'Pre-check passed. Recommended skeleton: {{type}} · {{at}}',
      fail: 'This model can’t be rigged. Detected skeleton: {{type}} · {{at}}. Common causes are a complex pose or arms close to the body.',
      noType: 'not given',
      error: 'The pre-check did not finish',
      blockedFail: 'The pre-check failed, so this model can’t be rigged for credits',
      pending: 'The last check returned no result. Check again.',
      noVerdict: 'The last check was inconclusive. Check again.',
      history: 'Passed earlier: {{at}}'
    },
    skeleton: {
      label: 'Bone naming',
      mixamo: { name: 'Mixamo names', description: 'For Unity Humanoid and Mixamo clips' },
      provider: { name: 'Provider’s own names', description: 'For the provider’s motion library' }
    },
    format: {
      label: 'Output format',
      hint: {
        fbx: 'Unity imports a rigged FBX natively.',
        glb: 'A rigged GLB needs a glTF importer in the project.'
      }
    },
    model: {
      label: 'Rig model'
    },
    submit: 'Start rigging'
  },
  neuron: {
    step: '③ Neuron rig',
    intro: {
      title: 'Local part rig',
      description: 'Finds the body and its movable parts and generates motions. Made for non-humanoid models; for humanoids, use “① Rig”.'
    },
    onlyGlb: 'A neuron rig needs a GLB version. Convert FBX / OBJ versions to GLB in your 3D software, then import them again.',
    humanoidAsset: 'This asset is a humanoid. Use “① Rig” instead.',
    propAsset: 'This asset is a prop or scene piece. Set “Motion” to “none” for parts that should not move.',
    alreadyRigged: 'This version already has a skeleton and needs no neuron rig.',
    analyzing: 'Analyzing the parts…',
    analyzeFailed: 'The analysis failed',
    verdict: {
      ok_one: 'Found {{count}} movable part.',
      ok_other: 'Found {{count}} movable parts.',
      humanoid: 'This looks like a humanoid. “① Rig” is recommended.',
      rigid: 'No movable parts found: the model is one solid piece, or its parts touch the body.',
      already_rigged: 'This version already has a skeleton.',
      unreadable: {
        not_closed: 'The mesh isn’t closed, so its parts can’t be analyzed.',
        no_triangles: 'The model has no triangles to analyze.',
        other: 'This mesh can’t be analyzed.'
      }
    },
    facing: 'The facing of the model is unknown. If the motions run backwards, turn it 180° in “Post-process”, then bind again.',
    list: { label: 'Neurons', hint: 'Each part has one control node. You can change its motion and amplitude.' },
    role: { label: 'Part', head: 'head', arm: 'arm', leg: 'leg', tail: 'tail', ear: 'ear / antenna', other: 'other', floating: 'floating part' },
    side: { left: 'left ', right: 'right ', center: '' },
    motion: { label: 'Motion', auto: 'default', swing: 'swing (forward / back)', flap: 'flap (up / down)', wag: 'wag (left / right)', none: 'none' },
    amplitude: { label: 'Amplitude (walk)', unit: '°' },
    segments_one: '{{count}} segment · {{length}} long',
    segments_other: '{{count}} segments · {{length}} long',
    resolution: { label: 'Analysis detail', hint: 'Higher values find smaller parts but take longer.', coarse: 'Coarse 48', normal: 'Normal 64', fine: 'Fine 96' },
    blend: { label: 'Blend rings', hint: 'Rings of vertices blended on each side of a part boundary. 0 makes a rigid joint.' },
    clips: { label: 'Clips', idle: 'idle', walk: 'walk', action: 'action' },
    submit: 'Bind and generate motion',
    submitHint: 'Creates a new version with a skeleton and clips. The Animator is set up when you send it to Unity.',
    failed: 'Could not start the neuron rig'
  },
  animate: {
    step: '② Animate',
    local: {
      title: 'Local motions (free)',
      has_one: 'This model has {{count}} motion: {{names}}. Play, adjust and save it in the motion studio.',
      has_other: 'This model has {{count}} motions: {{names}}. Play, adjust and save them in the motion studio.',
      none: 'Add idle, walk, wave and other motions from templates.',
      open: 'Open the motion studio',
      cloud: 'Cloud motions (cost credits)'
    },
    external: {
      label: 'External clips (Mixamo …)',
      hint: 'Sent to Unity with the FBX. Each motion is named after its file.',
      add: 'Add FBX clips…',
      remove: 'Remove',
      removeTitle: 'Remove the motion file “{{name}}”?',
      removeBody: 'The file is deleted from this version and cannot be restored.',
      failed: 'Could not add the motion file',
      skipped: 'Skipped: {{names}}. Supported: {{accepted}}.',
      removeFailed: 'Could not remove the motion file',
      mixamo: {
        title: 'Downloading from Mixamo',
        steps: 'Sign in at https://www.mixamo.com/#/ → pick a motion → Download with Format “FBX for Unity” and Skin “Without Skin” → add the FBX here. For humanoid skeletons only.'
      }
    },
    presets: {
      label: 'Animations',
      hint: 'Up to {{max}} per task, billed per motion.',
      selected: '{{count}} / {{max}} selected',
      search: 'Search animations',
      none: 'No matching animation',
      more: 'Show {{count}} more',
      loadFailed: 'Could not load the animation list',
      wrongSkeleton: 'Wrong skeleton: remove it'
    },
    category: {
      basic: 'Basic',
      locomotion: 'Locomotion',
      combat: 'Combat',
      creature: 'Creature',
      emotion: 'Emotion',
      social: 'Social',
      sport: 'Sport',
      dance: 'Dance',
      daily: 'Daily'
    },
    inPlace: {
      label: 'In place',
      hint: 'Removes root motion. Your character controller moves the character.',
      unsupported: 'This provider can’t remove root motion.'
    },
    needsRig: {
      title: 'Rig the model first',
      description: '{{provider}} can only animate models it rigged itself. Finish “① Rig” first, then pick the animations.'
    },
    riggedVersion: {
      title: 'Cloud animations can’t be added to this version',
      open: 'Open the rigged v{{index}}'
    },
    incomplete: 'Pick at least one animation.',
    submit: 'Generate animations',
    mode: {
      label: 'Motion source',
      presets: 'Presets',
      text: 'Motion from text'
    },
    text: {
      prompt: 'Motion description',
      promptHint: 'Describe the motion in one sentence, up to {{max}} characters. English gives steadier results.',
      placeholder: 'e.g. a person waves with the right hand, then bows',
      duration: 'Duration (s)',
      durationHint: '{{min}}–{{max}} s in {{step}} s steps.',
      incomplete: 'Write a motion description first.',
      submit: 'Generate the text motion'
    }
  },
  postprocess: {
    auto: 'Preset',
    autoHint: 'Follows the preset. You can change it',
    reset: {
      preset: 'Reset to the preset value',
      default: 'Reset to the default'
    },
    seeded: 'Filled in from the acceptance checklist',
    seededPlatform: 'Switched to the compared platform',
    seededPlatformBody: 'The preset now targets “{{platform}}”.',
    seededTolerance: 'Shape tolerance increased',
    seededToleranceBody: 'The shape tolerance is now {{percent}}. Click “Start post-processing” to run it again.',
    from: {
      label: 'Process',
      original: 'Original v{{index}}',
      shown: 'Shown v{{index}}',
      hint: {
        original: 'Starts again from the version before post-processing and keeps more detail.',
        shown: 'Continues from the version that was already processed.'
      }
    },
    preset: {
      title: 'Preset',
      off: 'No preset',
      use: 'Follow a preset',
      useHint: 'Triangle budget, LODs, collider, pivot and size all come from the preset.',
      offHint: 'Cleanup only: no decimation, no LODs, automatic collider.',
      assetType: 'Asset type',
      platform: 'Platform',
      style: 'Art style'
    },
    mesh: {
      title: 'Mesh'
    },
    triangles: {
      label: 'Triangle target',
      placeholder: 'No decimation',
      budget: '{{current}} now. Decimated only above {{max}}.',
      none: '{{current}} now. No budget, no decimation.',
      explicit: '{{current}} now. Reduced to this count.',
      alreadyBelow: '{{current}} now, already below the target. No decimation.',
      wontReach: 'Last time it stopped at {{reached}} (shape tolerance {{bound}}). For fewer triangles, increase the tolerance or use “Remesh”.',
      wontReachWidest: 'Last time it stopped at {{reached}} with the widest shape tolerance ({{bound}}). For fewer triangles, use “Remesh”.',
      ratio: '{{percent}}%'
    },
    tolerance: {
      label: 'Shape tolerance',
      name: {
        strict: 'Strict',
        standard: 'Standard',
        loose: 'Loose',
        looser: 'Very loose',
        widest: 'Widest'
      },
      hint: '{{name}}: the surface may move by up to {{percent}} of the model’s longest side.',
      custom: 'The surface may move by up to {{percent}} of the model’s longest side.',
      idle: 'The model is within the budget, so no decimation is needed.'
    },
    lods: {
      label: 'LOD levels',
      off: 'None',
      preview: 'LOD{{level}} ≈ {{triangles}}'
    },
    collider: {
      label: 'Collider',
      auto: { name: 'Automatic', hint: 'Picks the best fit for the shape', summary: 'automatic collider' },
      box: { name: 'Box', hint: 'Cheapest; for crates, furniture and other boxy objects', summary: 'box collider' },
      sphere: { name: 'Sphere', hint: 'For roughly round objects', summary: 'sphere collider' },
      capsule: { name: 'Capsule', hint: 'For characters and long thin objects', summary: 'capsule collider' },
      convex: { name: 'Convex hull', hint: 'A convex shell around the shape, up to 64 vertices', summary: 'convex collider' },
      mesh: { name: 'Simplified mesh', hint: 'Keeps concavities; static objects only', summary: 'mesh collider' },
      none: { name: 'None', hint: 'No collider', summary: 'no collider' }
    },
    transform: {
      title: 'Pivot and size'
    },
    pivot: {
      label: 'Pivot',
      hint: {
        'bottom-center': 'Objects that stand on the ground',
        center: 'Floating objects or ones that spin about their center',
        grip: 'Hand-held items: centered first, fine-tune in the engine',
        'grid-corner': 'Modular pieces that snap to a grid',
        'keep-origin': 'Keeps the original origin'
      }
    },
    size: {
      label: {
        height: 'Height',
        longest: 'Longest side'
      },
      current: '{{size}} now',
      keep: 'Keep the size'
    },
    yaw: {
      label: 'Facing',
      hint: 'Turns the model about the vertical axis so the front faces +Z.'
    },
    textures: {
      title: 'Textures',
      label: 'Texture size cap',
      follow: 'Follow the preset',
      followValue: 'Follow the preset ({{size}} px)',
      keep: 'Keep the size'
    },
    summary: {
      title: 'What will happen',
      noBudget: 'no decimation',
      budget: 'budget of {{target}} triangles',
      decimate: 'decimate to {{target}} triangles',
      keepTriangles: 'triangles unchanged ({{triangles}})',
      keepExpressions_one: 'keep {{count}} expression',
      keepExpressions_other: 'keep {{count}} expressions',
      dropExpressions_one: 'remove {{count}} expression',
      dropExpressions_other: 'remove {{count}} expressions',
      dropExpressionsNote_one: 'The model’s {{count}} expression (morph target) will be removed. Turn off decimation and LODs to keep it.',
      dropExpressionsNote_other: 'The model’s {{count}} expressions (morph targets) will be removed. Turn off decimation and LODs to keep them.',
      tolerance: 'shape tolerance {{percent}}',
      textures: 'textures up to {{size}} px',
      lods_one: '{{count}} LOD level',
      lods_other: '{{count}} LOD levels',
      noLods: 'no LODs',
      keepPivot: 'origin kept',
      pivot: 'pivot at {{rule}}',
      keepSize: 'size kept',
      size: {
        height: '{{size}} tall',
        longest: 'longest side {{size}}'
      },
      resize: {
        height: 'height {{from}} → {{size}}',
        longest: 'longest side {{from}} → {{size}}'
      },
      yaw: 'turned {{degrees}}°',
      repeat: 'With a shape tolerance of {{bound}} the lowest is {{reached}} triangles, so {{target}} can’t be reached.'
    },
    submit: 'Start post-processing',
    submitAgain: 'Process again anyway',
    same: {
      title: 'v{{index}} is already the result of these settings',
      view: 'View v{{index}}'
    },
    many: {
      own: {
        assetType: 'Each model’s own type',
        platform: 'Each model’s own platform',
        style: 'Each model’s own style'
      },
      ownPreset: 'Each model’s own preset',
      followOwn: 'Each model’s preset',
      followOwnHint: 'Each model follows its own preset. Pick one to use it for all of them.',
      triangles: {
        mixed: 'Each model follows its own preset, between {{min}} and {{max}} triangles. Enter a number to reduce every model above it to that number.',
        budget: 'Models above {{max}} triangles are reduced to {{target}}.',
        none: 'No triangle budget: nothing is reduced.',
        explicit: 'Every model above this number is reduced to it.'
      },
      size: {
        label: 'Size (height or longest side)',
        hint: 'Scaled along each preset’s own axis. Leave empty to follow each preset.'
      }
    },
    running: 'Processing…',
    free: 'Runs on this computer and costs no credits.',
    failed: 'Could not start post-processing',
    optionsFailed: 'Could not read the post-processing options',
    result: {
      title: 'Result',
      summary: 'v{{from}} → v{{to}}',
      before: 'Before v{{index}}',
      after: 'After v{{index}}',
      texture: 'Largest texture',
      lods: 'LOD',
      lodLevels_one: '{{count}} level',
      lodLevels_other: '{{count}} levels',
      expressions: 'Expressions (morph targets)',
      collider: 'Collider',
      none: 'None',
      compare: 'Compare with before',
      missed: {
        title: 'The triangle target was not reached',
        over: 'Target {{target}} triangles, reached {{actual}}, above the budget of {{max}} (shape tolerance {{bound}}). ',
        overExact: 'Target {{target}} triangles, reached {{actual}} (shape tolerance {{bound}}). ',
        within: 'Target {{target}} triangles, reached {{actual}}, within the budget of {{max}} (shape tolerance {{bound}}). ',
        rigged: 'Rigged models can’t be decimated locally. This one has {{actual}} triangles; the budget is {{max}}. For fewer triangles, use “Remesh”.',
        widen: 'Increase the shape tolerance and process again, or use “Remesh”.',
        widest: 'The shape tolerance is already at its widest. For fewer triangles, use “Remesh”.',
        widenTo: 'Increase to {{percent}} and process again',
        remesh: 'Use Remesh instead'
      },
      seams: 'The texture may stretch near the UV seams. Check it in the UV display mode.',
      gradeWhy: 'The grade changed from {{from}} to {{to}} because of:',
      gradeRepaired: 'Grade B: every issue found was fixed automatically.',
      checklist: 'Open the acceptance checklist',
      checklistMore_one: '{{count}} more in the acceptance checklist',
      checklistMore_other: '{{count}} more in the acceptance checklist'
    },
    blocked: {
      notGltf: {
        title: 'This version can’t be post-processed locally',
        description: 'Local post-processing supports GLB files only.',
        next: 'To change the face count, use “Remesh” in the cloud. Size and pivot follow the preset on import into Unity.'
      },
      rigged: {
        title: 'Rigged models can’t be post-processed locally',
        description: 'Decimate and build LODs before rigging.',
        next: 'To edit the mesh, go back to the version before rigging, process it, then rig again.'
      }
    }
  }
}

export const ja: typeof zh = {
  cloud: {
    unavailable: {
      noKey: {
        title: 'API キーが未設定です',
        description: 'この操作には Tripo、Meshy、Tencent Hunyuan のいずれかの API キーが必要です。'
      },
      unsupported: {
        title: '設定済みのプロバイダーはどれもこの操作に対応していません',
        description: '別のプロバイダーを設定するか、API キーで「{{op}}」が有効か確認してください。'
      },
      openSettings: '生成サービスの設定へ'
    },
    provider: {
      label: 'プロバイダー',
      own: 'このモデルを生成したプロバイダー',
      only: 'これのみ利用可能',
      sameHint: 'クラウドの元のタスクを引き継ぐため、アップロードは不要です。',
      sameHintUntil: 'クラウドの元のタスクを引き継ぎます。{{provider}} での保持は {{date}} までの見込みです。',
      sameHintUntilOnly: 'クラウドの元のタスクを引き継ぎます。{{provider}} での保持は {{date}} までの見込みで、期限後は結果を作り直す必要があります。',
      chainLate: 'クラウドの元のタスクは、保持の見込み期限（{{date}}）を過ぎています。送信できない場合は、先に結果を作り直してください。',
      expiredHint: 'クラウドの元のタスクは保持の見込み期間を過ぎているため、ローカルのモデルファイルをアップロードします。',
      importHint: 'モデルファイルはまずこのプロバイダーにアップロードされます。',
      linkHint: 'このバージョンをインポートしたときの公開リンクを使います。リンク先の内容は、ローカルのファイルと同じである必要があります。',
      otherHint: 'このモデルは {{provider}} で生成されたため、選択したプロバイダーにファイルとしてアップロードします。'
    },
    rules: {
      fixed: 'プロバイダーの要件に合わせて自動調整しました'
    },
    source: {
      needsTask: '{{provider}} のこの操作は、同社のクラウドタスクでのみ実行できます。アップロードしたファイルには対応していません。',
      needsLink: '{{provider}} は公開リンクにのみ対応しています。「リンクからインポート」でモデルの https 直リンクをインポートするか、同社のクラウドタスクを使ってください。',
      format: '{{provider}} は {{format}} ファイルに対応していません。対応形式は {{accepted}} のみです。',
      tooLarge: 'モデルファイルは {{size}} で、{{provider}} のアップロード上限 {{max}} を超えています。',
      blocked: '選択したプロバイダーではこのバージョンを処理できません。理由は上をご覧ください。'
    },
    checking: 'パラメーターと費用をチェックしています',
    running: 'クラウドタスクを実行中…',
    runningHint: 'このアセットではクラウドタスクが実行中です。終了してから送信してください。',
    checkFailed: 'パラメーターのチェックに失敗しました',
    cost: {
      label: '消費の見込み'
    },
    billing: {
      none: '送信後はクラウドタスクをキャンセルできず、通常どおり課金されます。',
      pending_only: 'タスクは実行が始まるとキャンセルできず、通常どおり課金されます。',
      any: '送信すると課金が始まります。キャンセルした場合も、実行済みの分は課金されます。'
    },
    extras: {
      title: '詳細パラメーター',
      changed: '{{count}} 件変更',
      providerDefault: 'プロバイダーの既定値'
    }
  },
  repair: {
    mode: {
      label: '変更方法',
      repair: '色の部分修正 · 無料',
      cloud: '再生成 · クラウド'
    },
    preparing: 'テクスチャを準備しています…',
    waitingModel: 'モデルの読み込みを待っています…',
    intro: 'モデルに直接塗って、色がおかしい部分を修正します。',
    controls: '左ボタンで塗る · 右ボタンで回転 · ホイールで拡大縮小 · Space を押している間は一時的に回転 · Alt + クリックで色を拾う',
    tool: {
      label: 'ツール',
      heal: '修復',
      healHint: '色の違う小さな部分をなぞって離すと、周囲の色で埋めます',
      paint: '塗り',
      paintHint: '選んだ色で元のテクスチャを覆います',
      erase: '復元',
      eraseHint: '塗った部分をなぞって元の状態に戻します',
      navigate: '回転',
      navigateHint: '左ボタンで視点を回転します'
    },
    colour: {
      label: '塗りの色',
      pick: 'モデルから色を拾う',
      pickHint: 'モデル上で色が正しい場所をクリックします',
      picking: 'モデルをクリックしてください…'
    },
    size: {
      label: 'ブラシサイズ',
      hint: '[ と ] でも調整できます'
    },
    opacity: {
      label: '不透明度 · {{percent}}%',
      hint: '一筆が元の色を覆う度合い。もう一度塗ると重なります'
    },
    hardness: {
      label: 'エッジの硬さ · {{percent}}%',
      hint: '低いほどエッジが柔らかくなります'
    },
    undo: '元に戻す',
    redo: 'やり直す',
    compare: '長押しで元の画像',
    comparing: '元の画像を表示中',
    working: '色を埋めています…',
    notice: {
      not_paintable: 'この部分は塗れません。別の場所を選んでください。',
      pick_narrow: 'この部分は細いため、同じパーツの幅が広い部分で色を拾ってください。',
      shared: 'この部分だけを塗ることはできないため、スキップしました。',
      too_large: '一筆の範囲が広すぎます。モデルを拡大して、何回かに分けて塗ってください。',
      no_surroundings: '周囲に参考にできる色がない部分があります。範囲を小さくするか、「塗り」を使ってください。',
      two_colours: 'ここには大きく異なる 2 色があります。色が違う場合は元に戻し（Ctrl+Z）、Alt を押しながら正しい色をクリックしてから塗ってください。',
      unchanged: '埋めた色が元の色とほとんど同じです。Alt を押しながら使いたい色をクリックしてから塗ってください。'
    },
    target: 'v{{index}} を編集中です。保存すると新しいバージョンが作成されます。',
    pictures: 'このモデルにはカラーテクスチャが {{total}} 枚あり、そのうち {{editable}} 枚を編集できます。',
    image: {
      choose: '編集するカラーテクスチャを選択',
      chooseHint: '一度に編集できるのは 1 枚です（全 {{total}} 枚、選択可能 {{editable}} 枚）。保存後に別の 1 枚を編集できます。',
      fallback: 'テクスチャ {{index}}',
      materialFallback: 'マテリアル {{index}}',
      materials: '使用先：{{names}}',
      current: '編集中：{{name}} · {{width}} × {{height}}',
      currentHint: '塗れるのは、このテクスチャを使うパーツだけです。',
      change: '別のテクスチャを選ぶ'
    },
    blocked: {
      title: 'このモデルの色は修正できません',
      none: 'モデルにカラーテクスチャがありません。',
      external: 'テクスチャがモデルファイルに埋め込まれていません。',
      format: 'テクスチャが PNG、JPEG、WebP のいずれの形式でもありません。',
      not_base_colour: 'このテクスチャはカラーテクスチャではありません。',
      other_slot: 'このテクスチャは法線マップなど他のマップとしても使われているため、色だけを修正できません。',
      shared_image: '複数のテクスチャが同じ画像データを共有しています。3D 制作ツールで分けてから、もう一度インポートしてください。',
      uv_set: '2 番目の UV セットを使うテクスチャは編集できません。',
      uv_transform: 'スケールまたはオフセットが設定されたテクスチャは編集できません。',
      sampler: 'クランプまたはミラーで繰り返すテクスチャは編集できません。3D 制作ツールでリピート設定にベイクしてから、もう一度インポートしてください。',
      transparent: '透明または抜きのマテリアルは編集できません。',
      extension_source: 'KTX2 や AVIF などの圧縮形式のテクスチャは編集できません。',
      unreadable: 'テクスチャを読み込めません。',
      too_large: '4096 px を超えるテクスチャは編集できません。',
      bit_depth: '16 ビットのテクスチャは編集できません。',
      orientation: '回転情報が付いたテクスチャは編集できません。'
    },
    lost: 'モデルが変わったため、保存していない色の修正は失われました。',
    save: '修正したバージョンを保存',
    saving: '保存しています…',
    saveHint: 'まだ変更がありません',
    discard: '変更を破棄',
    discardConfirm: {
      title: '保存していない色の修正を破棄しますか？',
      description: '保存していない塗りはすべて失われます。',
      confirm: '破棄',
      cancel: '戻る'
    },
    closeConfirm: {
      title: '閉じる前に色の修正を破棄しますか？',
      description: '色の修正はまだ保存されていません。ウィンドウを閉じると失われます。',
      confirm: '修正を破棄して閉じる',
      cancel: '戻る'
    },
    saveBusy: {
      title: '色の修正を保存しています',
      description: '保存が終わるまで、移動したりウィンドウを閉じたりしないでください。',
      confirm: '待機を続ける'
    },
    saved: {
      title: 'v{{index}} として保存しました · 色の部分修正',
      body: 'ファイルサイズ {{before}} → {{after}}',
      branch: '修正したバージョンは現在のバージョンになっていません。右側の「履歴」で確認できます。',
      again: '続けて色を修正',
      compare: '修正前（v{{index}}）と比較'
    },
    failed: '保存できませんでした',
    leave: '保存していない色の修正'
  },
  texture: {
    source: {
      label: 'テクスチャの元',
      text: 'テキストの説明',
      image: '参考画像',
      original: '元の参考画像を使う'
    },
    prompt: {
      label: 'テクスチャの説明',
      hint: 'マテリアル、色、使い込み具合を書いてください。例：「使い込まれた真鍮、角にすり減り」。',
      placeholder: '表面の仕上がりを入力'
    },
    image: {
      label: '参考画像',
      hint: 'テクスチャはこの画像の色とマテリアルを参考にします。',
      pick: '画像を選択',
      failed: '参考画像を読み込めませんでした',
      fromAsset: '生成に使った画像',
      reuse: 'または、このモデルの生成に使った画像を使います：',
      useThis: 'この画像を使う'
    },
    original: {
      hint: 'モデルの生成に使った参考から、テクスチャを作り直します。'
    },
    model: {
      label: 'テクスチャのモデル'
    },
    quality: {
      label: 'テクスチャの品質',
      hint: {
        fast: '最も高速で、大まかな仕上がりを確認するのに適しています。',
        standard: '速度とディテールのバランスがよく、多くの場合に適しています。',
        detailed: '解像度が高く、時間とクレジットがより多くかかります。',
        extreme: '最高解像度。クローズアップ向けです。'
      }
    },
    pbr: {
      label: 'PBR テクスチャ',
      hint: '法線、メタリック、ラフネスのテクスチャも同時に生成します。',
      unsupported: 'このプロバイダーのテクスチャ生成は PBR に対応していません。'
    },
    incomplete: {
      text: '先にテクスチャの説明を入力してください。',
      image: '先に参考画像を選んでください。'
    },
    submit: 'テクスチャの生成を開始'
  },
  remesh: {
    mode: {
      label: '方法',
      retopology: {
        name: 'スマートリトポロジー',
        description: 'エッジの流れを作り直し、エンジン向けのきれいなローポリにします'
      },
      decimate: {
        name: 'ポリゴン削減',
        description: '形を保ったまま、ポリゴン数だけを減らします'
      }
    },
    topology: {
      label: 'トポロジー',
      triangleHint: '結果は GLB で、引き続きローカルで後処理できます。',
      quadHint: '四角ポリゴンの結果は FBX になり、ローカルでの後処理はできません。'
    },
    faces: {
      label: '目標ポリゴン数',
      unitTriangle: '三角ポリゴン',
      unitQuad: '四角ポリゴン',
      budgetMark: 'プリセット {{value}}',
      currentHint: '現在のモデルは {{current}} 三角ポリゴンです。',
      aboveCurrent: '現在のモデルは {{current}} 三角ポリゴンです。これより高い目標ではポリゴン数だけが増え、ディテールは増えません。',
      auto: 'ポリゴン数はプロバイダーに任せる',
      autoSwitchHint: 'モデルの複雑さに合わせて決まります。',
      autoValue: '自動調整',
      autoHint: 'ポリゴン数を指定しない場合、結果がプリセットの予算を超えることがあります。',
      none: '{{provider}} のリトポロジーではポリゴン数を指定できません。下の「詳細パラメーター」でレベルを選んでください。'
    },
    bake: {
      label: 'テクスチャをベイク',
      hint: '元のモデルのテクスチャを新しいメッシュにベイクします。',
      unsupported: 'この方法ではテクスチャをベイクできないため、結果にはテクスチャがありません。',
      untextured: '現在のモデルにはテクスチャがないため、ベイクは不要です。'
    },
    submit: 'リトポロジーを開始',
    submitDecimate: 'ポリゴン削減を開始'
  },
  rig: {
    step: '① リギング',
    order: {
      title: 'メッシュの編集が先、リギングは最後',
      description: 'リトポロジー、ポリゴン削減、ローカルの後処理はリギングの前に済ませてください。リギング後にメッシュを変更すると、ボーンとウェイトが失われます。'
    },
    tooDense: '現在のモデルは {{triangles}} 三角ポリゴンあり、このプロバイダーのリギング上限 {{max}} を超えています。先にリトポロジーかポリゴン削減を行ってください。',
    needsTexture: 'このプロバイダーでリギングできるのは、テクスチャ付きのモデルだけです。先にテクスチャを生成してください。',
    alreadyRigged: 'このモデルにはすでにボーンがあります。もう一度リギングすると、元のボーンが置き換えられます。',
    weightFix: {
      label: 'ウェイト整理（ローカル・無料）',
      hint: '組み立てたキャラクターのウェイトをパーツごとに整理します。尻尾は 1 本のボーンに追従し、スカートは腕から切り離されます。',
      readFailed: 'パーツの対応関係を読み込めませんでした',
      failed: 'ウェイト整理を開始できませんでした',
      unmatched: '対応なし',
      unclaimed: 'パーツに対応しないメッシュ：{{nodes}}',
      none: 'このキャラクターには尻尾のような付属パーツや外側の衣装がないため、整理は不要です。',
      anchor: '「{{part}}」を 1 本のボーンに追従させる',
      skirt: '「{{part}}」のスカート領域',
      topY: 'スカート上端の高さ（m）',
      sleeve: '袖の保護半径（m）',
      skeleton: '腰の高さ {{hips}} m、脚の長さ {{leg}} m。スカート上端より下で、袖の保護半径の外側にある部分をスカートとみなします。',
      left: 'メッシュに対応しないパーツ：{{parts}}',
      run: 'ウェイトを整理して新しいバージョンとして保存',
      note: 'あとから追加したモーションでスカートを動かすには、再ベイクが必要です。',
      done: '{{anchors}} 件のパーツと、スカートの {{skirt}} 個の頂点を整理しました。',
      seams: {
        label: 'シームのウェイト統一',
        description: '待機、歩行、手を振るなどのモーションでシームを確認し、{{gap}} mm を超えて裂ける箇所を修復します。',
        gapField: '許容する隙間（mm）',
        run: 'シームのウェイトをチェックして統一し、新しいバージョンとして保存',
        done: 'シーム {{detected}} 件を確認し、{{gap}} mm を超えて裂けていた {{confirmed}} 件のうち {{repaired}} 件を修復しました。',
        gap: '最大の隙間：{{before}} mm → {{after}} mm',
        bones: '関係するボーン：{{bones}}',
        left: '残りの {{count}} 件は未修復です。3D 制作ツールで修正できます。',
        clean: 'シーム {{detected}} 件を確認しました。{{gap}} mm を超える裂けはありません。'
      }
    },
    hunyuanLimit: {
      title: 'リギングには Tripo か Meshy がおすすめです',
      description: 'Hunyuan のリギングでは、動いたときに腰やバックパックのあたりが伸びやすくなります。'
    },
    lastFailed: {
      title: '前回の自動リギングに失敗しました',
      description: '静的なキャラクターとして処理を続行しました。ここでもう一度リギングできます。理由：{{reason}}'
    },
    type: {
      label: 'スケルトンの種類',
      auto: '自動判定',
      autoHint: '無料でリギングの可否をチェックし、スケルトンの種類を判定します',
      biped: '二足歩行の人型',
      quadruped: '四足',
      hexapod: '六足',
      octopod: '八足',
      avian: '鳥類',
      serpentine: 'ヘビ型',
      aquatic: '水生',
      others: 'その他'
    },
    precheck: {
      label: 'リギングの事前チェック（無料）',
      run: 'リギングできるかチェック（無料）',
      again: 'もう一度チェック（無料）',
      unchecked: 'まだチェックしていません。',
      pass: '事前チェックに合格しました。推奨スケルトン：{{type}} · {{at}}',
      fail: 'このモデルはリギングできません。認識したスケルトン：{{type}} · {{at}}。よくある原因は、複雑なポーズや、腕が体に密着していることです。',
      noType: 'なし',
      error: '事前チェックが完了しませんでした',
      blockedFail: '事前チェックに合格しなかったため、有料のリギングは実行できません',
      pending: '前回のチェックは結果が出ていません。もう一度チェックしてください。',
      noVerdict: '前回のチェックでは結論が出ませんでした。もう一度チェックしてください。',
      history: '前回の合格：{{at}}'
    },
    skeleton: {
      label: 'ボーンの命名',
      mixamo: {
        name: 'Mixamo 形式の命名',
        description: 'Unity の Humanoid と Mixamo のモーション向け'
      },
      provider: {
        name: 'プロバイダー独自の命名',
        description: 'プロバイダーのモーションライブラリ向け'
      }
    },
    format: {
      label: '出力形式',
      hint: {
        fbx: 'Unity はボーン付きの FBX をそのままインポートできます。',
        glb: 'ボーン付きの GLB には、プロジェクトに glTF インポーターが必要です。'
      }
    },
    model: {
      label: 'リギングのモデル'
    },
    submit: 'リギングを開始'
  },
  neuron: {
    step: '③ ニューロンリグ',
    intro: {
      title: 'ローカルのパーツ別ボーン',
      description: '胴体と動かせるパーツを検出してモーションを生成します。人型以外のモデル向けです。人型キャラクターには「① リギング」を使ってください。'
    },
    onlyGlb: 'ニューロンリグに対応しているのは GLB バージョンだけです。FBX / OBJ のバージョンは、3D 制作ツールで GLB に変換してから、もう一度インポートしてください。',
    humanoidAsset: 'このアセットは人型キャラクターです。「① リギング」を使ってください。',
    propAsset: 'このアセットはプロップ / シーン用です。動かさないパーツは「モーション」を「動かさない」にしてください。',
    alreadyRigged: 'このバージョンにはすでにボーンがあるため、ニューロンリグは不要です。',
    analyzing: 'パーツを解析しています…',
    analyzeFailed: '解析に失敗しました',
    verdict: {
      ok_one: '動かせるパーツが {{count}} 個見つかりました。',
      ok_other: '動かせるパーツが {{count}} 個見つかりました。',
      humanoid: '人型に近い形のため、「① リギング」がおすすめです。',
      rigid: '動かせるパーツが見つかりません。モデル全体が 1 つの塊か、パーツが胴体に密着しています。',
      already_rigged: 'このバージョンにはすでにボーンがあります。',
      unreadable: {
        not_closed: 'メッシュが閉じていないため、パーツを解析できません。',
        no_triangles: 'モデルに解析できる三角ポリゴンがありません。',
        other: 'このメッシュは解析できません。'
      }
    },
    facing: 'モデルの向きが不明です。モーションが逆向きになる場合は、「後処理」で 180° 回転してから、もう一度バインドしてください。',
    list: {
      label: 'ニューロン',
      hint: 'パーツごとに 1 つのコントロールノードがあり、モーションと振れ幅を個別に変更できます。'
    },
    role: {
      label: '役割',
      head: '頭',
      arm: '腕',
      leg: '脚',
      tail: '尻尾',
      ear: '耳 / 触角',
      other: 'その他',
      floating: '浮遊パーツ'
    },
    side: {
      left: '左',
      right: '右',
      center: ''
    },
    motion: {
      label: 'モーション',
      auto: '部位の既定',
      swing: '前後に振る',
      flap: '上下にはばたく',
      wag: '左右に振る',
      none: '動かさない'
    },
    amplitude: {
      label: '振れ幅（歩行）',
      unit: '°'
    },
    segments_one: '{{count}} 区間 · 長さ {{length}}',
    segments_other: '{{count}} 区間 · 長さ {{length}}',
    resolution: {
      label: '解析の精度',
      hint: '高いほど小さなパーツまで検出できますが、時間がかかります。',
      coarse: '粗い 48',
      normal: '標準 64',
      fine: '細かい 96'
    },
    blend: {
      label: 'ブレンドのリング数',
      hint: 'パーツの境界の両側で、ウェイトをブレンドする頂点のリング数です。0 にすると固定バインドになります。'
    },
    clips: {
      label: 'クリップ',
      idle: '待機 idle',
      walk: '歩行 walk',
      action: 'アクション action'
    },
    submit: 'バインドしてモーションを生成',
    submitHint: 'ボーンとモーション付きの新しいバージョンを作成します。Unity に送信すると Animator が自動で設定されます。',
    failed: 'ニューロンリグを開始できませんでした'
  },
  animate: {
    step: '② アニメーション',
    local: {
      title: 'ローカルのモーション（無料）',
      has_one: 'このモデルには {{count}} 個のモーションがあります：{{names}}。モーションスタジオで再生、調整、保存できます。',
      has_other: 'このモデルには {{count}} 個のモーションがあります：{{names}}。モーションスタジオで再生、調整、保存できます。',
      none: 'テンプレートから待機、歩行、手を振るなどのモーションを追加できます。',
      open: 'モーションスタジオへ',
      cloud: 'クラウドのモーション（クレジットを消費）'
    },
    external: {
      label: '外部モーションファイル（Mixamo など）',
      hint: 'FBX と一緒に Unity へ送信されます。ファイル名がモーション名になります。',
      add: 'FBX モーションを追加…',
      remove: '取り除く',
      removeTitle: 'モーションファイル「{{name}}」を取り除きますか？',
      removeBody: 'ファイルはこのバージョンから削除され、元に戻せません。',
      failed: 'モーションファイルを追加できませんでした',
      skipped: 'スキップしました：{{names}}。対応形式：{{accepted}}。',
      removeFailed: 'モーションファイルを取り除けませんでした',
      mixamo: {
        title: 'Mixamo からのダウンロード方法',
        steps: 'https://www.mixamo.com/#/ にサインイン → モーションを選ぶ → Download で Format に「FBX for Unity」、Skin に「Without Skin」を選ぶ → ダウンロードした FBX をここに追加します。Humanoid のスケルトン専用です。'
      }
    },
    presets: {
      label: 'アニメーション',
      hint: '1 回のタスクで最大 {{max}} 件まで。アニメーションの数に応じて課金されます。',
      selected: '{{count}} / {{max}} 件選択中',
      search: 'アニメーションを検索',
      none: '一致するアニメーションがありません',
      more: 'さらに {{count}} 件表示',
      loadFailed: 'アニメーションの一覧を読み込めませんでした',
      wrongSkeleton: 'スケルトンが合いません。外してください'
    },
    category: {
      basic: '基本',
      locomotion: '移動',
      combat: '戦闘',
      creature: 'クリーチャー',
      emotion: '感情',
      social: 'ソーシャル',
      sport: 'スポーツ',
      dance: 'ダンス',
      daily: '日常'
    },
    inPlace: {
      label: 'その場アニメーション',
      hint: '移動成分を取り除きます。移動はキャラクターコントローラーで制御します。',
      unsupported: 'このプロバイダーは移動成分の除去に対応していません。'
    },
    needsRig: {
      title: '先にリギングを完了してください',
      description: '{{provider}} でアニメーションを追加できるのは、同社でリギングしたモデルだけです。先に「① リギング」を完了してから、アニメーションを選んでください。'
    },
    riggedVersion: {
      title: 'このバージョンにはクラウドのアニメーションを追加できません',
      open: 'リギング済みの v{{index}} を開く'
    },
    incomplete: 'アニメーションを 1 つ以上選んでください。',
    submit: 'アニメーションの生成を開始',
    mode: {
      label: 'モーションの元',
      presets: 'プリセットのモーション',
      text: 'テキストからモーションを生成'
    },
    text: {
      prompt: 'モーションの説明',
      promptHint: 'キャラクターの動きを 1 文で書いてください（最大 {{max}} 文字）。英語のほうが安定します。',
      placeholder: '例：a person waves with the right hand, then bows',
      duration: '長さ（秒）',
      durationHint: '{{min}}～{{max}} 秒、{{step}} 秒刻み。',
      incomplete: '先にモーションの説明を入力してください。',
      submit: 'テキストのモーションを生成'
    }
  },
  postprocess: {
    auto: 'プリセットに従う',
    autoHint: 'プリセットに従います。手動で変更できます',
    reset: {
      preset: 'プリセットの値に戻す',
      default: '既定値に戻す'
    },
    seeded: 'チェックリストの提案どおりに入力しました',
    seededPlatform: '比較したプラットフォームに切り替えました',
    seededPlatformBody: 'プリセットの対象プラットフォームを「{{platform}}」に変更しました。',
    seededTolerance: '変形の許容誤差を広げました',
    seededToleranceBody: '変形の許容誤差を {{percent}} に変更しました。「後処理を開始」を押すと、もう一度処理します。',
    from: {
      label: '処理の対象',
      original: '元の v{{index}}',
      shown: '表示中の v{{index}}',
      hint: {
        original: '後処理前のバージョンから処理し直すため、ディテールが多く残ります。',
        shown: 'すでに処理済みのバージョンに続けて処理します。'
      }
    },
    preset: {
      title: 'プリセット',
      off: 'プリセットを使わない',
      use: 'プリセットに従って処理',
      useHint: 'ポリゴン数の予算、LOD、コライダー、ピボット、サイズはすべてプリセットに従います。',
      offHint: 'クリーンアップのみ。ポリゴン削減も LOD の生成も行わず、コライダーは自動で選択されます。',
      assetType: 'アセットの種類',
      platform: '対象プラットフォーム',
      style: 'アートスタイル'
    },
    mesh: {
      title: 'メッシュ'
    },
    triangles: {
      label: '目標の三角ポリゴン数',
      placeholder: 'ポリゴン削減なし',
      budget: '現在 {{current}}。{{max}} を超えるときだけポリゴンを削減します。',
      none: '現在 {{current}}。予算がないため、ポリゴンは削減しません。',
      explicit: '現在 {{current}}。この数まで削減します。',
      alreadyBelow: '現在 {{current}}。すでに目標を下回っているため、ポリゴンは削減しません。',
      wontReach: '前回は {{reached}} で止まりました（変形の許容誤差 {{bound}}）。さらに減らすには、変形の許容誤差を広げるか、「リトポロジー」を使ってください。',
      wontReachWidest: '前回は変形の許容誤差を最大（{{bound}}）にして {{reached}} で止まりました。さらに減らすには「リトポロジー」を使ってください。',
      ratio: '{{percent}}%'
    },
    tolerance: {
      label: '変形の許容誤差',
      name: {
        strict: '厳密',
        standard: '標準',
        loose: 'ゆるめ',
        looser: 'かなりゆるめ',
        widest: '最大'
      },
      hint: '{{name}}：ポリゴン削減時の表面のずれは、元のモデルの最長辺の {{percent}} までです。',
      custom: 'ポリゴン削減時の表面のずれは、元のモデルの最長辺の {{percent}} までです。',
      idle: '現在のポリゴン数は予算内のため、削減は不要です。'
    },
    lods: {
      label: 'LOD レベル',
      off: '生成しない',
      preview: 'LOD{{level}} ≈ {{triangles}}'
    },
    collider: {
      label: 'コライダー',
      auto: {
        name: '自動',
        hint: 'モデルの形に最も合うものを選びます',
        summary: '自動コライダー'
      },
      box: {
        name: 'ボックス',
        hint: '最も軽く、箱や家具のような四角い物体に向いています',
        summary: 'ボックスコライダー'
      },
      sphere: {
        name: 'スフィア',
        hint: '球に近い物体に向いています',
        summary: 'スフィアコライダー'
      },
      capsule: {
        name: 'カプセル',
        hint: 'キャラクターや細長い物体に向いています',
        summary: 'カプセルコライダー'
      },
      convex: {
        name: '凸包',
        hint: '形に沿った凸多面体で、頂点は最大 64 個です',
        summary: '凸包コライダー'
      },
      mesh: {
        name: '簡易メッシュ',
        hint: '凹みを保持します。静的な物体にのみ使えます',
        summary: 'メッシュコライダー'
      },
      none: {
        name: '生成しない',
        hint: 'コライダーを付けません',
        summary: 'コライダーなし'
      }
    },
    transform: {
      title: 'ピボットとサイズ'
    },
    pivot: {
      label: 'ピボット',
      hint: {
        'bottom-center': '地面に置く物体',
        center: '宙に浮く物体や、中心を軸に回転させる物体',
        grip: '手に持つ物：まず中心に置き、エンジンに入れてから微調整します',
        'grid-corner': 'グリッドに合わせて組み合わせるモジュラーパーツ',
        'keep-origin': '元の原点を維持します'
      }
    },
    size: {
      label: {
        height: '高さ',
        longest: '最長辺'
      },
      current: '現在 {{size}}',
      keep: '元のサイズを保つ'
    },
    yaw: {
      label: '向きの回転',
      hint: '鉛直軸を中心に回転し、正面を +Z に向けます。'
    },
    textures: {
      title: 'テクスチャ',
      label: 'テクスチャサイズの上限',
      follow: 'プリセットに従う',
      followValue: 'プリセットに従う（{{size}} px）',
      keep: '元のサイズを保つ'
    },
    summary: {
      title: '実行内容',
      noBudget: 'ポリゴン削減なし',
      budget: 'ポリゴン数の予算 {{target}} 三角ポリゴン',
      decimate: '{{target}} 三角ポリゴンまで削減',
      keepTriangles: 'ポリゴン数は変更なし（{{triangles}}）',
      keepExpressions_one: '表情 {{count}} 個を保持',
      keepExpressions_other: '表情 {{count}} 個を保持',
      dropExpressions_one: '表情 {{count}} 個を削除',
      dropExpressions_other: '表情 {{count}} 個を削除',
      dropExpressionsNote_one: 'このモデルの表情（モーフターゲット）{{count}} 個が削除されます。ポリゴン削減と LOD をオフにすると保持できます。',
      dropExpressionsNote_other: 'このモデルの表情（モーフターゲット）{{count}} 個が削除されます。ポリゴン削減と LOD をオフにすると保持できます。',
      tolerance: '変形の許容誤差 {{percent}}',
      textures: 'テクスチャは {{size}} px まで',
      lods_one: 'LOD {{count}} 段階',
      lods_other: 'LOD {{count}} 段階',
      noLods: 'LOD は生成しない',
      keepPivot: '原点はそのまま',
      pivot: 'ピボットは{{rule}}',
      keepSize: '元のサイズを保つ',
      size: {
        height: '高さ {{size}}',
        longest: '最長辺 {{size}}'
      },
      resize: {
        height: '高さ {{from}} → {{size}}',
        longest: '最長辺 {{from}} → {{size}}'
      },
      yaw: '{{degrees}}° 回転',
      repeat: '変形の許容誤差 {{bound}} では {{reached}} までしか減らせず、{{target}} には届きません。'
    },
    submit: '後処理を開始',
    submitAgain: 'それでももう一度処理',
    same: {
      title: 'v{{index}} はすでにこの設定の結果です',
      view: 'v{{index}} を表示'
    },
    many: {
      own: {
        assetType: '各モデルの種類',
        platform: '各モデルのプラットフォーム',
        style: '各モデルのスタイル'
      },
      ownPreset: '各モデルのプリセット',
      followOwn: '各モデルのプリセットに従う',
      followOwnHint: '各モデルがそれぞれのプリセットに従います。1 つ選ぶと、すべてにそのプリセットを使います。',
      triangles: {
        mixed: '各モデルのプリセットに従い、{{min}} ～ {{max}} 三角ポリゴンまで削減します。数値を入力すると、それを超えるモデルがすべてその数まで削減されます。',
        budget: '{{max}} 三角ポリゴンを超えるモデルは {{target}} まで削減されます。',
        none: 'ポリゴン数の予算がないため、どれも削減しません。',
        explicit: 'この数を超えるモデルは、すべてこの数まで削減されます。'
      },
      size: {
        label: 'サイズ（高さまたは最長辺）',
        hint: '各プリセットの基準の方向でスケールします。空欄にすると各プリセットに従います。'
      }
    },
    running: '処理しています…',
    free: 'この PC で実行し、クレジットは消費しません。',
    failed: '後処理を開始できませんでした',
    optionsFailed: '後処理のオプションを読み込めませんでした',
    result: {
      title: '処理結果',
      summary: 'v{{from}} → v{{to}}',
      before: '処理前 v{{index}}',
      after: '処理後 v{{index}}',
      texture: '最大のテクスチャ',
      lods: 'LOD',
      lodLevels_one: '{{count}} 段階',
      lodLevels_other: '{{count}} 段階',
      expressions: '表情（モーフターゲット）',
      collider: 'コライダー',
      none: 'なし',
      compare: '処理前と比較',
      missed: {
        title: '目標のポリゴン数まで減らせませんでした',
        over: '目標は {{target}} 三角ポリゴン、結果は {{actual}} で、予算の上限 {{max}} を超えています（変形の許容誤差 {{bound}}）。',
        overExact: '目標は {{target}} 三角ポリゴン、結果は {{actual}} です（変形の許容誤差 {{bound}}）。',
        within: '目標は {{target}} 三角ポリゴン、結果は {{actual}} で、予算の上限 {{max}} 以内です（変形の許容誤差 {{bound}}）。',
        rigged: 'ボーン付きのモデルはローカルでポリゴン削減できません。現在 {{actual}} 三角ポリゴンで、予算の上限は {{max}} です。さらに減らすには「リトポロジー」を使ってください。',
        widen: '変形の許容誤差を広げてもう一度処理するか、「リトポロジー」を使ってください。',
        widest: '変形の許容誤差はすでに最大です。さらに減らすには「リトポロジー」を使ってください。',
        widenTo: '{{percent}} に広げて再処理',
        remesh: '代わりにリトポロジーを使う'
      },
      seams: 'シームの近くでテクスチャが伸びている可能性があります。UV 表示モードで確認できます。',
      gradeWhy: '評価が {{from}} から {{to}} に変わりました。理由：',
      gradeRepaired: '評価 B：見つかった問題はすべて自動で修復されました。',
      checklist: 'チェックリストで確認',
      checklistMore_one: 'ほかに {{count}} 件あります。チェックリストで確認',
      checklistMore_other: 'ほかに {{count}} 件あります。チェックリストで確認'
    },
    blocked: {
      notGltf: {
        title: 'このバージョンはローカルで後処理できません',
        description: 'ローカルの後処理は GLB ファイルにのみ対応しています。',
        next: 'ポリゴン数を変更するには、「リトポロジー」でクラウド処理を行ってください。サイズとピボットは、Unity へのインポート時にプリセットに従って設定されます。'
      },
      rigged: {
        title: 'ボーン付きのモデルはローカルで後処理できません',
        description: 'ポリゴン削減と LOD の生成は、リギングの前に行ってください。',
        next: 'メッシュを編集するには、リギング前のバージョンに戻って処理してから、もう一度リギングしてください。'
      }
    }
  }
}
