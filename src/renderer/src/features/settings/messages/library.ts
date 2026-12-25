export const zh = {
  title: '资产库',
  description: '模型文件、输入图片和缩略图均保存在此文件夹中，可以整体移动到其他硬盘。',
  storage: {
    title: '存储位置',
    portable: '便携版：数据目录与 exe 位于同一文件夹，删除整个文件夹即可卸载。',
    failed: '读取存储位置失败',
    size_one: '{{bytes}} · {{count}} 个文件',
    size_other: '{{bytes}} · {{count}} 个文件',
    absent: '不存在',
    total: '合计 {{bytes}}',
    sweep: '清理缓存与临时文件',
    sweptTitle: '已清理',
    swept: '已释放 {{bytes}}',
    sweepFailed: '清理失败',
    place: {
      library: { name: '资产库', what: '模型文件、输入图片、缩略图。可在下方更改位置。' },
      data: { name: '数据库与设置', what: '资产清单数据库（modelwright.db）、settings.json、已保存的密钥。' },
      logs: { name: '日志', what: 'main.log 和上一份日志。' },
      temp: { name: '临时文件', what: '组装结果、下载的文件等，启动时自动清理。' },
      profile: { name: '界面缓存', what: '界面使用的缓存与本地存储。' },
      bridge: { name: 'Unity 桥接文件', what: 'Unity 插件通过此文件（bridge.json）连接模匠。' }
    },
    erase: {
      button: '删除本机全部数据…',
      title: '删除本机全部数据并退出？',
      body: '以下位置将被清空，无法恢复。已发送、已导出的文件和你自行放入资产库文件夹的文件将保留。',
      typeToConfirm: '输入 {{word}} 确认：',
      typeExactly: '请准确输入 {{word}}',
      confirm: '删除并退出',
      failed: '无法开始删除'
    }
  },
  current: {
    title: '当前位置',
    reveal: '在资源管理器中显示',
    assets_one: '{{count}} 个资产',
    assets_other: '{{count}} 个资产',
    size: '占用 {{bytes}}',
    trashed_one: '回收站中有 {{count}} 个',
    trashed_other: '回收站中有 {{count}} 个',
    statsFailed: '读取资产统计失败'
  },
  location: {
    title: '程序所在文件夹中另有一个资产库',
    current: '当前使用：{{path}}',
    currentUnreachable: '当前使用：{{path}}（无法访问）',
    home: '程序所在文件夹中：{{path}}',
    counts: '资产库中的 {{total}} 个模型：两处都有 {{both}} 个，仅在当前位置 {{onlyCurrent}} 个，仅在程序所在文件夹 {{onlyHome}} 个，两处都没有 {{missing}} 个。',
    differing_one: '两处都有的模型中，{{count}} 个大小不同。',
    differing_other: '两处都有的模型中，{{count}} 个大小不同。',
    foreign: '未列入资产库的文件夹：当前位置 {{current}} 个，程序所在文件夹 {{home}} 个。',
    hint: '切换后，新文件写入所选的文件夹。',
    switch: '切换到程序所在文件夹中的资产库',
    keep: '保持当前位置',
    keepFailed: '无法保存选择'
  },
  records: {
    body: '资产清单（名称、标签、版本、发送记录）位于数据目录中，备份或更换电脑时需与此文件夹一并迁移。',
    open: '查看数据目录'
  },
  change: {
    title: '更改位置',
    description: '将资产库移动到其他位置，或改用已存放资产文件的文件夹。',
    path: '新位置',
    pathPlaceholder: '例如 D:\\Modelwright\\Library',
    browse: '浏览…',
    browseTitle: '选择资产库的新位置',
    browseFailed: '无法打开文件夹选择窗口',
    mode: {
      label: '现有资产处理方式',
      hint: '移动：新位置中不能已有资产库数据。切换：该位置须已存放现有资产的文件。',
      move: {
        title: '移动现有资产',
        description: '将所有文件复制到新位置，完成后清理原位置。'
      },
      switch: {
        title: '切换到该文件夹',
        description: '适用于已自行移动整个文件夹的情况，仅更改位置。'
      }
    },
    submit: '更改位置…',
    invalid: {
      relative: '请填写完整路径，例如 D:\\Modelwright\\Library',
      chars: '路径中包含 Windows 不允许的字符：{{chars}}',
      same: '与当前位置相同'
    },
    confirm: {
      moveTitle: '将资产库移动到新位置？',
      switchTitle: '切换到此文件夹？',
      from: '当前位置',
      to: '新位置',
      moveNote: '移动过程中无法生成、导入或删除资产。文件较多时需要几分钟，请勿关闭模匠。',
      switchNote: '原位置的文件将保留。',
      emptyTitle: '当前资产库为空',
      emptyBody: '该文件夹中已有的模型不会列入资产库。如需恢复备份，请退出模匠，并将备份的数据目录一并放回。',
      moveConfirm: '开始移动',
      switchConfirm: '切换'
    },
    running: {
      move: '正在移动文件，请勿关闭模匠…',
      switch: '正在切换…'
    },
    done: {
      move: '资产库已移动到新位置',
      switch: '资产库已切换到新位置',
      switchEmpty: {
        title: '已切换，资产库中暂无资产',
        body: '文件夹中原有的模型未列入资产库。如需找回，请一并恢复当时的数据目录。'
      }
    },
    failed: {
      move: '移动失败，资产库仍在原位置',
      switch: '切换失败，资产库仍在原位置',
      missingLocation: '找不到该位置：盘符不存在，或该磁盘当前未连接。'
    },
    openQueue: '查看任务'
  }
}

