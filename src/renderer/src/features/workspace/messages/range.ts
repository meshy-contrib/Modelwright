// 靶场, words shared with the 试机场 are in `playground`

export const zh = {
  range: {
    canvasLabel: '靶场：用鼠标和键盘操控当前模型射击',
    hud: {
      title: '靶场',
      score: '{{score}} 分',
      hits: '命中 {{hits}} / {{shots}} · {{accuracy}}%',
      kills: '击倒哨兵 {{kills}}',
      targets: '靶 {{up}} / {{total}}',
      enemies: '哨兵 {{count}}',
      time: '{{seconds}} s',
      health: '生命',
      reloading: '装填中…',
      blade: '近战',
      aiming: '瞄准',
      aimMode: '备战',
      hip: '自由移动',
      clickToStart: '点击画面开始，Esc 释放鼠标并暂停',
      paused: '已暂停 · 点击画面继续',
      lockPending: '正在接管鼠标…',
      lockRefused: '无法接管鼠标，请再次点击画面',
      runOn: '奔跑（Shift 切回行走）',
      runOnFastWalk: '快走（无奔跑动作，Shift 切回行走）',
      runOffFastWalk: '行走（无奔跑动作，Shift 切快走）',
      runOff: '行走（Shift 切奔跑）',
      dead: '已倒下',
      respawn: '{{seconds}} 秒后在起点复活 · 按 T 立即重新开始'
    },
    keys: {
      look: '移动鼠标旋转视角，Esc 释放鼠标并暂停',
      fire: '左键 / J 开火',
      aim: '按住右键瞄准、侧移并放大',
      reload: '装填',
      weapon: '切换武器',
      wheel: '滚轮切换',
      melee: '近战挥击',
      restart: '重新开始',
      move: '自由移动时角色朝向移动方向，开火或瞄准时朝向准星'
    },
    panel: {
      static: '人形模型请先使用「① 绑骨」，再在动作设计台导入 Mixamo 的持枪动作。',
      motionsFailed: { title: '无法读取动作文件' },
      missing: {
        title: '缺少射击类动作',
        description: '缺少：{{roles}}。可在动作设计台导入 Mixamo 的 Rifle Aiming Idle、Firing Rifle、Reloading、Strafe Left / Right、Stabbing。',
        go: '前往动作设计台'
      },
      roles: { idle: '待机', walk: '行走', run: '奔跑', back: '后退', strafeLeft: '左侧移', strafeRight: '右侧移', jump: '跳跃', aim: '持枪待机', fire: '开火', reload: '装填', melee: '近战', hit: '受击', death: '倒地' },
      weapons: { label: '武器架' },
      training: {
        label: '训练设置',
        bots: 'AI 哨兵',
        botsHint: '哨兵会持续出现，并靠近攻击。',
        invincible: '人物无敌'
      },
      stats: {
        score: '得分',
        accuracy: '命中',
        downed: '击倒靶',
        kills: '击倒哨兵',
        deaths: '倒下次数',
        bestRing: '最佳环数',
        time: '用时'
      },
      restart: '重新开始'
    }
  }
}

export const en: typeof zh = {
  range: {
    canvasLabel: 'Shooting range: aim and shoot with the mouse and keyboard',
    hud: {
      title: 'Range',
      score: '{{score}} pts',
      hits: 'Hits {{hits}} / {{shots}} · {{accuracy}}%',
      kills: 'Sentries down {{kills}}',
      targets: 'Targets {{up}} / {{total}}',
      enemies: 'Sentries {{count}}',
      time: '{{seconds}} s',
      health: 'Health',
      reloading: 'Reloading…',
      blade: 'Melee',
      aiming: 'Aiming',
      aimMode: 'Ready',
      hip: 'Free move',
      clickToStart: 'Click the stage to start; Esc releases the mouse and pauses',
      paused: 'Paused · click the stage to continue',
      lockPending: 'Capturing the mouse…',
      lockRefused: 'Could not capture the mouse. Click the stage again.',
      runOn: 'Running (Shift walks)',
      runOnFastWalk: 'Fast walk (no run clip, Shift walks)',
      runOffFastWalk: 'Walking (no run clip, Shift walks faster)',
      runOff: 'Walking (Shift runs)',
      dead: 'You went down',
      respawn: 'Back at the start in {{seconds}} s · T restarts now'
    },
    keys: {
      look: 'Move the mouse to look around; Esc releases it and pauses',
      fire: 'Left button / J fires',
      aim: 'Hold the right button to aim, strafe and zoom',
      reload: 'reload',
      weapon: 'weapon',
      wheel: 'wheel cycles',
      melee: 'melee swing',
      restart: 'restart',
      move: 'The character faces the way it walks, and the crosshair when shooting or aiming'
    },
    panel: {
      static: 'Rig a humanoid with “① Rig”, then import Mixamo gun motions in the motion studio.',
      motionsFailed: { title: 'Could not read the motion file' },
      missing: {
        title: 'No shooter clips',
        description: 'Missing: {{roles}}. You can import Mixamo’s Rifle Aiming Idle, Firing Rifle, Reloading, Strafe Left / Right and Stabbing in the motion studio.',
        go: 'Open the motion studio'
      },
      roles: { idle: 'idle', walk: 'walk', run: 'run', back: 'walk back', strafeLeft: 'strafe left', strafeRight: 'strafe right', jump: 'jump', aim: 'gun idle', fire: 'fire', reload: 'reload', melee: 'melee', hit: 'hit', death: 'death' },
      weapons: { label: 'Weapon rack' },
      training: {
        label: 'Training',
        bots: 'AI sentries',
        botsHint: 'Sentries keep appearing and close in to attack.',
        invincible: 'Invincible'
      },
      stats: {
        score: 'Score',
        accuracy: 'Hits',
        downed: 'Targets down',
        kills: 'Sentries down',
        deaths: 'Deaths',
        bestRing: 'Best ring',
        time: 'Time'
      },
      restart: 'Restart'
    }
  }
}

