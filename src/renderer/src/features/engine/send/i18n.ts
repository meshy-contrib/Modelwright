export const zh = {
  title: '发送到 Unity',
  subject_one: '{{count}} 个资产',
  subject_other: '{{count}} 个资产',
  description: {
    sending: '{{subject}} → {{project}} · 发送中',
    sent: '{{subject}} → {{project}}'
  },
  target: {
    title: '目标项目',
    unsupported: '编辑器版本过低，仅可写入文件',
    noPlugin: '未安装插件',
    closed: '未连接',
    openNotConnected: '已打开，插件未连接',
    showAll_one: '显示其余 {{count}} 个项目',
    showAll_other: '显示其余 {{count}} 个项目',
    add: '添加项目…',
    lost: {
      title: '找不到「{{project}}」',
      body: '该项目的文件夹已被移动或删除。请在下方选择项目后再发送。'
    },
    gone: {
      title: '原项目「{{project}}」已不在列表中',
      body: '请在下方另选项目，或将其加回列表。',
      movedBody: '原位置可能已是其他项目，请在下方选择目标项目。',
      notFoundTitle: '该项目中没有上次发送的模型',
      notFoundBody: '模型可能已在 Unity 中删除，或该位置已是其他项目。请选择目标项目。',
      readd: '加回列表',
      readdFailed: '将项目加回列表失败'
    },
    none: {
      openEngine: '前往引擎页'
    }
  },
  flying: {
    one: '「{{name}}」正在发送到 {{project}}',
    many_one: '{{count}} 个资产正在发送到 {{project}}',
    many_other: '{{count}} 个资产正在发送到 {{project}}',
    body: '再次发送将排在其后。',
    show: '查看进度'
  },
  options: {
    title: '发送方式',
    copyLabel: '更新原有副本或发送新副本',
    update: {
      title: '更新原有副本',
      description: '写回同一文件夹，保留 Unity 中的引用。'
    },
    copy: {
      title: '作为新副本发送',
      description: '写入新文件夹并使用新 GUID，保留原有副本。'
    },
    formatAutoPref: '自动：此项目优先使用 {{format}}。',
    override: {
      one: '此资产无法使用 {{format}}，本次改用 {{planned}}，原因见下方发送计划。',
      oneAsk: '此资产无法使用 {{format}}，请在下方发送计划中另选处理方式。',
      some_one: '{{count}} 个资产无法使用 {{format}}，将改用其他格式，已在发送计划中标出。',
      some_other: '{{count}} 个资产无法使用 {{format}}，将改用其他格式，已在发送计划中标出。'
    },
    more: '发送选项',
    fact: {
      place: '放入场景',
      noPlace: '不放入场景',
      collider: '碰撞体：{{collider}}',
      lod: 'LODGroup',
      focus: '发送后切换到 Unity'
    }
  },
  plan: {
    title: '发送计划',
    unnamed: '未命名资产',
    needsChoice: '待选格式',
    via: {
      'install-gltfast': '安装 glTFast 后以 GLB 发送',
      'cloud-fbx': '云端转为 FBX 后发送（消耗积分）',
      'local-obj': '本地导出 OBJ 后发送',
      'glb-generic': '按 GLB 发送，骨架为 Generic（不消耗积分）'
    },
    mode: {
      update: '更新已有',
      copy: '新副本',
      first: '首次发送'
    },
    version: {
      notCurrent: '将发送 v{{version}}，此资产的当前版本为 v{{current}}。',
      notCurrentGraded: '将发送 v{{version}}，此资产的当前版本为 v{{current}}（评级 {{grade}}）。',
      sendCurrent: '改发当前版本 v{{version}}',
      switched: '已改发当前版本 v{{version}}，原选择为 v{{asked}}。',
      sendAsked: '改回 v{{version}}'
    },
    override: {
      picked: '未按所选的 {{format}} 发送：{{why}}。',
      preferred: '未按项目偏好的 {{format}} 发送：{{why}}。',
      why: {
        no_fbx: '此资产没有 FBX 文件，也无法云端转换',
        rigged_obj: 'OBJ 无法包含骨骼和动画',
        no_obj: '此资产无法导出 OBJ',
        no_importer: '项目中没有 glTF 导入器',
        no_glb: '此资产没有 GLB 文件'
      }
    },
    failed: '无法为此资产生成发送计划',
    level: {
      B: '立即导入，生成材质和预制体，并放入当前场景。',
      BNoPlace: '立即导入，生成材质和预制体，不放入场景。',
      A1: '先写入文件，Unity 连接后按本次设置导入。如已退出模匠，则不放入场景。',
      A0: '文件写入项目，切换到 Unity 时按默认方式导入，不创建预制体。'
    },
    questionOnly: '请选择处理方式：',
    questionForOne: '请为「{{name}}」选择处理方式：',
    questionFor_one: '请为 {{names}} 等 {{count}} 个资产选择处理方式：',
    questionFor_other: '请为 {{names}} 等 {{count}} 个资产选择处理方式：',
    nameSeparator: '、'
  },
  progress: {
    background: '可以关闭此窗口，发送将在任务队列中继续。',
    step: {
      write: '写入文件',
      install: '安装 glTFast',
      notify: '通知编辑器',
      import: 'Unity 导入',
      importLater: 'Unity 稍后导入',
      refreshA1: '待 Unity 刷新后由插件导入',
      refreshA0: '待 Unity 自行导入'
    },
    queued: '排队中，前一个资产写入后开始。',
    converting: '正在云端转换为 FBX，完成后自动继续发送。',
    installing: 'Unity 正在下载并编译 glTFast，通常需要几分钟，完成后自动继续。',
    upgrading: '正在将项目中的模匠插件升级到 {{version}}，Unity 重新编译后继续发送。',
    deferred: '编辑器正在编译或处于播放模式，空闲后将自动导入。',
    writtenA1: '文件已写入，插件将在 Unity 下次刷新时导入。',
    writtenA0: '文件已写入，切换到 Unity 时按默认方式导入。',
    writtenB: '文件已写入，但未收到 Unity 的导入结果，将在 Unity 下次刷新时导入。',
    triangles: '{{n}} 三角面',
    attention: '请在任务队列中处理，处理后继续发送。',
    openQueue: '前往任务队列',
    failed: '发送失败',
    retry: '重试',
    createFailed: '创建发送任务失败',
    cancelled: '已取消，未写入文件。',
    cancelledWritten: '已停止等待。文件已写入项目，Unity 仍可能导入。',
    gaveUp: '已放弃发送，未写入文件。'
  },
  summary: {
    imported: '{{count}} 个已导入',
    written: '{{count}} 个已写入',
    running: '{{count}} 个进行中',
    question: '{{count}} 个待处理',
    failed: '{{count}} 个失败',
    cancelled: '{{count}} 个已取消'
  },
  footer: {
    send: '发送',
    sendAgain: '再次发送',
    back: '返回修改',
    pickTarget: '请先选择目标项目',
    sendCount: '发送 {{count}} 个',
    cost: '云端转换预计消耗 ≈ {{amount}}',
    costUnknown: '云端转换将消耗积分（金额未知）',
    choose: '请先选择处理方式',
    skipped: '{{count}} 个资产无法发送，将被跳过',
    history: '查看发送记录'
  }
}

