export const zh = {
  playground: {
    canvasLabel: '试机场：用键盘操控当前模型',
    empty: '请从右侧资产库中选择模型。',
    loadFailed: '模型加载失败：{{reason}}',
    pickFailed: '模型加载失败',
    hud: {
      title: '试机场',
      coins: '金币 {{count}} / {{total}}',
      noModel: '没有模型',
      static: '无动作片段：滑动前进',
      clip_one: '{{clip}} · {{count}} 段动作',
      clip_other: '{{clip}} · {{count}} 段动作',
      fitted: '按 {{height}} m 显示',
      clickToPlay: '点击画面开始操控，Esc 释放鼠标并暂停',
      paused: '已暂停 · 点击画面继续',
      lockPending: '正在接管鼠标…',
      lockRefused: '无法接管鼠标，请再次点击画面',
      runOn: '奔跑（Shift 切回行走）',
      runOnFastWalk: '快走（无奔跑动作，Shift 切回行走）',
      runOffFastWalk: '行走（无奔跑动作，Shift 切快走）',
      runOff: '行走（Shift 切奔跑）'
    },
    keys: {
      move: '移动',
      run: '切换走 / 跑',
      jump: '跳跃',
      action: '动作',
      reset: '重新开始',
      camera: '移动鼠标旋转镜头，滚轮缩放'
    },
    panel: {
      model: {
        label: '出场模型',
        follow: '跟随工作台',
        pinned: '已固定此模型',
        recent: '资产库中的其他模型',
        version: 'v{{index}}',
        current: '当前',
        clips_one: '{{count}} 段动作',
        clips_other: '{{count}} 段动作',
        noClips: '无动作'
      },
      controls: { label: '操作' },
      stats: {
        label: '状态',
        coins: '金币',
        distance: '距离',
        speed: '速度',
        paceLimited: '「{{clip}}」步幅较短，速度上限为 {{speed}} m/s。加大动作幅度或使用奔跑片段可提速。',
        clip: '片段',
        fps: '帧率',
        height: '高度'
      },
      // since the last restart, without pauses and minimised time
      timing: {
        label: '帧时间',
        none: '开始游玩后在此计时',
        tail: '本次 p95 {{p95}} · p99 {{p99}} · 最长 {{max}} ms',
        long: '超过 50 ms {{over50}} 次 · 超过 100 ms {{over100}} 次',
        run: '本次 {{seconds}} 秒 · {{frames}} 帧 · 平均 {{fps}} 帧/秒',
        restart: '重新计时'
      },
      restart: '重新开始',
      static: {
        title: '此版本没有动作',
        description: '模型将以滑动方式前进。如需行走动作，人形模型请使用「① 绑骨」，其他模型请使用「③ 神经元绑定」。',
        rigged: '模型将以滑动方式前进。可在动作设计台添加动作。',
        go: '前往绑骨动画'
      },
      roles: { idle: '待机', walk: '行走', run: '奔跑', jump: '跳跃', action: '动作' },
      rolesHint: '按片段名分配：',
      standIns: '{{names}}：同名的已保存动作无法播放，已使用模型文件自带的片段。'
    }
  }
}

export const en: typeof zh = {
  playground: {
    canvasLabel: 'Playground: drive the current model with the keyboard',
    empty: 'Pick a model from the library on the right.',
    loadFailed: 'The model could not be loaded: {{reason}}',
    pickFailed: 'The model could not be loaded',
    hud: {
      title: 'Playground',
      coins: 'Coins {{count}} / {{total}}',
      noModel: 'No model',
      static: 'No clips: it slides',
      clip_one: '{{clip}} · {{count}} clip',
      clip_other: '{{clip}} · {{count}} clips',
      fitted: 'shown at {{height}} m',
      clickToPlay: 'Click the stage to play; Esc releases the mouse and pauses',
      paused: 'Paused · click the stage to continue',
      lockPending: 'Capturing the mouse…',
      lockRefused: 'Could not capture the mouse. Click the stage again.',
      runOn: 'Running (Shift walks)',
      runOnFastWalk: 'Fast walk (no run clip, Shift walks)',
      runOffFastWalk: 'Walking (no run clip, Shift walks faster)',
      runOff: 'Walking (Shift runs)'
    },
    keys: {
      move: 'move',
      run: 'toggle walk / run',
      jump: 'jump',
      action: 'action',
      reset: 'restart',
      camera: 'move the mouse to turn the camera, scroll to zoom'
    },
    panel: {
      model: {
        label: 'Model on stage',
        follow: 'Follow the workspace',
        pinned: 'Pinned',
        recent: 'Other models in the library',
        version: 'v{{index}}',
        current: 'current',
        clips_one: '{{count}} clip',
        clips_other: '{{count}} clips',
        noClips: 'no clips'
      },
      controls: { label: 'Controls' },
      stats: {
        label: 'State',
        coins: 'Coins',
        distance: 'Walked',
        speed: 'Speed',
        paceLimited: '“{{clip}}” has a short stride, so the character tops out at {{speed}} m/s. To go faster, enlarge the motion or use a run clip.',
        clip: 'Clip',
        fps: 'FPS',
        height: 'Height'
      },
      timing: {
        label: 'Frame time',
        none: 'Timed here once you play',
        tail: 'This run: p95 {{p95}} · p99 {{p99}} · longest {{max}} ms',
        long: 'over 50 ms: {{over50}} · over 100 ms: {{over100}}',
        run: '{{seconds}} s · {{frames}} frames · {{fps}} FPS on average',
        restart: 'Restart the count'
      },
      restart: 'Restart',
      static: {
        title: 'This version has no clips',
        description: 'The model slides instead of walking. For a walk, use “① Rig” for humanoids and “③ Neuron rig” for other shapes.',
        rigged: 'The model slides instead of walking. Add motions in the motion studio.',
        go: 'Go to Rig & animate'
      },
      roles: { idle: 'idle', walk: 'walk', run: 'run', jump: 'jump', action: 'action' },
      rolesHint: 'By clip name: ',
      standIns: '{{names}}: the saved motions of the same name cannot be played, so the clips in the model file are used.'
    }
  }
}

