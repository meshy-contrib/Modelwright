export const zh = {
  title_one: '后处理「{{name}}」',
  title_other: '后处理 {{count}} 个资产',
  description: '在本机处理，不消耗积分。每个结果保存为新版本。',
  from: {
    label: '处理对象',
    original: '原始版本',
    current: '当前版本',
    hint: {
      original: '从每个资产未经后处理的版本重新处理，保留更多细节。',
      current: '在每个资产的当前版本上继续处理。'
    }
  },
  plan: {
    title: '处理计划',
    run_one: '将处理 {{formatted}} 个',
    run_other: '将处理 {{formatted}} 个',
    skipped_one: '跳过 {{formatted}} 个',
    skipped_other: '跳过 {{formatted}} 个',
    loading: '正在计算处理计划…',
    failed: '处理计划读取失败',
    gone: '选中的资产已不在资产库中。',
    reads: '读取 v{{index}}',
    decimate: '{{from}} → {{to}} 三角面',
    keep: '{{value}} 三角面，不减面',
    same: '已是最新结果',
    sameDetail: 'v{{index}} 已是此组设置的结果',
    include: '仍然处理',
    includeLabel: '仍然处理「{{name}}」',
    skippedBadge: '跳过',
    skip: {
      not_gltf: 'FBX / OBJ 模型无法在本地后处理。',
      rigged: '带骨骼或动画的模型无法在本地后处理。',
      file_missing: '模型文件已不在资产库文件夹中。',
      busy: '此资产仍有任务在进行。',
      trashed: '此资产在回收站中。'
    }
  },
  start_one: '开始后处理',
  start_other: '开始后处理（{{formatted}} 个）',
  nothing: '没有可处理的资产',
  run: {
    progress: '已完成 {{done}} / {{total}}',
    working: '正在处理…',
    closeHint: '可以关闭此窗口，处理将在任务队列中继续。',
    creating: '正在加入队列…',
    queued: '排队中',
    notCreated: '无法开始：{{reason}}',
    failed: '处理失败：{{reason}}',
    cancelled: '已取消',
    noVersion: '未生成新版本',
    made: '新版本 v{{index}}',
    triangles: '{{from}} → {{to}} 三角面',
    missed: '未达到目标 {{target}}',
    reading: '正在读取结果…'
  },
  done: {
    made_one: '已生成 {{formatted}} 个新版本',
    made_other: '已生成 {{formatted}} 个新版本',
    none: '未生成新版本',
    gradeUp_one: '{{count}} 个评级提升',
    gradeUp_other: '{{count}} 个评级提升',
    gradeSame_one: '{{count}} 个评级不变',
    gradeSame_other: '{{count}} 个评级不变',
    // A → B: all checks pass, some after an automatic repair
    gradeFixed_one: '{{count}} 个评级为 B（已自动修复）',
    gradeFixed_other: '{{count}} 个评级为 B（已自动修复）',
    gradeDown_one: '{{count}} 个评级下降',
    gradeDown_other: '{{count}} 个评级下降',
    failed_one: '{{count}} 个未完成',
    failed_other: '{{count}} 个未完成',
    separator: '，',
    missedTitle_one: '{{count}} 个未达到目标面数',
    missedTitle_other: '{{count}} 个未达到目标面数',
    missedBody: '在形变容差内无法减到预算，可放宽一档容差后重新处理。',
    missedWidest: '形变容差已为最大档。如需更少面数，请在工作台使用「重拓扑」。',
    widen_one: '放宽容差重新处理 {{count}} 个',
    widen_other: '放宽容差重新处理 {{count}} 个',
    back: '返回设置',
    finish: '完成'
  },
  refused: {
    named: '因「{{name}}」，本次后处理未开始',
    plain: '本次后处理未开始'
  }
}