export const en: typeof zh = {
  title: 'Send to Unity',
  subject_one: '{{count}} asset',
  subject_other: '{{count}} assets',
  description: {
    sending: '{{subject}} → {{project}} · sending',
    sent: '{{subject}} → {{project}}'
  },
  target: {
    title: 'Target project',
    unsupported: 'editor too old, files only',
    noPlugin: 'no plugin',
    closed: 'not connected',
    openNotConnected: 'open, plugin not connected',
    showAll_one: 'Show {{count}} more project',
    showAll_other: 'Show {{count}} more projects',
    add: 'Add a project…',
    lost: {
      title: '“{{project}}” can no longer be found',
      body: 'Its folder was moved or deleted. Pick a project below, then send.'
    },
    gone: {
      title: 'The original project “{{project}}” is no longer listed',
      body: 'Pick another project below, or add it back to the list.',
      movedBody: 'Its old location may now hold another project. Pick a target project below.',
      notFoundTitle: 'The model sent last time is not in this project',
      notFoundBody: 'It may have been deleted in Unity, or another project is at this location now. Pick the target project.',
      readd: 'Add it back',
      readdFailed: 'Could not add the project back'
    },
    none: {
      openEngine: 'Open the Engine page'
    }
  },
  flying: {
    one: '“{{name}}” is on its way to {{project}}',
    many_one: '{{count}} asset is on its way to {{project}}',
    many_other: '{{count}} assets are on their way to {{project}}',
    body: 'Sending again queues another one behind it.',
    show: 'Show progress'
  },
  options: {
    title: 'How to send',
    copyLabel: 'Update the existing delivery or send a new copy',
    update: {
      title: 'Update the existing one',
      description: 'Writes to the same folder and keeps references in Unity.'
    },
    copy: {
      title: 'Send as a new copy',
      description: 'Writes a new folder with new GUIDs and keeps the existing one.'
    },
    formatAutoPref: 'Auto: this project prefers {{format}}.',
    override: {
      one: 'This asset cannot be sent as {{format}}, so {{planned}} is used this time. The plan below says why.',
      oneAsk: 'This asset cannot be sent as {{format}}. Choose another way in the plan below.',
      some_one: '{{count}} asset cannot be sent as {{format}} and uses another format, as marked in the plan.',
      some_other: '{{count}} assets cannot be sent as {{format}} and use another format, as marked in the plan.'
    },
    more: 'Delivery options',
    fact: {
      place: 'placed in the scene',
      noPlace: 'not placed in the scene',
      collider: 'collider: {{collider}}',
      lod: 'LODGroup',
      focus: 'switches to Unity'
    }
  },
  plan: {
    title: 'The plan',
    unnamed: 'Unnamed asset',
    needsChoice: 'Format needed',
    via: {
      'install-gltfast': 'Sent as GLB after glTFast is installed',
      'cloud-fbx': 'Sent as FBX after a cloud conversion (costs credits)',
      'local-obj': 'Sent as OBJ, exported locally',
      'glb-generic': 'Sent as GLB with a Generic rig (no credits)'
    },
    mode: {
      update: 'Updates existing',
      copy: 'New copy',
      first: 'First send'
    },
    version: {
      notCurrent: 'This sends v{{version}}. The asset’s current version is v{{current}}.',
      notCurrentGraded: 'This sends v{{version}}. The asset’s current version is v{{current}} (grade {{grade}}).',
      sendCurrent: 'Send current v{{version}} instead',
      switched: 'Now sending the current version v{{version}} instead of v{{asked}}.',
      sendAsked: 'Back to v{{version}}'
    },
    override: {
      picked: 'Not sent as {{format}}, which you chose: {{why}}.',
      preferred: 'Not sent as {{format}}, which the project prefers: {{why}}.',
      why: {
        no_fbx: 'this asset has no FBX file and cannot be converted in the cloud',
        rigged_obj: 'OBJ cannot carry a skeleton or animations',
        no_obj: 'this asset cannot be exported as OBJ',
        no_importer: 'the project has no glTF importer',
        no_glb: 'this asset has no GLB file'
      }
    },
    failed: 'No plan could be made for this asset',
    level: {
      B: 'Imports now, creates materials and a prefab, and places it in the open scene.',
      BNoPlace: 'Imports now and creates materials and a prefab, without placing it in the scene.',
      A1: 'Files are written now and imported with these settings once Unity connects. If Modelwright has been closed, the model is not placed in the scene.',
      A0: 'Files go into the project, and Unity imports them its default way when you switch to it. No prefab is created.'
    },
    questionOnly: 'Choose how to send it:',
    questionForOne: 'Choose how to send “{{name}}”:',
    questionFor_one: 'Choose how to send {{names}} ({{count}} asset):',
    questionFor_other: 'Choose how to send {{names}} ({{count}} assets):',
    nameSeparator: ', '
  },
  progress: {
    background: 'You can close this window. The sends continue in the task queue.',
    step: {
      write: 'Write files',
      install: 'Install glTFast',
      notify: 'Notify editor',
      import: 'Unity imports',
      importLater: 'Unity imports later',
      refreshA1: 'Plugin imports after the next refresh',
      refreshA0: 'Unity imports on its own'
    },
    queued: 'Queued. It starts once the previous asset is written.',
    converting: 'Converting to FBX in the cloud. The send continues automatically when it is done.',
    installing: 'Unity is downloading and compiling glTFast, which usually takes a few minutes. The send then continues automatically.',
    upgrading: "Upgrading the project's Modelwright plugin to {{version}}. The send continues once Unity has recompiled.",
    deferred: 'The editor is compiling or in Play Mode. The import starts once it is ready.',
    writtenA1: 'The files are written. The plugin imports them at Unity’s next refresh.',
    writtenA0: 'The files are written. Unity imports them its default way when you switch to it.',
    writtenB: 'The files are written, but Unity did not report back. It imports them at its next refresh.',
    triangles: '{{n}} tris',
    attention: 'Resolve it in the task queue to continue this send.',
    openQueue: 'Open the task queue',
    failed: 'The send failed',
    retry: 'Retry',
    createFailed: 'Could not create the send task',
    cancelled: 'Canceled. No files were written.',
    cancelledWritten: 'Stopped waiting. The files are in the project and Unity may still import them.',
    gaveUp: 'The send was abandoned. No files were written.'
  },
  summary: {
    imported: '{{count}} imported',
    written: '{{count}} written',
    running: '{{count}} in progress',
    question: '{{count}} waiting for you',
    failed: '{{count}} failed',
    cancelled: '{{count}} canceled'
  },
  footer: {
    send: 'Send',
    sendAgain: 'Send again',
    back: 'Back to the plan',
    pickTarget: 'Pick a target project first',
    sendCount: 'Send {{count}}',
    cost: 'Cloud conversion: ≈ {{amount}}',
    costUnknown: 'The cloud conversion costs credits (amount unknown)',
    choose: 'Choose how to send first',
    skipped: 'Cannot be sent and will be skipped: {{count}}',
    history: 'Show delivery history'
  }
}

