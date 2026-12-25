// 拆件建模 and 组装台

export const zh = {
  assemble: {
    intro: '点击部件，拖动手柄调整。Q / E 旋转 90°，− / + 缩放，Ctrl+Z 撤销。',
    tool: {
      label: '工具',
      none: '选择',
      translate: '移动',
      rotate: '旋转',
      scale: '缩放',
      focus: '对焦所选部件',
      snapping: '磁吸：移动时对齐其他部件的边和中心，按住 Alt 暂时关闭',
      select: '框选：Shift + 拖动；加选 / 减选：Ctrl 或 Shift + 单击部件；全选：Ctrl+A',
      snap: '按住 Ctrl 拖动手柄可吸附网格：1 cm · 15° · 0.05 倍',
      nudge: '方向键将所选部件微调 1 cm（按住 Shift 为 5 cm）：↑↓ 前后、←→ 左右、PageUp / PageDown 上下'
    },
    quick: {
      title: '快捷操作',
      turnLeft: '左转 90°',
      turnRight: '右转 90°',
      shrink: '缩小',
      grow: '放大',
      snapMenu: '贴合到相邻件',
      snap: {
        up: '向上贴合上方部件',
        down: '向下落到下方部件',
        forward: '向前贴合',
        back: '向后贴合',
        left: '向左贴合',
        right: '向右贴合'
      },
      nothingThere: '该方向没有可贴合的部件'
    },
    align: {
      title: '对齐到 {{part}}',
      modeLabel: '对齐方式',
      mode: {
        center: '中心',
        min: '低边',
        max: '高边'
      },
      axis: { forward: '前后', up: '上下', across: '左右' }
    },
    selection: {
      count: '已选 {{count}} 件，以 {{part}} 为基准，操作对全部所选部件生效'
    },
    hierarchy: '部件（单击选中，双击对焦）',
    inspector: '检视器',
    inspectorOf: '检视器：{{part}}',
    none: '未选中部件。请在视口或上方列表中点击选择。',
    row: {
      hide: '暂时隐藏此部件',
      show: '显示此部件',
      resetPart: '恢复此部件的自动摆放'
    },
    newer: {
      body: '新组装已导入资产库，当前打开的是旧组装。',
      open: '打开新组装'
    },
    assembledName: '{{name}}·组装',
    cover: {
      title: '头发与头的配合',
      hint: '检查头发是否遮挡脸部、头皮是否外露。',
      region: { bottom: '脸下沿 %', top: '脸上沿 %', halfWidth: '脸半宽 %' },
      regionError: { order: '脸下沿须低于脸上沿，此组数值未保存。', width: '脸半宽须大于 0 且不超过 50，此组数值未保存。' },
      regionDefault: '脸部区域按头部高度和宽度的百分比填写，请对照标色图调整。',
      regionSaved: '脸部区域已保存到拆件方案。',
      regionOtherHead: '头部已更换，请对照标色图重新核对脸部区域。',
      run: '检查配合',
      verdict: { pass: '合格', warn: '需要注意', fail: '不合格', unknown: '无法判定' },
      unknown: '可见的脸部或头皮过少，无法判定。请检查脸部区域和头部朝向。',
      numbers: '脸露出 {{face}}%，头皮露出 {{scalp}}%',
      overall: '计入全部部件时：{{numbers}}。',
      transparent: '头部或头发含透明材质，请在视口中检查遮挡效果。',
      stale: '摆放已更改，请重新检查。',
      legend: '红 = 头皮外露，橙 = 脸部被头发遮挡，绿 = 脸部露出，浅灰 = 头部其他部分（耳朵、脖子），深色 = 头发。',
      view: { front: '正面', left: '侧面', back: '背面', top: '顶部' }
    },
    views: {
      title: '查看角色',
      hint: '以角色的正前方为准。',
      face: '脸部',
      back: '后脑',
      left: '角色左侧',
      right: '角色右侧',
      top: '顶部'
    },
    orientation: {
      chip: '朝向待检查',
      rowHint: '此部件使用新模型，朝向尚未检查。',
      body: '请检查此部件的朝向。用 Q / E 或「转 180°」调整，然后点击「朝向已检查」。',
      turn: '转 180°',
      confirm: '朝向已检查',
      beforeConfirm: '以下部件的朝向尚未检查：{{parts}}。请在确认摆放前检查。'
    },
    base: {
      gone: '此模型所用的整身底座已不在资产库中。重新组装前请选择其他底座。',
      use: '改用 v{{index}} 作为底座',
      picked: '重新组装将以 v{{index}} 作为整身底座。'
    },
    identity: {
      chip: '旧件',
      rowHint: '方案中已更换此部件，视口中仍为旧模型。',
      mismatched: '方案中已更换「{{parts}}」，视口中仍为旧模型。请点击「载入实际部件」，在新组装中调整并确认。',
      missing: '当前组装缺少方案中的「{{parts}}」。请点击「载入实际部件」，在新组装中检查并确认。',
      extra: '「{{parts}}」已不在方案的组装部件中。请点击「载入实际部件」，在新组装中检查并确认。',
      unknown: '此组装缺少部件的版本信息，无法直接确认。请点击「按当前摆放重新组装」，在新组装中确认摆放。',
      loadNew: '载入实际部件',
      rebuild: '按当前摆放重新组装',
      rebuilt: '已按当前摆放组装，正在导入。导入后请确认摆放'
    },
    pending: {
      importing: '正在导入新组装，导入成功后生效。',
      replaying: '正在按确认的摆放重新生成，导入成功后将使用新模型。',
      failed: '上次提交的摆放导入失败（{{error}}）。请点击「取回此摆放」后重试。',
      readback: '新组装与提交的摆放不一致。请点击「取回此摆放」后重试。',
      lost: '找不到此次导入任务。请点击「取回此摆放」后重试。',
      cancelled: '上次提交的摆放已取消导入。请点击「取回此摆放」后重试。',
      noVersion: '导入未生成新版本。请点击「取回此摆放」后重试。',
      busy: '确认的摆放正在导入，请在导入结束后再组装。',
      restore: '取回此摆放'
    },
    layout: {
      restore: '还原确认的摆放',
      startingPoint: '当前为自动摆放，尚未确认。重新组装即确认。',
      same: '当前摆放与 {{at}} 确认的一致。',
      set: '当前部件与 {{at}} 确认时不同（{{changes}}），请重新确认摆放。',
      unrecorded: '多出「{{parts}}」',
      absent: '缺少「{{parts}}」',
      replaced: '「{{parts}}」在 {{at}} 确认摆放后更换了模型，请检查其摆放后再确认。',
      skipped: '「{{parts}}」未还原，请检查其摆放。',
      changed: '当前摆放与 {{at}} 确认的不同。如需确认当前摆放，请点击「按当前摆放重新组装」。'
    },
    processed: {
      title: '此版本无法重新组装',
      body: '请返回来源组装版本调整摆放。',
      back: '返回来源组装版本'
    },
    next: {
      title: '下一步',
      hint: '完成摆放后，请先用「后处理」减面。绑骨请前往左侧「绑骨动画」。',
      unassembled: '当前摆放尚未组装，请先重新组装。',
      postprocess: '后处理',
      send: '发送到 Unity',
      playground: '试机场',
      parts: '返回拆件方案'
    },
    step: {
      move: '移动 {{part}}',
      rotate: '旋转 {{part}}',
      scale: '缩放 {{part}}',
      nudge: '微调 {{part}}',
      align: '对齐 {{part}}',
      snap: '贴合 {{part}}',
      many: '{{part}} 等 {{count}} 件',
      reset: '恢复自动摆放',
      resetPart: '恢复 {{part}} 的自动摆放',
      restoreLayout: '还原确认的摆放',
      restorePending: '取回导入失败的摆放'
    },
    chooser: {
      title: '请打开组装体',
      body: '当前打开的不是组装体。请从下方选择；如尚无组装体，请先在「拆件建模」中组装部件。',
      list: '库中的组装体',
      open: '打开',
      none: '资产库中尚无组装体。',
      toParts: '前往拆件建模'
    },
    pointer: {
      title: '此资产为组装体',
      body: '请在左侧的「组装台」中摆放各部件。',
      open: '前往组装台',
      adjust: '前往组装台'
    }
  },
  parts: {
    intro: '逐个部件绘制、生成，再组装为完整角色，被遮挡的部位也会生成。',
    charactersOnly: '拆件仅适用于角色。请先在右侧「属性」中将分类改为「角色」。',
    source: {
      label: '参考图',
      sheet: '整身设定图，所有部件图均以此为参考绘制。',
      views: '生成时使用的多视图，部件图以此为参考绘制。',
      subject: '将作为整体参考。侧面或遮挡较多的图，请先在「生成 → 概念图」中制作设定图。',
      none: '未找到生成此模型所用的图片。请用图片或设定图生成一个版本，再返回此处。',
      loading: '正在读取参考图…',
      error: '读取参考图失败。',
      retry: '重新读取',
      missing: '方案中的参考图已不在图片库中。请放弃此方案，并从当前版本重新保存。',
      ambiguous: '此版本的输入图来自多张设定图，请选择一张作为参考：',
      choose: '选用',
      filled: '已为此方案补充参考图'
    },
    verdict: {
      label: '遮挡判定',
      hint: '请选择参考图中存在的情况。',
      hairOverFace: '刘海或头发遮挡部分脸部',
      looseGarment: '裙子、披风或宽松外套',
      accessories: '需要单独活动或更换的部件',
      route: { whole: '建议：整体生成', parts: '建议：拆件生成' },
      cost: {
        whole: '整体生成约 {{credits}} 积分',
        parts: '拆件约 {{credits}} 积分（{{sheets}} 张部件图 + {{models}} 件生成和贴图，按 Tripo 标价）'
      }
    },
    list: {
      label: '部件清单',
      hint: '关闭无需单独生成的部件。配件按上方的选择加入。',
      count: '{{enabled}} / {{total}} 件参与',
      origin: { template: '模板', user: '自选', analysis: '分析' },
      faceShare: '面数份额 {{percent}}%',
      shells_one: '最多 {{count}} 个壳',
      shells_other: '最多 {{count}} 个壳'
    },
    plan: {
      saved: '拆件方案已保存。',
      save: '保存拆件方案',
      discard: '放弃拆件方案',
      discardTitle: '放弃拆件方案？',
      discardBody: '已绘制的部件图、各部件的模型记录和确认的摆放将一并移除，无法恢复。已生成的部件模型仍在资产库中。',
      discarded: '已放弃拆件方案',
      savedToast: '拆件方案已保存',
      saveFailed: '保存方案失败',
      demo: '演示服务不支持拆件，请先在设置中配置生成服务。',
      nextStep: '部件图通过后，在上方逐个生成部件并组装，再前往组装台确认摆放。'
    },
    sheets: {
      label: '部件图',
      hint: '每个部件绘制几何用图和贴图用图各一张，出现警告或失败时请审核。',
      noModel: '尚无可绘制部件图的概念图服务。请在「设置 → 概念图与提示词 → 概念图服务」中选择支持 4:1 和参考图的模型，例如 Tripo 图像的 Banana 2。',
      drawAll: '绘制其余 {{count}} 张（{{cost}}）',
      costUnknown: '费用未知',
      confirm: {
        body_one: '将绘制 {{count}} 张部件图（{{cost}}）。',
        body_other: '将绘制 {{count}} 张部件图（{{cost}}）。',
        limit: '已超过免确认额度（{{limit}} 积分）。',
        go: '确认绘制',
        cancel: '取消'
      },
      stop: '完成本张后停止',
      stopping: '本张完成后将停止',
      stopHint: '已提交的任务可能继续执行并计费。扣费情况请以服务商控制台为准。',
      trial: { running: '出图中', checking: '检查中' },
      advice: '下次重画将附带：{{advice}}',
      restore: '恢复上一张',
      resume: {
        title_one: '{{count}} 张部件图上次未完成。',
        title_other: '{{count}} 张部件图上次未完成。',
        go: '继续处理',
        hint: '取回上次的结果，不消耗积分。',
        active: '{{count}} 张仍在出图，完成后将自动取回。',
        done: '已取回 {{count}} 张',
        failed: '{{count}} 张上次出图失败',
        unknown: '{{count}} 张结果未知，可能已计费。请先在服务商控制台核对，再决定是否重画',
        notSent: '{{count}} 张上次未发送',
        retry: '{{count}} 张暂时无法查询，请稍后重试',
        abandon: '停止等待',
        abandonHint: '放弃本次出图，之后可重画。任务可能仍会完成并计费，可在概念图的任务列表中查看。'
      },
      drawing: '正在绘制「{{part}}」的{{kind}}…',
      runFailed: '部件图绘制失败',
      kind: { geometry: '几何用图', texture: '贴图用图' },
      status: { pending: '未画', drawing: '出图中', checking: '检查中', review: '待审核', approved: '通过', redo: '待重画', failed: '失败' },
      attempt: '第 {{n}} 次',
      level: { pass: '通过', warn: '警告', fail: '失败' },
      approve: '通过',
      redo: '重画',
      draw: '绘制',
      recheck: '重新拆分检查',
      note: '下次绘制的备注（可选）',
      allApproved: '部件图已全部通过，请在下方逐个生成部件。'
    },
    models: {
      label: '部件生成',
      hint: '几何用图通过后即可生成部件，每个部件为一个新资产。',
      noCeiling: '正在读取预设的面数上限，请稍候。',
      needsSheet: '请先通过此部件的几何用图。',
      kept: '重新生成未完成，继续使用原来的模型。',
      gone: '此部件的模型已删除，请重新生成或选用其他模型。',
      recheck: '重新检查',
      rechecked: '已重新检查',
      generate: '生成部件',
      regenerate: '重新生成',
      library: {
        open: '选用资产库模型',
        hint: '使用资产库中的静态 GLB 作为此部件。',
        search: '搜索资产名',
        use: '选用',
        cancel: '收起',
        none: '没有可选的资产',
        done: '「{{part}}」已改用「{{name}}」'
      },
      running: '{{percent}}%',
      submitted: '「{{part}}」已加入任务列表',
      blocked_one: '预检有 {{count}} 项未通过，无法提交',
      blocked_other: '预检有 {{count}} 项未通过，无法提交',
      report: '{{triangles}} 面 · {{open}} 条开放边 · {{shells}} 个壳',
      status: { pending: '未生成', generating: '生成中', checking: '检查中', ready: '已生成', failed: '失败' },
      confirm: {
        cost: '此部件预计消耗 {{cost}}，请确认后生成。',
        plain: '生成前请确认。',
        rights: '我确认拥有相关内容的使用权',
        go: '确认并生成',
        cancel: '取消'
      },
      mould: {
        hint: '将此部件存入模具库，并为资产添加 mould 标签。',
        tier: { derived: '派生', original: '原创' },
        tierHint: {
          derived: '适用于由第三方设定图生成的部件，公开时须沿用原许可（非商用 + 署名 + 相同方式共享）。',
          original: '适用于自制或由内置人台生成的部件，可自行指定许可证。'
        },
        license: '许可证',
        save: '存为模具',
        saved: '已存为模具（{{tier}} · {{license}}）',
        savedToast: '已存为模具',
        blocked: '部分检查项未通过，请补全或重新生成后再存为模具。'
      }
    },
    assembly: {
      label: '组装',
      hint: '以整身模型为底座自动摆放各部件，合并为一个模型后导入为新资产。',
      none: '尚无已生成的部件。',
      button_one: '组装 {{count}} 件',
      button_other: '组装 {{count}} 件',
      submitted: '已组装，正在导入为新资产',
      buttonLayout_one: '按确认的摆放组装 {{count}} 件',
      buttonLayout_other: '按确认的摆放组装 {{count}} 件',
      replay: {
        exact: '部件和整身底座与 {{at}} 确认时相同。',
        open: '打开已确认的组装',
        regenerate: '按确认的摆放重新生成',
        missingProduct: '已确认的组装已不在资产库中，可按确认的摆放重新生成。',
        changed: '与 {{at}} 确认时相比：{{changes}}。组装后请在组装台检查有变化的部件，并重新确认。',
        added: '新增「{{parts}}」',
        removed: '移除「{{parts}}」',
        replaced: '已更换「{{parts}}」',
        dependent: '「{{parts}}」依附的部件已更换',
        baseChanged: '整身底座已不存在',
        submitted: '正在按确认的摆放重新生成并导入'
      },
      latestUnconfirmed: '最近一次组装的摆放尚未确认。',
      layoutLine: '{{part}}：{{status}}',
      layoutStatus: {
        kept: '按确认的摆放',
        replaced: '已更换模型，放入原位置，请检查角度和大小',
        removed: '已停用或删除，不再参与组装',
        dependent: '所依附的部件已更换模型，请检查摆放',
        new: '尚无确认的摆放，已自动摆放，请检查'
      },
      importing: '导入中 {{percent}}%',
      imported: '组装结果已导入为新资产。请点击下方「前往组装台」调整摆放，再进行后处理和绑骨。',
      importedConfirmed: '最近一次组装已按确认的摆放生成，可以进行后处理和绑骨。'
    },
    manual: {
      noViewer: '视口加载模型后将列出各部件。',
      noPlan: '未找到此组装体对应的拆件方案，仅可预览，无法重新组装。',
      noBase: '原角色没有可用作底座的 GLB 版本。',
      forward: '前后 cm',
      up: '上下 cm',
      across: '左右 cm',
      scale: '缩放',
      yaw: '转向 °',
      pitch: '俯仰 °',
      roll: '侧倾 °',
      reset: '恢复自动摆放',
      apply: '按当前摆放重新组装',
      applied: '已按手动摆放组装，正在导入为新资产',
      note: '前 = 角色面朝的方向（+x），上 = +y，左右 = ±z。'
    }
  }
}

