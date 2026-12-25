export const zh = {
  title: '任务队列',
  summary: {
    idle: '暂无进行中的任务',
    // `formatted` is the number shown, `count` picks the plural form
    running: '{{formatted}} 个进行中',
    queued: '{{formatted}} 个排队',
    held: '{{formatted}} 个暂缓',
    attention: '{{formatted}} 个待处理',
    finished: '{{formatted}} 个已结束'
  },
  group: {
    attention: '需要处理',
    running: '进行中',
    waiting: '排队中',
    finished: '已结束'
  },
  empty: {
    title: '暂无任务',
    description: '生成、模型处理、后处理和发送到 Unity 的任务将显示在此处。'
  },
  loadFailed: '任务列表加载失败',
  clearFinished: '清除已结束',
  clearFinishedHint: '将已完成、失败和已取消的任务从列表移除',
  clearKept_one: '{{count}} 个任务的结果尚未存入资产库，已保留，可点击「重试」存入',
  clearKept_other: '{{count}} 个任务的结果尚未存入资产库，已保留，可点击「重试」存入',
  row: {
    held: '所属批量已暂停，继续批量后开始',
    heldRun: '此组已停止，点击「继续」后开始',
    waitingStopped: '云端任务仍在运行，可能照常计费，完成后将自动下载结果。',
    waitingStoppedFirst: '云端当前阶段仍在运行，可能照常计费。继续后将提交下一阶段并计费。',
    waitingStoppedStage: '云端当前阶段已完成。继续后将提交下一阶段并计费。',
    waitingStoppedDone: '云端任务已完成。继续后将执行后续步骤。',
    elapsed: '已用时 {{time}}',
    took: '用时 {{time}}',
    bytes: '{{done}} / {{total}}',
    showSteps: '查看步骤',
    hideSteps: '收起步骤',
    copyId: '复制任务 ID',
    idCopied: '已复制任务 ID',
    more: '更多操作',
    progress: '进度',
    wait: {
      starting: '即将开始',
      slot: {
        provider: '排在第 {{position}} 位：「{{pool}}」最多同时运行 {{limit}} 个任务',
        providerPlain: '排在第 {{position}} 位：服务商最多同时运行 {{limit}} 个任务',
        mesh: '排在第 {{position}} 位：本地后处理一次处理一个模型',
        io: '排在第 {{position}} 位：本地读写最多同时进行 {{limit}} 个',
        engine: '排在第 {{position}} 位：同一项目每次发送一个'
      },
      blockedBy: '等待「{{title}}」的云端任务结束，该任务仍占用服务商并发',
      rateLimited: '服务商限速，约 {{time}}后继续',
      rateLimitedSoon: '服务商限速，即将继续',
      concurrencyLimited: '服务商并发已满，约 {{time}}后重试',
      concurrencyLimitedSoon: '服务商并发已满，即将重试'
    }
  },
  kept: {
    result: {
      later: '{{provider}} 预计保留此云端结果至 {{date}}，请在此之前处理。',
      soon: '{{provider}} 预计保留此云端结果至 {{date}}，即将到期，请尽快处理。',
      passed: '已过 {{provider}} 的预计保留期（{{date}}），云端结果可能已被删除，下载失败后请重新生成。'
    },
    task: {
      later: '{{provider}} 预计保留此云端任务至 {{date}}，如需取回结果，请在此之前处理。',
      soon: '{{provider}} 预计保留此云端任务至 {{date}}，即将到期，请尽快处理。',
      passed: '已过 {{provider}} 的预计保留期（{{date}}），结果可能已被删除，仍可尝试取回。'
    }
  },
  action: {
    cancel: '取消',
    stopWaiting: '停止等待',
    resume: '继续等待',
    resumeSteps: '执行后续步骤',
    abandon: '放弃',
    abandonJob: '放弃任务',
    retry: '重试',
    withCost: '{{action}} · {{cost}}',
    retryFailed_one: '重试失败项（{{count}}）',
    retryFailed_other: '重试失败项（{{count}}）',
    resolve: '处理',
    open: '打开',
    openAsset: '在工作台打开',
    remove: '移除'
  },
  failed: {
    stop: '停止任务失败',
    resume: '继续任务失败',
    abandon: '放弃任务失败',
    retry: '重试任务失败',
    resolve: '提交处理结果失败',
    remove: '移除任务失败',
    clear: '清除已结束任务失败',
    stopBatch: '停止批量任务失败',
    resumeBatch: '继续批量任务失败',
    stopRun: '停止此组任务失败',
    resumeRun: '继续此组任务失败',
    remember: '保存此项目的格式选择失败'
  },
  taskStatus: {
    queued: '云端排队中',
    running: '云端运行中',
    succeeded: '云端已完成',
    failed: '云端已失败',
    cancelled: '云端已取消',
    lost: '未查询到'
  },
  stop: {
    cancelTitle: '取消此任务？',
    cancelBody: '任务将立即停止，已完成的步骤和已下载的版本将保留。',
    cancelRefund: '云端排队中的任务取消后将退回积分。',
    cancelConfirm: '取消任务',
    cancelKeep: '不取消',
    waitingTitle: '停止等待此任务？',
    waitingBody: '{{provider}} 不支持取消已开始的云端任务。停止等待后，任务仍会运行，可能照常计费。',
    waitingNote: '云端完成后将自动下载结果，也可随时点击「继续等待」。',
    waitingNoteStage: '当前阶段完成后任务将暂停，继续后才会提交下一阶段。',
    waitingConfirm: '停止等待',
    waitingKeep: '继续等待',
    thisProvider: '该服务商'
  },
  removeUnsaved: {
    title: '移除此任务并删除已下载的结果？',
    body: '已下载的结果尚未存入资产库，点击「重试」可存入。移除任务将删除该结果。',
    confirm: '移除并删除结果',
    keep: '保留'
  },
  abandon: {
    title: '放弃此任务？',
    body: '任务将标记为已取消，无法继续。仍在运行的云端任务可能继续计费。',
    confirm: '放弃任务',
    keep: '返回'
  },
  confirm: {
    title: { generate: '生成前请确认', retry: '重试前请确认' },
    cost: { generate: '预计消耗 {{cost}}', retry: '重试预计消耗 {{cost}}' },
    costUnknown: '本次消耗无法预估',
    costLimit: '已超过免确认额度（{{limit}}）。',
    retryNote: '重试将新建计费的云端任务，已完成的步骤不重复计费。',
    billing: {
      none: '提交后云端任务无法取消，将照常计费。',
      pending_only: '任务开始运行后无法取消，将照常计费。'
    },
    rightsDetail: '内容中如有真人肖像、他人 IP 或品牌标识，请确认已获授权。',
    rights: '我确认拥有相关内容的使用权',
    remember: '记住此确认，之后不再询问',
    rememberHint: '可在「设置 → 默认与一键」中取消',
    submit: { generate: '确认并生成', retry: '确认并重试' }
  },
  retry: {
    subject_one: '{{count}} 个失败任务',
    subject_other: '{{count}} 个失败任务'
  },
  // character job: model, rig, base motions, delivery
  outcome: {
    model: '模型',
    rig: '绑骨',
    motions: '基础动作',
    deliver: '发送',
    part: {
      done: '已完成',
      missing: '未完成',
      running: '进行中…',
      pending: '等待中',
      failed: '失败',
      cancelled: '已取消',
      notRun: '未执行',
      notRunCancelled: '任务已取消，未执行',
      notRunFailed: '未执行：前一步失败，重试将从失败处继续'
    },
    rigMissing: '未完成，已保存为静态模型。原因：{{reason}}',
    motionsSaved: '已保存：{{names}}',
    motionsKept: '同名动作保留原有版本：{{kept}}',
    motionsSavedKept: '已保存：{{names}}；同名动作保留原有版本：{{kept}}',
    motionsSkipped: {
      no_skeleton: '未保存：最终模型没有骨架',
      not_gltf: '未自动保存：绑骨结果为 FBX',
      not_humanoid: '未保存：骨架不是标准人形',
      nothing_moves: '未保存：模板无法驱动此骨架',
      not_requested: '未选择'
    },
    motionsFailed: '保存失败，重试将从此步骤继续',
    deliveredAnimated: '带动作的版本已发送',
    deliveredStatic: '已发送，不含动作',
    deliverCancelled: '已取消，发送未完成',
    deliverNotRunCancelled: '任务已取消，未发送',
    deliverSkipped: { not_requested: '未发送：本次未选择发送', no_version: '未发送：没有可发送的版本', held_back: '未发送：处理结果未设为当前版本', other: '未发送：此步骤已跳过' },
    cancelledKept: '已完成的部分已存入资产库。',
    template: { idle: '待机', walk: '行走', run: '奔跑', jump: '跳跃', wave: '挥手', bow: '鞠躬' },
    openMotions: '播放 / 编辑动作',
    exportGlb: '导出带动作的 GLB…',
    checkSeams: '检查接缝',
    checkSeamsHint: '如播放动作时肩部、裆部等处裂开，可在此修复',
    exported: '已导出：{{path}}（{{clips}}）',
    exportFailed: '导出失败',
    noVersion: '未找到保存动作的版本',
    noClips: '此版本没有可导出的动作',
    snapshotDiffers: '此任务烘焙的动作与当前保存的不同。要发送当前动作，请先在动作设计台「烘焙为新版本」。',
    snapshotSent: '此任务发送的动作与当前保存的不同。要发送当前动作，请先在动作设计台「烘焙为新版本」。',
    snapshotRetry: '此任务发送失败，重试将发送当时烘焙的动作。要发送当前动作，请先在动作设计台「烘焙为新版本」。',
    snapshotCancelled: '此任务已取消，发送情况见引擎页的「发送记录」。要发送当前动作，请先在动作设计台「烘焙为新版本」。',
    snapshotSkipped: '此任务未发送，烘焙的动作与当前保存的不同。要发送当前动作，请先在动作设计台「烘焙为新版本」。',
    snapshotUnknown: '无法确认此任务使用的动作。要发送当前动作，请先在动作设计台「烘焙为新版本」。',
    snapshotUnknownRetry: '无法确认此任务使用的动作，重试仍将发送同一版本。要发送当前动作，请先在动作设计台「烘焙为新版本」。'
  },
  notice: {
    versionHeldBack: '处理结果有新的格式错误（{{codes}}），已存入版本历史，未设为当前版本。',
    versionHeldBack_delivery: '处理结果有新的格式错误（{{codes}}），已存入版本历史，未设为当前版本，也未发送。请检查该版本后再发送到 Unity。',
    versionHeldBackUnchecked: '无法确认处理结果是否有新的格式错误，已存入版本历史，未设为当前版本。',
    versionHeldBackUnchecked_delivery: '无法确认处理结果是否有新的格式错误，已存入版本历史，未设为当前版本，也未发送。请检查该版本后再发送到 Unity。',
    rigSkipped: '绑骨失败，已按静态角色继续处理，可在工作台重试绑骨。原因：{{reason}}',
    stageFileMissing_expired: '结果已保存。原始动作片段（任务 {{taskId}}）已过期，无法另存',
    resubmitted: '原任务（{{taskId}}）无法继续，已按你的选择重新提交整个步骤，将重新计费。原因：{{reason}}',
    resubmitted_clip_expired: '原任务（{{taskId}}）使用的动作片段（任务 {{expired}}）已过保留期，已按你的选择重新提交整个步骤，将重新计费',
    stageFileMissing_failed: '结果已保存。原始动作片段（任务 {{taskId}}）下载失败',
    stageFileMissing_gone: '结果已保存。服务商已不再保留原始动作片段（任务 {{taskId}}）',
    stageFileMissing_no_link: '结果已保存。服务商未提供原始动作片段（任务 {{taskId}}）的下载链接',
    formatsSkipped_one: '模型已保存，{{formats}} 格式的文件下载失败，已跳过。',
    formatsSkipped_other: '模型已保存，{{formats}} 格式的文件下载失败，已跳过。',
    texturesMissing: '缺少文件：{{files}}。请将文件放到模型旁，再重新导入。',
    formatSeparator: '、',
    stageKept: '服务商拒绝了精修，已保存无贴图的预览模型（任务 {{taskId}}），可在工作台添加贴图。原因：{{reason}}',
    openTexture: '前往贴图',
    retryRig: '前往绑骨动画',
    motionsSkipped_no_skeleton: '基础动作未保存：模型没有骨架。请先绑骨，再在动作设计台保存动作',
    motionsSkipped_not_gltf: '基础动作未自动保存：绑骨结果为 FBX，请在动作设计台保存动作',
    motionsSkipped_not_humanoid: '基础动作未保存：骨架不是标准人形（{{detail}}）。请在动作设计台修正关节映射后保存',
    motionsSkipped_nothing_moves: '基础动作未保存：模板无法驱动此骨架（{{detail}}）。请在动作设计台检查关节映射',
    motionsPartial: '基础动作仅保存了一部分：{{left}}',
    motionsPartialItem_reach: '{{template}}未生成（默认步幅过大，请在动作设计台改用不超过 {{limit}} 的步幅）',
    motionsPartialItem_crouch: '{{template}}未生成（默认步幅过大，请在动作设计台改用不超过 {{limit}} 的步幅）',
    motionsPartialItemNone_reach: '{{template}}未生成（此模板不适用于该骨架）',
    motionsPartialItemNone_crouch: '{{template}}未生成（此模板不适用于该骨架）',
    template_idle: '待机',
    template_walk: '行走',
    template_wave: '挥手',
    template_run: '奔跑',
    template_jump: '跳跃',
    template_bow: '鞠躬',
    template_part: '部位摆动',
    listSeparator: '；',
    openMotion: '前往动作设计台'
  },
  attention: {
    price: '（{{cost}}）',
    submit_indeterminate: {
      label: '提交结果未确认',
      withCandidates_one: '找到 {{count}} 个可能对应的云端任务，请确认。',
      withCandidates_other: '找到 {{count}} 个可能对应的云端任务，请确认。',
      noCandidates: '未收到服务商的明确答复，请决定是否重新提交。',
      title: '本次提交未收到明确答复',
      description: '云端任务可能已创建并计费，请确认后再决定是否重新提交。',
      pick_one: '在你的账户中找到 {{count}} 个可能对应的任务，确认后继续使用：',
      pick_other: '在你的账户中找到 {{count}} 个可能对应的任务，请选择一个继续使用：',
      none: '未在你的账户中找到对应的任务，可重新查找或重新提交。',
      accountChanged: '当前密钥所属账户可能与提交时不同，无法确认任务是否已创建。如更换过密钥，请换回原密钥后点击「重新查找」。',
      lookAgain: '重新查找',
      resubmitWarning: '重新提交将新建一个计费任务{{price}}。如上次提交已成功，将重复扣费。',
      adopt: '采用所选任务',
      resubmit: '重新提交',
      createdAt: '创建于 {{time}}',
      createdUnknown: '创建时间未知',
      credits: '已用 {{amount}}'
    },
    task_lost: {
      label: '云端任务状态未知',
      summary: '任务可能仍在运行并计费，请决定继续等待或重新提交。',
      title: '无法获取云端任务的状态',
      reason: {
        missed: '服务商不再返回此任务，可能已更换密钥或区域，或任务已过期。',
        unknown: '服务商返回了无法识别的任务状态。',
        no_output: '任务已成功并计费，但服务商尚未提供结果文件。',
        timeout: '任务已超过最长等待时间，仍无结果。'
      },
      taskId: '任务 ID',
      note: '任务可能仍在云端运行并计费。选择「继续等待」时，结果就绪后将自动下载。',
      keepWaiting: '继续等待',
      resubmit: '重新提交',
      resubmitWarning: '重新提交将新建一个计费任务{{price}}，原任务不会取消。'
    },
    format_choice: {
      label: '需要选择模型格式',
      title: '选择发送到 Unity 的模型格式',
      project: '发送到 {{name}}',
      recommended: '推荐',
      // same names as engine:question.*
      option: {
        'install-gltfast': { title: '安装 glTFast', description: '免费。安装后此项目可以直接导入 GLB，之后不再询问。' },
        'cloud-fbx': { title: '云端转为 FBX', description: '由服务商在云端转换，消耗积分。保留骨骼和动画。' },
        'local-obj': { title: '本地导出 OBJ', description: '免费，立即完成，不含骨骼、动画和 PBR 材质参数。' },
        'glb-generic': { title: '按 GLB 发送（Generic 骨架，不消耗积分）', description: '立即发送，保留骨骼和动画。使用 Unity 的 Humanoid 重定向时需要 FBX。' }
      },
      remember: '记住该项目的选择',
      confirm: '继续发送'
    },
    insufficient_credits: {
      label: '积分不足',
      // one sentence per `creditSummaryVariant`
      summary: {
        both: '此步骤需要 {{needed}}，当前余额 {{available}}。',
        needed: '此步骤需要 {{needed}}，余额不足。',
        available: '当前余额 {{available}}，不足以继续后续步骤。',
        none: '余额不足以继续后续步骤。'
      },
      title: '积分不足，任务已暂停',
      description: '充值后点击「继续任务」，将从暂停处继续。',
      needed: '此步骤需要',
      available: '当前余额',
      topUp: '前往充值',
      refresh: '刷新余额',
      retry: '继续任务',
      // 402 although the balance covers the step (Meshy Free plan)
      refusedLabel: '服务商拒绝了请求',
      refusedSummary: '未扣积分。此步骤需要 {{needed}}，当时余额 {{available}}。',
      refusedTitle: '{{provider}} 拒绝了请求，任务已暂停',
      refusedDescription: '余额足够，未扣积分。请在 {{provider}} 控制台确认套餐是否支持 API，再点击「继续任务」。',
      refusedDescriptionMeshy: '余额足够，未扣积分。免费套餐无法通过 API 创建大多数任务，请在 Meshy 控制台升级套餐后点击「继续任务」。',
      refusedConsole: '打开服务商控制台'
    }
  },
  batch: {
    fallbackName: '批量任务',
    progress: '{{done}} / {{total}} 已结束',
    stop: '停止批量',
    resume: '继续批量',
    held: '已暂缓 {{formatted}} 个',
    budgetStopped_one: '已达到预算上限 {{cap}}，其余 {{formatted}} 个任务已暂缓。',
    budgetStopped_other: '已达到预算上限 {{cap}}，其余 {{formatted}} 个任务已暂缓。',
    cost: '已用 {{used}} · 预计共 {{estimated}}',
    costUsedOnly: '已用 {{used}}',
    costPartial: '已知 {{used}}，其余费用未返回 · 预计共 {{estimated}}',
    costPartialOnly: '已知 {{used}}，其余费用未返回',
    costNotReported: '费用未返回 · 预计共 {{estimated}}',
    costUnreported: '部分任务的费用未返回，已按预估计入上限。',
    cap: '上限 {{cap}}',
    expand: '展开批量',
    collapse: '收起批量',
    toggleLabel: '{{action}}：{{name}}',
    stopTitle: '停止此批量任务？',
    stopBody: '正在运行的任务将停止，尚未提交的任务将暂缓，之后可以继续。',
    stopBilling: '已提交到云端的任务不一定能取消，可能继续运行并计费。',
    stopConfirm: '停止批量',
    stopKeep: '继续运行',
    resumeTitle: '继续批量任务',
    resumeBody_one: '还有 {{formatted}} 个任务暂缓中，继续后将提交。',
    resumeBody_other: '还有 {{formatted}} 个任务暂缓中，继续后将按顺序提交。',
    capLabel: '预算上限',
    capHint: '累计消耗预计超过此上限时，剩余条目将暂缓提交。',
    noCap: '不设上限',
    capTooLow: '上限须高于已用的 {{used}}。',
    resumeConfirm: '继续',
    failed_one: '{{formatted}} 个失败',
    failed_other: '{{formatted}} 个失败'
  },
  // run: a selection post-processed or sent in one go
  run: {
    what: { postprocess: '后处理', deliver: '发送到 Unity' },
    assets_one: '{{formatted}} 个资产',
    assets_other: '{{formatted}} 个资产',
    stop: '停止',
    resume: '继续',
    expand: '展开此组',
    collapse: '收起此组',
    stopTitle: '停止此组任务？',
    stopBody: '正在云端转换的任务将停止，尚未开始的任务将暂缓，之后可以继续。',
    stopConfirm: '停止',
    stopKeep: '继续运行'
  },
  notify: {
    versionHeldBack: '「{{title}}」的处理结果未设为当前版本',
    versionHeldBack_delivery: '「{{title}}」的处理结果未设为当前版本，未发送到 Unity',
    created: '已加入任务队列',
    succeeded: '「{{title}}」已完成',
    delivered: '「{{title}}」已发送到 {{project}}',
    failed: '「{{title}}」失败',
    importsFailed_one: '{{count}} 个文件导入失败',
    importsFailed_other: '{{count}} 个文件导入失败',
    attention: '「{{title}}」需要处理',
    rigSkipped: '「{{title}}」绑骨失败，已按静态角色继续',
    motionsSkipped: '「{{title}}」的基础动作未保存',
    motionsPartial: '「{{title}}」的基础动作仅保存了一部分',
    stageFileMissing: '「{{title}}」已完成，原始动作片段另存失败',
    formatsSkipped: '「{{title}}」已完成，部分格式的文件下载失败',
    texturesMissing: '「{{title}}」已导入，但缺少材质或贴图',
    stageKept: '「{{title}}」精修失败，已保存预览模型',
    resubmitted: '「{{title}}」已按你的选择重新提交整个步骤',
    keptSoon_one: '1 个云端结果尚未存入资产库，服务商预计保留至 {{date}}',
    keptSoon_other: '{{count}} 个云端结果尚未存入资产库，最早的预计保留至 {{date}}',
    keptSoonBody: '到期后可能无法下载，请在任务队列中重试下载或处理。',
    view: '查看',
    open: '打开',
    resolve: '处理',
    batch: {
      generate: {
        title: '批量任务「{{name}}」已结束',
        done_one: '{{formatted}} 个已完成',
        done_other: '{{formatted}} 个已完成',
        none: '没有任务完成'
      },
      postprocess: {
        title: '后处理完成',
        done_one: '已生成 {{formatted}} 个新版本',
        done_other: '已生成 {{formatted}} 个新版本',
        none: '未生成新版本'
      },
      deliver: {
        title: '发送完成',
        done_one: '{{formatted}} 个资产已发送到 {{project}}',
        done_other: '{{formatted}} 个资产已发送到 {{project}}',
        // the project is unknown once the jobs are off the list
        doneSomewhere_one: '{{formatted}} 个资产已发送',
        doneSomewhere_other: '{{formatted}} 个资产已发送',
        none: '没有资产发送成功'
      },
      unsuccessful_one: '{{count}} 个未成功',
      unsuccessful_other: '{{count}} 个未成功',
      separator: '，',
      view: '查看任务'
    }
  }
}

