export const zh = {
  title: '语言与关于',
  advanced: {
    label: "高级模式",
    hint: "显示全部模块、参数和检查明细。关闭时仅显示常用项。"
  },
  announcements: {
    label: "最近更新与公告",
    hint: "有新公告时，启动后自动显示。",
    open: "查看公告"
  },
  language: {
    title: '界面语言',
    label: '界面语言'
  },
  about: {
    title: '关于',
    portable: '便携版',
    portableHint: '数据随程序一起存放',
    runtime: '运行环境',
    plugin: '内置 Unity 插件',
    pluginHint: '可在「引擎」页安装到项目或升级',
    dataDir: '数据目录',
    dataHint: '设置、密钥和数据库（资产清单）均保存在此目录。备份资产库时，请同时备份此目录。',
    logsDir: '日志目录',
    logsHint: '反馈问题时，请附上其中的 main.log。日志包含用户名和项目路径。',
    openData: '打开数据目录',
    openLogs: '打开日志目录',
    copy: '复制版本信息',
    copied: '版本信息已复制'
  },
  reset: {
    title: '重置设置',
    description: '将所有设置恢复为默认值。',
    button: '重置所有设置…',
    confirmTitle: '将所有设置恢复为默认值？',
    confirmBody: '此操作无法撤销。API 密钥、资产库和已添加的 Unity 项目将保留。',
    confirm: '重置设置',
    done: '设置已恢复为默认值',
    failed: '重置设置失败'
  },
  notices: {
    title: '第三方组件',
    description: '模匠使用了以下开源组件和模型，感谢其作者。完整清单和许可全文见「第三方许可」。',
    component: '组件',
    license: '许可',
    usedFor: '用途',
    homepage: '主页',
    open: '第三方许可',
    dialog: {
      title: '第三方许可',
      description: '随模匠分发的全部开源组件和模型的版本与许可全文（英文原文）。Electron 和 Chromium 的声明位于安装目录下的 LICENSE.electron.txt 和 LICENSES.chromium.html。',
      count: '共 {{total}} 个组件',
      loading: '正在读取…',
      failed: '读取第三方许可失败',
      missing: {
        title: '此版本没有许可文件',
        description: '开发模式下请先运行一次 npm run build。'
      }
    },
    use: {
      u2net: '参考图抠图模型（随应用内置）',
      ort: '在本机运行抠图模型',
      three: '3D 视口、缩略图渲染和模型加载',
      gltfTransform: 'glTF 读写与网格处理',
      meshopt: '减面与 LOD 生成',
      sharp: '贴图缩放与格式转换',
      draco: 'Draco 压缩网格的解码',
      basis: 'KTX2 / Basis 贴图的解码',
      validator: 'glTF 文件校验',
      fflate: 'ZIP 解包',
      fastPng: 'PNG 编解码',
      zod: '数据校验',
      pinyin: '将中文名称转换为引擎中使用的拼音名',
      electronLog: '日志',
      electron: '桌面应用外壳（含 Chromium 与 Node.js）',
      react: '界面框架与页面路由',
      radix: '界面基础组件',
      lucide: '图标',
      tailwind: '界面样式',
      zustand: '界面状态管理',
      i18next: '多语言',
      sonner: '通知提示'
    }
  }
}

export const en: typeof zh = {
  title: 'Language & about',
  advanced: {
    label: "Advanced mode",
    hint: "Shows every module, parameter and check. When off, only common items are shown."
  },
  announcements: {
    label: "Recent changes and notices",
    hint: "New notices are shown when the app starts.",
    open: "Show notices"
  },
  language: {
    title: 'Interface language',
    label: 'Interface language'
  },
  about: {
    title: 'About',
    portable: 'Portable edition',
    portableHint: 'data is kept next to the program',
    runtime: 'Runtime',
    plugin: 'Bundled Unity plugin',
    pluginHint: 'install or upgrade it in a project on the Engine page',
    dataDir: 'Data folder',
    dataHint: 'Settings, stored keys and the database (the asset list) are kept here. Back up this folder together with the library.',
    logsDir: 'Log folder',
    logsHint: 'When reporting a problem, attach main.log from this folder. The log contains your user name and project paths.',
    openData: 'Open the data folder',
    openLogs: 'Open the log folder',
    copy: 'Copy version info',
    copied: 'Version info copied'
  },
  reset: {
    title: 'Reset settings',
    description: 'Restores every setting to its default.',
    button: 'Reset all settings…',
    confirmTitle: 'Restore every setting to its default?',
    confirmBody: 'This cannot be undone. API keys, the asset library and your Unity projects are kept.',
    confirm: 'Reset settings',
    done: 'Settings restored to their defaults',
    failed: 'Could not reset the settings'
  },
  notices: {
    title: 'Third-party components',
    description: 'Modelwright uses the open-source components and models below. Thanks to their authors. The complete list and the full license texts are under “Third-party notices”.',
    component: 'Component',
    license: 'License',
    usedFor: 'Used for',
    homepage: 'Homepage',
    open: 'Third-party notices',
    dialog: {
      title: 'Third-party notices',
      description: 'Versions and full license texts of every open-source component and model distributed with Modelwright. The notices for Electron and Chromium are in LICENSE.electron.txt and LICENSES.chromium.html in the installation folder.',
      count: '{{total}} components',
      loading: 'Reading…',
      failed: 'Could not read the third-party notices',
      missing: {
        title: 'This build has no notices file',
        description: 'In development, run npm run build once first.'
      }
    },
    use: {
      u2net: 'Matting model for reference images (bundled)',
      ort: 'Runs the matting model on this PC',
      three: '3D viewport, thumbnails and model loading',
      gltfTransform: 'glTF reading, writing and mesh processing',
      meshopt: 'Simplification and LOD generation',
      sharp: 'Texture resizing and conversion',
      draco: 'Decoding Draco-compressed meshes',
      basis: 'Decoding KTX2 / Basis textures',
      validator: 'glTF validation',
      fflate: 'ZIP extraction',
      fastPng: 'PNG encoding and decoding',
      zod: 'Data validation',
      pinyin: 'Pinyin engine names for Chinese asset names',
      electronLog: 'Logging',
      electron: 'Desktop shell (with Chromium and Node.js)',
      react: 'UI framework and routing',
      radix: 'UI primitives',
      lucide: 'Icons',
      tailwind: 'Styling',
      zustand: 'UI state',
      i18next: 'Localization',
      sonner: 'Toasts'
    }
  }
}