export const en: typeof zh = {
  assemble: {
    intro: 'Click a part and drag its handles to adjust it. Q / E turn 90°, − / + scale, Ctrl+Z undoes.',
    tool: {
      label: 'Tools',
      none: 'Select',
      translate: 'Move',
      rotate: 'Rotate',
      scale: 'Scale',
      focus: 'Frame the selected part',
      snapping: 'Magnet: a moved part snaps to the edges and centers of other parts. Hold Alt to pause it',
      select: 'Marquee: Shift + drag; add / remove: Ctrl or Shift + click a part; all: Ctrl+A',
      snap: 'Hold Ctrl while dragging a handle to snap to the grid: 1 cm · 15° · 0.05×',
      nudge: 'Arrow keys nudge the selected part by 1 cm (5 cm with Shift): ↑↓ forward / back, ←→ sideways, PageUp / PageDown up / down'
    },
    quick: {
      title: 'Quick commands',
      turnLeft: 'Turn left 90°',
      turnRight: 'Turn right 90°',
      shrink: 'Smaller',
      grow: 'Larger',
      snapMenu: 'Snap to neighbor',
      snap: {
        up: 'Up, against the part above',
        down: 'Down, onto the part below',
        forward: 'Forward, against the next part',
        back: 'Back, against the next part',
        left: 'Left, against the next part',
        right: 'Right, against the next part'
      },
      nothingThere: 'No part to snap to in that direction'
    },
    align: {
      title: 'Align to {{part}}',
      modeLabel: 'What lines up',
      mode: {
        center: 'Centers',
        min: 'Lower sides',
        max: 'Upper sides'
      },
      axis: { forward: 'Front–back', up: 'Up–down', across: 'Left–right' }
    },
    selection: {
      count: '{{count}} parts selected, with {{part}} as the reference. Actions apply to all of them'
    },
    hierarchy: 'Parts (click to select, double-click to frame)',
    inspector: 'Inspector',
    inspectorOf: 'Inspector: {{part}}',
    none: 'No part selected. Click one in the viewport or in the list above.',
    row: {
      hide: 'Hide this part for now',
      show: 'Show this part',
      resetPart: 'Reset to the automatic placement'
    },
    newer: {
      body: 'The new assembly is in the library. The one open here is the old one.',
      open: 'Open the new assembly'
    },
    assembledName: '{{name}} (assembled)',
    cover: {
      title: 'Hair against the head',
      hint: 'Checks whether the hair covers the face and whether the scalp shows.',
      region: { bottom: 'Face bottom %', top: 'Face top %', halfWidth: 'Face half width %' },
      regionError: { order: 'Not saved: the face bottom must be below the face top.', width: 'Not saved: the face half width must be above 0 and at most 50.' },
      regionDefault: 'The face region is in percent of the head’s height and width. Adjust it to match the colored views.',
      regionSaved: 'The face region is saved in the parts plan.',
      regionOtherHead: 'The head was replaced. Check the face region against the colored views again.',
      run: 'Check the fit',
      verdict: { pass: 'Pass', warn: 'Look closer', fail: 'Fail', unknown: 'Cannot tell' },
      unknown: 'Too little of the face or scalp is visible to judge. Check the face region and which way the head faces.',
      numbers: 'Face visible {{face}}%, scalp visible {{scalp}}%',
      overall: 'With all parts in place: {{numbers}}.',
      transparent: 'The head or hair has transparent material. Check in the viewport how much is covered.',
      stale: 'The placement has changed. Check again.',
      legend: 'Red = scalp showing, orange = face covered by hair, green = face visible, light gray = rest of the head (ears, neck), dark = hair.',
      view: { front: 'Front', left: 'Side', back: 'Back', top: 'Top' }
    },
    views: {
      title: 'Look at the character',
      hint: 'Relative to the character’s front.',
      face: 'Face',
      back: 'Back of the head',
      left: 'Its left',
      right: 'Its right',
      top: 'Top'
    },
    orientation: {
      chip: 'Unchecked',
      rowHint: 'This part has a new model and its facing has not been checked.',
      body: 'Check which way this part faces. Adjust with Q / E or “Turn 180°”, then click “Facing checked”.',
      turn: 'Turn 180°',
      confirm: 'Facing checked',
      beforeConfirm: 'Facing not checked: {{parts}}. Check these parts before confirming the placement.'
    },
    base: {
      gone: 'The whole-body base of this model is no longer in the library. Choose another base before reassembling.',
      use: 'Use v{{index}} as the base',
      picked: 'Reassembly will use v{{index}} as the whole-body base.'
    },
    identity: {
      chip: 'Old part',
      rowHint: 'The plan has a new model for this part. The viewport still shows the old one.',
      mismatched: 'The plan has a new model for “{{parts}}”, but the viewport still shows the old one. Click “Load the actual parts”, then adjust and confirm in the new assembly.',
      missing: 'This assembly lacks “{{parts}}” from the plan. Click “Load the actual parts”, then check and confirm in the new assembly.',
      extra: 'The plan no longer includes “{{parts}}”. Click “Load the actual parts”, then check and confirm in the new assembly.',
      unknown: 'This assembly has no version information for its parts and can’t be confirmed here. Click “Assemble as placed”, then confirm the placement in the new assembly.',
      loadNew: 'Load the actual parts',
      rebuild: 'Assemble as placed',
      rebuilt: 'Assembled as placed and importing. Confirm the placement afterwards'
    },
    pending: {
      importing: 'Importing the new assembly. It takes effect once the import succeeds.',
      replaying: 'Regenerating from the confirmed placement. The new model is used once the import succeeds.',
      failed: 'The last placement could not be imported ({{error}}). Click “Restore this placement” and try again.',
      readback: 'The new assembly doesn’t match the submitted placement. Click “Restore this placement” and try again.',
      lost: 'This import task can’t be found. Click “Restore this placement” and try again.',
      cancelled: 'The import of the last placement was canceled. Click “Restore this placement” and try again.',
      noVersion: 'The import didn’t create a new version. Click “Restore this placement” and try again.',
      busy: 'A confirmed placement is importing. Assemble again when it has finished.',
      restore: 'Restore this placement'
    },
    layout: {
      restore: 'Restore the confirmed placement',
      startingPoint: 'This is the automatic placement, not yet confirmed. Reassembling confirms it.',
      same: 'Matches the placement confirmed at {{at}}.',
      set: 'The parts have changed since the placement was confirmed at {{at}} ({{changes}}). Confirm it again.',
      unrecorded: '“{{parts}}” added',
      absent: '“{{parts}}” missing',
      replaced: '“{{parts}}” got a new model after the placement was confirmed at {{at}}. Check where it sits, then confirm.',
      skipped: '“{{parts}}” was not restored. Check its placement.',
      changed: 'The placement differs from the one confirmed at {{at}}. To confirm the current one, click “Assemble as placed”.'
    },
    processed: {
      title: 'This version can’t be reassembled',
      body: 'Adjust the placement in the source assembly.',
      back: 'Back to the source assembly'
    },
    next: {
      title: 'Next',
      hint: 'When the parts are placed, reduce the triangle count with “Post-process”. For rigging, open “Rig” on the left.',
      unassembled: 'This placement isn’t assembled yet. Assemble it again first.',
      postprocess: 'Post-process',
      send: 'Send to Unity',
      playground: 'Playground',
      parts: 'Back to the parts plan'
    },
    step: {
      move: 'Move {{part}}',
      rotate: 'Turn {{part}}',
      scale: 'Scale {{part}}',
      nudge: 'Nudge {{part}}',
      align: 'Align {{part}}',
      snap: 'Snap {{part}}',
      many: '{{part}} and others ({{count}} parts)',
      reset: 'Reset to the automatic placement',
      resetPart: 'Reset {{part}} to the automatic placement',
      restoreLayout: 'Restore the confirmed placement',
      restorePending: 'Restore the placement that failed to import'
    },
    chooser: {
      title: 'Open an assembled model',
      body: 'The open model isn’t an assembled one. Choose one below, or assemble parts in “Part-wise modeling” first.',
      list: 'Assembled models in the library',
      open: 'Open',
      none: 'The library has no assembled models yet.',
      toParts: 'Go to Part-wise modeling'
    },
    pointer: {
      title: 'This is an assembled model',
      body: 'Place its parts in “Assembly bench” on the left.',
      open: 'Open the assembly bench',
      adjust: 'Open the assembly bench'
    }
  },
  parts: {
    intro: 'Each part is drawn, generated and assembled into the full character, including areas hidden under hair or clothes.',
    charactersOnly: 'Only characters can be split into parts. Set the category to “Characters” in “Properties” on the right first.',
    source: {
      label: 'Reference',
      sheet: 'The whole-body turnaround sheet. Every part sheet is drawn from it.',
      views: 'The multiview pictures the model was generated from. Part sheets are drawn from them.',
      subject: 'Used as a whole-body reference. For a side view or a partly hidden figure, make a turnaround sheet under Generate → Concept images first.',
      none: 'The picture this model was generated from can’t be found. Generate a version from a picture or a turnaround sheet, then come back.',
      loading: 'Loading the reference…',
      error: 'Could not load the reference.',
      retry: 'Load again',
      missing: 'The plan’s reference is no longer in the image library. Discard the plan and save a new one from the current version.',
      ambiguous: 'This version’s input pictures come from several turnaround sheets. Choose one as the reference:',
      choose: 'Use this one',
      filled: 'Reference added to the plan'
    },
    verdict: {
      label: 'Occlusion verdict',
      hint: 'Select what the reference shows.',
      hairOverFace: 'Bangs or hair cover part of the face',
      looseGarment: 'A skirt, cape or loose coat',
      accessories: 'Pieces that need to move or be swapped separately',
      route: { whole: 'Suggested: one piece', parts: 'Suggested: parts' },
      cost: {
        whole: 'One piece ≈ {{credits}} credits',
        parts: 'Parts ≈ {{credits}} credits ({{sheets}} part sheets + generation and texturing of {{models}} parts, at Tripo list prices)'
      }
    },
    list: {
      label: 'Parts',
      hint: 'Switch off the parts that don’t need to be generated separately. Accessories follow the choices above.',
      count: '{{enabled}} / {{total}} included',
      origin: { template: 'template', user: 'chosen', analysis: 'analysis' },
      faceShare: '{{percent}}% of the faces',
      shells_one: 'up to {{count}} shell',
      shells_other: 'up to {{count}} shells'
    },
    plan: {
      saved: 'The parts plan is saved.',
      save: 'Save the parts plan',
      discard: 'Discard the parts plan',
      discardTitle: 'Discard the parts plan?',
      discardBody: 'The drawn sheets, the model recorded for each part and the confirmed placement are removed and can’t be restored. Generated part models stay in the library.',
      discarded: 'Parts plan discarded',
      savedToast: 'Parts plan saved',
      saveFailed: 'Could not save the plan',
      demo: 'The demo service can’t split characters into parts. Set up a generation service in Settings first.',
      nextStep: 'When a part’s sheets are approved, generate the part above and assemble. Then confirm the placement on the assembly bench.'
    },
    sheets: {
      label: 'Part sheets',
      hint: 'Each part gets a geometry sheet and a texture sheet. Review them when there are warnings or failures.',
      noModel: 'No concept image service can draw part sheets yet. In Settings → Images & prompts → Concept images, choose a model that supports 4:1 and reference images, such as Banana 2 from Tripo.',
      drawAll: 'Draw the remaining {{count}} ({{cost}})',
      costUnknown: 'cost unknown',
      confirm: {
        body_one: 'This draws {{count}} part sheet ({{cost}}).',
        body_other: 'This draws {{count}} part sheets ({{cost}}).',
        limit: 'This exceeds the no-confirmation limit ({{limit}} credits).',
        go: 'Draw',
        cancel: 'Cancel'
      },
      stop: 'Stop after this one',
      stopping: 'Stopping after this one',
      stopHint: 'Submitted tasks may still finish and be billed. Check the provider’s console for charges.',
      trial: { running: 'drawing', checking: 'checking' },
      advice: 'Added to the next redraw: {{advice}}',
      restore: 'Restore the previous one',
      resume: {
        title_one: '{{count}} part sheet did not finish last time.',
        title_other: '{{count}} part sheets did not finish last time.',
        go: 'Continue',
        hint: 'Picks up the last results. No credits used.',
        active: '{{count}} still being drawn, picked up when finished.',
        done: '{{count}} picked up',
        failed: '{{count}} failed last time',
        unknown: '{{count}} with an unknown result, possibly billed. Check the provider’s console before drawing again',
        notSent: '{{count}} never sent',
        retry: '{{count}} can’t be looked up right now. Try again later',
        abandon: 'Stop waiting',
        abandonHint: 'Gives up this drawing so you can redraw the sheet. The task may still finish and be billed. You can find it in the concept image task list.'
      },
      drawing: 'Drawing the {{kind}} of “{{part}}”…',
      runFailed: 'Could not draw the part sheets',
      kind: { geometry: 'geometry sheet', texture: 'texture sheet' },
      status: { pending: 'not drawn', drawing: 'drawing', checking: 'checking', review: 'to review', approved: 'approved', redo: 'to redraw', failed: 'failed' },
      attempt: 'attempt {{n}}',
      level: { pass: 'pass', warn: 'warning', fail: 'fail' },
      approve: 'Approve',
      redo: 'Redraw',
      draw: 'Draw',
      recheck: 'Split and check again',
      note: 'Drawing note (optional)',
      allApproved: 'All part sheets are approved. Generate the parts below one by one.'
    },
    models: {
      label: 'Part models',
      hint: 'You can generate a part once its geometry sheet is approved. Each part is a new asset.',
      noCeiling: 'Reading the preset’s face limit…',
      needsSheet: 'Approve this part’s geometry sheet first.',
      kept: 'Regeneration did not finish. The part keeps its previous model.',
      gone: 'The model of this part was deleted. Generate it again or use another one.',
      recheck: 'Check again',
      rechecked: 'Checked again',
      generate: 'Generate part',
      regenerate: 'Generate again',
      library: {
        open: 'Use a library model',
        hint: 'Use a static GLB from the library as this part.',
        search: 'Search asset names',
        use: 'Use',
        cancel: 'Close',
        none: 'No assets to choose from',
        done: '“{{part}}” now uses “{{name}}”'
      },
      running: '{{percent}}%',
      submitted: '“{{part}}” added to the task list',
      blocked_one: 'The pre-check found {{count}} blocking issue, so it can’t be submitted',
      blocked_other: 'The pre-check found {{count}} blocking issues, so it can’t be submitted',
      report: '{{triangles}} faces · open edges: {{open}} · shells: {{shells}}',
      status: { pending: 'not generated', generating: 'generating', checking: 'checking', ready: 'generated', failed: 'failed' },
      confirm: {
        cost: 'This part is estimated at {{cost}}. Confirm to generate it.',
        plain: 'Confirm before generating.',
        rights: 'I confirm I have the rights to this content',
        go: 'Confirm and generate',
        cancel: 'Cancel'
      },
      mould: {
        hint: 'Saves this part to the mold library and adds the tag “mould” to the asset.',
        tier: { derived: 'derived', original: 'original' },
        tierHint: {
          derived: 'For parts generated from a third-party sheet. If published, they must keep the original license (non-commercial, attribution, share-alike).',
          original: 'For parts you made yourself or generated from the built-in mannequin. You choose the license.'
        },
        license: 'License',
        save: 'Save as a mold',
        saved: 'Saved as a mold ({{tier}} · {{license}})',
        savedToast: 'Saved as a mold',
        blocked: 'Some checks failed. Complete or regenerate the part before saving it as a mold.'
      }
    },
    assembly: {
      label: 'Assembly',
      hint: 'Places each part on the whole-body model automatically, then imports the result as one new asset.',
      none: 'No parts generated yet.',
      button_one: 'Assemble {{count}} part',
      button_other: 'Assemble {{count}} parts',
      submitted: 'Assembled. Importing as a new asset',
      buttonLayout_one: 'Assemble {{count}} part from the confirmed placement',
      buttonLayout_other: 'Assemble {{count}} parts from the confirmed placement',
      replay: {
        exact: 'The parts and the whole-body base are the same as when the placement was confirmed at {{at}}.',
        open: 'Open the confirmed assembly',
        regenerate: 'Regenerate from the confirmed placement',
        missingProduct: 'The confirmed assembly is no longer in the library. You can regenerate it from the confirmed placement.',
        changed: 'Changes since the placement was confirmed at {{at}}: {{changes}}. After assembling, check the changed parts on the assembly bench and confirm again.',
        added: '“{{parts}}” added',
        removed: '“{{parts}}” removed',
        replaced: '“{{parts}}” replaced',
        dependent: 'the part “{{parts}}” is attached to was replaced',
        baseChanged: 'the whole-body base no longer exists',
        submitted: 'Regenerating from the confirmed placement and importing'
      },
      latestUnconfirmed: 'The placement of the latest assembly isn’t confirmed yet.',
      layoutLine: '{{part}}: {{status}}',
      layoutStatus: {
        kept: 'as confirmed',
        replaced: 'new model in the old position; check its angle and size',
        removed: 'switched off or deleted, no longer assembled',
        dependent: 'attached to a part with a new model; check its placement',
        new: 'no confirmed placement yet, placed automatically; check it'
      },
      importing: 'Importing {{percent}}%',
      imported: 'The assembly was imported as a new asset. Click “Open the assembly bench” below to adjust the placement, then post-process and rig it.',
      importedConfirmed: 'The latest assembly uses the confirmed placement and is ready for post-processing and rigging.'
    },
    manual: {
      noViewer: 'The parts are listed once the viewport has loaded the model.',
      noPlan: 'No parts plan was found for this model. You can preview it but not reassemble it.',
      noBase: 'The original character has no GLB version to use as the base.',
      forward: 'Forward cm',
      up: 'Up cm',
      across: 'Across cm',
      scale: 'Scale',
      yaw: 'Yaw °',
      pitch: 'Pitch °',
      roll: 'Roll °',
      reset: 'Reset to the automatic placement',
      apply: 'Assemble as placed',
      applied: 'Assembled as placed. Importing as a new asset',
      note: 'Forward = the way the character faces (+x), up = +y, across = ±z.'
    }
  }
}

