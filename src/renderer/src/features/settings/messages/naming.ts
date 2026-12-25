export const zh = {
  title: '命名规范',
  description: '发送到 Unity 的文件夹和文件按此处的规则命名。',
  preset: {
    label: '规范',
    'modelwright-default': { title: '模匠默认', description: '不加前缀，后缀写全称：Crate_BaseColor.png' },
    'unity-style-guide': { title: 'Unity Style Guide', description: '按类型加前缀，后缀用缩写：SM_Crate.glb、T_Crate_BC.png' },
    custom: { title: '自定义', description: '自行设定每一项。修改下方任一项都会切换到此规范。' },
    replaced: '已切换为「{{name}}」，原有的自定义规则已被替换',
    undo: '撤销'
  },
  fields: {
    title: '规则',
    prefixes: '文件名前缀',
    staticMeshPrefix: '静态网格',
    skeletalMeshPrefix: '骨骼网格',
    texturePrefix: '贴图',
    suffixes: '贴图后缀',
    baseColor: '基础色',
    normal: '法线',
    mask: '遮罩',
    emission: '自发光',
    folderPattern: '文件夹命名',
    // {Slug} is the 引擎名称, pinyin for a Chinese name
    folderHint: '占位符：{Slug} 资产的引擎名称 · {id6} 六位短 ID · {Category} 资产类型对应的分类目录 · {Folder} 资产所在的资产库文件夹（未归类时省略）。使用 / 可分出多级目录。',
    maxPathLength: '路径长度上限',
    maxPathHint: '项目内的相对路径（含 .meta）超过此长度时无法发送。目录层级较深的项目可适当调小。',
    chars: '字符',
    empty: '无'
  },
  rule: {
    prefixHint: '仅可使用英文字母、数字和 _ . -，每项最多 {{max}} 个字符；留空表示不加前缀。',
    suffixHint: '仅可使用英文字母、数字和 _ . -，每项最多 {{max}} 个字符。',
    charset: '不能使用{{chars}}：仅可使用英文字母、数字、下划线 _、点 . 和连字符 -。',
    space: '空格',
    quoted: '「{{char}}」',
    tooLong: '过长：最多 {{max}} 个字符，当前为 {{length}} 个。',
    suffixClash: '{{roles}}的后缀相同，写入时后一张将自动加上 _2。请使用不同的后缀。',
    and: '和',
    folderRequired: '文件夹命名不能为空',
    folderTooLong: '过长：最多 {{max}} 个字符，当前为 {{length}} 个。',
    folderChars: '不能使用{{chars}}：仅可使用英文字母、数字、_ - / 和占位符。',
    folderPlaceholder: '无法识别的占位符 {{names}}：仅支持 {Slug}、{id6}、{Category}、{Folder}。',
    folderEmptyLevel: '不能以 / 开头或结尾，也不能连续使用两个 /。'
  },
  preview: {
    title: '预览',
    sample: '示例资产名',
    root: '导入目录',
    static: '静态模型',
    riggedNote: '带骨骼的模型改用',
    sidecar: '清单',
    prefab: '插件生成',
    renamed: '{{role}} · 重名',
    longest: '最长路径 {{length}} / {{max}} 个字符',
    longestNote: '含 Unity 为每个文件生成的 .meta',
    over: '超出上限：此类资产将无法发送。请缩短名称，或调大上限。',
    fixed: 'LOD 节点名和清单文件名固定。预制体以资产的引擎名称命名，不加前缀。',
    meshPrefixDot: '模型前缀中的点 . 将在写入时移除。'
  }
}

export const en: typeof zh = {
  title: 'Naming',
  description:
    'Folders and files sent to Unity are named by these rules.',
  preset: {
    label: 'Convention',
    'modelwright-default': { title: 'Modelwright default', description: 'No prefixes, full-word suffixes: Crate_BaseColor.png' },
    'unity-style-guide': { title: 'Unity Style Guide', description: 'Type prefixes and short suffixes: SM_Crate.glb, T_Crate_BC.png' },
    custom: { title: 'Custom', description: 'Set every part yourself. Changing anything below switches to this convention.' },
    replaced: 'Switched to “{{name}}”. Your custom rules were replaced',
    undo: 'Undo'
  },
  fields: {
    title: 'Rules',
    prefixes: 'File name prefixes',
    staticMeshPrefix: 'Static mesh',
    skeletalMeshPrefix: 'Skinned mesh',
    texturePrefix: 'Texture',
    suffixes: 'Texture suffixes',
    baseColor: 'Base color',
    normal: 'Normal',
    mask: 'Mask',
    emission: 'Emission',
    folderPattern: 'Folder name',
    folderHint: 'Placeholders: {Slug} the asset’s engine name · {id6} a six-character ID · {Category} the category folder of the asset type · {Folder} the asset’s library folder (skipped if it is not in one). Use / for subfolders.',
    maxPathLength: 'Max path length',
    maxPathHint: 'An asset cannot be sent if a path inside the project (including .meta files) is longer than this. Lower it for projects with deep folders.',
    chars: 'chars',
    empty: 'none'
  },
  rule: {
    prefixHint: 'Only ASCII letters, digits and _ . -, up to {{max}} characters each. Leave empty for no prefix.',
    suffixHint: 'Only ASCII letters, digits and _ . -, up to {{max}} characters each.',
    charset: 'Not allowed: {{chars}}. Only ASCII letters, digits, underscore _, dot . and hyphen - are allowed.',
    space: 'space',
    quoted: '“{{char}}”',
    tooLong: 'Too long: at most {{max}} characters, currently {{length}}.',
    suffixClash: '{{roles}} have the same suffix, so the file written later gets _2 appended. Use different suffixes.',
    and: ' and ',
    folderRequired: 'The folder name cannot be empty',
    folderTooLong: 'Too long: at most {{max}} characters, currently {{length}}.',
    folderChars: 'Not allowed: {{chars}}. Only ASCII letters, digits, _ - / and the placeholders are allowed.',
    folderPlaceholder: 'Unknown placeholder {{names}}. Only {Slug}, {id6}, {Category} and {Folder} are supported.',
    folderEmptyLevel: 'The name cannot start or end with /, or contain two / in a row.'
  },
  preview: {
    title: 'Preview',
    sample: 'Sample name',
    root: 'Import folder',
    static: 'Static model',
    riggedNote: 'A rigged model uses',
    sidecar: 'Manifest',
    prefab: 'Built by the plugin',
    renamed: '{{role}} · duplicate',
    longest: 'Longest path {{length}} / {{max}} characters',
    longestNote: 'including the .meta Unity writes for every file',
    over: 'Over the limit: assets like this cannot be sent. Shorten the name or raise the limit.',
    fixed: 'LOD node names and the manifest file name are fixed. The prefab uses the asset’s engine name, without a prefix.',
    meshPrefixDot: 'A dot in a model prefix is removed when the file is written.'
  }
}