export const ja: typeof zh = {
  range: {
    canvasLabel: '射撃場：マウスとキーボードで現在のモデルを操作して射撃',
    hud: {
      title: '射撃場',
      score: '{{score}} 点',
      hits: '命中 {{hits}} / {{shots}} · {{accuracy}}%',
      kills: 'センチネル撃破 {{kills}}',
      targets: '的 {{up}} / {{total}}',
      enemies: 'センチネル {{count}}',
      time: '{{seconds}} s',
      health: '体力',
      reloading: 'リロード中…',
      blade: '近接',
      aiming: '照準中',
      aimMode: '構え',
      hip: '自由移動',
      clickToStart: '画面をクリックして開始、Esc でマウスを解放して一時停止',
      paused: '一時停止中 · 画面をクリックして再開',
      lockPending: 'マウスを取り込み中…',
      lockRefused: 'マウスを取り込めませんでした。もう一度画面をクリックしてください。',
      runOn: '走り（Shift で歩行に戻す）',
      runOnFastWalk: '早歩き（走りのクリップなし。Shift で歩行に戻す）',
      runOffFastWalk: '歩行（走りのクリップなし。Shift で早歩き）',
      runOff: '歩行（Shift で走りに切り替え）',
      dead: '倒されました',
      respawn: '{{seconds}} 秒後にスタート地点で復活 · T で今すぐやり直し'
    },
    keys: {
      look: 'マウスの移動で視点を回転、Esc でマウスを解放して一時停止',
      fire: '左ボタン / J で発砲',
      aim: '右ボタンを押している間は照準、横移動、ズーム',
      reload: 'リロード',
      weapon: '武器切り替え',
      wheel: 'ホイールで切り替え',
      melee: '近接攻撃',
      restart: 'やり直し',
      move: '自由移動中は進行方向を向き、発砲中や照準中は照準の方を向きます'
    },
    panel: {
      static: '人型モデルは「① リギング」でリギングし、モーションスタジオで Mixamo の銃のモーションをインポートしてください。',
      motionsFailed: { title: 'モーションファイルを読み込めませんでした' },
      missing: {
        title: '射撃用のモーションがありません',
        description: '不足：{{roles}}。モーションスタジオで Mixamo の Rifle Aiming Idle、Firing Rifle、Reloading、Strafe Left / Right、Stabbing をインポートできます。',
        go: 'モーションスタジオへ'
      },
      roles: {
        idle: '待機',
        walk: '歩行',
        run: '走り',
        back: '後退',
        strafeLeft: '左横移動',
        strafeRight: '右横移動',
        jump: 'ジャンプ',
        aim: '銃を構えた待機',
        fire: '発砲',
        reload: 'リロード',
        melee: '近接',
        hit: '被弾',
        death: 'ダウン'
      },
      weapons: { label: '武器ラック' },
      training: {
        label: 'トレーニング設定',
        bots: 'AI センチネル',
        botsHint: 'センチネルが出現し続け、近づいて攻撃します。',
        invincible: 'キャラクター無敵'
      },
      stats: {
        score: 'スコア',
        accuracy: '命中',
        downed: '撃破した的',
        kills: 'センチネル撃破',
        deaths: '倒された回数',
        bestRing: '最高リング',
        time: '時間'
      },
      restart: 'やり直し'
    }
  }
}
