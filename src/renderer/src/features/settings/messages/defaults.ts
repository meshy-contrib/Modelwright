export const zh = {
  title: '默认与一键',
  description: '新建生成任务时预选的预设，以及一键流程在生成后自动执行的步骤。',
  preset: {
    title: '默认预设',
    description: '生成面板中预选的组合。在面板中更改后，此处同步更新。',
    assetType: '资产类型',
    platform: '目标平台',
    style: '美术风格',
    result: '此预设的结果',
    resolveFailed: '无法计算预设结果',
    openTables: '调整预设表',
    stat: {
      tris: '三角面目标',
      trisRange: '{{min}}–{{max}}',
      texture: '贴图',
      px: '{{px}} 像素',
      topology: '拓扑',
      lod: 'LOD',
      lodNone: '无',
      lodLevels_one: '{{count}} 级',
      lodLevels_other: '{{count}} 级',
      lodRatio: '每级减至 {{percent}}',
      collider: '碰撞体',
      size: '真实尺寸',
      rig: '绑骨'
    }
  },
  oneClick: {
    title: '一键流程',
    description: '首页的拖图生成和生成面板中的「一键模式」按此处设置执行。',
    enabled: {
      label: '默认开启「一键模式」',
      hint: '仅影响生成面板，首页的拖图生成始终使用一键流程。'
    },
    postprocess: {
      label: '生成后在本地自动后处理',
      hint: '按预设减面、生成 LOD 和碰撞体，并统一轴心与尺寸。'
    },
    deliver: {
      label: '处理后自动发送到 Unity',
      hint: '将结果直接写入目标项目；编辑器已打开且已安装插件时将自动导入。'
    },
    project: {
      label: '目标项目',
      auto: '自动选择',
      autoDescription: '使用默认项目；未设置时，使用唯一打开 Unity 编辑器的项目',
      autoPinned: '当前为「{{name}}」，即「引擎」页的默认项目。',
      split: '一键生成将发送到「{{oneClick}}」，「引擎」页的默认项目为「{{pinned}}」。',
      useDefault: '改为「{{name}}」',
      autoEditor: '当前为「{{name}}」，即唯一打开 Unity 编辑器的项目。',
      autoNowhere: '当前没有可自动发送的项目，结果仅保存到资产库。请在「引擎」页设置默认项目，或在此指定。',
      missing: '找不到此项目',
      none: '尚未添加 Unity 项目，可在「引擎」页添加。',
      unsupported: '编辑器版本过低'
    }
  },
  confirm: {
    title: '花费与声明',
    cost: {
      label: '免确认额度',
      hint: '预计花费不超过此额度的任务将直接提交，超过时需先确认。填 0 表示凡消耗积分均需确认。',
      unit: '积分'
    },
    rights: {
      label: '内容使用权声明',
      text: '提交给云端服务的图片和文字应为你有权使用的内容。',
      on: '已确认。仅在提示词被判定存在 IP 风险时再次询问。',
      off: '尚未确认。下次使用需要密钥的服务生成时将请求确认。',
      switch: '记住我的确认'
    }
  }
}

export const en: typeof zh = {
  title: 'Defaults & one-click',
  description: 'The preset selected for new generation jobs, and the steps the one-click flow runs after a generation.',
  preset: {
    title: 'Default preset',
    description: 'The combination preselected in the generate panel. Changes made there update it here too.',
    assetType: 'Asset type',
    platform: 'Target platform',
    style: 'Art style',
    result: 'What this preset gives',
    resolveFailed: 'Could not work out the preset result',
    openTables: 'Edit the preset tables',
    stat: {
      tris: 'Triangle target',
      trisRange: '{{min}}–{{max}}',
      texture: 'Textures',
      px: '{{px}} px',
      topology: 'Topology',
      lod: 'LOD',
      lodNone: 'None',
      lodLevels_one: '{{count}} level',
      lodLevels_other: '{{count}} levels',
      lodRatio: '{{percent}} per level',
      collider: 'Collider',
      size: 'Real-world size',
      rig: 'Rig'
    }
  },
  oneClick: {
    title: 'One-click flow',
    description: 'The image drop zone on Home and “One-click mode” in the generate panel follow these settings.',
    enabled: {
      label: 'One-click mode on by default',
      hint: 'Applies to the generate panel. The drop zone on Home always uses the one-click flow.'
    },
    postprocess: {
      label: 'Post-process locally after generation',
      hint: 'Simplifies to the preset, builds LODs and colliders, and unifies pivot and size.'
    },
    deliver: {
      label: 'Send to Unity after processing',
      hint: 'Writes the result into the target project. If the editor is open with the plugin installed, it imports automatically.'
    },
    project: {
      label: 'Target project',
      auto: 'Choose automatically',
      autoDescription: 'Uses the default project; if none is set, the only project open in Unity',
      autoPinned: 'Currently “{{name}}”, the default project on the Engine page.',
      split: 'One-click jobs go to “{{oneClick}}”. The default project on the Engine page is “{{pinned}}”.',
      useDefault: 'Send to “{{name}}” instead',
      autoEditor: 'Currently “{{name}}”, the only project open in Unity.',
      autoNowhere:
        'There is no project to send to automatically, so results only go to the library. Set a default project on the Engine page, or choose one here.',
      missing: 'Project not found',
      none: 'No Unity project yet. Add one on the Engine page.',
      unsupported: 'Editor too old'
    }
  },
  confirm: {
    title: 'Cost and content rights',
    cost: {
      label: 'Submit without asking up to',
      hint: 'Jobs estimated at or below this amount are submitted right away; above it you are asked first. Enter 0 to be asked whenever credits are spent.',
      unit: 'credits'
    },
    rights: {
      label: 'Content-rights statement',
      text: 'Images and text sent to the cloud services must be content you have the right to use.',
      on: 'Confirmed. You are asked again only when a prompt is flagged as an IP risk.',
      off: 'Not confirmed yet. You are asked at the next generation with a provider that needs a key.',
      switch: 'Remember my confirmation'
    }
  }
}