export const ja: typeof zh = {
  playground: {
    canvasLabel: 'プレイグラウンド：キーボードで現在のモデルを操作',
    empty: '右側のライブラリからモデルを選んでください。',
    loadFailed: 'モデルを読み込めませんでした：{{reason}}',
    pickFailed: 'モデルを読み込めませんでした',
    hud: {
      title: 'プレイグラウンド',
      coins: 'コイン {{count}} / {{total}}',
      noModel: 'モデルなし',
      static: 'クリップなし：滑って前進します',
      clip_one: '{{clip}} · {{count}} 個のクリップ',
      clip_other: '{{clip}} · {{count}} 個のクリップ',
      fitted: '{{height}} m で表示',
      clickToPlay: '画面をクリックして操作を開始、Esc でマウスを解放して一時停止',
      paused: '一時停止中 · 画面をクリックして再開',
      lockPending: 'マウスを取り込み中…',
      lockRefused: 'マウスを取り込めませんでした。もう一度画面をクリックしてください。',
      runOn: '走り（Shift で歩行に戻す）',
      runOnFastWalk: '早歩き（走りのクリップなし。Shift で歩行に戻す）',
      runOffFastWalk: '歩行（走りのクリップなし。Shift で早歩き）',
      runOff: '歩行（Shift で走りに切り替え）'
    },
    keys: {
      move: '移動',
      run: '歩行 / 走りを切り替え',
      jump: 'ジャンプ',
      action: 'アクション',
      reset: 'やり直し',
      camera: 'マウスの移動でカメラを回転、ホイールでズーム'
    },
    panel: {
      model: {
        label: '登場させるモデル',
        follow: 'ワークスペースに追従',
        pinned: 'このモデルに固定中',
        recent: 'ライブラリ内の他のモデル',
        version: 'v{{index}}',
        current: '現在',
        clips_one: '{{count}} 個のクリップ',
        clips_other: '{{count}} 個のクリップ',
        noClips: 'クリップなし'
      },
      controls: {
        label: '操作'
      },
      stats: {
        label: '状態',
        coins: 'コイン',
        distance: '移動距離',
        speed: '速度',
        paceLimited: '「{{clip}}」は歩幅が短いため、速度の上限は {{speed}} m/s です。モーションの振れ幅を大きくするか、走りのクリップを使うと速くなります。',
        clip: 'クリップ',
        fps: 'FPS',
        height: '高さ'
      },
      timing: {
        label: 'フレーム時間',
        none: 'プレイを始めるとここで計測します',
        tail: '今回 p95 {{p95}} · p99 {{p99}} · 最長 {{max}} ms',
        long: '50 ms 超 {{over50}} 回 · 100 ms 超 {{over100}} 回',
        run: '今回 {{seconds}} 秒 · {{frames}} フレーム · 平均 {{fps}} FPS',
        restart: '計測をやり直す'
      },
      restart: '最初からやり直す',
      static: {
        title: 'このバージョンにはモーションがありません',
        description: 'モデルは滑って前進します。歩かせるには、人型は「① リギング」、それ以外は「③ ニューロンリグ」を使ってください。',
        rigged: 'モデルは滑って前進します。モーションスタジオでモーションを追加してください。',
        go: 'リギングへ'
      },
      roles: {
        idle: '待機',
        walk: '歩行',
        run: '走り',
        jump: 'ジャンプ',
        action: 'アクション'
      },
      rolesHint: 'クリップ名で割り当て：',
      standIns: '{{names}}：同名の保存済みモーションを再生できないため、モデルファイル付属のクリップを使用しています。'
    }
  }
}