export const en: typeof zh = {
  title: 'Task queue',
  summary: {
    idle: 'Nothing is running',
    running: '{{formatted}} running',
    queued: '{{formatted}} queued',
    held: '{{formatted}} on hold',
    attention: '{{formatted}} waiting for you',
    finished: '{{formatted}} finished'
  },
  group: {
    attention: 'Needs attention',
    running: 'Running',
    waiting: 'Queued',
    finished: 'Finished'
  },
  empty: {
    title: 'No tasks yet',
    description: 'Generation, model operations, post-processing and sends to Unity all show up here.'
  },
  loadFailed: 'Could not load the task list',
  clearFinished: 'Clear finished',
  clearFinishedHint: 'Remove done, failed and canceled tasks from the list',
  clearKept_one: '{{count}} task was kept because its result is not in the library yet. Click “Retry” to save it',
  clearKept_other: '{{count}} tasks were kept because their results are not in the library yet. Click “Retry” to save them',
  row: {
    held: 'Its batch is paused. It starts when the batch is resumed',
    heldRun: 'Its group is stopped. It starts when you click “Resume”',
    waitingStopped: 'The cloud task is still running and may still be billed. Its result is downloaded automatically when it finishes.',
    waitingStoppedFirst: 'The current cloud stage is still running and may still be billed. The next stage is submitted and billed once you resume.',
    waitingStoppedStage: 'The current cloud stage is finished. The next stage is submitted and billed once you resume.',
    waitingStoppedDone: 'The cloud task finished. The remaining steps run once you resume.',
    elapsed: '{{time}} elapsed',
    took: 'Took {{time}}',
    bytes: '{{done}} / {{total}}',
    showSteps: 'Show steps',
    hideSteps: 'Hide steps',
    copyId: 'Copy task ID',
    idCopied: 'Task ID copied',
    more: 'More actions',
    progress: 'Progress',
    wait: {
      starting: 'Starting shortly',
      slot: {
        provider: 'No. {{position}} in line: “{{pool}}” runs {{limit}} at once',
        providerPlain: 'No. {{position}} in line: the provider runs {{limit}} at once',
        mesh: 'No. {{position}} in line: local post-processing takes one model at a time',
        io: 'No. {{position}} in line: local file work runs {{limit}} at once',
        engine: 'No. {{position}} in line: one delivery per project at a time'
      },
      blockedBy: 'Waiting for the cloud task of “{{title}}” to end. It still counts toward the provider’s task limit',
      rateLimited: 'Rate-limited by the provider, continues in about {{time}}',
      rateLimitedSoon: 'Rate-limited by the provider, continues in a moment',
      concurrencyLimited: 'The provider is at its task limit, retrying in about {{time}}',
      concurrencyLimitedSoon: 'The provider is at its task limit, retrying in a moment'
    }
  },
  kept: {
    result: {
      later: '{{provider}} is expected to keep this cloud result until {{date}}. Resolve it before then.',
      soon: '{{provider}} is expected to keep this cloud result only until {{date}}. Resolve it soon.',
      passed: 'The estimated retention at {{provider}} ({{date}}) has passed, and the cloud result may be gone. If the download fails, generate again.'
    },
    task: {
      later: '{{provider}} is expected to keep this cloud task until {{date}}. Resolve it before then to get the result.',
      soon: '{{provider}} is expected to keep this cloud task only until {{date}}. Resolve it soon.',
      passed: 'The estimated retention at {{provider}} ({{date}}) has passed. The result may be gone, but you can still try to fetch it.'
    }
  },
  action: {
    cancel: 'Cancel',
    stopWaiting: 'Stop waiting',
    resume: 'Resume waiting',
    resumeSteps: 'Run the remaining steps',
    abandon: 'Abandon',
    abandonJob: 'Abandon task',
    retry: 'Retry',
    withCost: '{{action}} · {{cost}}',
    retryFailed_one: 'Retry failed ({{count}})',
    retryFailed_other: 'Retry failed ({{count}})',
    resolve: 'Resolve',
    open: 'Open',
    openAsset: 'Open in workspace',
    remove: 'Remove'
  },
  failed: {
    stop: 'Could not stop the task',
    resume: 'Could not resume the task',
    abandon: 'Could not abandon the task',
    retry: 'Could not retry the task',
    resolve: 'Could not submit your answer',
    remove: 'Could not remove the task',
    clear: 'Could not clear finished tasks',
    stopBatch: 'Could not stop the batch',
    resumeBatch: 'Could not resume the batch',
    stopRun: 'Could not stop this group',
    resumeRun: 'Could not resume this group',
    remember: 'Could not remember the format choice for this project'
  },
  taskStatus: {
    queued: 'Queued at the provider',
    running: 'Running at the provider',
    succeeded: 'Finished at the provider',
    failed: 'Failed at the provider',
    cancelled: 'Canceled at the provider',
    lost: 'Not found'
  },
  stop: {
    cancelTitle: 'Cancel this task?',
    cancelBody: 'The task stops right away. Finished steps and downloaded versions are kept.',
    cancelRefund: 'Credits are returned for a task still queued at the provider.',
    cancelConfirm: 'Cancel task',
    cancelKeep: 'Keep running',
    waitingTitle: 'Stop waiting for this task?',
    waitingBody: '{{provider}} cannot cancel a cloud task that has started. After you stop waiting, it keeps running and may still be billed.',
    waitingNote: 'The result downloads automatically when the cloud finishes. You can also click “Resume waiting” at any time.',
    waitingNoteStage: 'The task pauses after the current stage. The next stage is submitted once you resume.',
    waitingConfirm: 'Stop waiting',
    waitingKeep: 'Keep waiting',
    thisProvider: 'This provider'
  },
  removeUnsaved: {
    title: 'Remove this task and delete its downloaded result?',
    body: 'The downloaded result is not in the library yet. “Retry” saves it there. Removing the task deletes the result.',
    confirm: 'Remove and delete result',
    keep: 'Keep'
  },
  abandon: {
    title: 'Abandon this task?',
    body: 'The task is marked canceled and cannot continue. A cloud task that is still running may still be billed.',
    confirm: 'Abandon task',
    keep: 'Go back'
  },
  confirm: {
    title: { generate: 'Confirm before generating', retry: 'Confirm before retrying' },
    cost: { generate: 'Estimated cost {{cost}}', retry: 'The retry is estimated at {{cost}}' },
    costUnknown: 'The cost cannot be estimated',
    costLimit: 'This exceeds the no-confirmation limit ({{limit}}).',
    retryNote: 'The retry creates new billed cloud tasks. Finished steps are not billed again.',
    billing: {
      none: 'The cloud task cannot be canceled once submitted and is billed as usual.',
      pending_only: 'The task cannot be canceled once it starts running and is billed as usual.'
    },
    rightsDetail: 'If the content shows real people, third-party IP or brand marks, confirm that you have permission.',
    rights: 'I confirm I have the rights to this content',
    remember: 'Remember this and don’t ask again',
    rememberHint: 'Can be turned off in Settings → Defaults & one-click',
    submit: { generate: 'Confirm and generate', retry: 'Confirm and retry' }
  },
  retry: {
    subject_one: '{{count}} failed task',
    subject_other: '{{count}} failed tasks'
  },
  outcome: {
    model: 'Model',
    rig: 'Rig',
    motions: 'Motions',
    deliver: 'Delivery',
    part: {
      done: 'Done',
      missing: 'Not done',
      running: 'In progress…',
      pending: 'Waiting',
      failed: 'Failed',
      cancelled: 'Canceled',
      notRun: 'Not run',
      notRunCancelled: 'Not run: the task was canceled',
      notRunFailed: 'Not run: an earlier step failed. A retry continues from there'
    },
    rigMissing: 'Not done, saved as a static model. Reason: {{reason}}',
    motionsSaved: 'Saved: {{names}}',
    motionsKept: 'Existing motions with the same name were kept: {{kept}}',
    motionsSavedKept: 'Saved: {{names}}. Existing motions with the same name were kept: {{kept}}',
    motionsSkipped: {
      no_skeleton: 'Not saved: the final model has no skeleton',
      not_gltf: 'Not saved automatically: the rig is an FBX',
      not_humanoid: 'Not saved: the rig is not a standard humanoid',
      nothing_moves: 'Not saved: the templates cannot move this rig',
      not_requested: 'Not selected'
    },
    motionsFailed: 'Saving failed. A retry continues from this step',
    deliveredAnimated: 'The version with motions was sent',
    deliveredStatic: 'Sent without motions',
    deliverCancelled: 'Canceled before the send finished',
    deliverNotRunCancelled: 'Not sent: the task was canceled',
    deliverSkipped: { not_requested: 'Not sent: sending was not selected', no_version: 'Not sent: no version to send', held_back: 'Not sent: the processed result was not set as the current version', other: 'Not sent: this step was skipped' },
    cancelledKept: 'The finished parts are in the library.',
    template: { idle: 'idle', walk: 'walk', run: 'run', jump: 'jump', wave: 'wave', bow: 'bow' },
    openMotions: 'Play / edit motions',
    exportGlb: 'Export GLB with motions…',
    checkSeams: 'Check seams',
    checkSeamsHint: 'Repairs seams that open at the shoulders or crotch when a motion plays',
    exported: 'Exported: {{path}} ({{clips}})',
    exportFailed: 'Export failed',
    noVersion: 'The version with the motions was not found',
    noClips: 'This version has no motions to export',
    snapshotDiffers: 'The motions this task baked differ from the ones saved now. To send the current ones, first use “Bake into a new version” in the motion studio.',
    snapshotSent: 'The motions this task sent differ from the ones saved now. To send the current ones, first use “Bake into a new version” in the motion studio.',
    snapshotRetry: 'This task was not sent. A retry sends the motions it baked then. To send the current ones, first use “Bake into a new version” in the motion studio.',
    snapshotCancelled: 'This task was canceled. “Delivery history” on the Engine page shows whether it was sent. To send the current motions, first use “Bake into a new version” in the motion studio.',
    snapshotSkipped: 'This task was not sent, and the motions it baked differ from the ones saved now. To send the current ones, first use “Bake into a new version” in the motion studio.',
    snapshotUnknown: 'The motions this task used cannot be confirmed. To send the current ones, first use “Bake into a new version” in the motion studio.',
    snapshotUnknownRetry: 'The motions this task used cannot be confirmed, and a retry sends the same version. To send the current ones, first use “Bake into a new version” in the motion studio.'
  },
  notice: {
    versionHeldBack: 'The processed result has new format errors ({{codes}}). It is in the version history but not set as the current version.',
    versionHeldBack_delivery: 'The processed result has new format errors ({{codes}}). It is in the version history but not set as the current version, and was not sent to Unity. Check that version before you send it.',
    versionHeldBackUnchecked: 'The processed result could not be checked for new format errors. It is in the version history but not set as the current version.',
    versionHeldBackUnchecked_delivery: 'The processed result could not be checked for new format errors. It is in the version history but not set as the current version, and was not sent to Unity. Check that version before you send it.',
    rigSkipped: 'Rigging failed, so the task continued as a static character. You can retry rigging in the workspace. Reason: {{reason}}',
    stageFileMissing_expired: 'The result is saved. The original motion clip (task {{taskId}}) has expired and could not be kept',
    resubmitted: 'The original task ({{taskId}}) could not continue, so the whole step was submitted again as you chose and is billed again. Reason: {{reason}}',
    resubmitted_clip_expired: 'The motion clip (task {{expired}}) used by the original task ({{taskId}}) is past the provider’s retention, so the whole step was submitted again as you chose and is billed again',
    stageFileMissing_failed: 'The result is saved. The original motion clip (task {{taskId}}) could not be downloaded',
    stageFileMissing_gone: 'The result is saved. The provider no longer has the original motion clip (task {{taskId}})',
    stageFileMissing_no_link: 'The result is saved. The provider gave no download link for the original motion clip (task {{taskId}})',
    formatsSkipped_one: 'The model is saved. The extra {{formats}} file could not be downloaded and was skipped.',
    formatsSkipped_other: 'The model is saved. The extra {{formats}} files could not be downloaded and were skipped.',
    texturesMissing: 'Missing files: {{files}}. Put them next to the model and import it again.',
    formatSeparator: ', ',
    stageKept: 'The provider refused the refine step. The preview model (task {{taskId}}) is saved without textures. You can add them in the workspace. Reason: {{reason}}',
    openTexture: 'Add textures',
    retryRig: 'Go to Rig & animate',
    motionsSkipped_no_skeleton: 'Base motions not saved: the model has no skeleton. Rig it first, then save motions in the motion studio',
    motionsSkipped_not_gltf: 'Base motions not saved automatically: the rig is an FBX. Save the motions in the motion studio',
    motionsSkipped_not_humanoid: 'Base motions not saved: the rig is not a standard humanoid ({{detail}}). Fix the joint mapping in the motion studio, then save',
    motionsSkipped_nothing_moves: 'Base motions not saved: the templates cannot move this rig ({{detail}}). Check the joint mapping in the motion studio',
    motionsPartial: 'Only some base motions were saved: {{left}}',
    motionsPartialItem_reach: '{{template}} was not made (the default stride is too long; use a stride of up to {{limit}} in the motion studio)',
    motionsPartialItem_crouch: '{{template}} was not made (the default stride is too long; use a stride of up to {{limit}} in the motion studio)',
    motionsPartialItemNone_reach: '{{template}} was not made (the template does not fit this rig)',
    motionsPartialItemNone_crouch: '{{template}} was not made (the template does not fit this rig)',
    template_idle: 'idle',
    template_walk: 'walk',
    template_wave: 'wave',
    template_run: 'run',
    template_jump: 'jump',
    template_bow: 'bow',
    template_part: 'part sway',
    listSeparator: '; ',
    openMotion: 'Open the motion studio'
  },
  attention: {
    price: ' ({{cost}})',
    submit_indeterminate: {
      label: 'Submission unconfirmed',
      withCandidates_one: '{{count}} cloud task may be this submission. Confirm it.',
      withCandidates_other: '{{count}} cloud tasks may be this submission. Confirm which one.',
      noCandidates: 'The provider gave no definite answer. Decide whether to submit again.',
      title: 'This submission got no definite answer',
      description: 'The cloud task may already exist and be billed. Check before you submit again.',
      pick_one: '{{count}} task in your account may be this submission. Confirm to continue with it:',
      pick_other: '{{count}} tasks in your account may be this submission. Pick one to continue with:',
      none: 'No matching task was found in your account. Check again or submit again.',
      accountChanged: 'The current key may belong to a different account than this submission, so it cannot be confirmed whether the task was created. If you changed the key, switch back to the original one and click “Check again”.',
      lookAgain: 'Check again',
      resubmitWarning: 'Submitting again creates a new billed task{{price}}. If the earlier submission succeeded, you are charged twice.',
      adopt: 'Use selected task',
      resubmit: 'Submit again',
      createdAt: 'Created {{time}}',
      createdUnknown: 'Creation time unknown',
      credits: '{{amount}} used'
    },
    task_lost: {
      label: 'Cloud task status unknown',
      summary: 'The task may still be running and billed. Decide whether to keep waiting or submit again.',
      title: 'Could not get the cloud task status',
      reason: {
        missed: 'The provider no longer reports this task. The key or region may have changed, or the task has expired.',
        unknown: 'The provider returned a task status Modelwright does not recognize.',
        no_output: 'The task succeeded and was billed, but the provider has not supplied a result file yet.',
        timeout: 'The task passed the longest expected wait and still has no result.'
      },
      taskId: 'Task ID',
      note: 'The task may still be running in the cloud and be billed. If you choose “Keep waiting”, the result downloads automatically once it is ready.',
      keepWaiting: 'Keep waiting',
      resubmit: 'Submit again',
      resubmitWarning: 'Submitting again creates a new billed task{{price}}. The old one is not canceled.'
    },
    format_choice: {
      label: 'Choose a model format',
      title: 'Choose the model format for Unity',
      project: 'Sending to {{name}}',
      recommended: 'Recommended',
      option: {
        'install-gltfast': { title: 'Install glTFast', description: 'Free. The project can then import GLB directly, and you won’t be asked again.' },
        'cloud-fbx': { title: 'Convert to FBX in the cloud', description: 'The provider converts it in the cloud, which costs credits. Skeleton and animations are kept.' },
        'local-obj': { title: 'Export OBJ locally', description: 'Free and instant, without skeleton, animations and PBR material settings.' },
        'glb-generic': { title: 'Send as GLB (Generic rig, no credits)', description: 'Sent right away with its skeleton and animations. Unity’s Humanoid retargeting needs an FBX.' }
      },
      remember: 'Remember for this project',
      confirm: 'Continue sending'
    },
    insufficient_credits: {
      label: 'Not enough credits',
      summary: {
        both: 'This step needs {{needed}}. The balance is {{available}}.',
        needed: 'This step needs {{needed}}, more than the balance holds.',
        available: 'The balance of {{available}} does not cover the remaining steps.',
        none: 'The balance does not cover the remaining steps.'
      },
      title: 'Not enough credits, task paused',
      description: 'Top up, then click “Continue task” to pick up where it paused.',
      needed: 'This step needs',
      available: 'Balance',
      topUp: 'Top up',
      refresh: 'Refresh balance',
      retry: 'Continue task',
      refusedLabel: 'Refused by the provider',
      refusedSummary: 'No credits were charged. This step needs {{needed}}, and the balance was {{available}}.',
      refusedTitle: '{{provider}} refused the request, task paused',
      refusedDescription: 'The balance was enough, and no credits were charged. Check in the {{provider}} console that your plan includes API access, then click “Continue task”.',
      refusedDescriptionMeshy: 'The balance was enough, and no credits were charged. The Free plan cannot create most tasks through the API. Upgrade in the Meshy console, then click “Continue task”.',
      refusedConsole: 'Open the provider console'
    }
  },
  batch: {
    fallbackName: 'Batch',
    progress: '{{done}} / {{total}} finished',
    stop: 'Stop batch',
    resume: 'Resume batch',
    held: '{{formatted}} on hold',
    budgetStopped_one: 'The budget cap of {{cap}} was reached. The remaining task is on hold.',
    budgetStopped_other: 'The budget cap of {{cap}} was reached. The remaining {{formatted}} tasks are on hold.',
    cost: '{{used}} used · est. {{estimated}} in total',
    costUsedOnly: '{{used}} used',
    costPartial: '{{used}} known, other costs not reported · est. {{estimated}} in total',
    costPartialOnly: '{{used}} known, other costs not reported',
    costNotReported: 'Cost not reported · est. {{estimated}} in total',
    costUnreported: 'Some task costs were not reported. They count toward the cap at their estimates.',
    cap: 'Cap {{cap}}',
    expand: 'Expand batch',
    collapse: 'Collapse batch',
    toggleLabel: '{{action}}: {{name}}',
    stopTitle: 'Stop this batch?',
    stopBody: 'Running tasks are stopped and tasks not yet submitted are put on hold. You can resume later.',
    stopBilling: 'Tasks already submitted to the cloud cannot always be canceled. They may keep running and be billed.',
    stopConfirm: 'Stop batch',
    stopKeep: 'Keep running',
    resumeTitle: 'Resume batch',
    resumeBody_one: '{{formatted}} task is on hold. It is submitted once you resume.',
    resumeBody_other: '{{formatted}} tasks are on hold. They are submitted in order once you resume.',
    capLabel: 'Budget cap',
    capHint: 'When spending is expected to exceed this cap, the remaining items are put on hold.',
    noCap: 'No cap',
    capTooLow: 'The cap must be above the {{used}} already used.',
    resumeConfirm: 'Resume',
    failed_one: '{{formatted}} failed',
    failed_other: '{{formatted}} failed'
  },
  run: {
    what: { postprocess: 'Post-processing', deliver: 'Send to Unity' },
    assets_one: '{{formatted}} asset',
    assets_other: '{{formatted}} assets',
    stop: 'Stop',
    resume: 'Resume',
    expand: 'Expand group',
    collapse: 'Collapse group',
    stopTitle: 'Stop this group?',
    stopBody: 'Tasks converting in the cloud are stopped, and tasks that have not started are put on hold. You can resume later.',
    stopConfirm: 'Stop',
    stopKeep: 'Keep running'
  },
  notify: {
    versionHeldBack: '“{{title}}”: the processed result was not set as the current version',
    versionHeldBack_delivery: '“{{title}}”: the processed result was not set as the current version and was not sent to Unity',
    created: 'Added to the task queue',
    succeeded: '“{{title}}” is done',
    delivered: '“{{title}}” sent to {{project}}',
    failed: '“{{title}}” failed',
    importsFailed_one: '{{count}} file could not be imported',
    importsFailed_other: '{{count}} files could not be imported',
    attention: '“{{title}}” needs attention',
    rigSkipped: '“{{title}}”: rigging failed, continued as a static character',
    motionsSkipped: '“{{title}}”: base motions not saved',
    motionsPartial: '“{{title}}”: only some base motions were saved',
    stageFileMissing: '“{{title}}” is done; the original motion clip could not be kept',
    formatsSkipped: '“{{title}}” is done; some formats could not be downloaded',
    texturesMissing: '“{{title}}” was imported without some materials or textures',
    stageKept: '“{{title}}”: refining failed, the preview model is saved',
    resubmitted: '“{{title}}”: the whole step was submitted again, as you chose',
    keptSoon_one: 'A cloud result is not in the library yet. The provider is expected to keep it until {{date}}',
    keptSoon_other: '{{count}} cloud results are not in the library yet. The earliest is expected to be kept until {{date}}',
    keptSoonBody: 'They may not be downloadable after that. Retry the download or resolve the task in the task queue.',
    view: 'View',
    open: 'Open',
    resolve: 'Resolve',
    batch: {
      generate: {
        title: 'Batch “{{name}}” finished',
        done_one: '{{formatted}} task done',
        done_other: '{{formatted}} tasks done',
        none: 'No task was completed'
      },
      postprocess: {
        title: 'Post-processing finished',
        done_one: '{{formatted}} new version made',
        done_other: '{{formatted}} new versions made',
        none: 'No new version was made'
      },
      deliver: {
        title: 'Sending finished',
        done_one: '{{formatted}} asset sent to {{project}}',
        done_other: '{{formatted}} assets sent to {{project}}',
        doneSomewhere_one: '{{formatted}} asset sent',
        doneSomewhere_other: '{{formatted}} assets sent',
        none: 'No asset was sent'
      },
      unsuccessful_one: '{{count}} did not succeed',
      unsuccessful_other: '{{count}} did not succeed',
      separator: ', ',
      view: 'View tasks'
    }
  }
}

