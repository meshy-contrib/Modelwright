export const zh = {
  export: {
    title: '导出模型',
    subtitle_one: '{{count}} 个模型',
    subtitle_other: '{{count}} 个模型',
    format: {
      label: '格式',
      cloud: '云端',
      original: { name: '原始文件', hint: '按入库时的原样复制' },
      glb: { hint: '通用，引擎首选' },
      obj: { hint: '通用，无骨骼' },
      stl: { hint: '3D 打印' },
      ply: { hint: '扫描 / 点云工具' },
      fbx: { hint: 'DCC 与引擎' },
      usdz: { hint: '苹果 AR' },
      '3mf': { hint: '3D 打印（带颜色）' }
    },
    note: {
      local: '在本机转换为 {{format}}，仅导出 LOD0，不含碰撞体节点。',
      needsGlb: '此版本的主模型不是 GLB，无法在本机转换为 {{format}}。可改选「原始文件」。',
      needsGlbSome_one: '{{count}} 个模型的主模型不是 GLB，无法在本机转换为 {{format}}，将被跳过。',
      needsGlbSome_other: '{{count}} 个模型的主模型不是 GLB，无法在本机转换为 {{format}}，将被跳过。',
      rigged: '{{format}} 仅支持导出静态模型。带骨骼或动画的模型请导出为 GLB 或 FBX。',
      riggedSome_one: '{{count}} 个模型带骨骼或动画，无法导出为 {{format}}，将被跳过。',
      riggedSome_other: '{{count}} 个模型带骨骼或动画，无法导出为 {{format}}，将被跳过。',
      missing: '此版本没有 {{format}} 文件，需要由云端服务转换。',
      missingSome_one: '{{count}} 个模型没有 {{format}} 文件，将被跳过。可在工作台中打开并进行云端转换。',
      missingSome_other: '{{count}} 个模型没有 {{format}} 文件，将被跳过。可在工作台中逐个打开并进行云端转换。',
      gone: '此版本已不在资产库中，无法导出。',
      goneSome_one: '{{count}} 个版本已不在资产库中，将被跳过。',
      goneSome_other: '{{count}} 个版本已不在资产库中，将被跳过。'
    },
    target: {
      label_one: '要导出的 {{count}} 个模型',
      label_other: '要导出的 {{count}} 个模型',
      unnamed: '未知模型',
      copy: '原样复制',
      convert: '本机转换为 {{format}}',
      needsGlb: '跳过 · 主模型不是 GLB',
      rigged: '跳过 · 带骨骼或动画',
      missing: '跳过 · 无 {{format}} 文件',
      pending: '正在读取…',
      gone: '跳过 · 版本已删除',
      unknown: '导出时确定'
    },
    cloud: {
      title: '云端转换为 {{format}}',
      description: '转换后生成带 {{format}} 文件的新版本，完成后再导出。',
      notOffered: '{{provider}} 不支持转换为 {{format}}。',
      notOfferedRigged: '{{provider}} 无法将带骨骼的模型转换为 {{format}}。',
      submit: '开始转换为 {{format}}'
    },
    units: {
      label: '单位',
      m: '米',
      mm: '毫米'
    },
    upAxis: {
      label: '向上轴',
      y: 'Y 向上',
      z: 'Z 向上',
      hint: {
        y: '与 glTF 和 Unity 一致。',
        z: '切片软件和 CAD 的常用设置。'
      }
    },
    fileName: {
      label: '文件名',
      hint: '留空则使用引擎名称，无需填写扩展名。',
      placeholder: '文件名',
      preview: '将保存为 {{file}}。'
    },
    options: {
      folderPerAsset: '每个资产单独一个文件夹',
      textures: '同时导出外部贴图',
      texturesObj: 'OBJ 的贴图始终一并导出。',
      texturesNoneFormat: '{{format}} 不含贴图。',
      texturesNone: {
        single: '此版本没有单独的贴图文件。',
        several: '这些版本没有单独的贴图文件。'
      },
      thumbnail: '附带缩略图'
    },
    dest: {
      label: '导出到',
      hint: '文件夹不存在时自动创建，重名文件自动编号。',
      placeholder: '粘贴或选择文件夹，例如 D:\\Exports',
      pickTitle: '选择导出文件夹',
      required: '请填写导出文件夹。',
      notAbsolute: '请填写完整路径，例如 D:\\Exports。'
    },
    run: '导出',
    runMany_one: '导出 {{count}} 个',
    runMany_other: '导出 {{count}} 个',
    again: '继续导出',
    unsaved: '不包含尚未保存的改动。',
    failed: '导出失败',
    result: {
      done_one: '已导出 {{count}} 个文件',
      done_other: '已导出 {{count}} 个文件',
      nothing: '未导出任何文件',
      skipped_one: '已跳过 {{count}} 个模型。',
      skipped_other: '已跳过 {{count}} 个模型。',
      failed_one: '{{count}} 个模型导出失败：',
      failed_other: '{{count}} 个模型导出失败：',
      open: '打开文件夹',
      openFailed: '无法打开该文件夹',
      openFailedHint: '文件可能已被移动。可复制路径，在资源管理器中打开。',
      copyPath: '复制路径',
      pathCopied: '路径已复制',
      copyFailed: '复制路径失败，请手动选中上方路径复制。'
    }
  }
}

