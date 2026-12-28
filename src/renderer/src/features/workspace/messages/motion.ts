export const zh = {
  motion: {
    intro: '选择模板并拖动滑块，实时预览动作。保存后可在试机场使用，烘焙后可发送到 Unity。',
    noSkeleton: {
      title: '此模型尚无骨骼',
      description: '请先在「① 绑骨」中添加骨骼，非人形模型请使用「③ 神经元绑定」。',
      go: '前往绑骨动画'
    },
    waiting: '正在读取骨骼…',
    mapping: {
      step: {
        joint: '更正关节 {{joint}}',
        flip: '翻转朝向',
        unflip: '恢复朝向'
      },
      label: '关节映射',
      hint: '已自动识别，有误时可在列表中修改。',
      summary: {
        humanoid: '人形骨架，已识别 {{mapped}} / {{total}} 根骨骼。',
        quadruped: '四足骨架，已识别 {{mapped}} / {{total}} 根骨骼。',
        legged: '带腿骨架，已识别 {{mapped}} / {{total}} 根骨骼。',
        legless: '无腿骨架，已识别 {{mapped}} / {{total}} 根骨骼。',
        none: '未识别出骨骼，请在列表中指定髋部和四肢。'
      },
      forwardAssumed: '已将 +Z 作为前方。动作前后颠倒时，请打开「前后翻转」。',
      show: '查看 / 修正 {{count}} 根骨骼',
      flip: '前后翻转',
      save: '保存修正',
      role: {
        hips: '髋 / 身体',
        spine: '脊柱',
        chest: '胸',
        neck: '颈',
        head: '头',
        shoulder: '肩',
        upperArm: '上臂',
        lowerArm: '前臂',
        hand: '手',
        upperLeg: '大腿',
        lowerLeg: '小腿',
        foot: '脚',
        toes: '脚趾',
        tail: '尾',
        ear: '耳 / 触角',
        wing: '翅 / 鳍',
        other: '其他'
      },
      side: { L: '左', R: '右', C: '中' },
      sided: '{{side}}{{role}}',
      helpers: '另有 {{count}} 根辅助骨（扭转骨、手指、末端）不参与动作。'
    },
    template: {
      label: '动作模板',
      idle: { title: '待机', description: '呼吸起伏，轻微晃动' },
      walk: { title: '行走', description: '双腿交替，手臂反向摆动' },
      run: { title: '奔跑', description: '步幅更大、节奏更快，身体前倾并有腾空' },
      jump: { title: '跳跃', description: '下蹲、起跳、空中收腿、落地' },
      wave: { title: '挥手', description: '单手举起，左右摆动' },
      bow: { title: '鞠躬', description: '躯干前屈后直起' },
      part: { title: '部位摆动', description: '活动一个部位（手臂、腿、头或尾巴），其余部位保持待机' }
    },
    param: {
      speed: { label: '节奏', hint: '每个周期的快慢，1 为模板原速。' },
      stride: {
        label: '幅度',
        hint: '腿和躯干摆动的角度。',
        walkHint: '步幅大小，当前最大为 {{limit}}。',
        walkImpossible: '当前参数下，此骨架无法行走。请减小起伏、摆臂或前倾，或检查关节映射。',
        runImpossible: '当前参数下，此骨架无法奔跑。请减小起伏、摆臂或前倾，或检查关节映射。',
        overLimit: '步幅 {{stride}} 过大，请调整到 {{limit}} 以内后保存。',
        keptOverLimit: '步幅 {{stride}} 偏大，调整到 {{limit}} 以内更自然。'
      },
      bounce: { label: '起伏', hint: '身体上下起伏的幅度。' },
      sway: { label: '摆臂 / 摆动', hint: '手臂、髋肩扭转和尾巴的摆动幅度。' },
      lean: { label: '前倾', hint: '躯干固定前倾的角度。', unit: '°' },
      side: { label: '左右侧', L: '左', R: '右' },
      part: { label: '部位', hint: '幅度由上方「摆臂 / 摆动」控制', arm: '手臂', leg: '腿', head: '头', tail: '尾巴', missing: '此骨架没有该部位，请更换部位或修正关节映射。', absent: '此骨架没有', blocked: '此骨架没有「{{part}}」，无法保存。请更换部位或修正关节映射。' }
    },
    stance: {
      label: '站姿基底',
      hint: '自然站姿从双臂下垂开始，绑定姿势从模型文件的姿势开始。',
      rest: '绑定姿势',
      natural: '自然站姿',
      legacy: '载入后切换到「自然站姿」并保存，双臂会自然下垂。'
    },
    revision: {
      label: '动作效果',
      hint: '「新效果」脚步更稳，挥手时掌心朝前。',
      old: '原效果',
      new: '新效果',
      legacy: '载入后选择「新效果」并保存，动作更自然。',
      unknown: '此动作由较新版本的模匠保存，请更新模匠后使用。',
      invalid: '此动作已损坏，请删除后重新设计。',
      separator: '、'
    },
    palm: {
      noArm: '挥手一侧的手臂骨骼不完整（上臂→前臂→手），请在上方修正关节映射。',
      noFront: '角色朝向未知，挥手时掌心可能不朝前。请在上方修正朝向或关节映射。'
    },
    legs: {
      plantedOne: '仅识别到一侧的腿，请在上方修正关节映射。',
      unplanted: '腿部骨骼不完整（大腿→小腿→脚），双脚可能滑动。请在上方修正关节映射。',
      kneeUnverified: '膝盖弯曲方向不对时，请在上方修正朝向或关节映射。',
      kneeConflict: '脚尖与身体的朝向相反，请在上方修正朝向或关节映射。',
      feetApart: '{{side}}脚比另一只脚高 {{amount}}，动作中会略微悬空。可在建模软件中放平后重新导入。',
      feetSideL: '左',
      feetSideR: '右',
      feetApartMm: '{{mm}} 毫米',
      feetApartShare: '身高的 {{share}}%'
    },
    name: { label: '片段名', hint: '试机场和 Unity 会自动识别 idle / walk / run / jump，其他名称视为普通动作。' },
    preview: { label: '在视口中实时预览', hint: '已保存的动作请在动画条中播放。' },
    saved: {
      label: '已保存的动作',
      none: '此版本尚无已保存的动作。',
      baked: '动作已烘焙到此版本。如需调整，请打开 v{{index}}。',
      openSource: '打开 v{{index}}',
      fileOnly: '此版本尚无已保存的动作。模型文件自带 {{count}} 段动作（{{names}}），可直接播放。',
      item: '{{template}} · 节奏 {{speed}} · 幅度 {{stride}}',
      itemPart: '{{template}} · 节奏 {{speed}} · 摆动 {{sway}}',
      edit: '载入并调整',
      remove: '删除',
      missingPart: '此骨架没有「{{part}}」。请载入后更换部位并保存，或将其删除。',
      fileStandsIn: '此动作无法播放，当前播放的是模型文件自带的同名片段「{{name}}」。',
      walkRefused: '无法播放：步幅 {{stride}} 超出此骨架的行走范围（最大 {{limit}}）。请载入后调整并保存。',
      walkRefusedNone: '无法播放：当前参数下此骨架无法行走。请载入后调整参数并保存。',
      walkRisk: '改用「新效果」前，请先将步幅调整到 {{limit}} 以内。',
      walkRiskNone: '改用「新效果」前，请先调整参数。',
      runRefused: '无法播放：步幅 {{stride}} 超出此骨架的奔跑范围（最大 {{limit}}）。请载入后调整并保存。',
      runRefusedNone: '无法播放：当前参数下此骨架无法奔跑。请载入后调整参数并保存。',
    },
    attached: {
      label: '此版本附带的动作文件',
      import: '导入到当前角色',
      again: '重新导入',
      imported: '已导入：{{names}}',
      notImported: '{{format}} · {{size}} · 尚未导入',
      nothing: '文件中没有可用的动作（{{files}}）',
      gone: '该附件已不在此版本中',
      renamed: '已有同名动作，新导入的动作已重命名为 {{change}}',
      notExactSkipped: '「{{name}}」未导入：含有无法复制的内容（{{what}}）。请在源文件中移除后重新导入。'
    },
    imported: {
      label: '导入的动作',
      hint: '支持 Mixamo FBX 和带动作的 GLB，导入时自动适配当前骨架。',
      add: '导入动作文件（Mixamo FBX / GLB）…',
      quick: '可一次选择多个文件，导入后自动保存到此版本。',
      none: '尚无导入的动作。',
      item: '{{source}} · {{duration}} 秒 · {{tracks}} 个关节',
      remove: '删除',
      mixamo: '从 Mixamo 获取：登录 https://www.mixamo.com/#/ → 选择动作（行走、奔跑、侧移需勾选 In Place）→ 点击 Download，Format 选择「FBX for Unity」，Skin 选择「Without Skin」→ 在此处导入。',
      report_one: '已导入 {{count}} 段动作，匹配 {{paired}} 个关节。',
      report_other: '已导入 {{count}} 段动作，匹配 {{paired}} 个关节。',
      missingRoles: '未匹配的部位：{{roles}}。',
      toast: '已导入动作「{{names}}」',
      replaced: '已替换同名动作「{{names}}」',
      failed: '导入动作失败',
      unreadable: '无法读取动作文件「{{file}}」：{{reason}}',
      noClips: '文件中没有动作片段：{{file}}',
      noBones: '文件中没有骨骼：{{file}}',
      noSkeleton: '当前模型没有骨骼，请先绑骨再导入。',
      nothingMoves: '「{{name}}」在此骨架上没有可活动的关节，未导入。',
      attachedNotSaved: '动作文件已附加到此版本（{{files}}），但动作未保存：',
      fallbacks: '未匹配的躯干关节：{{joints}}。可在「关节映射」中指定后重新导入。'
    },
    capacity: {
      count: '已导入 {{count}} / {{max}} 段',
      full: '已达到 {{max}} 段的上限，再次导入时需选择保留的动作。',
      title: '导入的动作将超过 {{max}} 段',
      description: '每个版本最多保存 {{max}} 段导入的动作。本次导入后共 {{total}} 段，请取消勾选不需要的动作。',
      existing: '已保存的导入动作',
      incoming: '本次导入',
      replaced: '将被同名的新动作替换',
      total: '保存后共 {{total}} 段（上限 {{max}} 段）',
      excess: '还需取消勾选 {{excess}} 段',
      noneChosen: '请至少勾选一段本次导入的动作',
      confirm: '保存所选动作',
      cancel: '取消导入',
      cancelledPicked: '未保存任何动作。所选文件已附加到此版本，可在附件列表中重新导入。',
      cancelledAttached: '未保存任何动作。',
      removed: '已删除导入的动作「{{names}}」',
      recipesFull: '每个版本最多保存 {{max}} 段设计的动作。请先删除不需要的动作，或使用已有的名称保存以替换。'
    },
    refresh: {
      action: '从原文件更新已导入的动作',
      planTitle: '更新前核对',
      plan: '{{total}} 段导入的动作中，{{updated}} 段可以更新。',
      status: {
        missing: '「{{name}}」不更新：找不到来源文件或片段（{{source}}）',
        ambiguous: '「{{name}}」不更新：来源（{{source}}）对应多个不同的文件',
        duplicate: '「{{name}}」不更新：列表中有重复的名称或编号',
        length: '「{{name}}」不更新：来源文件与原动作的长度不一致',
        empty: '「{{name}}」不更新：在此骨架上没有可活动的关节',
        unreadable: '「{{name}}」不更新：部分附件无法读取，无法确定来源文件（{{source}}）',
        unsupported: '「{{name}}」不更新：源片段含有无法复制的内容（{{reason}}）'
      },
      fallbacks: '未匹配的躯干关节：{{joints}}。可在「关节映射」中指定。',
      loops: '同时修正错误的循环设置：{{list}}',
      loopOn: '「{{name}}」改为循环',
      loopOff: '「{{name}}」改为播放一次',
      keeps: '原动作文件将备份到版本文件夹中。',
      save: '确认更新',
      cancel: '取消',
      done: '已更新 {{updated}} 段动作，修正 {{loops}} 段的循环设置，{{kept}} 段未更新。',
      failed: '更新动作失败',
      saveFailed: '保存更新失败',
      stale: '动作或关节映射已更改，请重新开始更新。',
      nothing: '此版本没有可更新的导入动作。',
      mappingDirty: '关节映射有未保存的修改，请先保存或撤销后再更新。'
    },
    busy: '另一项保存正在进行，请在完成后再操作。',
    staleTitle: '动作文件已被修改',
    staleBody: '本次保存未写入。请重新读取，未保存的映射修改将丢失。',
    reread: '重新读取',
    rereadFailed: '重新读取动作文件失败',
    unreadable: {
      startAnew: '新建动作文件',
      failed: '新建动作文件失败'
    },
    differs: {
      title: '动作文件与此版本不一致',
      body: '点击「使用此文件」采用资产库文件夹中的文件，或在资产库设置中切换回原来的文件夹。',
      use: '使用此文件',
      openSettings: '前往资产库设置',
      useFailed: '无法采用此文件'
    },
    readyMade: {
      title: '现成动作',
      description: '服务商动作在「绑骨动画 → ② 动画」中添加。同名时以设计的动作为准。',
      go: '前往绑骨动画'
    },
    save: '保存动作',
    saveHint: '保存到此版本，同名动作将被替换。',
    savedToast: '已保存动作「{{name}}」',
    removedToast: '已删除动作「{{name}}」',
    removeTitle: '删除动作「{{name}}」？',
    removeBody: '动作将从此版本中删除，无法恢复。',
    saveFailed: '保存动作失败',
    walkTag: { limit: '{{name}}（步幅 {{stride}}，最大 {{limit}}）', none: '{{name}}（步幅 {{stride}}，没有可用步幅）' },
    bake: '烘焙为新版本',
    exportGlb: {
      button: '导出带动作的 GLB 文件…',
      done: '已导出：{{path}}（{{clips}} 段片段，{{bones}} 根骨骼）',
      failed: '导出失败',
      noModel: '此版本没有模型文件',
      noClips: '没有可导出的片段',
      unplayable: '未导出。以下已保存的动作无法播放：{{names}}。请更新模匠，或删除这些动作后再导出。',
      infeasible: '未导出。此骨架无法完成以下已保存的动作：{{names}}。请在动作设计台调整并保存后再导出。',
      mappingDirty: '关节映射有未保存的修改，请先保存或撤销后再导出。'
    },
    bakeMappingDirty: '关节映射有未保存的修改，请先保存或撤销后再烘焙。',
    bakeHint: {
      glb: '将已保存的动作写入新版本，完成后可将该版本发送到 Unity。',
      fbx: 'FBX 版本无法烘焙动作。请点击「导出带动作的 GLB 文件…」，或在「① 绑骨」中改用 GLB 输出并重新绑骨。',
      none: '请先保存至少一个动作。'
    },
    bakeFailed: '无法开始烘焙',
    complete: {
      button: '补全基础动作（本地）',
      hint: '生成带待机、行走、挥手的 GLB 版本，已有的同名动作保留。不消耗积分。',
      failed: '无法开始补全基础动作'
    },
    playground: '前往试机场'
  }
}