export const en: typeof zh = {
  title_one: 'Post-process “{{name}}”',
  title_other: 'Post-process {{count}} assets',
  description: 'Runs on this computer and costs no credits. Each result is saved as a new version.',
  from: {
    label: 'Start from',
    original: 'Unprocessed version',
    current: 'Current version',
    hint: {
      original: 'Starts again from each asset’s version before post-processing and keeps more detail.',
      current: 'Continues from each asset’s current version.'
    }
  },
  plan: {
    title: 'Plan',
    run_one: '{{formatted}} to process',
    run_other: '{{formatted}} to process',
    skipped_one: '{{formatted}} skipped',
    skipped_other: '{{formatted}} skipped',
    loading: 'Working out the plan…',
    failed: 'Could not read the plan',
    gone: 'The selected assets are no longer in the library.',
    reads: 'Reads v{{index}}',
    decimate: '{{from}} → {{to}} tris',
    keep: '{{value}} tris, not reduced',
    same: 'Already up to date',
    sameDetail: 'v{{index}} is already the result of these settings',
    include: 'Process anyway',
    includeLabel: 'Process “{{name}}” anyway',
    skippedBadge: 'Skipped',
    skip: {
      not_gltf: 'FBX / OBJ models cannot be post-processed locally.',
      rigged: 'Models with bones or animation cannot be post-processed locally.',
      file_missing: 'The model file is no longer in the library folder.',
      busy: 'A task is still working on this asset.',
      trashed: 'This asset is in the recycle bin.'
    }
  },
  start_one: 'Start post-processing',
  start_other: 'Start post-processing ({{formatted}})',
  nothing: 'Nothing to process',
  run: {
    progress: '{{done}} of {{total}} done',
    working: 'Processing…',
    closeHint: 'You can close this window. Processing continues in the task queue.',
    creating: 'Adding to the queue…',
    queued: 'Queued',
    notCreated: 'Could not start: {{reason}}',
    failed: 'Failed: {{reason}}',
    cancelled: 'Canceled',
    noVersion: 'No new version was made',
    made: 'New version v{{index}}',
    triangles: '{{from}} → {{to}} tris',
    missed: 'short of the target of {{target}}',
    reading: 'Reading the result…'
  },
  done: {
    made_one: '{{formatted}} new version made',
    made_other: '{{formatted}} new versions made',
    none: 'No new version was made',
    gradeUp_one: '{{count}} grade improved',
    gradeUp_other: '{{count}} grades improved',
    gradeSame_one: '{{count}} grade unchanged',
    gradeSame_other: '{{count}} grades unchanged',
    gradeFixed_one: '{{count}} now graded B (auto-fixed)',
    gradeFixed_other: '{{count}} now graded B (auto-fixed)',
    gradeDown_one: '{{count}} grade dropped',
    gradeDown_other: '{{count}} grades dropped',
    failed_one: '{{count}} not completed',
    failed_other: '{{count}} not completed',
    separator: ', ',
    missedTitle_one: '{{count}} did not reach its triangle target',
    missedTitle_other: '{{count}} did not reach their triangle target',
    missedBody: 'The budget is out of reach within the shape tolerance. Widen it by one step and process again.',
    missedWidest: 'The shape tolerance is already at its widest. For fewer triangles, use “Remesh” in the workspace.',
    widen_one: 'Widen the tolerance and process it again',
    widen_other: 'Widen the tolerance and process these {{count}} again',
    back: 'Back to the settings',
    finish: 'Done'
  },
  refused: {
    named: 'Post-processing was not started because of “{{name}}”',
    plain: 'Post-processing was not started'
  }
}