export const en: typeof zh = {
  export: {
    title: 'Export models',
    subtitle_one: '{{count}} model',
    subtitle_other: '{{count}} models',
    format: {
      label: 'Format',
      cloud: 'Cloud',
      original: { name: 'Original', hint: 'A copy of the stored file' },
      glb: { hint: 'Universal, best for engines' },
      obj: { hint: 'Universal, no skeleton' },
      stl: { hint: '3D printing' },
      ply: { hint: 'Scan / point-cloud tools' },
      fbx: { hint: 'DCC tools and engines' },
      usdz: { hint: 'Apple AR' },
      '3mf': { hint: '3D printing with color' }
    },
    note: {
      local: 'Converted to {{format}} on this machine: LOD0 only, without collider nodes.',
      needsGlb: 'The primary model of this version is not a GLB, so it cannot be converted to {{format}} locally. Choose “Original” instead.',
      needsGlbSome_one: '{{count}} model is skipped: its primary file is not a GLB and cannot be converted to {{format}} locally.',
      needsGlbSome_other: '{{count}} models are skipped: their primary files are not GLB and cannot be converted to {{format}} locally.',
      rigged: '{{format}} export only supports static models. Export rigged or animated models as GLB or FBX.',
      riggedSome_one: '{{count}} model is skipped: it is rigged or animated and cannot be exported as {{format}}.',
      riggedSome_other: '{{count}} models are skipped: they are rigged or animated and cannot be exported as {{format}}.',
      missing: 'This version has no {{format}} file. A cloud provider has to convert it.',
      missingSome_one: '{{count}} model has no {{format}} file and is skipped. Open it in the workspace to convert it in the cloud.',
      missingSome_other: '{{count}} models have no {{format}} file and are skipped. Open them in the workspace one by one to convert them in the cloud.',
      gone: 'This version is no longer in the library and cannot be exported.',
      goneSome_one: '{{count}} version is no longer in the library and is skipped.',
      goneSome_other: '{{count}} versions are no longer in the library and are skipped.'
    },
    target: {
      label_one: '{{count}} model to export',
      label_other: '{{count}} models to export',
      unnamed: 'Unknown model',
      copy: 'Copied as stored',
      convert: 'Converted to {{format}}',
      needsGlb: 'Skipped · not a GLB',
      rigged: 'Skipped · rigged or animated',
      missing: 'Skipped · no {{format}} file',
      pending: 'Reading…',
      gone: 'Skipped · version deleted',
      unknown: 'Decided on export'
    },
    cloud: {
      title: 'Convert to {{format}} in the cloud',
      description: 'Creates a new version with the {{format}} file. Export it once the conversion is done.',
      notOffered: '{{provider}} cannot convert to {{format}}.',
      notOfferedRigged: '{{provider}} cannot convert a rigged model to {{format}}.',
      submit: 'Convert to {{format}}'
    },
    units: {
      label: 'Units',
      m: 'Meters',
      mm: 'Millimeters'
    },
    upAxis: {
      label: 'Up axis',
      y: 'Y up',
      z: 'Z up',
      hint: {
        y: 'Same as glTF and Unity.',
        z: 'What slicers and CAD tools expect.'
      }
    },
    fileName: {
      label: 'File name',
      hint: 'Leave empty to use the engine name. No extension needed.',
      placeholder: 'File name',
      preview: 'Saved as {{file}}.'
    },
    options: {
      folderPerAsset: 'One folder per asset',
      textures: 'Also export external textures',
      texturesObj: 'OBJ textures are always exported with the model.',
      texturesNoneFormat: '{{format}} files have no textures.',
      texturesNone: {
        single: 'This version has no separate texture files.',
        several: 'These versions have no separate texture files.'
      },
      thumbnail: 'Include the thumbnail'
    },
    dest: {
      label: 'Export to',
      hint: 'A missing folder is created, and files with the same name get a number.',
      placeholder: 'Paste or choose a folder, e.g. D:\\Exports',
      pickTitle: 'Choose the export folder',
      required: 'Enter the export folder.',
      notAbsolute: 'Enter a full path, e.g. D:\\Exports.'
    },
    run: 'Export',
    runMany_one: 'Export {{count}}',
    runMany_other: 'Export {{count}}',
    again: 'Export again',
    unsaved: 'Unsaved changes are not included.',
    failed: 'The export failed',
    result: {
      done_one: '{{count}} file exported',
      done_other: '{{count}} files exported',
      nothing: 'Nothing was exported',
      skipped_one: '{{count}} model was skipped.',
      skipped_other: '{{count}} models were skipped.',
      failed_one: '{{count}} model could not be exported:',
      failed_other: '{{count}} models could not be exported:',
      open: 'Open folder',
      openFailed: 'Could not open this folder',
      openFailedHint: 'The file may have been moved. Copy the path and open it in Explorer.',
      copyPath: 'Copy path',
      pathCopied: 'Path copied',
      copyFailed: 'Could not copy the path. Select the path above and copy it manually.'
    }
  }
}