export const en: typeof zh = {
  title: 'Asset library',
  description: 'Model files, input images and thumbnails are kept in this folder. You can move it to another drive as a whole.',
  storage: {
    title: 'Storage locations',
    portable: 'Portable edition: the data folder is next to the exe. To uninstall, delete the whole folder.',
    failed: 'Could not read the storage locations',
    size_one: '{{bytes}} · {{count}} file',
    size_other: '{{bytes}} · {{count}} files',
    absent: 'not found',
    total: 'Total {{bytes}}',
    sweep: 'Clear caches and temporary files',
    sweptTitle: 'Cleared',
    swept: '{{bytes}} freed',
    sweepFailed: 'Could not clear the files',
    place: {
      library: { name: 'Asset library', what: 'Model files, input images, thumbnails. You can change the location below.' },
      data: { name: 'Database and settings', what: 'The asset database (modelwright.db), settings.json and the stored keys.' },
      logs: { name: 'Logs', what: 'main.log and the previous log.' },
      temp: { name: 'Temporary files', what: 'Assembly results, downloads and so on. Cleaned up at start.' },
      profile: { name: 'Interface cache', what: 'Caches and local storage of the interface.' },
      bridge: { name: 'Unity bridge file', what: 'The Unity plugin connects to Modelwright through this file (bridge.json).' }
    },
    erase: {
      button: 'Erase all data on this computer…',
      title: 'Erase all data on this computer and quit?',
      body: 'The locations below will be emptied. This cannot be undone. Files you sent, exported or put in the library folder yourself are kept.',
      typeToConfirm: 'Type {{word}} to confirm:',
      typeExactly: 'Type {{word}} exactly',
      confirm: 'Erase and quit',
      failed: 'Could not start erasing'
    }
  },
  current: {
    title: 'Current location',
    reveal: 'Show in Explorer',
    assets_one: '{{count}} asset',
    assets_other: '{{count}} assets',
    size: '{{bytes}} on disk',
    trashed_one: '{{count}} in the recycle bin',
    trashed_other: '{{count}} in the recycle bin',
    statsFailed: 'Could not read the library statistics'
  },
  location: {
    title: 'There is another asset library in the program folder',
    current: 'In use: {{path}}',
    currentUnreachable: 'In use: {{path}} (cannot be reached)',
    home: 'In the program folder: {{path}}',
    counts: 'Of the {{total}} models in the library, {{both}} are in both places, {{onlyCurrent}} only in the current location, {{onlyHome}} only in the program folder, {{missing}} in neither.',
    differing_one: '{{count}} of the models in both places differs in size.',
    differing_other: '{{count}} of the models in both places differ in size.',
    foreign: 'Folders not listed in the library: {{current}} in the current location, {{home}} in the program folder.',
    hint: 'After switching, new files are written to the chosen folder.',
    switch: 'Switch to the library in the program folder',
    keep: 'Keep the current location',
    keepFailed: 'Could not save the choice'
  },
  records: {
    body: 'The asset list (names, tags, versions, send history) is in the data folder. Back it up or move it together with this folder.',
    open: 'Show the data folder'
  },
  change: {
    title: 'Change location',
    description: 'Move the library somewhere else, or use a folder that already holds its files.',
    path: 'New location',
    pathPlaceholder: 'e.g. D:\\Modelwright\\Library',
    browse: 'Browse…',
    browseTitle: 'Choose the new library location',
    browseFailed: 'Could not open the folder dialog',
    mode: {
      label: 'Existing assets',
      hint: 'Move: the new location must not contain library data yet. Switch: the folder must already hold the files of the existing assets.',
      move: {
        title: 'Move the existing assets',
        description: 'Copies every file to the new location, then cleans up the old one.'
      },
      switch: {
        title: 'Switch to that folder',
        description: 'Use this if you have already moved the whole folder yourself. Only the location changes.'
      }
    },
    submit: 'Change location…',
    invalid: {
      relative: 'Enter a full path, e.g. D:\\Modelwright\\Library',
      chars: 'The path contains characters Windows does not allow: {{chars}}',
      same: 'This is the current location'
    },
    confirm: {
      moveTitle: 'Move the library to the new location?',
      switchTitle: 'Switch to this folder?',
      from: 'Current location',
      to: 'New location',
      moveNote: 'You cannot generate, import or delete assets during the move. With many files it takes a few minutes. Do not close Modelwright.',
      switchNote: 'The files in the old location are kept.',
      emptyTitle: 'The library is currently empty',
      emptyBody:
        'Models already in that folder will not be listed in the library. To restore a backup, quit Modelwright and put the backed-up data folder back as well.',
      moveConfirm: 'Start moving',
      switchConfirm: 'Switch'
    },
    running: {
      move: 'Moving files. Do not close Modelwright…',
      switch: 'Switching…'
    },
    done: {
      move: 'The library was moved to the new location',
      switch: 'The library now uses the new location',
      switchEmpty: {
        title: 'Switched. The library has no assets',
        body: 'Models that were already in the folder are not listed. To get them back, restore the data folder from that time as well.'
      }
    },
    failed: {
      move: 'The move failed. The library is still in the old location',
      switch: 'The switch failed. The library is still in the old location',
      missingLocation: 'Location not found: the drive does not exist or is not connected.'
    },
    openQueue: 'Show tasks'
  }
}