export const ja: typeof zh = {
  title_one: '「{{name}}」を後処理',
  title_other: 'アセット {{count}} 件を後処理',
  description: 'この PC 上で処理し、クレジットは消費しません。結果はそれぞれ新しいバージョンとして保存されます。',
  from: {
    label: '処理の対象',
    original: '処理前のバージョン',
    current: '現在のバージョン',
    hint: {
      original: '各アセットの後処理前のバージョンから処理し直すため、ディテールが多く残ります。',
      current: '各アセットの現在のバージョンに続けて処理します。'
    }
  },
  plan: {
    title: '処理計画',
    run_one: '{{formatted}} 件を処理',
    run_other: '{{formatted}} 件を処理',
    skipped_one: '{{formatted}} 件をスキップ',
    skipped_other: '{{formatted}} 件をスキップ',
    loading: '処理計画を作成中…',
    failed: '処理計画を読み込めませんでした',
    gone: '選択したアセットはライブラリにありません。',
    reads: 'v{{index}} を読み込み',
    decimate: '{{from}} → {{to}} ポリゴン',
    keep: '{{value}} ポリゴン。削減しません',
    same: 'すでに最新の結果です',
    sameDetail: 'v{{index}} はすでにこの設定の結果です',
    include: 'それでも処理する',
    includeLabel: '「{{name}}」をそれでも処理する',
    skippedBadge: 'スキップ',
    skip: {
      not_gltf: 'FBX / OBJ モデルはローカルで後処理できません。',
      rigged: 'ボーンやアニメーションを持つモデルは、ローカルで後処理できません。',
      file_missing: 'モデルファイルがライブラリのフォルダーにありません。',
      busy: 'このアセットはまだタスクの実行中です。',
      trashed: 'このアセットはごみ箱にあります。'
    }
  },
  start_one: '後処理を開始',
  start_other: '後処理を開始（{{formatted}} 件）',
  nothing: '処理できるアセットがありません',
  run: {
    progress: '{{total}} 件中 {{done}} 件完了',
    working: '処理中…',
    closeHint: 'このウィンドウは閉じても構いません。処理はタスクキューで続行されます。',
    creating: 'キューに追加中…',
    queued: '待機中',
    notCreated: '開始できませんでした：{{reason}}',
    failed: '処理に失敗しました：{{reason}}',
    cancelled: 'キャンセル済み',
    noVersion: '新しいバージョンは作成されませんでした',
    made: '新しいバージョン v{{index}}',
    triangles: '{{from}} → {{to}} ポリゴン',
    missed: '目標の {{target}} に届きませんでした',
    reading: '結果を読み込み中…'
  },
  done: {
    made_one: '新しいバージョンを {{formatted}} 件作成しました',
    made_other: '新しいバージョンを {{formatted}} 件作成しました',
    none: '新しいバージョンは作成されませんでした',
    gradeUp_one: '評価が上がったもの {{count}} 件',
    gradeUp_other: '評価が上がったもの {{count}} 件',
    gradeSame_one: '評価が変わらなかったもの {{count}} 件',
    gradeSame_other: '評価が変わらなかったもの {{count}} 件',
    gradeFixed_one: '評価が B になったもの {{count}} 件（自動修復済み）',
    gradeFixed_other: '評価が B になったもの {{count}} 件（自動修復済み）',
    gradeDown_one: '評価が下がったもの {{count}} 件',
    gradeDown_other: '評価が下がったもの {{count}} 件',
    failed_one: '{{count}} 件は未完了です',
    failed_other: '{{count}} 件は未完了です',
    separator: '、',
    missedTitle_one: '{{count}} 件は目標のポリゴン数まで削減できませんでした',
    missedTitle_other: '{{count}} 件は目標のポリゴン数まで削減できませんでした',
    missedBody: '変形の許容誤差の範囲では予算まで削減できませんでした。許容誤差を 1 段階広げて処理し直せます。',
    missedWidest: '変形の許容誤差はすでに最大です。さらに減らすには、ワークスペースの「リトポロジー」を使ってください。',
    widen_one: '許容誤差を広げてこの {{count}} 件をもう一度処理',
    widen_other: '許容誤差を広げてこの {{count}} 件をもう一度処理',
    back: '設定に戻る',
    finish: '完了'
  },
  refused: {
    named: '「{{name}}」が原因で、後処理を開始できませんでした',
    plain: '後処理を開始できませんでした'
  }
}