export const ja: typeof zh = {
  title: 'デフォルトとワンクリック',
  description: '新しい生成タスクで最初に選ばれるプリセットと、生成後にワンクリックフローが自動で行う処理を設定します。',
  preset: {
    title: '既定のプリセット',
    description: '生成パネルで最初に選ばれている組み合わせです。パネルで変更すると、ここにも反映されます。',
    assetType: 'アセットの種類',
    platform: '対象プラットフォーム',
    style: 'アートスタイル',
    result: 'このプリセットの結果',
    resolveFailed: 'プリセットの結果を算出できませんでした',
    openTables: 'プリセット表を編集',
    stat: {
      tris: '三角ポリゴンの目標数',
      trisRange: '{{min}}–{{max}}',
      texture: 'テクスチャ',
      px: '{{px}} px',
      topology: 'トポロジー',
      lod: 'LOD',
      lodNone: 'なし',
      lodLevels_one: '{{count}} 段階',
      lodLevels_other: '{{count}} 段階',
      lodRatio: '1 段階ごとに {{percent}} に削減',
      collider: 'コライダー',
      size: '実寸サイズ',
      rig: 'リギング'
    }
  },
  oneClick: {
    title: 'ワンクリックフロー',
    description: 'ホームの画像ドロップ生成と、生成パネルの「ワンクリックモード」は、ここでの設定に従って実行されます。',
    enabled: {
      label: '「ワンクリックモード」を既定でオン',
      hint: '生成パネルにのみ適用されます。ホームの画像ドロップ生成は、常にワンクリックフローで実行されます。'
    },
    postprocess: {
      label: '生成後にローカルで後処理を自動実行',
      hint: 'プリセットに合わせてポリゴン削減、LOD とコライダーの作成、ピボットとサイズの統一を行います。'
    },
    deliver: {
      label: '処理後に Unity へ自動送信',
      hint: '結果を対象プロジェクトに直接書き込みます。エディターが開いていてプラグインが入っている場合は、自動でインポートされます。'
    },
    project: {
      label: '対象プロジェクト',
      auto: '自動で選択',
      autoDescription: '既定のプロジェクトを使います。設定されていない場合は、Unity エディターが開いている唯一のプロジェクトを使います',
      autoPinned: '現在は「{{name}}」です（「エンジン」ページの既定のプロジェクト）。',
      split: 'ワンクリック生成の送信先は「{{oneClick}}」、「エンジン」ページの既定のプロジェクトは「{{pinned}}」です。',
      useDefault: '「{{name}}」に変更',
      autoEditor: '現在は「{{name}}」です（Unity エディターが開いている唯一のプロジェクト）。',
      autoNowhere: '自動で送信できるプロジェクトがないため、結果はライブラリにのみ保存されます。「エンジン」ページで既定のプロジェクトを設定するか、ここで指定してください。',
      missing: 'このプロジェクトが見つかりません',
      none: 'Unity プロジェクトがまだありません。「エンジン」ページで追加できます。',
      unsupported: 'エディターのバージョンが古すぎます'
    }
  },
  confirm: {
    title: '費用とコンテンツの使用権',
    cost: {
      label: '確認なしで実行できる上限',
      hint: '見積もりがこの上限以内のタスクはそのまま送信し、超える場合は先に確認します。0 にすると、クレジットを使うときは必ず確認します。',
      unit: 'クレジット'
    },
    rights: {
      label: 'コンテンツの使用権に関する声明',
      text: 'クラウドサービスに送信する画像やテキストは、使用する権利のあるコンテンツである必要があります。',
      on: '確認済みです。プロンプトに IP リスクがあると判定された場合のみ、あらためて確認します。',
      off: '未確認です。API キーが必要なサービスで次に生成するときに確認します。',
      switch: '確認を記憶する'
    }
  }
}