export const ja: typeof zh = {
  title: 'タスクキュー',
  summary: {
    idle: '実行中のタスクはありません',
    running: '実行中 {{formatted}} 件',
    queued: '待機中 {{formatted}} 件',
    held: '保留 {{formatted}} 件',
    attention: '対応待ち {{formatted}} 件',
    finished: '終了 {{formatted}} 件'
  },
  group: {
    attention: '対応が必要',
    running: '実行中',
    waiting: '待機中',
    finished: '終了'
  },
  empty: {
    title: 'タスクはまだありません',
    description: '生成、モデル処理、後処理、Unity への送信のタスクがここに表示されます。'
  },
  loadFailed: 'タスク一覧を読み込めませんでした',
  clearFinished: '終了したタスクを消去',
  clearFinishedHint: '完了・失敗・キャンセル済みのタスクを一覧から取り除きます',
  clearKept_one: '結果がライブラリに未保存のため、タスク {{count}} 件を残しました。「再試行」で保存できます',
  clearKept_other: '結果がライブラリに未保存のため、タスク {{count}} 件を残しました。「再試行」で保存できます',
  row: {
    held: '所属する一括タスクが一時停止中です。一括を再開すると開始します',
    heldRun: 'このグループは停止中です。「再開」を押すと開始します',
    waitingStopped: 'クラウドのタスクはまだ実行中で、課金が続く場合があります。完了すると結果は自動でダウンロードされます。',
    waitingStoppedFirst: 'クラウドの現在の段階はまだ実行中で、課金が続く場合があります。再開すると次の段階を送信し、課金されます。',
    waitingStoppedStage: 'クラウドの現在の段階は完了しました。再開すると次の段階を送信し、課金されます。',
    waitingStoppedDone: 'クラウドのタスクは完了しました。再開すると残りのステップを実行します。',
    elapsed: '経過 {{time}}',
    took: '所要 {{time}}',
    bytes: '{{done}} / {{total}}',
    showSteps: 'ステップを表示',
    hideSteps: 'ステップを閉じる',
    copyId: 'タスク ID をコピー',
    idCopied: 'タスク ID をコピーしました',
    more: 'その他の操作',
    progress: '進捗',
    wait: {
      starting: 'まもなく開始',
      slot: {
        provider: '{{position}} 番目：「{{pool}}」は同時に {{limit}} 件まで実行します',
        providerPlain: '{{position}} 番目：プロバイダーは同時に {{limit}} 件まで実行します',
        mesh: '{{position}} 番目：ローカルの後処理は 1 モデルずつ処理します',
        io: '{{position}} 番目：ローカルのファイル処理は同時に {{limit}} 件まで行います',
        engine: '{{position}} 番目：同じプロジェクトには 1 件ずつ送信します'
      },
      blockedBy: '「{{title}}」のクラウドタスクの終了を待っています。プロバイダーの同時実行枠を使用中です',
      rateLimited: 'プロバイダーが速度制限中です。約 {{time}}後に再開します',
      rateLimitedSoon: 'プロバイダーが速度制限中です。まもなく再開します',
      concurrencyLimited: 'プロバイダーの同時実行数が上限です。約 {{time}}後に再試行します',
      concurrencyLimitedSoon: 'プロバイダーの同時実行数が上限です。まもなく再試行します'
    }
  },
  kept: {
    result: {
      later: '{{provider}} はこのクラウド結果を {{date}} まで保持する見込みです。それまでに対応してください。',
      soon: '{{provider}} によるこのクラウド上の結果の保持は {{date}} までの見込みで、期限が近づいています。早めに対応してください。',
      passed: '{{provider}} の保存期間の目安（{{date}}）を過ぎており、クラウド上の結果は削除されている可能性があります。ダウンロードに失敗した場合は生成し直してください。'
    },
    task: {
      later: '{{provider}} はこのクラウドタスクを {{date}} まで保持する見込みです。結果を取得するには、それまでに対応してください。',
      soon: '{{provider}} によるこのクラウドタスクの保持は {{date}} までの見込みで、期限が近づいています。早めに対応してください。',
      passed: '{{provider}} の保存期間の目安（{{date}}）を過ぎており、結果は削除されている可能性がありますが、取得を試すことはできます。'
    }
  },
  action: {
    cancel: 'キャンセル',
    stopWaiting: '待機をやめる',
    resume: '待機を続ける',
    resumeSteps: '残りのステップを実行',
    abandon: '中止',
    abandonJob: 'タスクを中止',
    retry: '再試行',
    withCost: '{{action}} · {{cost}}',
    retryFailed_one: '失敗分を再試行（{{count}}）',
    retryFailed_other: '失敗分を再試行（{{count}}）',
    resolve: '対応する',
    open: '開く',
    openAsset: 'ワークスペースで開く',
    remove: '取り除く'
  },
  failed: {
    stop: 'タスクを停止できませんでした',
    resume: 'タスクを再開できませんでした',
    abandon: 'タスクを中止できませんでした',
    retry: 'タスクを再試行できませんでした',
    resolve: '対応結果を送信できませんでした',
    remove: 'タスクを取り除けませんでした',
    clear: '終了したタスクを消去できませんでした',
    stopBatch: '一括タスクを停止できませんでした',
    resumeBatch: '一括タスクを再開できませんでした',
    stopRun: 'このグループのタスクを停止できませんでした',
    resumeRun: 'このグループのタスクを再開できませんでした',
    remember: 'このプロジェクトの形式の選択を記憶できませんでした'
  },
  taskStatus: {
    queued: 'クラウドで待機中',
    running: 'クラウドで実行中',
    succeeded: 'クラウドで完了',
    failed: 'クラウドで失敗',
    cancelled: 'クラウドでキャンセル済み',
    lost: '見つかりません'
  },
  stop: {
    cancelTitle: 'このタスクをキャンセルしますか？',
    cancelBody: 'タスクはすぐに停止します。完了済みのステップとダウンロード済みのバージョンは残ります。',
    cancelRefund: 'クラウドで待機中のタスクはキャンセルするとクレジットが戻ります。',
    cancelConfirm: 'タスクをキャンセル',
    cancelKeep: 'キャンセルしない',
    waitingTitle: 'このタスクの待機をやめますか？',
    waitingBody: '{{provider}} は開始済みのクラウドタスクをキャンセルできません。待機をやめてもタスクは実行を続け、課金される場合があります。',
    waitingNote: 'クラウドで完了すると結果は自動でダウンロードされます。「待機を続ける」でいつでも再開できます。',
    waitingNoteStage: '現在の段階が完了するとタスクは一時停止します。再開すると次の段階を送信します。',
    waitingConfirm: '待機をやめる',
    waitingKeep: '待機を続ける',
    thisProvider: 'このプロバイダー'
  },
  removeUnsaved: {
    title: 'このタスクを取り除き、ダウンロード済みの結果を削除しますか？',
    body: 'ダウンロード済みの結果はまだライブラリに保存されていません。「再試行」で保存できます。タスクを取り除くと、この結果も削除されます。',
    confirm: '取り除いて結果を削除',
    keep: '残す'
  },
  abandon: {
    title: 'このタスクを中止しますか？',
    body: 'タスクはキャンセル済みになり、続行できなくなります。クラウドで実行中のタスクは課金が続く場合があります。',
    confirm: 'タスクを中止',
    keep: '戻る'
  },
  confirm: {
    title: {
      generate: '生成前の確認',
      retry: '再試行前の確認'
    },
    cost: {
      generate: '消費の見込み：{{cost}}',
      retry: '再試行の消費の見込み：{{cost}}'
    },
    costUnknown: '今回の消費は見積もれません',
    costLimit: '確認なしで実行できる上限（{{limit}}）を超えています。',
    retryNote: '再試行では課金対象のクラウドタスクが新しく作られます。完了済みのステップは再度課金されません。',
    billing: {
      none: '送信後はクラウドタスクをキャンセルできず、通常どおり課金されます。',
      pending_only: 'タスクは実行が始まるとキャンセルできず、通常どおり課金されます。'
    },
    rightsDetail: '実在の人物の肖像、他者の IP、ブランドマークを含む場合は、許諾を得ていることを確認してください。',
    rights: 'このコンテンツの使用権を持っていることを確認します',
    remember: 'この確認を記憶し、次回から表示しない',
    rememberHint: '「設定 → デフォルトとワンクリック」で取り消せます',
    submit: {
      generate: '確認して生成',
      retry: '確認して再試行'
    }
  },
  retry: {
    subject_one: '失敗したタスク {{count}} 件',
    subject_other: '失敗したタスク {{count}} 件'
  },
  outcome: {
    model: 'モデル',
    rig: 'リギング',
    motions: 'モーション',
    deliver: '送信',
    part: {
      done: '完了',
      missing: '未完了',
      running: '実行中…',
      pending: '待機中',
      failed: '失敗',
      cancelled: 'キャンセル済み',
      notRun: '未実行',
      notRunCancelled: 'タスクがキャンセルされたため未実行',
      notRunFailed: '未実行：前のステップが失敗しました。再試行すると失敗した箇所から続行します'
    },
    rigMissing: '未完了のため、静的なモデルとして保存しました。理由：{{reason}}',
    motionsSaved: '保存済み：{{names}}',
    motionsKept: '同名のモーションは元のものを残しました：{{kept}}',
    motionsSavedKept: '保存済み：{{names}}。同名のモーションは元のものを残しました：{{kept}}',
    motionsSkipped: {
      no_skeleton: '未保存：最終モデルにスケルトンがありません',
      not_gltf: '自動保存なし：リギング結果が FBX です',
      not_humanoid: '未保存：スケルトンが標準の人型ではありません',
      nothing_moves: '未保存：テンプレートではこのスケルトンを動かせません',
      not_requested: '指定なし'
    },
    motionsFailed: '保存に失敗しました。再試行するとこのステップから続行します',
    deliveredAnimated: 'モーション付きのバージョンを送信しました',
    deliveredStatic: '送信しました（モーションなし）',
    deliverCancelled: 'キャンセルしたため、送信は完了していません',
    deliverNotRunCancelled: 'タスクがキャンセルされたため送信していません',
    deliverSkipped: {
      not_requested: '未送信：今回は送信が指定されていません',
      no_version: '未送信：送信できるバージョンがありません',
      held_back: '未送信：処理結果を現在のバージョンに設定していません',
      other: '未送信：このステップはスキップされました'
    },
    cancelledKept: '完了済みの部分はライブラリに保存されています。',
    template: {
      idle: '待機',
      walk: '歩行',
      run: '走り',
      jump: 'ジャンプ',
      wave: '手を振る',
      bow: 'お辞儀'
    },
    openMotions: 'モーションを再生 / 編集',
    exportGlb: 'モーション付き GLB をエクスポート…',
    checkSeams: 'シームをチェック',
    checkSeamsHint: 'モーションの再生中に肩や股などが裂ける場合に、ここで修正できます',
    exported: 'エクスポートしました：{{path}}（{{clips}}）',
    exportFailed: 'エクスポートに失敗しました',
    noVersion: 'モーションを保存したバージョンが見つかりません',
    noClips: 'このバージョンにはエクスポートできるモーションがありません',
    snapshotDiffers: 'このタスクがベイクしたモーションは、現在保存されているものと異なります。現在のモーションを送信するには、先にモーションスタジオで「新しいバージョンにベイク」してください。',
    snapshotSent: 'このタスクが送信したモーションは、現在保存されているものと異なります。現在のモーションを送信するには、先にモーションスタジオで「新しいバージョンにベイク」してください。',
    snapshotRetry: 'このタスクは送信に失敗しました。再試行すると、当時ベイクしたモーションを送信します。現在のモーションを送信するには、先にモーションスタジオで「新しいバージョンにベイク」してください。',
    snapshotCancelled: 'このタスクはキャンセルされました。送信されたかどうかは、「エンジン」ページの「送信履歴」で確認できます。現在のモーションを送信するには、先にモーションスタジオで「新しいバージョンにベイク」してください。',
    snapshotSkipped: 'このタスクは送信されておらず、ベイクしたモーションは現在保存されているものと異なります。現在のモーションを送信するには、先にモーションスタジオで「新しいバージョンにベイク」してください。',
    snapshotUnknown: 'このタスクが使ったモーションを確認できません。現在のモーションを送信するには、先にモーションスタジオで「新しいバージョンにベイク」してください。',
    snapshotUnknownRetry: 'このタスクが使ったモーションを確認できません。再試行でも同じバージョンを送信します。現在のモーションを送信するには、先にモーションスタジオで「新しいバージョンにベイク」してください。'
  },
  notice: {
    versionHeldBack: '処理結果に新しい形式エラー（{{codes}}）があります。バージョン履歴に保存しましたが、現在のバージョンには設定していません。',
    versionHeldBack_delivery: '処理結果に新しい形式エラー（{{codes}}）があります。バージョン履歴に保存しましたが、現在のバージョンには設定せず、Unity にも送信していません。そのバージョンを確認してから送信してください。',
    versionHeldBackUnchecked: '処理結果に新しい形式エラーがあるかどうかを確認できませんでした。バージョン履歴に保存しましたが、現在のバージョンには設定していません。',
    versionHeldBackUnchecked_delivery: '処理結果に新しい形式エラーがあるかどうかを確認できませんでした。バージョン履歴に保存しましたが、現在のバージョンには設定せず、Unity にも送信していません。そのバージョンを確認してから送信してください。',
    rigSkipped: 'リギングに失敗したため、静的なキャラクターとして処理を続けました。ワークスペースでリギングを再試行できます。理由：{{reason}}',
    stageFileMissing_expired: '結果は保存されました。元のモーションクリップ（タスク {{taskId}}）は期限切れのため、別途保存できませんでした',
    resubmitted: '元のタスク（{{taskId}}）を続行できなかったため、選択どおりステップ全体を再送信しました。再度課金されます。理由：{{reason}}',
    resubmitted_clip_expired: '元のタスク（{{taskId}}）が使うモーションクリップ（タスク {{expired}}）は保存期間を過ぎていたため、選択どおりステップ全体を再送信しました。再度課金されます',
    stageFileMissing_failed: '結果は保存されました。元のモーションクリップ（タスク {{taskId}}）はダウンロードできませんでした',
    stageFileMissing_gone: '結果は保存されました。元のモーションクリップ（タスク {{taskId}}）はプロバイダーに残っていません',
    stageFileMissing_no_link: '結果は保存されました。プロバイダーから元のモーションクリップ（タスク {{taskId}}）のダウンロードリンクが返されませんでした',
    formatsSkipped_one: 'モデルは保存されました。追加の {{formats}} ファイルはダウンロードできなかったため、スキップしました。',
    formatsSkipped_other: 'モデルは保存されました。追加の {{formats}} ファイルはダウンロードできなかったため、スキップしました。',
    texturesMissing: '見つからないファイル：{{files}}。モデルと同じ場所に置いて、もう一度インポートしてください。',
    formatSeparator: '、',
    stageKept: 'プロバイダーがリファインを拒否したため、テクスチャなしのプレビューモデル（タスク {{taskId}}）を保存しました。ワークスペースでテクスチャを追加できます。理由：{{reason}}',
    openTexture: 'テクスチャを追加',
    retryRig: 'リグとアニメーションへ',
    motionsSkipped_no_skeleton: '基本モーションは保存されていません：モデルにスケルトンがありません。先にリギングし、モーションスタジオでモーションを保存してください',
    motionsSkipped_not_gltf: '基本モーションは自動保存されていません：リギング結果が FBX です。モーションスタジオで保存してください',
    motionsSkipped_not_humanoid: '基本モーションは保存されていません：スケルトンが標準の人型ではありません（{{detail}}）。モーションスタジオでジョイントのマッピングを修正してから保存してください',
    motionsSkipped_nothing_moves: '基本モーションは保存されていません：テンプレートではこのスケルトンを動かせません（{{detail}}）。モーションスタジオでジョイントのマッピングを確認してください',
    motionsPartial: '基本モーションは一部だけ保存されました：{{left}}',
    motionsPartialItem_reach: '{{template}}は生成されませんでした（既定の歩幅が大きすぎます。モーションスタジオで {{limit}} 以下の歩幅にしてください）',
    motionsPartialItem_crouch: '{{template}}は生成されませんでした（既定の歩幅が大きすぎます。モーションスタジオで {{limit}} 以下の歩幅にしてください）',
    motionsPartialItemNone_reach: '{{template}}は生成されませんでした（このテンプレートはこのスケルトンに合いません）',
    motionsPartialItemNone_crouch: '{{template}}は生成されませんでした（このテンプレートはこのスケルトンに合いません）',
    template_idle: '待機',
    template_walk: '歩行',
    template_wave: '手を振る',
    template_run: '走り',
    template_jump: 'ジャンプ',
    template_bow: 'お辞儀',
    template_part: 'パーツの揺れ',
    listSeparator: '；',
    openMotion: 'モーションスタジオへ'
  },
  attention: {
    price: '（{{cost}}）',
    submit_indeterminate: {
      label: '送信結果が未確認',
      withCandidates_one: 'この送信に該当する可能性のあるクラウドタスクが {{count}} 件見つかりました。確認してください。',
      withCandidates_other: 'この送信に該当する可能性のあるクラウドタスクが {{count}} 件見つかりました。確認してください。',
      noCandidates: 'プロバイダーから明確な応答がありませんでした。再送信するかどうかを決めてください。',
      title: 'この送信への明確な応答がありませんでした',
      description: 'クラウドタスクがすでに作成され、課金されている可能性があります。確認してから、再送信するかどうかを決めてください。',
      pick_one: 'アカウント内に、この送信に該当する可能性のあるタスクが {{count}} 件あります。確認すると、そのタスクで続行します：',
      pick_other: 'アカウント内に、この送信に該当する可能性のあるタスクが {{count}} 件あります。1 件を選んで続行してください：',
      none: 'アカウント内に該当するタスクは見つかりませんでした。再確認するか、再送信できます。',
      accountChanged: '現在の API キーのアカウントが送信時と異なる可能性があり、タスクが作成されたか確認できません。API キーを変更した場合は、元の API キーに戻してから「再確認」をクリックしてください。',
      lookAgain: '再確認',
      resubmitWarning: '再送信すると課金対象の新しいタスク{{price}}が作られます。前回の送信がすでに成功していた場合は、二重に課金されます。',
      adopt: '選択したタスクを使用',
      resubmit: '再送信',
      createdAt: '作成：{{time}}',
      createdUnknown: '作成日時は不明',
      credits: '使用済み {{amount}}'
    },
    task_lost: {
      label: 'クラウドタスクの状態が不明です',
      summary: 'タスクの実行と課金が続いている可能性があります。待機を続けるか、再送信するかを決めてください。',
      title: 'クラウドタスクの状態を取得できません',
      reason: {
        missed: 'プロバイダーがこのタスクを返さなくなりました。API キーやリージョンを変更した、またはタスクの期限が切れた可能性があります。',
        unknown: 'プロバイダーが認識できないタスク状態を返しました。',
        no_output: 'タスクは成功して課金されましたが、プロバイダーから結果ファイルがまだ提供されていません。',
        timeout: 'タスクが最長の待機時間を超えましたが、結果がまだありません。'
      },
      taskId: 'タスク ID',
      note: 'タスクはクラウドで実行中で、課金されている可能性があります。「待機を続ける」を選ぶと、結果の準備ができ次第、自動でダウンロードされます。',
      keepWaiting: '待機を続ける',
      resubmit: '再送信',
      resubmitWarning: '再送信すると課金対象の新しいタスク{{price}}が作られ、元のタスクはキャンセルされません。'
    },
    format_choice: {
      label: 'モデルの形式を選択してください',
      title: 'Unity に送信するモデルの形式を選択',
      project: '送信先：{{name}}',
      recommended: 'おすすめ',
      option: {
        'install-gltfast': {
          title: 'glTFast をインストール',
          description: '無料です。インストールするとこのプロジェクトで GLB を直接インポートでき、以降は尋ねません。'
        },
        'cloud-fbx': {
          title: 'クラウドで FBX に変換',
          description: 'プロバイダーがクラウドで変換し、クレジットを消費します。ボーンとアニメーションは保持されます。'
        },
        'local-obj': {
          title: 'ローカルで OBJ をエクスポート',
          description: '無料ですぐに完了します。ボーン、アニメーション、PBR マテリアルのパラメーターは含まれません。'
        },
        'glb-generic': {
          title: 'GLB で送信（Generic スケルトン、クレジット不要）',
          description: 'すぐに送信し、ボーンとアニメーションを保持します。Unity の Humanoid リターゲットには FBX が必要です。'
        }
      },
      remember: 'このプロジェクトの選択を記憶',
      confirm: '送信を続ける'
    },
    insufficient_credits: {
      label: 'クレジット不足',
      summary: {
        both: 'このステップには {{needed}}が必要ですが、現在の残高は {{available}}です。',
        needed: 'このステップには {{needed}}が必要で、残高が足りません。',
        available: '現在の残高 {{available}}では、残りのステップを続けられません。',
        none: '残高が足りず、残りのステップを続けられません。'
      },
      title: 'クレジット不足のため、タスクを一時停止しました',
      description: 'チャージしてから「タスクを続行」を押すと、停止した箇所から再開します。',
      needed: 'このステップに必要',
      available: '現在の残高',
      topUp: 'チャージする',
      refresh: '残高を更新',
      retry: 'タスクを続行',
      refusedLabel: 'プロバイダーに拒否されました',
      refusedSummary: 'クレジットは消費されていません。このステップに必要なのは {{needed}}、当時の残高は {{available}}です。',
      refusedTitle: '{{provider}} にリクエストを拒否されたため、タスクを一時停止しました',
      refusedDescription: '残高は足りており、クレジットは消費されていません。{{provider}} のコンソールで、プランが API に対応しているか確認してから、「タスクを続行」を押してください。',
      refusedDescriptionMeshy: '残高は足りており、クレジットは消費されていません。無料プランでは、API からほとんどのタスクを作成できません。Meshy のコンソールでプランをアップグレードしてから、「タスクを続行」を押してください。',
      refusedConsole: 'プロバイダーのコンソールを開く'
    }
  },
  batch: {
    fallbackName: '一括タスク',
    progress: '{{done}} / {{total}} 件が終了',
    stop: '一括を停止',
    resume: '一括を再開',
    held: '保留 {{formatted}} 件',
    budgetStopped_one: '予算の上限 {{cap}}に達したため、残りの {{formatted}} 件のタスクを保留しました。',
    budgetStopped_other: '予算の上限 {{cap}}に達したため、残りの {{formatted}} 件のタスクを保留しました。',
    cost: '使用済み {{used}} · 合計の見込み {{estimated}}',
    costUsedOnly: '使用済み {{used}}',
    costPartial: '判明分 {{used}}（その他の費用は未報告） · 合計の見込み {{estimated}}',
    costPartialOnly: '判明分 {{used}}（その他の費用は未報告）',
    costNotReported: '費用は未報告 · 合計の見込み {{estimated}}',
    costUnreported: '一部のタスクの費用が報告されていないため、見積もり額で上限に計上しています。',
    cap: '上限 {{cap}}',
    expand: '一括を展開',
    collapse: '一括を閉じる',
    toggleLabel: '{{action}}：{{name}}',
    stopTitle: 'この一括タスクを停止しますか？',
    stopBody: '実行中のタスクは停止され、まだ送信していないタスクは保留になります。後で再開できます。',
    stopBilling: 'クラウドに送信済みのタスクは、キャンセルできるとは限りません。実行と課金が続く場合があります。',
    stopConfirm: '一括を停止',
    stopKeep: '実行を続ける',
    resumeTitle: '一括タスクを再開',
    resumeBody_one: '保留中のタスクが {{formatted}} 件あります。再開すると送信されます。',
    resumeBody_other: '保留中のタスクが {{formatted}} 件あります。再開すると順番に送信されます。',
    capLabel: '予算の上限',
    capHint: '消費の合計がこの上限を超える見込みになると、残りの項目は送信されず保留になります。',
    noCap: '上限なし',
    capTooLow: '上限は使用済みの {{used}}より大きくしてください。',
    resumeConfirm: '再開',
    failed_one: '失敗 {{formatted}} 件',
    failed_other: '失敗 {{formatted}} 件'
  },
  run: {
    what: {
      postprocess: '後処理',
      deliver: 'Unity に送信'
    },
    assets_one: 'アセット {{formatted}} 件',
    assets_other: 'アセット {{formatted}} 件',
    stop: '停止',
    resume: '再開',
    expand: 'このグループを展開',
    collapse: 'このグループを閉じる',
    stopTitle: 'このグループのタスクを停止しますか？',
    stopBody: 'クラウドで変換中のタスクは停止され、まだ開始していないタスクは保留になります。後で再開できます。',
    stopConfirm: '停止',
    stopKeep: '実行を続ける'
  },
  notify: {
    versionHeldBack: '「{{title}}」の処理結果は現在のバージョンに設定していません',
    versionHeldBack_delivery: '「{{title}}」の処理結果は現在のバージョンに設定せず、Unity にも送信していません',
    created: 'タスクキューに追加しました',
    succeeded: '「{{title}}」が完了しました',
    delivered: '「{{title}}」を {{project}} に送信しました',
    failed: '「{{title}}」が失敗しました',
    importsFailed_one: '{{count}} 件のファイルをインポートできませんでした',
    importsFailed_other: '{{count}} 件のファイルをインポートできませんでした',
    attention: '「{{title}}」に対応が必要です',
    rigSkipped: '「{{title}}」：リギングに失敗したため、静的なキャラクターとして続行しました',
    motionsSkipped: '「{{title}}」の基本モーションは保存されていません',
    motionsPartial: '「{{title}}」の基本モーションは一部だけ保存されました',
    stageFileMissing: '「{{title}}」は完了しましたが、元のモーションクリップは別途保存できませんでした',
    formatsSkipped: '「{{title}}」は完了しましたが、一部の形式のファイルをダウンロードできませんでした',
    texturesMissing: '「{{title}}」をインポートしましたが、マテリアルまたはテクスチャが不足しています',
    stageKept: '「{{title}}」はリファインに失敗したため、プレビューモデルを保存しました',
    resubmitted: '「{{title}}」：選択どおり、ステップ全体を再送信しました',
    keptSoon_one: 'ライブラリに未保存のクラウド上の結果が 1 件あります。プロバイダーでの保持は {{date}} までの見込みです',
    keptSoon_other: 'ライブラリに未保存のクラウド上の結果が {{count}} 件あります。最も早いものの保持は {{date}} までの見込みです',
    keptSoonBody: 'この日時を過ぎるとダウンロードできなくなる可能性があります。タスクキューでダウンロードを再試行するか、対応してください。',
    view: '表示',
    open: '開く',
    resolve: '対応する',
    batch: {
      generate: {
        title: '一括タスク「{{name}}」が終了しました',
        done_one: '完了 {{formatted}} 件',
        done_other: '完了 {{formatted}} 件',
        none: '完了したタスクはありません'
      },
      postprocess: {
        title: '後処理が完了しました',
        done_one: '新しいバージョンを {{formatted}} 件作成しました',
        done_other: '新しいバージョンを {{formatted}} 件作成しました',
        none: '新しいバージョンは作成されませんでした'
      },
      deliver: {
        title: '送信が完了しました',
        done_one: 'アセット {{formatted}} 件を {{project}} に送信しました',
        done_other: 'アセット {{formatted}} 件を {{project}} に送信しました',
        doneSomewhere_one: 'アセット {{formatted}} 件を送信しました',
        doneSomewhere_other: 'アセット {{formatted}} 件を送信しました',
        none: '送信に成功したアセットはありません'
      },
      unsuccessful_one: '{{count}} 件が失敗しました',
      unsuccessful_other: '{{count}} 件が失敗しました',
      separator: '、',
      view: 'タスクを表示'
    }
  }
}