export const ja: typeof zh = {
  title: 'Unity に送信',
  subject_one: 'アセット {{count}} 件',
  subject_other: 'アセット {{count}} 件',
  description: {
    sending: '{{subject}} → {{project}} · 送信中',
    sent: '{{subject}} → {{project}}'
  },
  target: {
    title: '送信先のプロジェクト',
    unsupported: 'エディターが古いため、ファイルの書き込みのみ',
    noPlugin: 'プラグインなし',
    closed: '未接続',
    openNotConnected: '開いていますが、プラグイン未接続',
    showAll_one: '残り {{count}} 件のプロジェクトを表示',
    showAll_other: '残り {{count}} 件のプロジェクトを表示',
    add: 'プロジェクトを追加…',
    lost: {
      title: '「{{project}}」が見つからなくなりました',
      body: 'このプロジェクトのフォルダーが移動または削除されました。下からプロジェクトを選んでから送信してください。'
    },
    gone: {
      title: '元のプロジェクト「{{project}}」は一覧にありません',
      body: '下から別のプロジェクトを選ぶか、一覧に戻してください。',
      movedBody: '元の場所には別のプロジェクトがある可能性があります。下から送信先のプロジェクトを選んでください。',
      notFoundTitle: '前回送信したモデルがこのプロジェクトにありません',
      notFoundBody: 'Unity で削除されたか、この場所が別のプロジェクトになった可能性があります。送信先のプロジェクトを選んでください。',
      readd: '一覧に戻す',
      readdFailed: 'プロジェクトを一覧に戻せませんでした'
    },
    none: {
      openEngine: 'エンジンのページを開く'
    }
  },
  flying: {
    one: '「{{name}}」を {{project}} に送信しています',
    many_one: 'アセット {{count}} 件を {{project}} に送信しています',
    many_other: 'アセット {{count}} 件を {{project}} に送信しています',
    body: 'もう一度送信すると、その後に順番待ちで追加されます。',
    show: '進行状況を表示'
  },
  options: {
    title: '送信方法',
    copyLabel: '既存を更新するか、新しいコピーを送信するか',
    update: {
      title: '既存のものを更新',
      description: '同じフォルダーに書き戻し、Unity 内の参照を維持します。'
    },
    copy: {
      title: '新しいコピーとして送信',
      description: '新しいフォルダーに新しい GUID で書き込み、既存のものは残します。'
    },
    formatAutoPref: '自動：このプロジェクトは {{format}} を優先します。',
    override: {
      one: 'このアセットは {{format}} では送信できないため、今回は {{planned}} で送信します。理由は下の送信プランを参照してください。',
      oneAsk: 'このアセットは {{format}} では送信できません。下の送信プランで別の方法を選んでください。',
      some_one: '{{count}} 件のアセットは {{format}} では送信できず、別の形式で送信します。送信プランに印が付いています。',
      some_other: '{{count}} 件のアセットは {{format}} では送信できず、別の形式で送信します。送信プランに印が付いています。'
    },
    more: '送信オプション',
    fact: {
      place: 'シーンに配置',
      noPlace: 'シーンに配置しない',
      collider: 'コライダー：{{collider}}',
      lod: 'LODGroup',
      focus: '送信後に Unity に切り替え'
    }
  },
  plan: {
    title: '送信プラン',
    unnamed: '名前のないアセット',
    needsChoice: '形式の選択待ち',
    via: {
      'install-gltfast': 'glTFast をインストールしてから GLB で送信',
      'cloud-fbx': 'クラウドで FBX に変換してから送信（クレジットを消費）',
      'local-obj': 'ローカルで OBJ をエクスポートして送信',
      'glb-generic': 'GLB で送信、スケルトンは Generic（クレジット不要）'
    },
    mode: {
      update: '既存を更新',
      copy: '新しいコピー',
      first: '初回の送信'
    },
    version: {
      notCurrent: '送信するのは v{{version}} です。このアセットの現在のバージョンは v{{current}} です。',
      notCurrentGraded: '送信するのは v{{version}} です。このアセットの現在のバージョンは v{{current}}（評価 {{grade}}）です。',
      sendCurrent: '現在のバージョン v{{version}} を送信',
      switched: '現在のバージョン v{{version}} を送信します。選択していたのは v{{asked}} です。',
      sendAsked: 'v{{version}} に戻す'
    },
    override: {
      picked: '選択された {{format}} では送信しません：{{why}}。',
      preferred: 'プロジェクトが優先する {{format}} では送信しません：{{why}}。',
      why: {
        no_fbx: 'このアセットには FBX ファイルがなく、クラウド変換もできません',
        rigged_obj: 'OBJ ではボーンとアニメーションを含められません',
        no_obj: 'このアセットは OBJ にエクスポートできません',
        no_importer: 'プロジェクトに glTF インポーターがありません',
        no_glb: 'このアセットには GLB ファイルがありません'
      }
    },
    failed: 'このアセットの送信プランを作成できませんでした',
    level: {
      B: 'すぐにインポートしてマテリアルとプレハブを作成し、開いているシーンに配置します。',
      BNoPlace: 'すぐにインポートしてマテリアルとプレハブを作成します。シーンには配置しません。',
      A1: '先にファイルを書き込み、Unity の接続後に今回の設定でインポートします。Modelwright を終了した場合は、シーンに配置しません。',
      A0: 'ファイルをプロジェクトに書き込み、Unity に切り替えたときに標準の方法でインポートされます。プレハブは作成しません。'
    },
    questionOnly: '送信方法を選んでください：',
    questionForOne: '「{{name}}」の送信方法を選んでください：',
    questionFor_one: '{{names}} など {{count}} 件のアセットの送信方法を選んでください：',
    questionFor_other: '{{names}} など {{count}} 件のアセットの送信方法を選んでください：',
    nameSeparator: '、'
  },
  progress: {
    background: 'このウィンドウは閉じても構いません。送信はタスクキューで続行されます。',
    step: {
      write: 'ファイルを書き込み',
      install: 'glTFast をインストール',
      notify: 'エディターに通知',
      import: 'Unity でインポート',
      importLater: 'Unity が後でインポート',
      refreshA1: 'Unity の再読み込み後にプラグインがインポート',
      refreshA0: 'Unity が自動でインポート'
    },
    queued: '待機中です。前のアセットの書き込みが終わると開始します。',
    converting: 'クラウドで FBX に変換しています。完了すると自動で送信を続けます。',
    installing: 'Unity が glTFast をダウンロードしてコンパイルしています。通常は数分かかります。完了すると自動で送信を続けます。',
    upgrading: 'プロジェクトの Modelwright プラグインを {{version}} に更新しています。Unity の再コンパイルが終わると送信を続けます。',
    deferred: 'エディターがコンパイル中か Play モードです。空き次第、自動でインポートします。',
    writtenA1: 'ファイルを書き込みました。Unity の次回の再読み込み時にプラグインがインポートします。',
    writtenA0: 'ファイルを書き込みました。Unity に切り替えたときに標準の方法でインポートされます。',
    writtenB: 'ファイルを書き込みましたが、Unity からインポート結果が返ってきませんでした。Unity の次回の再読み込み時にインポートされます。',
    triangles: '{{n}} ポリゴン',
    attention: 'タスクキューで対応すると、送信を続行します。',
    openQueue: 'タスクキューを開く',
    failed: '送信に失敗しました',
    retry: '再試行',
    createFailed: '送信タスクを作成できませんでした',
    cancelled: 'キャンセルしました。ファイルは書き込まれていません。',
    cancelledWritten: '待機をやめました。ファイルはすでにプロジェクトにあり、Unity が引き続きインポートする場合があります。',
    gaveUp: '送信を中止しました。ファイルは書き込まれていません。'
  },
  summary: {
    imported: '{{count}} 件インポート済み',
    written: '{{count}} 件書き込み済み',
    running: '{{count}} 件実行中',
    question: '{{count}} 件が対応待ち',
    failed: '{{count}} 件失敗',
    cancelled: '{{count}} 件キャンセル済み'
  },
  footer: {
    send: '送信',
    sendAgain: '再送信',
    back: 'プランに戻る',
    pickTarget: '先に送信先のプロジェクトを選択',
    sendCount: '{{count}} 件を送信',
    cost: 'クラウド変換：約 {{amount}}',
    costUnknown: 'クラウド変換でクレジットを消費します（金額は不明）',
    choose: '先に送信方法を選択してください',
    skipped: '{{count}} 件は送信できないため、スキップされます',
    history: '送信履歴を表示'
  }
}