export const en: typeof zh = {
  motion: {
    intro: 'Choose a template and adjust the sliders to preview it live. Saved motions play in the playground; baked motions can be sent to Unity.',
    noSkeleton: {
      title: 'This model has no skeleton yet',
      description: 'Rig the model in “① Rig” first. For a non-humanoid, use “③ Neuron rig”.',
      go: 'Go to Rig & animate'
    },
    waiting: 'Reading the skeleton…',
    mapping: {
      step: {
        joint: 'Correct joint {{joint}}',
        flip: 'Flip the facing',
        unflip: 'Restore the facing'
      },
      label: 'Joint mapping',
      hint: 'Detected automatically. Correct any wrong ones in the list.',
      summary: {
        humanoid: 'Humanoid skeleton: {{mapped}} of {{total}} bones recognized.',
        quadruped: 'Four-legged skeleton: {{mapped}} of {{total}} bones recognized.',
        legged: 'Legged skeleton: {{mapped}} of {{total}} bones recognized.',
        legless: 'Legless skeleton: {{mapped}} of {{total}} bones recognized.',
        none: 'No bones recognized. Assign the hips and the limbs in the list.'
      },
      forwardAssumed: '+Z is used as forward. If the motion runs backwards, turn on “Flip front and back”.',
      show: 'Show / fix bones ({{count}})',
      flip: 'Flip front and back',
      save: 'Save corrections',
      role: {
        hips: 'Hips / body',
        spine: 'Spine',
        chest: 'Chest',
        neck: 'Neck',
        head: 'Head',
        shoulder: 'Shoulder',
        upperArm: 'Upper arm',
        lowerArm: 'Forearm',
        hand: 'Hand',
        upperLeg: 'Thigh',
        lowerLeg: 'Shin',
        foot: 'Foot',
        toes: 'Toes',
        tail: 'Tail',
        ear: 'Ear / antenna',
        wing: 'Wing / fin',
        other: 'Other'
      },
      side: { L: 'Left', R: 'Right', C: 'Center' },
      sided: '{{side}} {{role}}',
      helpers: 'Helper bones that are not animated (twist, fingers, ends): {{count}}.'
    },
    template: {
      label: 'Template',
      idle: { title: 'Idle', description: 'Breathing, a little sway' },
      walk: { title: 'Walk', description: 'Legs alternate, arms swing against them' },
      run: { title: 'Run', description: 'Longer, faster strides, a forward lean and flight' },
      jump: { title: 'Jump', description: 'Crouch, take off, tuck, land' },
      wave: { title: 'Wave', description: 'One hand up, waving side to side' },
      bow: { title: 'Bow', description: 'The torso folds forward and comes back up' },
      part: { title: 'One part', description: 'Moves one part (an arm, a leg, the head or the tail); the rest stays idle' }
    },
    param: {
      speed: { label: 'Tempo', hint: 'How fast a cycle goes; 1 is the template\'s own pace.' },
      stride: {
        label: 'Stride',
        hint: 'How far the legs and the torso swing.',
        walkHint: 'Step size, currently up to {{limit}}.',
        walkImpossible: 'This rig cannot walk with these parameters. Lower the bounce, sway or lean, or check the joint mapping.',
        runImpossible: 'This rig cannot run with these parameters. Lower the bounce, sway or lean, or check the joint mapping.',
        overLimit: 'Stride {{stride}} is too large. Set it to {{limit}} or less, then save.',
        keptOverLimit: 'Stride {{stride}} is a little large. {{limit}} or less looks more natural.'
      },
      bounce: { label: 'Bounce', hint: 'How much the body travels up and down.' },
      sway: { label: 'Arm swing / sway', hint: 'How far the arms, hips, shoulders and tail swing.' },
      lean: { label: 'Lean', hint: 'Constant forward lean of the torso.', unit: '°' },
      side: { label: 'Side', L: 'Left', R: 'Right' },
      part: { label: 'Part', hint: 'The amount is set with “Arm swing / sway” above', arm: 'Arm', leg: 'Leg', head: 'Head', tail: 'Tail', missing: 'This rig has no such part. Choose another part or correct the joint mapping.', absent: 'not on this rig', blocked: 'This rig has no “{{part}}”, so the motion cannot be saved. Choose another part or correct the joint mapping.' }
    },
    stance: {
      label: 'Stance',
      hint: '“Natural” starts with the arms down, “Bind pose” starts from the pose in the file.',
      rest: 'Bind pose',
      natural: 'Natural',
      legacy: 'Load it, switch to “Natural” and save to let the arms hang down.'
    },
    revision: {
      label: 'Movement',
      hint: '“New” has steadier footing, and a wave shows the palm.',
      old: 'Original',
      new: 'New',
      legacy: 'Load it, choose “New” and save for a more natural motion.',
      unknown: 'Saved by a newer Modelwright. Update Modelwright to use it.',
      invalid: 'This motion is damaged. Remove it and design it again.',
      separator: ', '
    },
    palm: {
      noArm: 'The waving arm is incomplete (upper arm → forearm → hand). Correct the joint mapping above.',
      noFront: 'The facing is unknown, so the palm may not face forward. Correct the facing or the joint mapping above.'
    },
    legs: {
      plantedOne: 'Only one leg was found. Correct the joint mapping above.',
      unplanted: 'The leg bones are incomplete (thigh → shin → foot), so the feet may slide. Correct the joint mapping above.',
      kneeUnverified: 'If a knee bends the wrong way, correct the facing or the joint mapping above.',
      kneeConflict: 'The toes and the body point in opposite directions. Correct the facing or the joint mapping above.',
      feetApart: 'The {{side}} foot is {{amount}} higher than the other, so it hovers slightly. Level the feet in a modeling tool and import the model again.',
      feetSideL: 'left',
      feetSideR: 'right',
      feetApartMm: '{{mm}} mm',
      feetApartShare: '{{share}}% of the height'
    },
    name: { label: 'Clip name', hint: 'The playground and Unity recognize idle / walk / run / jump. Any other name counts as an action.' },
    preview: { label: 'Preview live in the viewport', hint: 'Play saved motions from the animation bar.' },
    saved: {
      label: 'Saved motions',
      none: 'No motion saved on this version yet.',
      baked: 'The motions are baked into this version. To adjust them, open v{{index}}.',
      openSource: 'Open v{{index}}',
      fileOnly: 'No motion saved on this version yet. The model file has {{count}} of its own ({{names}}), which can be played directly.',
      item: '{{template}} · tempo {{speed}} · stride {{stride}}',
      itemPart: '{{template}} · tempo {{speed}} · sway {{sway}}',
      edit: 'Load to adjust',
      remove: 'Remove',
      missingPart: 'This rig has no “{{part}}”. Load the motion, pick another part and save, or remove it.',
      fileStandsIn: 'This motion cannot be played. The clip “{{name}}” of the model file plays instead.',
      walkRefused: 'Cannot play: stride {{stride}} is beyond what this rig can walk (maximum {{limit}}). Load it, adjust the stride and save.',
      walkRefusedNone: 'Cannot play: this rig cannot walk with these parameters. Load it, adjust them and save.',
      walkRisk: 'Set the stride to {{limit}} or less before choosing “New”.',
      walkRiskNone: 'Adjust the parameters before choosing “New”.',
      runRefused: 'Cannot play: stride {{stride}} is beyond what this rig can run (maximum {{limit}}). Load it, adjust the stride and save.',
      runRefusedNone: 'Cannot play: this rig cannot run with these parameters. Load it, adjust them and save.',
    },
    attached: {
      label: 'Motion files attached to this version',
      import: 'Import onto this character',
      again: 'Import again',
      imported: 'Imported: {{names}}',
      notImported: '{{format}} · {{size}} · not imported yet',
      nothing: 'No usable motion in the file ({{files}})',
      gone: 'This attachment is no longer in this version',
      renamed: 'A motion of that name already exists, so the imported one was renamed {{change}}',
      notExactSkipped: '“{{name}}” was not imported: it contains something that cannot be copied ({{what}}). Remove it in the source file and import again.'
    },
    imported: {
      label: 'Imported motions',
      hint: 'Accepts Mixamo FBX and GLB files with animations. The motions are fitted to this skeleton on import.',
      add: 'Import motion files (Mixamo FBX / GLB)…',
      quick: 'You can pick several files at once. Imported motions are saved to this version automatically.',
      none: 'No imported motions yet.',
      item: '{{source}} · {{duration}} s · {{tracks}} joints',
      remove: 'Remove',
      mixamo: 'From Mixamo: sign in at https://www.mixamo.com/#/ → pick a motion (tick In Place for walks, runs and strafes) → Download with Format “FBX for Unity” and Skin “Without Skin” → import it here.',
      report_one: '{{count}} clip imported, {{paired}} joints matched.',
      report_other: '{{count}} clips imported, {{paired}} joints matched.',
      missingRoles: 'Parts without a match: {{roles}}.',
      toast: 'Imported “{{names}}”',
      replaced: 'Motions with the same name were replaced: {{names}}',
      failed: 'Could not import the motions',
      unreadable: 'Could not read the motion file “{{file}}”: {{reason}}',
      noClips: 'No clips in the file: {{file}}',
      noBones: 'No bones in the file: {{file}}',
      noSkeleton: 'The current model has no skeleton: rig it first.',
      nothingMoves: '“{{name}}” moves no joint of this rig, so it was not imported.',
      attachedNotSaved: 'The motion files are attached to this version ({{files}}), but the motions were not saved:',
      fallbacks: 'Trunk joints without a match: {{joints}}. Assign them under “Joint mapping”, then import again.'
    },
    capacity: {
      count: '{{count}} of {{max}} imported motions',
      full: 'The limit of {{max}} is reached. The next import asks which motions to keep.',
      title: 'More than {{max}} imported motions',
      description: 'Each version holds at most {{max}} imported motions. This import would make {{total}}. Untick the ones you do not need.',
      existing: 'Saved imported motions',
      incoming: 'This import',
      replaced: 'Replaced by the new motion of the same name',
      total: '{{total}} after saving (limit {{max}})',
      excess: 'Untick {{excess}} more',
      noneChosen: 'Tick at least one motion of this import',
      confirm: 'Save selected motions',
      cancel: 'Cancel import',
      cancelledPicked: 'No motions were saved. The selected files are attached to this version and can be imported again from the attachment list.',
      cancelledAttached: 'No motions were saved.',
      removed: 'Imported motions removed: {{names}}',
      recipesFull: 'Each version holds at most {{max}} designed motions. Remove the ones you do not need, or save under an existing name to replace it.'
    },
    refresh: {
      action: 'Update imported motions from their files',
      planTitle: 'Before updating',
      plan: '{{updated}} of {{total}} imported motions can be updated.',
      status: {
        missing: '“{{name}}” is not updated: its file or clip was not found ({{source}})',
        ambiguous: '“{{name}}” is not updated: its source ({{source}}) matches several different files',
        duplicate: '“{{name}}” is not updated: its name or ID appears twice in the list',
        length: '“{{name}}” is not updated: its source file has a different length',
        empty: '“{{name}}” is not updated: it moves no joint of this rig',
        unreadable: '“{{name}}” is not updated: some attachments could not be read, so its source file is unknown ({{source}})',
        unsupported: '“{{name}}” is not updated: its source clip contains something that cannot be copied ({{reason}})'
      },
      fallbacks: 'Trunk joints without a match: {{joints}}. Assign them under “Joint mapping”.',
      loops: 'Also correct wrong loop settings: {{list}}',
      loopOn: '“{{name}}” loops',
      loopOff: '“{{name}}” plays once',
      keeps: 'The original motion file is backed up in the version folder.',
      save: 'Update',
      cancel: 'Cancel',
      done: 'Motions updated: {{updated}}. Loop settings corrected: {{loops}}. Not updated: {{kept}}.',
      failed: 'Could not update the motions',
      saveFailed: 'Could not save the update',
      stale: 'The motions or the joint mapping have changed. Start the update again.',
      nothing: 'This version has no imported motions to update.',
      mappingDirty: 'The joint mapping has unsaved changes. Save or undo them before updating.'
    },
    busy: 'Another save is in progress. Wait for it to finish.',
    staleTitle: 'The motion file was changed',
    staleBody: 'This save was not written. Read the file again. Unsaved mapping changes are lost.',
    reread: 'Read again',
    rereadFailed: 'Could not read the motion file again',
    unreadable: {
      startAnew: 'Start a new motion file',
      failed: 'Could not start a new motion file'
    },
    differs: {
      title: 'The motion file does not match this version',
      body: 'Click “Use this file” to keep the file in the library folder, or switch back to the original folder in the library settings.',
      use: 'Use this file',
      openSettings: 'Open library settings',
      useFailed: 'Could not use this file'
    },
    readyMade: {
      title: 'Ready-made motions',
      description: 'Add provider motions under “Rig & animate → ② Animate”. When names match, the designed motion is used.',
      go: 'Go to Rig & animate'
    },
    save: 'Save motion',
    saveHint: 'Saves to this version. A motion of the same name is replaced.',
    savedToast: 'Motion “{{name}}” saved',
    removedToast: 'Motion “{{name}}” removed',
    removeTitle: 'Remove the motion “{{name}}”?',
    removeBody: 'The motion is deleted from this version and cannot be restored.',
    saveFailed: 'Could not save the motion',
    walkTag: { limit: '{{name}} (stride {{stride}}, maximum {{limit}})', none: '{{name}} (stride {{stride}}, no usable stride)' },
    bake: 'Bake into a new version',
    exportGlb: {
      button: 'Export an animated GLB file…',
      done: 'Exported: {{path}} (clips: {{clips}}, bones: {{bones}})',
      failed: 'Export failed',
      noModel: 'This version has no model file',
      noClips: 'No clips to export',
      unplayable: 'Not exported. These saved motions cannot be played: {{names}}. Update Modelwright, or remove them and export again.',
      infeasible: 'Not exported. This rig cannot perform these saved motions: {{names}}. Adjust them in the motion studio, save, then export.',
      mappingDirty: 'The joint mapping has unsaved changes. Save or undo them before exporting.'
    },
    bakeMappingDirty: 'The joint mapping has unsaved changes. Save or undo them before baking.',
    bakeHint: {
      glb: 'Writes the saved motions into a new version, which you can then send to Unity.',
      fbx: 'Motions cannot be baked into an FBX version. Use “Export an animated GLB file…”, or rig again with GLB output in “① Rig”.',
      none: 'Save at least one motion first.'
    },
    bakeFailed: 'Could not start the bake',
    complete: {
      button: 'Complete base motions (local)',
      hint: 'Makes a GLB version with idle, walk and wave. Existing motions of the same name are kept. No credits used.',
      failed: 'Could not start completing the base motions'
    },
    playground: 'Playground'
  }
}