export const ja: typeof zh = {
  export: {
    title: 'モデルをエクスポート',
    subtitle_one: 'モデル {{count}} 件',
    subtitle_other: 'モデル {{count}} 件',
    format: {
      label: '形式',
      cloud: 'クラウド',
      original: {
        name: '元のファイル',
        hint: '保存されているファイルをそのままコピー'
      },
      glb: {
        hint: '汎用。エンジンに最適'
      },
      obj: {
        hint: '汎用。ボーンなし'
      },
      stl: {
        hint: '3D プリント用'
      },
      ply: {
        hint: 'スキャン / 点群ツール用'
      },
      fbx: {
        hint: 'DCC ツールとエンジン用'
      },
      usdz: {
        hint: 'Apple AR 用'
      },
      '3mf': {
        hint: '3D プリント用（カラー対応）'
      }
    },
    note: {
      local: 'この PC で {{format}} に変換します。LOD0 のみで、コライダーのノードは含みません。',
      needsGlb: 'このバージョンのメインモデルは GLB ではないため、この PC で {{format}} に変換できません。「元のファイル」を選んでください。',
      needsGlbSome_one: 'メインモデルが GLB ではないモデルが {{count}} 件あり、この PC で {{format}} に変換できないためスキップされます。',
      needsGlbSome_other: 'メインモデルが GLB ではないモデルが {{count}} 件あり、この PC で {{format}} に変換できないためスキップされます。',
      rigged: '{{format}} でエクスポートできるのは静的モデルのみです。ボーンやアニメーション付きのモデルは GLB か FBX でエクスポートしてください。',
      riggedSome_one: 'ボーンやアニメーション付きのモデルが {{count}} 件あり、{{format}} でエクスポートできないためスキップされます。',
      riggedSome_other: 'ボーンやアニメーション付きのモデルが {{count}} 件あり、{{format}} でエクスポートできないためスキップされます。',
      missing: 'このバージョンには {{format}} ファイルがありません。クラウドサービスでの変換が必要です。',
      missingSome_one: '{{format}} ファイルがないモデルが {{count}} 件あり、スキップされます。ワークスペースで開くとクラウドで変換できます。',
      missingSome_other: '{{format}} ファイルがないモデルが {{count}} 件あり、スキップされます。ワークスペースで 1 件ずつ開くとクラウドで変換できます。',
      gone: 'このバージョンはライブラリにないため、エクスポートできません。',
      goneSome_one: 'ライブラリにないバージョンが {{count}} 件あり、スキップされます。',
      goneSome_other: 'ライブラリにないバージョンが {{count}} 件あり、スキップされます。'
    },
    target: {
      label_one: 'エクスポートするモデル {{count}} 件',
      label_other: 'エクスポートするモデル {{count}} 件',
      unnamed: '不明なモデル',
      copy: 'そのままコピー',
      convert: '{{format}} に変換',
      needsGlb: 'スキップ · GLB ではありません',
      rigged: 'スキップ · 静的モデルではない',
      missing: 'スキップ · {{format}} ファイルなし',
      pending: '読み込み中…',
      gone: 'スキップ · バージョン削除済み',
      unknown: 'エクスポート時に決定'
    },
    cloud: {
      title: 'クラウドで {{format}} に変換',
      description: '{{format}} ファイル付きの新しいバージョンを作成します。完了後にエクスポートしてください。',
      notOffered: '{{provider}} は {{format}} への変換に対応していません。',
      notOfferedRigged: '{{provider}} は、ボーン付きのモデルを {{format}} に変換できません。',
      submit: '{{format}} への変換を開始'
    },
    units: {
      label: '単位',
      m: 'メートル',
      mm: 'ミリメートル'
    },
    upAxis: {
      label: '上方向の軸',
      y: 'Y が上',
      z: 'Z が上',
      hint: {
        y: 'glTF や Unity と同じです。',
        z: 'スライサーや CAD ツールの標準です。'
      }
    },
    fileName: {
      label: 'ファイル名',
      hint: '空欄の場合はエンジン名を使います。拡張子は不要です。',
      placeholder: 'ファイル名',
      preview: '{{file}} として保存します。'
    },
    options: {
      folderPerAsset: 'アセットごとにフォルダーを分ける',
      textures: '外部テクスチャも一緒にエクスポート',
      texturesObj: 'OBJ のテクスチャは常に一緒にエクスポートされます。',
      texturesNoneFormat: '{{format}} にはテクスチャが含まれません。',
      texturesNone: {
        single: 'このバージョンには別のテクスチャファイルがありません。',
        several: 'これらのバージョンには別のテクスチャファイルがありません。'
      },
      thumbnail: 'サムネイルを含める'
    },
    dest: {
      label: 'エクスポート先',
      hint: '存在しないフォルダーは自動で作成され、同名のファイルには番号が付きます。',
      placeholder: 'フォルダーを貼り付けるか選択（例：D:\\Exports）',
      pickTitle: 'エクスポート先のフォルダーを選択',
      required: 'エクスポート先のフォルダーを入力してください。',
      notAbsolute: 'D:\\Exports のように、フルパスを入力してください。'
    },
    run: 'エクスポート',
    runMany_one: '{{count}} 件をエクスポート',
    runMany_other: '{{count}} 件をエクスポート',
    again: '続けてエクスポート',
    unsaved: '保存していない変更は含まれません。',
    failed: 'エクスポートに失敗しました',
    result: {
      done_one: 'ファイル {{count}} 件をエクスポートしました',
      done_other: 'ファイル {{count}} 件をエクスポートしました',
      nothing: 'エクスポートされたファイルはありません',
      skipped_one: 'モデル {{count}} 件をスキップしました。',
      skipped_other: 'モデル {{count}} 件をスキップしました。',
      failed_one: 'モデル {{count}} 件をエクスポートできませんでした：',
      failed_other: 'モデル {{count}} 件をエクスポートできませんでした：',
      open: 'フォルダーを開く',
      openFailed: 'このフォルダーを開けませんでした',
      openFailedHint: 'ファイルが移動された可能性があります。パスをコピーして、エクスプローラーで開いてください。',
      copyPath: 'パスをコピー',
      pathCopied: 'パスをコピーしました',
      copyFailed: 'パスをコピーできませんでした。上のパスを選択して手動でコピーしてください。'
    }
  }
}