export const ja: typeof zh = {
  assemble: {
    intro: 'パーツをクリックし、ハンドルをドラッグして調整します。Q / E で 90° 回転、− / + でスケール変更、Ctrl+Z で元に戻せます。',
    tool: {
      label: 'ツール',
      none: '選択',
      translate: '移動',
      rotate: '回転',
      scale: 'スケール',
      focus: '選択中のパーツにフォーカス',
      snapping: 'マグネット：移動中のパーツが他のパーツの端や中心に吸着します。Alt を押している間はオフになります',
      select: '範囲選択：Shift + ドラッグ。追加 / 解除：Ctrl または Shift + パーツをクリック。すべて選択：Ctrl+A',
      snap: 'Ctrl を押しながらハンドルをドラッグするとグリッドに吸着します：1 cm · 15° · 0.05 倍',
      nudge: '矢印キーで選択中のパーツを 1 cm 動かします（Shift で 5 cm）：↑↓ 前後、←→ 左右、PageUp / PageDown 上下'
    },
    quick: {
      title: 'クイック操作',
      turnLeft: '左に 90° 回転',
      turnRight: '右に 90° 回転',
      shrink: '小さくする',
      grow: '大きくする',
      snapMenu: '隣のパーツに密着',
      snap: {
        up: '上へ、上のパーツに密着',
        down: '下へ、下のパーツに載せる',
        forward: '前へ、隣のパーツに密着',
        back: '後ろへ、隣のパーツに密着',
        left: '左へ、隣のパーツに密着',
        right: '右へ、隣のパーツに密着'
      },
      nothingThere: 'この方向には密着できるパーツがありません'
    },
    align: {
      title: '{{part}} に揃える',
      modeLabel: '揃える位置',
      mode: {
        center: '中心',
        min: '下側の端',
        max: '上側の端'
      },
      axis: { forward: '前後', up: '上下', across: '左右' }
    },
    selection: {
      count: '{{count}} 個のパーツを選択中（基準：{{part}}）。操作はすべてに適用されます'
    },
    hierarchy: 'パーツ（クリックで選択、ダブルクリックでフォーカス）',
    inspector: 'インスペクター',
    inspectorOf: 'インスペクター：{{part}}',
    none: 'パーツが選択されていません。ビューポートまたは上の一覧でクリックしてください。',
    row: {
      hide: 'このパーツを一時的に隠す',
      show: 'このパーツを表示',
      resetPart: 'このパーツを自動配置に戻す'
    },
    newer: {
      body: '新しい組み立てをライブラリに追加しました。現在開いているのは以前の組み立てです。',
      open: '新しい組み立てを開く'
    },
    assembledName: '{{name}}（組み立て）',
    cover: {
      title: '髪と頭の合わせ具合',
      hint: '髪が顔を隠していないか、頭皮が見えていないかをチェックします。',
      region: {
        bottom: '顔の下端 %',
        top: '顔の上端 %',
        halfWidth: '顔の半幅 %'
      },
      regionError: {
        order: '保存していません。顔の下端は上端より下にしてください。',
        width: '保存していません。顔の半幅は 0 より大きく 50 以下にしてください。'
      },
      regionDefault: '顔の領域は、頭の高さと幅に対する割合（%）です。色分け画像を見ながら調整してください。',
      regionSaved: '顔の領域をパーツ分けプランに保存しました。',
      regionOtherHead: '頭が差し替えられました。色分け画像で顔の領域をもう一度確認してください。',
      run: '合わせ具合をチェック',
      verdict: {
        pass: '合格',
        warn: '要注意',
        fail: '不合格',
        unknown: '判定できません'
      },
      unknown: '顔または頭皮の見えている範囲が少なく、判定できません。顔の領域と頭の向きを確認してください。',
      numbers: '顔の見えている割合 {{face}}%、頭皮の見えている割合 {{scalp}}%',
      overall: 'すべてのパーツを含めた場合：{{numbers}}。',
      transparent: '頭または髪に透明なマテリアルがあります。隠れ具合をビューポートで確認してください。',
      stale: '配置が変更されました。もう一度チェックしてください。',
      legend: '赤 = 頭皮が見えている、オレンジ = 顔が髪に隠れている、緑 = 顔が見えている、薄いグレー = 頭のその他の部分（耳、首）、濃い色 = 髪。',
      view: {
        front: '正面',
        left: '側面',
        back: '背面',
        top: '上面'
      }
    },
    views: {
      title: 'キャラクターを見る',
      hint: 'キャラクターの正面が基準です。',
      face: '顔',
      back: '後頭部',
      left: 'キャラクターの左側',
      right: 'キャラクターの右側',
      top: '上面'
    },
    orientation: {
      chip: '向き未確認',
      rowHint: 'このパーツは新しいモデルで、向きがまだ確認されていません。',
      body: 'このパーツの向きを確認してください。Q / E または「180° 回転」で調整してから「向きを確認済み」を押します。',
      turn: '180° 回転',
      confirm: '向きを確認済み',
      beforeConfirm: '向きが未確認のパーツ：{{parts}}。配置を確定する前に確認してください。'
    },
    base: {
      gone: 'このモデルに使った全身ベースはライブラリにありません。再組み立ての前に別のベースを選択してください。',
      use: 'v{{index}} をベースにする',
      picked: '再組み立てでは v{{index}} を全身ベースとして使用します。'
    },
    identity: {
      chip: '旧パーツ',
      rowHint: 'このパーツはプランで差し替え済みですが、ビューポートに表示されているのは古いモデルです。',
      mismatched: '「{{parts}}」はプランで差し替え済みですが、ビューポートに表示されているのは古いモデルです。「実際のパーツを読み込む」を押し、新しい組み立てで調整して確定してください。',
      missing: 'この組み立てには、プランにある「{{parts}}」が含まれていません。「実際のパーツを読み込む」を押し、新しい組み立てでチェックして確定してください。',
      extra: '「{{parts}}」はプランの組み立て対象から外れています。「実際のパーツを読み込む」を押し、新しい組み立てでチェックして確定してください。',
      unknown: 'この組み立てにはパーツのバージョン情報がないため、ここでは確定できません。「この配置で再組み立て」を押し、新しい組み立てで配置を確定してください。',
      loadNew: '実際のパーツを読み込む',
      rebuild: 'この配置で再組み立て',
      rebuilt: 'この配置で組み立て、インポートしています。完了後に配置を確定してください'
    },
    pending: {
      importing: '新しい組み立てをインポートしています。成功すると反映されます。',
      replaying: '確定済みの配置から再生成しています。インポートが成功すると新しいモデルに切り替わります。',
      failed: '前回送信した配置をインポートできませんでした（{{error}}）。「この配置を復元」を押してから、もう一度お試しください。',
      readback: '新しい組み立てが、送信した配置と一致しません。「この配置を復元」を押してから、もう一度お試しください。',
      lost: 'このインポートタスクが見つかりません。「この配置を復元」を押してから、もう一度お試しください。',
      cancelled: '前回送信した配置のインポートはキャンセルされました。「この配置を復元」を押してから、もう一度お試しください。',
      noVersion: 'インポートで新しいバージョンが作成されませんでした。「この配置を復元」を押してから、もう一度お試しください。',
      busy: '確定済みの配置をインポート中です。終わってから組み立ててください。',
      restore: 'この配置を復元'
    },
    layout: {
      restore: '確定済みの配置に戻す',
      startingPoint: '現在は自動配置で、まだ確定していません。再組み立てすると確定します。',
      same: '現在の配置は {{at}} に確定したものと一致しています。',
      set: 'パーツの構成が {{at}} の確定時と異なります（{{changes}}）。配置をもう一度確定してください。',
      unrecorded: '「{{parts}}」が追加されています',
      absent: '「{{parts}}」がありません',
      replaced: '「{{parts}}」は {{at}} の確定後にモデルが差し替えられました。配置を確認してから、もう一度確定してください。',
      skipped: '「{{parts}}」は復元していません。配置を確認してください。',
      changed: '現在の配置は {{at}} に確定したものと異なります。現在の配置を確定するには「この配置で再組み立て」を押してください。'
    },
    processed: {
      title: 'このバージョンは組み立て直せません',
      body: '配置は元の組み立てバージョンで調整してください。',
      back: '元の組み立てバージョンへ戻る'
    },
    next: {
      title: '次のステップ',
      hint: '配置が決まったら「後処理」でポリゴン数を減らしてください。リギングは左側の「リグとアニメーション」で行います。',
      unassembled: '現在の配置はまだ組み立てられていません。先に組み立て直してください。',
      postprocess: '後処理',
      send: 'Unity に送信',
      playground: 'プレイグラウンド',
      parts: 'パーツ分けプランに戻る'
    },
    step: {
      move: '{{part}} を移動',
      rotate: '{{part}} を回転',
      scale: '{{part}} のスケール変更',
      nudge: '{{part}} を微調整',
      align: '{{part}} を整列',
      snap: '{{part}} を密着',
      many: '{{part}} など {{count}} 個のパーツ',
      reset: '自動配置に戻す',
      resetPart: '{{part}} を自動配置に戻す',
      restoreLayout: '確定済みの配置に戻す',
      restorePending: 'インポートに失敗した配置を復元'
    },
    chooser: {
      title: '組み立て済みモデルを開いてください',
      body: '現在開いているのは組み立て済みモデルではありません。下から選択してください。まだない場合は、先に「パーツ別モデリング」でパーツを組み立ててください。',
      list: 'ライブラリ内の組み立て済みモデル',
      open: '開く',
      none: 'ライブラリに組み立て済みモデルはまだありません。',
      toParts: 'パーツ別モデリングへ'
    },
    pointer: {
      title: 'これは組み立て済みモデルです',
      body: '各パーツの配置は左側の「組み立て台」で行います。',
      open: '組み立て台へ',
      adjust: '組み立て台へ'
    }
  },
  parts: {
    intro: 'パーツを 1 つずつ描いて生成し、キャラクターに組み立てます。髪や服に隠れた部分も生成されます。',
    charactersOnly: 'パーツ分けはキャラクター専用です。先に右側の「プロパティ」でカテゴリを「キャラクター」に変更してください。',
    source: {
      label: '参考画像',
      sheet: '全身の設定画です。すべてのパーツ画像の参考になります。',
      views: '生成に使ったマルチビュー画像です。パーツ画像の参考になります。',
      subject: '全体の参考として使います。横向きや隠れた部分の多い画像は、先に「生成 → コンセプト画像」で設定画を作ってください。',
      none: 'このモデルの生成に使った画像が見つかりません。画像または設定画から 1 つ生成し、ここに戻ってください。',
      loading: '参考画像を読み込み中…',
      error: '参考画像を読み込めませんでした。',
      retry: 'もう一度読み込む',
      missing: 'このプランの参考画像は画像ライブラリにありません。プランを破棄し、現在のバージョンから保存し直してください。',
      ambiguous: 'このバージョンの入力画像は複数の設定画から作られています。参考にする 1 枚を選んでください：',
      choose: 'これを使う',
      filled: 'プランに参考画像を追加しました'
    },
    verdict: {
      label: '隠れ判定',
      hint: '参考画像に当てはまるものを選んでください。',
      hairOverFace: '前髪や髪で顔の一部が隠れている',
      looseGarment: 'スカート、マント、またはゆったりした上着',
      accessories: '単独で動かす、または交換するパーツ',
      route: {
        whole: 'おすすめ：一体生成',
        parts: 'おすすめ：パーツ分け生成'
      },
      cost: {
        whole: '一体生成は約 {{credits}} クレジット',
        parts: 'パーツ分けは約 {{credits}} クレジット（パーツ画像 {{sheets}} 枚 + {{models}} 個の生成とテクスチャ、Tripo の定価ベース）'
      }
    },
    list: {
      label: 'パーツ一覧',
      hint: '単独で生成する必要のないパーツはオフにしてください。アクセサリーは上の選択に従って追加されます。',
      count: '{{enabled}} / {{total}} 個を使用',
      origin: {
        template: 'テンプレート',
        user: '手動選択',
        analysis: '分析'
      },
      faceShare: 'ポリゴン数の割合 {{percent}}%',
      shells_one: '最大 {{count}} シェル',
      shells_other: '最大 {{count}} シェル'
    },
    plan: {
      saved: 'パーツ分けプランは保存済みです。',
      save: 'パーツ分けプランを保存',
      discard: 'パーツ分けプランを破棄',
      discardTitle: 'パーツ分けプランを破棄しますか？',
      discardBody: '描画済みのパーツ画像、各パーツのモデルの記録、確定済みの配置はすべて削除され、元に戻せません。生成済みのパーツモデルはライブラリに残ります。',
      discarded: 'パーツ分けプランを破棄しました',
      savedToast: 'パーツ分けプランを保存しました',
      saveFailed: 'プランを保存できませんでした',
      demo: 'デモサービスはパーツ分けに対応していません。先に設定で生成サービスを設定してください。',
      nextStep: 'パーツ画像を承認したら、上でパーツを 1 つずつ生成して組み立て、組み立て台で配置を確定します。'
    },
    sheets: {
      label: 'パーツ画像',
      hint: 'パーツごとに、ジオメトリ用画像とテクスチャ用画像を 1 枚ずつ描きます。警告や失敗があればレビューしてください。',
      noModel: 'パーツ画像を描けるコンセプト画像サービスがありません。「設定 → 画像とプロンプト → コンセプト画像サービス」で、4:1 と参考画像に対応したモデル（例：Tripo 画像の Banana 2）を選んでください。',
      drawAll: '残りの {{count}} 枚を描く（{{cost}}）',
      costUnknown: '費用不明',
      confirm: {
        body_one: 'パーツ画像を {{count}} 枚描画します（{{cost}}）。',
        body_other: 'パーツ画像を {{count}} 枚描画します（{{cost}}）。',
        limit: '確認なしで実行できる上限（{{limit}} クレジット）を超えています。',
        go: '描画する',
        cancel: 'キャンセル'
      },
      stop: 'この 1 枚で停止',
      stopping: 'この 1 枚が終わったら停止します',
      stopHint: '送信済みのタスクは続行され、課金される場合があります。課金の状況はプロバイダーのコンソールで確認してください。',
      trial: { running: '描画中', checking: 'チェック中' },
      advice: '次の描き直しに付けるメモ：{{advice}}',
      restore: '前の画像に戻す',
      resume: {
        title_one: '前回完了しなかったパーツ画像が {{count}} 枚あります。',
        title_other: '前回完了しなかったパーツ画像が {{count}} 枚あります。',
        go: '続きを処理',
        hint: '前回の結果を取り込みます。クレジットは消費しません。',
        active: '{{count}} 枚はまだ描画中です。終わると自動で取り込みます。',
        done: '{{count}} 枚を取り込みました',
        failed: '{{count}} 枚は前回の生成に失敗しました',
        unknown: '{{count}} 枚は結果が不明で、課金されている可能性があります。プロバイダーのコンソールで確認してから、描き直すかどうかを決めてください',
        notSent: '{{count}} 枚は前回送信されていませんでした',
        retry: '{{count}} 枚は現在確認できません。しばらくしてからもう一度お試しください',
        abandon: '待機を停止',
        abandonHint: 'この描画を破棄し、描き直せるようにします。タスクはそのまま完了し、課金される場合があります。コンセプト画像のタスク一覧で確認できます。'
      },
      drawing: '「{{part}}」の{{kind}}を描画中…',
      runFailed: 'パーツ画像を描画できませんでした',
      kind: {
        geometry: 'ジオメトリ用画像',
        texture: 'テクスチャ用画像'
      },
      status: {
        pending: '未描画',
        drawing: '描画中',
        checking: 'チェック中',
        review: 'レビュー待ち',
        approved: '承認済み',
        redo: '描き直し待ち',
        failed: '失敗'
      },
      attempt: '{{n}} 回目',
      level: {
        pass: '合格',
        warn: '警告',
        fail: '失敗'
      },
      approve: '承認',
      redo: '描き直す',
      draw: '描画',
      recheck: '分割とチェックをやり直す',
      note: '次の描画へのメモ（省略可）',
      allApproved: 'パーツ画像がすべて承認されました。下でパーツを 1 つずつ生成してください。'
    },
    models: {
      label: 'パーツ生成',
      hint: 'ジオメトリ用画像が承認されると、パーツを生成できます。パーツごとに新しいアセットになります。',
      noCeiling: 'プリセットのポリゴン数上限を読み込んでいます。しばらくお待ちください。',
      needsSheet: '先にこのパーツのジオメトリ用画像を承認してください。',
      kept: '再生成が完了しなかったため、元のモデルを引き続き使用します。',
      gone: 'このパーツのモデルは削除されています。再生成するか、別のモデルを選んでください。',
      recheck: '再チェック',
      rechecked: '再チェックしました',
      generate: 'このパーツを生成',
      regenerate: '再生成',
      library: {
        open: 'ライブラリのモデルを使う',
        hint: 'ライブラリにある静的な GLB をこのパーツとして使います。',
        search: 'アセット名を検索',
        use: 'これを使う',
        cancel: '閉じる',
        none: '選べるアセットがありません',
        done: '「{{part}}」に「{{name}}」を使用しました'
      },
      running: '{{percent}}%',
      submitted: '「{{part}}」をタスク一覧に追加しました',
      blocked_one: '事前チェックで {{count}} 件の問題が見つかり、送信できません',
      blocked_other: '事前チェックで {{count}} 件の問題が見つかり、送信できません',
      report: '{{triangles}} ポリゴン · 開いたエッジ {{open}} 本 · シェル {{shells}} 個',
      status: {
        pending: '未生成',
        generating: '生成中',
        checking: 'チェック中',
        ready: '生成済み',
        failed: '失敗'
      },
      confirm: {
        cost: 'このパーツの消費の見込みは {{cost}} です。確認してから生成してください。',
        plain: '生成する前に確認してください。',
        rights: 'このコンテンツの使用権を持っていることを確認します',
        go: '確認して生成',
        cancel: 'キャンセル'
      },
      mould: {
        hint: 'このパーツをモールドライブラリに保存し、アセットに mould タグを付けます。',
        tier: {
          derived: '派生',
          original: 'オリジナル'
        },
        tierHint: {
          derived: 'サードパーティの設定画から生成したパーツ向けです。公開する場合は元のライセンス（非営利・表示・継承）に従う必要があります。',
          original: '自作のパーツ、または内蔵のマネキンから生成したパーツ向けです。ライセンスは自由に指定できます。'
        },
        license: 'ライセンス',
        save: 'モールドとして保存',
        saved: 'モールドとして保存しました（{{tier}} · {{license}}）',
        savedToast: 'モールドとして保存しました',
        blocked: '通らなかったチェックがあります。パーツを補完するか再生成してから、モールドとして保存してください。'
      }
    },
    assembly: {
      label: '組み立て',
      hint: '全身モデルをベースに各パーツを自動で配置し、1 つのモデルにまとめて新しいアセットとしてインポートします。',
      none: '生成済みのパーツはまだありません。',
      button_one: '{{count}} 個のパーツを組み立て',
      button_other: '{{count}} 個のパーツを組み立て',
      submitted: '組み立てました。新しいアセットとしてインポート中です',
      buttonLayout_one: '確定済みの配置で {{count}} 個のパーツを組み立て',
      buttonLayout_other: '確定済みの配置で {{count}} 個のパーツを組み立て',
      replay: {
        exact: 'パーツと全身ベースは {{at}} の確定時と同じです。',
        open: '確定済みの組み立てを開く',
        regenerate: '確定済みの配置から再生成',
        missingProduct: '確定済みの組み立てはライブラリにありません。確定済みの配置から再生成できます。',
        changed: '{{at}} の確定時からの変更：{{changes}}。組み立てたあと、変更のあったパーツを組み立て台で確認し、もう一度確定してください。',
        added: '「{{parts}}」を追加',
        removed: '「{{parts}}」を除外',
        replaced: '「{{parts}}」を差し替え',
        dependent: '「{{parts}}」が付いているパーツを差し替え',
        baseChanged: '全身ベースがなくなりました',
        submitted: '確定済みの配置から再生成し、インポートしています'
      },
      latestUnconfirmed: '最新の組み立ての配置はまだ確定していません。',
      layoutLine: '{{part}}：{{status}}',
      layoutStatus: {
        kept: '確定済みの配置どおり',
        replaced: 'モデルを差し替え、元の位置に配置。角度とサイズを確認してください',
        removed: '無効化または削除されたため、組み立ての対象外です',
        dependent: '付いているパーツのモデルが差し替えられました。配置を確認してください',
        new: '確定済みの配置がないため、自動で配置しました。確認してください'
      },
      importing: 'インポート中 {{percent}}%',
      imported: '組み立て結果を新しいアセットとしてインポートしました。下の「組み立て台へ」で配置を調整してから、後処理とリギングに進んでください。',
      importedConfirmed: '最新の組み立ては確定済みの配置で作成されており、後処理とリギングに進めます。'
    },
    manual: {
      noViewer: 'ビューポートにモデルが読み込まれると、パーツが一覧表示されます。',
      noPlan: 'この組み立て済みモデルに対応するパーツ分けプランが見つかりません。プレビューのみ可能で、再組み立てはできません。',
      noBase: '元のキャラクターにベースとして使える GLB バージョンがありません。',
      forward: '前後 cm',
      up: '上下 cm',
      across: '左右 cm',
      scale: 'スケール',
      yaw: 'ヨー °',
      pitch: 'ピッチ °',
      roll: 'ロール °',
      reset: '自動配置に戻す',
      apply: 'この配置で再組み立て',
      applied: '手動配置で組み立てました。新しいアセットとしてインポート中です',
      note: '前 = キャラクターが向いている方向（+x）、上 = +y、左右 = ±z。'
    }
  }
}