export const ja: typeof zh = {
  title: 'ライブラリ',
  description: 'モデルファイル、入力画像、サムネイルはこのフォルダーに保存されます。フォルダーごと別のドライブへ移動できます。',
  storage: {
    title: '保存場所',
    portable: 'ポータブル版：データフォルダーは exe と同じフォルダーにあります。フォルダーごと削除するとアンインストールできます。',
    failed: '保存場所を読み取れませんでした',
    size_one: '{{bytes}} · {{count}} 個のファイル',
    size_other: '{{bytes}} · {{count}} 個のファイル',
    absent: 'ありません',
    total: '合計 {{bytes}}',
    sweep: 'キャッシュと一時ファイルをクリーンアップ',
    sweptTitle: 'クリーンアップしました',
    swept: '{{bytes}} を解放しました',
    sweepFailed: 'クリーンアップできませんでした',
    place: {
      library: {
        name: 'ライブラリ',
        what: 'モデルファイル、入力画像、サムネイル。場所は下で変更できます。'
      },
      data: {
        name: 'データベースと設定',
        what: 'アセット一覧のデータベース（modelwright.db）、settings.json、保存済みの API キー。'
      },
      logs: {
        name: 'ログ',
        what: 'main.log と 1 つ前のログ。'
      },
      temp: {
        name: '一時ファイル',
        what: 'パーツの組み立て結果やダウンロードしたファイルなど。起動時に自動で整理されます。'
      },
      profile: {
        name: 'UI キャッシュ',
        what: 'UI が使うキャッシュとローカルストレージ。'
      },
      bridge: {
        name: 'Unity ブリッジファイル',
        what: 'Unity プラグインは、このファイル（bridge.json）を使って Modelwright に接続します。'
      }
    },
    erase: {
      button: 'この PC のすべてのデータを削除…',
      title: 'この PC のすべてのデータを削除して終了しますか？',
      body: '以下の場所を空にします。元に戻すことはできません。送信・エクスポートしたファイルと、ライブラリフォルダーに自分で入れたファイルは残ります。',
      typeToConfirm: '確認のため {{word}} と入力してください：',
      typeExactly: '{{word}} を正確に入力してください',
      confirm: '削除して終了',
      failed: '削除を開始できませんでした'
    }
  },
  current: {
    title: '現在の場所',
    reveal: 'エクスプローラーで表示',
    assets_one: '{{count}} 件のアセット',
    assets_other: '{{count}} 件のアセット',
    size: '使用容量 {{bytes}}',
    trashed_one: 'ごみ箱に {{count}} 件',
    trashed_other: 'ごみ箱に {{count}} 件',
    statsFailed: 'アセットの統計を読み取れませんでした'
  },
  location: {
    title: 'プログラムのフォルダーに別のライブラリがあります',
    current: '使用中：{{path}}',
    currentUnreachable: '使用中：{{path}}（アクセスできません）',
    home: 'プログラムのフォルダー内：{{path}}',
    counts: 'ライブラリの {{total}} 個のモデル：両方にあるもの {{both}} 個、使用中の場所のみ {{onlyCurrent}} 個、プログラムのフォルダーのみ {{onlyHome}} 個、どちらにもないもの {{missing}} 個。',
    differing_one: '両方にあるモデルのうち {{count}} 個はサイズが異なります。',
    differing_other: '両方にあるモデルのうち {{count}} 個はサイズが異なります。',
    foreign: 'ライブラリの一覧にないフォルダー：使用中の場所 {{current}} 個、プログラムのフォルダー {{home}} 個。',
    hint: '切り替えると、新しいファイルは選択したフォルダーに書き込まれます。',
    switch: 'プログラムのフォルダー内のライブラリに切り替える',
    keep: '現在の場所のままにする',
    keepFailed: '選択を保存できませんでした'
  },
  records: {
    body: 'アセット一覧（名前、タグ、バージョン、送信履歴）はデータフォルダーにあります。バックアップや PC の移行では、このフォルダーと一緒に移してください。',
    open: 'データフォルダーを表示'
  },
  change: {
    title: '場所を変更',
    description: 'ライブラリを別の場所へ移動するか、すでにファイルがあるフォルダーに切り替えます。',
    path: '新しい場所',
    pathPlaceholder: '例：D:\\Modelwright\\Library',
    browse: '参照…',
    browseTitle: 'ライブラリの新しい場所を選択',
    browseFailed: 'フォルダー選択ダイアログを開けませんでした',
    mode: {
      label: '既存のアセットの扱い',
      hint: '移動：新しい場所にライブラリのデータがないことが必要です。切り替え：既存のアセットのファイルがすでにあることが必要です。',
      move: {
        title: '既存のアセットを移動',
        description: 'すべてのファイルを新しい場所にコピーし、完了後に元の場所のファイルを削除します。'
      },
      switch: {
        title: 'そのフォルダーに切り替え',
        description: 'フォルダーごと自分で移動済みの場合に使います。場所だけを変更します。'
      }
    },
    submit: '場所を変更…',
    invalid: {
      relative: 'フルパスを入力してください。例：D:\\Modelwright\\Library',
      chars: 'パスに Windows で使えない文字が含まれています：{{chars}}',
      same: 'ここが現在の場所です'
    },
    confirm: {
      moveTitle: 'ライブラリを新しい場所に移動しますか？',
      switchTitle: 'このフォルダーに切り替えますか？',
      from: '現在の場所',
      to: '新しい場所',
      moveNote: '移動中は、アセットの生成、インポート、削除ができません。ファイルが多い場合は数分かかります。Modelwright を閉じないでください。',
      switchNote: '元の場所のファイルは残ります。',
      emptyTitle: '現在のライブラリは空です',
      emptyBody: 'そのフォルダーにすでにあるモデルは、ライブラリに表示されません。バックアップを復元するには、Modelwright を終了し、バックアップしたデータフォルダーも元の場所に戻してください。',
      moveConfirm: '移動を開始',
      switchConfirm: '切り替え'
    },
    running: {
      move: 'ファイルを移動しています。Modelwright を閉じないでください…',
      switch: '切り替え中…'
    },
    done: {
      move: 'ライブラリを新しい場所に移動しました',
      switch: 'ライブラリを新しい場所に切り替えました',
      switchEmpty: {
        title: '切り替えました。ライブラリにアセットはありません',
        body: 'フォルダー内にあったモデルはライブラリに表示されていません。元に戻すには、当時のデータフォルダーも復元してください。'
      }
    },
    failed: {
      move: '移動できませんでした。ライブラリは元の場所のままです',
      switch: '切り替えできませんでした。ライブラリは元の場所のままです',
      missingLocation: 'この場所にアクセスできません。ドライブが存在しないか、現在接続されていません。'
    },
    openQueue: 'タスクを表示'
  }
}