export const ja: typeof zh = {
  title: '命名規則',
  description: 'Unity に送信するフォルダーとファイルは、ここでの規則に従って命名されます。',
  preset: {
    label: '規則',
    'modelwright-default': {
      title: 'Modelwright 標準',
      description: 'プレフィックスなし、サフィックスは正式名称：Crate_BaseColor.png'
    },
    'unity-style-guide': {
      title: 'Unity Style Guide',
      description: '種類ごとのプレフィックス、サフィックスは略称：SM_Crate.glb、T_Crate_BC.png'
    },
    custom: {
      title: 'カスタム',
      description: 'すべての項目を自分で設定します。下のどの項目を変更しても、この規則に切り替わります。'
    },
    replaced: '「{{name}}」に切り替えました。以前のカスタム規則は置き換えられました',
    undo: '元に戻す'
  },
  fields: {
    title: 'ルール',
    prefixes: 'ファイル名のプレフィックス',
    staticMeshPrefix: '静的メッシュ',
    skeletalMeshPrefix: 'スキンメッシュ',
    texturePrefix: 'テクスチャ',
    suffixes: 'テクスチャのサフィックス',
    baseColor: 'ベースカラー',
    normal: '法線',
    mask: 'マスク',
    emission: 'エミッション',
    folderPattern: 'フォルダー名',
    folderHint: 'プレースホルダー：{Slug} アセットのエンジン名 · {id6} 6 文字の短い ID · {Category} アセットの種類に対応するカテゴリフォルダー · {Folder} アセットが入っているライブラリのフォルダー（未分類の場合は省略）。/ で階層を分けられます。',
    maxPathLength: 'パスの長さの上限',
    maxPathHint: 'プロジェクト内の相対パス（.meta を含む）がこの長さを超えると、送信できません。フォルダーの階層が深いプロジェクトでは、小さめに設定してください。',
    chars: '文字',
    empty: 'なし'
  },
  rule: {
    prefixHint: '使えるのは半角英数字と _ . - のみで、それぞれ最大 {{max}} 文字です。空欄の場合はプレフィックスなしになります。',
    suffixHint: '使えるのは半角英数字と _ . - のみで、それぞれ最大 {{max}} 文字です。',
    charset: '{{chars}}は使えません。使えるのは半角英数字、アンダースコア _、ドット .、ハイフン - のみです。',
    space: 'スペース',
    quoted: '「{{char}}」',
    tooLong: '長すぎます。最大 {{max}} 文字ですが、現在は {{length}} 文字です。',
    suffixClash: '{{roles}}のサフィックスが同じため、後に書き込むファイルには自動で _2 が付きます。別のサフィックスを指定してください。',
    and: 'と',
    folderRequired: 'フォルダー名は空にできません',
    folderTooLong: '長すぎます。最大 {{max}} 文字ですが、現在は {{length}} 文字です。',
    folderChars: '{{chars}}は使えません。使えるのは半角英数字、_ - /、プレースホルダーのみです。',
    folderPlaceholder: '不明なプレースホルダー {{names}} があります。使えるのは {Slug}、{id6}、{Category}、{Folder} のみです。',
    folderEmptyLevel: '先頭と末尾に / は使えません。/ を 2 つ続けることもできません。'
  },
  preview: {
    title: 'プレビュー',
    sample: 'サンプル名',
    root: 'インポート先フォルダー',
    static: '静的モデル',
    riggedNote: 'ボーン付きのモデルでは次を使用',
    sidecar: 'マニフェスト',
    prefab: 'プラグインが生成',
    renamed: '{{role}} · 重複',
    longest: '最長パス {{length}} / {{max}} 文字',
    longestNote: 'Unity が各ファイルに生成する .meta を含む',
    over: '上限を超えているため、このようなアセットは送信できません。名前を短くするか、上限を引き上げてください。',
    fixed: 'LOD ノード名とマニフェストのファイル名は固定です。プレハブ名はアセットのエンジン名になり、プレフィックスは付きません。',
    meshPrefixDot: 'モデルのプレフィックスに含まれるドット . は、書き込み時に取り除かれます。'
  }
}
