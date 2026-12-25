// 最近更新与公告: what is new in this build and dated notices about the cloud providers.

import type { LocalizedText } from '@shared/common'

export interface Notice {
  /** `<date>-<topic>`, the renderer remembers the read ones by it. */
  id: string
  /** null = news of the app itself */
  source: LocalizedText | null
  published: string
  /** Day the change takes effect at the provider. */
  effective?: string
  /** Last day the notice shows. */
  until?: string
  title: LocalizedText
  lines: LocalizedText[]
}

const NOTICES: readonly Notice[] = [
  {
    id: '2026-12-25-update',
    source: null,
    published: '2026-12-25',
    title: { zh: '新增模型与问题修复', en: 'New models and fixes', ja: '新しいモデルと不具合の修正' },
    lines: [
      {
        zh: '新增 Tripo H3.5、Meshy 7.5、混元 3.6、GLM-5.4 和 Nano Banana 3。',
        en: 'Added Tripo H3.5, Meshy 7.5, Hunyuan 3.6, GLM-5.4 and Nano Banana 3.',
        ja: 'Tripo H3.5、Meshy 7.5、Hunyuan 3.6、GLM-5.4、Nano Banana 3 を追加しました。'
      },
      {
        zh: '再次发送到 Unity 时，保留你在项目中添加和修改的文件。',
        en: 'Sending to Unity again keeps the files you added or changed in the project.',
        ja: 'Unity に再送信しても、プロジェクトで追加・変更したファイルは残ります。'
      },
      {
        zh: '导入 .gltf、OBJ 和 FBX 时，同目录的贴图一并导入。',
        en: 'Importing .gltf, OBJ and FBX files brings in the textures next to them.',
        ja: '.gltf、OBJ、FBX のインポート時に、同じフォルダーのテクスチャも取り込みます。'
      },
      {
        zh: 'Unity 插件已更新，发送时自动升级。',
        en: 'The Unity plugin is updated and upgrades itself when you send a model.',
        ja: 'Unity プラグインを更新しました。送信時に自動でアップグレードされます。'
      }
    ]
  },
  {
    id: '2026-12-03-qwen3-vl-plus',
    source: { zh: '阿里云百炼', en: 'Alibaba DashScope (Qwen)', ja: 'Alibaba DashScope（Qwen）' },
    published: '2026-12-03',
    effective: '2027-03-01',
    until: '2027-03-15',
    title: { zh: 'Qwen3-VL-Plus 下线', en: 'Qwen3-VL-Plus is retired', ja: 'Qwen3-VL-Plus の提供終了' },
    lines: [
      {
        zh: '选用该模型的设置将在下线时改用 Qwen3.8-Flash。',
        en: 'Settings that use it switch to Qwen3.8-Flash on that day.',
        ja: 'このモデルを選んでいる設定は、終了時に Qwen3.8-Flash に切り替わります。'
      }
    ]
  },
  {
    id: '2026-11-19-tripo-retention-7d',
    source: { zh: 'Tripo', en: 'Tripo', ja: 'Tripo' },
    published: '2026-11-19',
    effective: '2026-12-01',
    until: '2027-01-31',
    title: { zh: '云端结果保留 7 天', en: 'Cloud results are kept for 7 days', ja: 'クラウドの結果は 7 日間保存' },
    lines: [
      {
        zh: '任务队列中尚未下载的结果，请在 7 天内下载。',
        en: 'Download results still waiting in the task queue within 7 days.',
        ja: 'タスクキューで未ダウンロードの結果は、7 日以内にダウンロードしてください。'
      }
    ]
  },
  {
    id: '2026-11-19-openai-gpt-image-2',
    source: { zh: 'OpenAI', en: 'OpenAI', ja: 'OpenAI' },
    published: '2026-11-19',
    effective: '2027-02-10',
    until: '2027-02-28',
    title: { zh: 'GPT Image 2 下线', en: 'GPT Image 2 is retired', ja: 'GPT Image 2 の提供終了' },
    lines: [
      {
        zh: '选用该模型的设置将在下线时改用 GPT Image 2.5 Flare。',
        en: 'Settings that use it switch to GPT Image 2.5 Flare on that day.',
        ja: 'このモデルを選んでいる設定は、終了時に GPT Image 2.5 Flare に切り替わります。'
      }
    ]
  },
  {
    id: '2026-11-19-kimi-k26',
    source: { zh: '月之暗面 Kimi', en: 'Moonshot Kimi', ja: 'Moonshot Kimi' },
    published: '2026-11-19',
    effective: '2026-12-31',
    until: '2027-01-15',
    title: { zh: 'Kimi K2.6 下线', en: 'Kimi K2.6 is retired', ja: 'Kimi K2.6 の提供終了' },
    lines: [
      {
        zh: '选用 K2.6 的设置已改用 Kimi K3。',
        en: 'Settings that used K2.6 now use Kimi K3.',
        ja: 'K2.6 を選んでいた設定は Kimi K3 に切り替わりました。'
      }
    ]
  }
]

export function currentNotices(today: string): Notice[] {
  return NOTICES.filter((n) => n.until === undefined || n.until >= today)
}

/** Whole days left, 0 or less once in effect, null without a date. */
export function daysUntilEffect(notice: Notice, today: string): number | null {
  if (notice.effective === undefined) return null
  return Math.round((Date.parse(notice.effective) - Date.parse(today)) / 86_400_000)
}