export const ja: typeof zh = {
  motion: {
    intro: 'テンプレートを選んでスライダーを動かすと、その場でプレビューできます。保存するとプレイグラウンドで使え、ベイクすると Unity に送信できます。',
    noSkeleton: {
      title: 'このモデルにはまだスケルトンがありません',
      description: '先に「① リギング」でボーンを付けてください。人型以外のモデルには「③ ニューロンリグ」を使ってください。',
      go: 'リギングへ'
    },
    waiting: 'スケルトンを読み込み中…',
    mapping: {
      step: {
        joint: 'ジョイント {{joint}} を修正',
        flip: '向きを反転',
        unflip: '向きを元に戻す'
      },
      label: 'ジョイントのマッピング',
      hint: '自動で判定されます。誤りがあれば一覧で修正してください。',
      summary: {
        humanoid: '人型スケルトン：ボーン {{total}} 本中 {{mapped}} 本を認識しました。',
        quadruped: '四足スケルトン：ボーン {{total}} 本中 {{mapped}} 本を認識しました。',
        legged: '脚のあるスケルトン：ボーン {{total}} 本中 {{mapped}} 本を認識しました。',
        legless: '脚のないスケルトン：ボーン {{total}} 本中 {{mapped}} 本を認識しました。',
        none: 'ボーンを認識できませんでした。一覧で腰と四肢を指定してください。'
      },
      forwardAssumed: '+Z を前としています。モーションが逆向きなら「前後反転」をオンにしてください。',
      show: '{{count}} 本のボーンを表示 / 修正',
      flip: '前後反転',
      save: '修正を保存',
      role: {
        hips: '腰 / 本体',
        spine: '脊柱',
        chest: '胸',
        neck: '首',
        head: '頭',
        shoulder: '肩',
        upperArm: '上腕',
        lowerArm: '前腕',
        hand: '手',
        upperLeg: '太もも',
        lowerLeg: 'すね',
        foot: '足',
        toes: 'つま先',
        tail: '尾',
        ear: '耳 / 触角',
        wing: '翼 / ヒレ',
        other: 'その他'
      },
      side: {
        L: '左',
        R: '右',
        C: '中央'
      },
      sided: '{{side}}{{role}}',
      helpers: 'ほかに補助ボーン（ツイスト、指、末端）が {{count}} 本あり、モーションには使用されません。'
    },
    template: {
      label: 'モーションのテンプレート',
      idle: {
        title: '待機',
        description: '呼吸による上下動と、わずかな揺れ'
      },
      walk: {
        title: '歩行',
        description: '両脚が交互に動き、腕は逆に振る'
      },
      run: {
        title: '走り',
        description: '歩幅が大きく速い。前傾し、体が宙に浮く'
      },
      jump: {
        title: 'ジャンプ',
        description: 'しゃがむ、踏み切る、空中で脚をたたむ、着地'
      },
      wave: {
        title: '手を振る',
        description: '片手を上げて左右に振る'
      },
      bow: {
        title: 'お辞儀',
        description: '上体を前に倒して、また起こす'
      },
      part: {
        title: 'パーツを動かす',
        description: '1 つのパーツ（腕、脚、頭、尻尾）だけを動かし、ほかは待機のままにします'
      }
    },
    param: {
      speed: {
        label: 'テンポ',
        hint: '1 周期の速さ。1 がテンプレート本来の速さです。'
      },
      stride: {
        label: '振れ幅',
        hint: '脚と胴体が振れる角度。',
        walkHint: '歩幅の大きさ。現在の上限は {{limit}} です。',
        walkImpossible: '現在のパラメーターでは、このリグは歩けません。上下動、腕振り、前傾を減らすか、ジョイントのマッピングを確認してください。',
        runImpossible: '現在のパラメーターでは、このリグは走れません。上下動、腕振り、前傾を減らすか、ジョイントのマッピングを確認してください。',
        overLimit: '歩幅 {{stride}} は大きすぎます。{{limit}} 以下に調整してから保存してください。',
        keptOverLimit: '歩幅 {{stride}} はやや大きめです。{{limit}} 以下にすると、より自然になります。'
      },
      bounce: {
        label: '上下動',
        hint: '体の上下の動きの大きさ。'
      },
      sway: {
        label: '腕振り / 揺れ',
        hint: '腕、腰と肩のねじり、尻尾の振れ幅。'
      },
      lean: {
        label: '前傾',
        hint: '胴体を常に前に傾ける角度。',
        unit: '°'
      },
      side: {
        label: '左右',
        L: '左',
        R: '右'
      },
      part: {
        label: 'パーツ',
        hint: '振れ幅は上の「腕振り / 揺れ」で指定します',
        arm: '腕',
        leg: '脚',
        head: '頭',
        tail: '尻尾',
        missing: 'このリグにはこのパーツがありません。別のパーツを選ぶか、ジョイントのマッピングを修正してください。',
        absent: 'このリグにはなし',
        blocked: 'このリグには「{{part}}」がないため、保存できません。別のパーツを選ぶか、ジョイントのマッピングを修正してください。'
      }
    },
    stance: {
      label: 'ベースの立ち姿勢',
      hint: '「自然な立ち姿勢」は腕を下ろした姿勢から、「バインドポーズ」はファイルの姿勢から始まります。',
      rest: 'バインドポーズ',
      natural: '自然な立ち姿勢',
      legacy: '読み込んで「自然な立ち姿勢」に切り替えて保存すると、腕が自然に下がります。'
    },
    revision: {
      label: '動き',
      hint: '「新しい動き」は足元が安定し、手を振るとき手のひらが前を向きます。',
      old: '元の動き',
      new: '新しい動き',
      legacy: '読み込んで「新しい動き」を選び、保存すると、より自然に動きます。',
      unknown: 'より新しいバージョンの Modelwright で保存されたモーションです。使用するには Modelwright を更新してください。',
      invalid: 'このモーションは破損しています。削除して作り直してください。',
      separator: '、'
    },
    palm: {
      noArm: '手を振る側の腕のボーン（上腕→前腕→手）がそろっていません。上でジョイントのマッピングを修正してください。',
      noFront: 'キャラクターの向きが不明なため、手のひらが前を向かないことがあります。上で向きまたはジョイントのマッピングを修正してください。'
    },
    legs: {
      plantedOne: '片側の脚しか見つかりませんでした。上でジョイントのマッピングを修正してください。',
      unplanted: '脚のボーン（太もも→すね→足）がそろっていないため、足が滑ることがあります。上でジョイントのマッピングを修正してください。',
      kneeUnverified: '膝の曲がる向きがおかしい場合は、上で向きまたはジョイントのマッピングを修正してください。',
      kneeConflict: 'つま先と体の向きが逆です。上で向きまたはジョイントのマッピングを修正してください。',
      feetApart: '{{side}}足がもう一方より {{amount}} 高いため、モーション中は少し浮きます。モデリングソフトで高さを揃えてからインポートし直してください。',
      feetSideL: '左',
      feetSideR: '右',
      feetApartMm: '{{mm}} mm',
      feetApartShare: '身長の {{share}}%'
    },
    name: {
      label: 'クリップ名',
      hint: 'プレイグラウンドと Unity は idle / walk / run / jump を自動で認識し、それ以外の名前はアクションとして扱います。'
    },
    preview: {
      label: 'ビューポートでリアルタイムにプレビュー',
      hint: '保存済みのモーションは、アニメーションバーで再生できます。'
    },
    saved: {
      label: '保存済みのモーション',
      none: 'このバージョンには保存済みのモーションがまだありません。',
      baked: 'モーションはこのバージョンにベイク済みです。調整するには v{{index}} を開いてください。',
      openSource: 'v{{index}} を開く',
      fileOnly: 'このバージョンには保存済みのモーションがまだありません。モデルファイルに含まれる {{count}} 個（{{names}}）はそのまま再生できます。',
      item: '{{template}} · テンポ {{speed}} · 振れ幅 {{stride}}',
      itemPart: '{{template}} · テンポ {{speed}} · 揺れ {{sway}}',
      edit: '読み込んで調整',
      remove: '削除',
      missingPart: 'このリグには「{{part}}」がありません。読み込んで別のパーツを選んで保存するか、削除してください。',
      fileStandsIn: 'このモーションは再生できないため、モデルファイルに含まれる同名のクリップ「{{name}}」を再生しています。',
      walkRefused: '再生できません：歩幅 {{stride}} はこのリグで歩ける範囲（最大 {{limit}}）を超えています。読み込んで歩幅を調整し、保存してください。',
      walkRefusedNone: '再生できません：このパラメーターではこのリグは歩けません。読み込んでパラメーターを調整し、保存してください。',
      walkRisk: '「新しい動き」を選ぶ前に、歩幅を {{limit}} 以下に調整してください。',
      walkRiskNone: '「新しい動き」を選ぶ前に、パラメーターを調整してください。',
      runRefused: '再生できません：歩幅 {{stride}} はこのリグで走れる範囲（最大 {{limit}}）を超えています。読み込んで歩幅を調整し、保存してください。',
      runRefusedNone: '再生できません：このパラメーターではこのリグは走れません。読み込んでパラメーターを調整し、保存してください。'
    },
    attached: {
      label: 'このバージョンに付属するモーションファイル',
      import: 'このキャラクターにインポート',
      again: '再インポート',
      imported: 'インポート済み：{{names}}',
      notImported: '{{format}} · {{size}} · 未インポート',
      nothing: 'ファイルに使えるモーションがありません（{{files}}）',
      gone: 'この添付ファイルはバージョンから削除されています',
      renamed: '同名のモーションがあるため、インポートしたモーションの名前を {{change}} に変更しました',
      notExactSkipped: '「{{name}}」はインポートしていません。コピーできない内容（{{what}}）が含まれています。元のファイルから取り除いて、もう一度インポートしてください。'
    },
    imported: {
      label: 'インポートしたモーション',
      hint: 'Mixamo の FBX とアニメーション付き GLB に対応しています。インポート時に現在のスケルトンに合わせます。',
      add: 'モーションファイルをインポート（Mixamo FBX / GLB）…',
      quick: '複数のファイルをまとめて選択できます。インポートしたモーションは自動でこのバージョンに保存されます。',
      none: 'インポートしたモーションはまだありません。',
      item: '{{source}} · {{duration}} 秒 · {{tracks}} ジョイント',
      remove: '削除',
      mixamo: 'Mixamo での入手方法：https://www.mixamo.com/#/ にサインイン → モーションを選ぶ（歩行・走り・横移動は In Place にチェック）→ Download で、Format は「FBX for Unity」、Skin は「Without Skin」を選択 → ここでインポート。',
      report_one: '{{count}} 件のモーションをインポートし、{{paired}} 個のジョイントが一致しました。',
      report_other: '{{count}} 件のモーションをインポートし、{{paired}} 個のジョイントが一致しました。',
      missingRoles: '一致しなかったパーツ：{{roles}}。',
      toast: 'モーション「{{names}}」をインポートしました',
      replaced: '同じ名前のモーションを置き換えました：{{names}}',
      failed: 'モーションをインポートできませんでした',
      unreadable: 'モーションファイル「{{file}}」を読み込めませんでした：{{reason}}',
      noClips: 'ファイルにアニメーションクリップがありません：{{file}}',
      noBones: 'ファイルにボーンがありません：{{file}}',
      noSkeleton: '現在のモデルにはスケルトンがありません。先にリギングしてください。',
      nothingMoves: '「{{name}}」はこのスケルトンで動くジョイントがないため、インポートしませんでした。',
      attachedNotSaved: 'モーションファイルはこのバージョンに添付されましたが（{{files}}）、モーションは保存されていません：',
      fallbacks: '一致しなかった胴体のジョイント：{{joints}}。「ジョイントのマッピング」で指定してから、もう一度インポートしてください。'
    },
    capacity: {
      count: 'インポート済み {{count}} / {{max}} 件',
      full: '上限の {{max}} 件に達しました。次にインポートするときに、残すモーションを選択します。',
      title: 'インポートしたモーションが {{max}} 件を超えます',
      description: '1 つのバージョンに保存できるのは最大 {{max}} 件です。今回のインポートで {{total}} 件になるため、不要なモーションのチェックを外してください。',
      existing: '保存済みのインポート済みモーション',
      incoming: '今回のインポート',
      replaced: '同じ名前の新しいモーションに置き換えられます',
      total: '保存後 {{total}} 件（上限 {{max}} 件）',
      excess: 'あと {{excess}} 件のチェックを外してください',
      noneChosen: '今回インポートするモーションを 1 件以上選択してください',
      confirm: '選択したモーションを保存',
      cancel: 'インポートをキャンセル',
      cancelledPicked: 'モーションは保存されていません。選択したファイルはこのバージョンに添付済みで、添付ファイルの一覧から再度インポートできます。',
      cancelledAttached: 'モーションは保存されていません。',
      removed: 'インポート済みモーションを削除しました：{{names}}',
      recipesFull: '1 つのバージョンに保存できる作成モーションは最大 {{max}} 件です。不要なモーションを削除するか、既存の名前で保存して置き換えてください。'
    },
    refresh: {
      action: '元のファイルからインポート済みモーションを更新',
      planTitle: '更新前の確認',
      plan: 'インポート済みモーション {{total}} 件のうち、{{updated}} 件を更新できます。',
      status: {
        missing: '「{{name}}」は更新しません：元のファイルまたはクリップが見つかりません（{{source}}）',
        ambiguous: '「{{name}}」は更新しません：元のファイル（{{source}}）に一致するファイルが複数あります',
        duplicate: '「{{name}}」は更新しません：一覧に同じ名前または ID があります',
        length: '「{{name}}」は更新しません：元のファイルとモーションの長さが一致しません',
        empty: '「{{name}}」は更新しません：このスケルトンで動くジョイントがありません',
        unreadable: '「{{name}}」は更新しません：読み込めない添付ファイルがあり、元のファイルを特定できません（{{source}}）',
        unsupported: '「{{name}}」は更新しません：元のクリップにコピーできない内容が含まれています（{{reason}}）'
      },
      fallbacks: '一致しなかった胴体のジョイント：{{joints}}。「ジョイントのマッピング」で指定できます。',
      loops: '誤ったループ設定も同時に修正します：{{list}}',
      loopOn: '「{{name}}」をループにする',
      loopOff: '「{{name}}」を 1 回だけ再生にする',
      keeps: '元のモーションファイルは、バージョンのフォルダーにバックアップされます。',
      save: '更新する',
      cancel: 'キャンセル',
      done: '{{updated}} 件のモーションを更新し、{{loops}} 件のループ設定を修正しました。{{kept}} 件は更新していません。',
      failed: 'モーションを更新できませんでした',
      saveFailed: '更新を保存できませんでした',
      stale: 'モーションまたはジョイントのマッピングが変更されました。更新をやり直してください。',
      nothing: 'このバージョンには更新できるインポート済みモーションがありません。',
      mappingDirty: 'ジョイントのマッピングに未保存の変更があります。保存するか元に戻してから更新してください。'
    },
    busy: 'ほかの保存が進行中です。完了してから操作してください。',
    staleTitle: 'モーションファイルが変更されました',
    staleBody: '今回の保存は書き込まれていません。読み込み直してください。未保存のマッピングの変更は失われます。',
    reread: '読み込み直す',
    rereadFailed: 'モーションファイルを読み込み直せませんでした',
    unreadable: {
      startAnew: '新しいモーションファイルを作成',
      failed: '新しいモーションファイルを作成できませんでした'
    },
    differs: {
      title: 'モーションファイルがこのバージョンと一致しません',
      body: '「このファイルを使用」でライブラリフォルダー内のファイルを採用するか、ライブラリの設定で元のフォルダーに切り替えてください。',
      use: 'このファイルを使用',
      openSettings: 'ライブラリ設定へ',
      useFailed: 'このファイルを採用できませんでした'
    },
    readyMade: {
      title: '既製のモーション',
      description: 'プロバイダーのモーションは「リグとアニメーション → ② アニメーション」で追加します。同名の場合は、作成したモーションが優先されます。',
      go: 'リギングへ'
    },
    save: 'モーションを保存',
    saveHint: 'このバージョンに保存します。同名のモーションは置き換えられます。',
    savedToast: 'モーション「{{name}}」を保存しました',
    removedToast: 'モーション「{{name}}」を削除しました',
    removeTitle: 'モーション「{{name}}」を削除しますか？',
    removeBody: 'モーションはこのバージョンから削除され、元に戻せません。',
    saveFailed: 'モーションを保存できませんでした',
    walkTag: {
      limit: '{{name}}（歩幅 {{stride}}、最大 {{limit}}）',
      none: '{{name}}（歩幅 {{stride}}、使える歩幅なし）'
    },
    bake: '新しいバージョンにベイク',
    exportGlb: {
      button: 'モーション付き GLB をエクスポート…',
      done: 'エクスポートしました：{{path}}（クリップ {{clips}} 件、ボーン {{bones}} 本）',
      failed: 'エクスポートに失敗しました',
      noModel: 'このバージョンにはモデルファイルがありません',
      noClips: 'エクスポートできるクリップがありません',
      unplayable: 'エクスポートしていません。次の保存済みモーションは再生できません：{{names}}。Modelwright を更新するか、これらを削除してからエクスポートしてください。',
      infeasible: 'エクスポートしていません。このリグでは次の保存済みモーションを実行できません：{{names}}。モーションスタジオで調整して保存してから、エクスポートしてください。',
      mappingDirty: 'ジョイントのマッピングに未保存の変更があります。保存するか元に戻してからエクスポートしてください。'
    },
    bakeMappingDirty: 'ジョイントのマッピングに未保存の変更があります。保存するか元に戻してからベイクしてください。',
    bakeHint: {
      glb: '保存済みのモーションを新しいバージョンに書き込みます。完了後、そのバージョンを Unity に送信できます。',
      fbx: 'FBX のバージョンにはモーションをベイクできません。「モーション付き GLB をエクスポート…」を使うか、「① リギング」で GLB 出力に切り替えてリギングし直してください。',
      none: '先にモーションを 1 つ以上保存してください。'
    },
    bakeFailed: 'ベイクを開始できませんでした',
    complete: {
      button: '基本モーションを補完（ローカル）',
      hint: '待機、歩行、手を振るを含む GLB バージョンを作成します。同名のモーションは残します。クレジットは消費しません。',
      failed: '基本モーションの補完を開始できませんでした'
    },
    playground: 'プレイグラウンドを開く'
  }
}