export const ja: typeof zh = {
  title: '言語とバージョン情報',
  advanced: {
    label: '詳細モード',
    hint: 'すべてのモジュール、パラメーター、チェックの詳細を表示します。オフのときは、よく使うものだけを表示します。'
  },
  announcements: {
    label: '最近の更新とお知らせ',
    hint: '新しいお知らせがあれば起動時に表示します。',
    open: 'お知らせを表示'
  },
  language: {
    title: '表示言語',
    label: '表示言語'
  },
  about: {
    title: 'バージョン情報',
    portable: 'ポータブル版',
    portableHint: 'データはプログラムと同じ場所に保存されます',
    runtime: '実行環境',
    plugin: '内蔵 Unity プラグイン',
    pluginHint: '「エンジン」ページでプロジェクトにインストールまたはアップグレードできます',
    dataDir: 'データフォルダー',
    dataHint: '設定、API キー、データベース（アセット一覧）はこのフォルダーに保存されます。ライブラリをバックアップするときは、このフォルダーも一緒にバックアップしてください。',
    logsDir: 'ログフォルダー',
    logsHint: '問題を報告するときは、このフォルダーの main.log を添付してください。ログにはユーザー名とプロジェクトのパスが含まれます。',
    openData: 'データフォルダーを開く',
    openLogs: 'ログフォルダーを開く',
    copy: 'バージョン情報をコピー',
    copied: 'バージョン情報をコピーしました'
  },
  reset: {
    title: '設定をリセット',
    description: 'すべての設定を初期値に戻します。',
    button: 'すべての設定をリセット…',
    confirmTitle: 'すべての設定を初期値に戻しますか？',
    confirmBody: '元に戻すことはできません。API キー、ライブラリ、追加済みの Unity プロジェクトは残ります。',
    confirm: '設定をリセット',
    done: '設定を初期値に戻しました',
    failed: '設定をリセットできませんでした'
  },
  notices: {
    title: 'サードパーティ コンポーネント',
    description: 'Modelwright は、以下のオープンソースのコンポーネントとモデルを利用しています。作者の皆さまに感謝します。完全な一覧とライセンス全文は「サードパーティ ライセンス」にあります。',
    component: 'コンポーネント',
    license: 'ライセンス',
    usedFor: '用途',
    homepage: 'ホームページ',
    open: 'サードパーティ ライセンス',
    dialog: {
      title: 'サードパーティ ライセンス',
      description: 'Modelwright に同梱されているすべてのオープンソースのコンポーネントとモデルのバージョンと、ライセンス全文（英語の原文）です。Electron と Chromium の表記は、インストールフォルダーの LICENSE.electron.txt と LICENSES.chromium.html にあります。',
      count: '全 {{total}} 件のコンポーネント',
      loading: '読み込み中…',
      failed: 'サードパーティ ライセンスを読み込めませんでした',
      missing: {
        title: 'このバージョンにはライセンスファイルがありません',
        description: '開発モードでは、先に npm run build を一度実行してください。'
      }
    },
    use: {
      u2net: '参考画像の切り抜きモデル（アプリに内蔵）',
      ort: '切り抜きモデルをこの PC で実行',
      three: '3D ビューポート、サムネイルの描画、モデルの読み込み',
      gltfTransform: 'glTF の読み書きとメッシュ処理',
      meshopt: 'ポリゴン削減と LOD の生成',
      sharp: 'テクスチャのリサイズと形式変換',
      draco: 'Draco 圧縮メッシュのデコード',
      basis: 'KTX2 / Basis テクスチャのデコード',
      validator: 'glTF ファイルの検証',
      fflate: 'ZIP の展開',
      fastPng: 'PNG のエンコードとデコード',
      zod: 'データの検証',
      pinyin: '中国語の名前をエンジンで使うピンイン名に変換',
      electronLog: 'ログ',
      electron: 'デスクトップアプリのシェル（Chromium と Node.js を含む）',
      react: 'UI フレームワークとページのルーティング',
      radix: 'UI の基本コンポーネント',
      lucide: 'アイコン',
      tailwind: 'UI のスタイル',
      zustand: 'UI の状態管理',
      i18next: '多言語対応',
      sonner: '通知'
    }
  }
}
