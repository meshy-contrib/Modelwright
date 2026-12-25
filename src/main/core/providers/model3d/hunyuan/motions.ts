// Preset motions of HY-3D-Rigging (`motion_type` 1–48, /1823/137779) and the text motion entry (HY-3D-Motion).

import { TEXT_MOTION_PRESET } from '@shared/domain/provider'
import type { AnimationPreset } from '@shared/domain/provider'

const MOTION_PRESET_PREFIX = 'motion:'
export { TEXT_MOTION_PRESET }
export function motionTypeOf(presetId: string): number | null {
  const match = /^motion:(\d{1,2})$/.exec(presetId)
  if (match === null) return null
  const n = Number(match[1])
  return n >= 1 && n <= MOTIONS.length ? n : null
}

/** [motion_type, zh (as documented), en, category] */
const MOTIONS: ReadonlyArray<readonly [number, string, string, string]> = [
  [1, '回旋踢', 'Roundhouse kick', 'combat'],
  [2, '左勾拳', 'Left hook', 'combat'],
  [3, '蓄力攻击', 'Charged attack', 'combat'],
  [4, '蓄力出拳', 'Charged punch', 'combat'],
  [5, '二连击打', 'Double strike', 'combat'],
  [6, '二连击打-2', 'Double strike 2', 'combat'],
  [7, '后撤', 'Step back', 'locomotion'],
  [8, '受击', 'Hit reaction', 'combat'],
  [9, '受击-2', 'Hit reaction 2', 'combat'],
  [10, '受击-3', 'Hit reaction 3', 'combat'],
  [11, '受击倒地-1', 'Knocked down 1', 'combat'],
  [12, '受击倒地-2', 'Knocked down 2', 'combat'],
  [13, '落地', 'Landing', 'locomotion'],
  [14, '沮丧', 'Dejected', 'emotion'],
  [15, '割喉', 'Throat slash', 'combat'],
  [16, '刺拳', 'Jab', 'combat'],
  [17, '连续击打', 'Combo strikes', 'combat'],
  [18, '踢腿', 'Kick', 'combat'],
  [19, '侧踢', 'Side kick', 'combat'],
  [20, '打太极', 'Tai chi', 'sport'],
  [21, '后空翻', 'Backflip', 'locomotion'],
  [22, '蹲姿转体', 'Crouch turn', 'locomotion'],
  [23, '走路-1', 'Walk 1', 'locomotion'],
  [24, '走路-2', 'Walk 2', 'locomotion'],
  [25, '走路-3', 'Walk 3', 'locomotion'],
  [26, '待机-1', 'Idle 1', 'basic'],
  [27, '待机-2', 'Idle 2', 'basic'],
  [28, '街舞', 'Street dance', 'dance'],
  [29, '扭扭舞', 'Twist dance', 'dance'],
  [30, '左转弯', 'Turn left', 'locomotion'],
  [31, '右转弯', 'Turn right', 'locomotion'],
  [32, '慢跑', 'Jog', 'locomotion'],
  [33, '慢跑-2', 'Jog 2', 'locomotion'],
  [34, '奔跑', 'Run', 'locomotion'],
  [35, '冲刺跑-1', 'Sprint 1', 'locomotion'],
  [36, '冲刺跑-2', 'Sprint 2', 'locomotion'],
  [37, '冲刺跑-3', 'Sprint 3', 'locomotion'],
  [38, '原地跳-1', 'Jump in place 1', 'locomotion'],
  [39, '滑铲', 'Slide tackle', 'locomotion'],
  [40, '向前大跳', 'Long jump forward', 'locomotion'],
  [41, '向前大跳-2', 'Long jump forward 2', 'locomotion'],
  [42, '跨越', 'Vault', 'locomotion'],
  [43, '恐吓', 'Intimidate', 'combat'],
  [44, '向前跌倒', 'Fall forward', 'combat'],
  [45, '右转', 'Turn right in place', 'locomotion'],
  [46, '原地跳-2', 'Jump in place 2', 'locomotion'],
  [47, '转身', 'Turn around', 'locomotion'],
  [48, '发送冲击波', 'Shockwave', 'combat']
]

export const HUNYUAN_ANIMATION_PRESETS: readonly AnimationPreset[] = [
  {
    id: TEXT_MOTION_PRESET,
    label: { zh: '文字描述动作', en: 'Motion from text', ja: '文章で指定するモーション' },
    category: 'text',
    rigModels: null,
    // documented for humanoids ("3D 人物动作数据")
    rigTypes: ['biped']
  },
  ...MOTIONS.map(
    ([n, zh, en, category]): AnimationPreset => ({
      id: `${MOTION_PRESET_PREFIX}${n}`,
      label: { zh, en, ja: en },
      category,
      rigModels: null,
      // "非人形角色 … 不支持动作模板生成"
      rigTypes: ['biped']
    })
  )
]

const BY_ID = new Map(HUNYUAN_ANIMATION_PRESETS.map((p) => [p.id, p]))

export function findMotionPreset(id: string): AnimationPreset | undefined {
  return BY_ID.get(id)
}
