// Tripo animation presets (retarget docs: 16 short names, 101 biped clips).
// v1.0 rigs take the 11 short biped presets and the whole preset:biped:* library, v2.5 rigs the 16 short ones;
// `preset:walk` on a quadruped rig fails with task error 1004.

import type { AnimationPreset, RigType } from '@shared/domain/provider'
import { RIG_V10, RIG_V25, RIG_V30 } from './wire'

const BOTH_RIGGERS: readonly string[] = [RIG_V10, RIG_V25, RIG_V30]
const CREATURE_RIGGER: readonly string[] = [RIG_V25, RIG_V30]

/** [wire id, zh, en, category, rig types, rig models]. */
const SHORT_PRESETS: ReadonlyArray<readonly [string, string, string, string, RigType[], readonly string[]]> = [
  ['preset:idle', '待机', 'Idle', 'basic', ['biped'], BOTH_RIGGERS],
  ['preset:walk', '行走', 'Walk', 'locomotion', ['biped'], BOTH_RIGGERS],
  ['preset:run', '奔跑', 'Run', 'locomotion', ['biped'], BOTH_RIGGERS],
  ['preset:dive', '俯冲', 'Dive', 'locomotion', ['biped'], BOTH_RIGGERS],
  ['preset:climb', '攀爬', 'Climb', 'locomotion', ['biped'], BOTH_RIGGERS],
  ['preset:jump', '跳跃', 'Jump', 'locomotion', ['biped'], BOTH_RIGGERS],
  ['preset:slash', '挥砍', 'Slash', 'combat', ['biped'], BOTH_RIGGERS],
  ['preset:shoot', '射击', 'Shoot', 'combat', ['biped'], BOTH_RIGGERS],
  ['preset:hurt', '受伤', 'Hurt', 'combat', ['biped'], BOTH_RIGGERS],
  ['preset:fall', '倒地', 'Fall', 'combat', ['biped'], BOTH_RIGGERS],
  ['preset:turn', '转身', 'Turn', 'locomotion', ['biped'], BOTH_RIGGERS],
  ['preset:quadruped:walk', '四足行走', 'Quadruped walk', 'creature', ['quadruped'], CREATURE_RIGGER],
  ['preset:hexapod:walk', '六足行走', 'Hexapod walk', 'creature', ['hexapod'], CREATURE_RIGGER],
  ['preset:octopod:walk', '八足行走', 'Octopod walk', 'creature', ['octopod'], CREATURE_RIGGER],
  ['preset:serpentine:march', '蛇形行进', 'Serpentine march', 'creature', ['serpentine'], CREATURE_RIGGER],
  ['preset:aquatic:march', '水生游动', 'Aquatic march', 'creature', ['aquatic'], CREATURE_RIGGER]
]

/** Wire id = `preset:biped:` + name. */
const BIPED_NAMES: readonly string[] = [
  'afraid', 'agree', 'angry_01', 'angry_02', 'angry_03', 'basketball_shot', 'bow', 'box_01', 'box_02', 'box_03',
  'cast_a_spell', 'cheer', 'chop', 'clap', 'climb', 'complain_01', 'complain_02', 'cross_body_crunch',
  'crossover_dribble', 'cry', 'dance_01', 'dance_02', 'dance_03', 'dance_04', 'dance_05', 'dance_06',
  'defeat_02', 'defeat_03', 'depressed', 'dig', 'dive', 'dribble', 'fall', 'fire', 'flee_01', 'flee_02', 'flip',
  'fold_arms', 'football_catch', 'football_save', 'football_pass', 'freaky', 'frightened', 'front_kick_01',
  'front_kick_02', 'frustrated_01', 'frustrated_02', 'golf', 'greet_01', 'greet_02', 'greet_03', 'greet_04',
  'heart_pose', 'hit_to_body_01', 'hit_to_body_02', 'hit_to_head', 'hit_to_side', 'hit_to_stomach', 'hug', 'hurt',
  'idle', 'jump_down', 'jump', 'jump_rope_01', 'jump_rope_02', 'laugh_01', 'laugh_02', 'lift_heavy', 'look_around',
  'make_a_call_01', 'make_a_call_02', 'pitch_baseball', 'play_mobile_game', 'play_video_game', 'press-up',
  'run_upstairs', 'run', 'scared_01', 'scared_02', 'scratch', 'shoot', 'shovel', 'sing_01', 'sing_02', 'sing_03',
  'sing_04', 'sit', 'slash', 'sob', 'standing_relax', 'surf', 'swagger', 'swim', 'turn', 'victory_celebration',
  'volleyball', 'wait', 'walk', 'warm_up', 'wave_goodbye_01', 'wave_goodbye_02'
]

/** Name without numeric suffix -> [zh label, category]. */
const BIPED_WORDS: Record<string, readonly [string, string]> = {
  afraid: ['害怕', 'emotion'],
  agree: ['赞同', 'social'],
  angry: ['生气', 'emotion'],
  basketball_shot: ['投篮', 'sport'],
  bow: ['鞠躬', 'social'],
  box: ['拳击', 'combat'],
  cast_a_spell: ['施法', 'combat'],
  cheer: ['欢呼', 'emotion'],
  chop: ['劈砍', 'combat'],
  clap: ['鼓掌', 'social'],
  climb: ['攀爬', 'locomotion'],
  complain: ['抱怨', 'emotion'],
  cross_body_crunch: ['交叉卷腹', 'sport'],
  crossover_dribble: ['交叉步运球', 'sport'],
  cry: ['哭泣', 'emotion'],
  dance: ['跳舞', 'dance'],
  defeat: ['落败', 'emotion'],
  depressed: ['沮丧', 'emotion'],
  dig: ['挖掘', 'daily'],
  dive: ['俯冲', 'locomotion'],
  dribble: ['运球', 'sport'],
  fall: ['倒地', 'combat'],
  fire: ['开火', 'combat'],
  flee: ['逃跑', 'locomotion'],
  flip: ['空翻', 'locomotion'],
  fold_arms: ['抱臂', 'social'],
  football_catch: ['接球', 'sport'],
  football_save: ['扑救', 'sport'],
  football_pass: ['传球', 'sport'],
  freaky: ['抓狂', 'emotion'],
  frightened: ['受惊', 'emotion'],
  front_kick: ['前踢', 'combat'],
  frustrated: ['受挫', 'emotion'],
  golf: ['高尔夫挥杆', 'sport'],
  greet: ['打招呼', 'social'],
  heart_pose: ['比心', 'social'],
  hit_to_body: ['身体受击', 'combat'],
  hit_to_head: ['头部受击', 'combat'],
  hit_to_side: ['侧面受击', 'combat'],
  hit_to_stomach: ['腹部受击', 'combat'],
  hug: ['拥抱', 'social'],
  hurt: ['受伤', 'combat'],
  idle: ['待机', 'basic'],
  jump_down: ['跳下', 'locomotion'],
  jump: ['跳跃', 'locomotion'],
  jump_rope: ['跳绳', 'sport'],
  laugh: ['大笑', 'emotion'],
  lift_heavy: ['搬重物', 'daily'],
  look_around: ['环顾四周', 'basic'],
  make_a_call: ['打电话', 'daily'],
  pitch_baseball: ['棒球投球', 'sport'],
  play_mobile_game: ['玩手机游戏', 'daily'],
  play_video_game: ['玩电子游戏', 'daily'],
  'press-up': ['俯卧撑', 'sport'],
  run_upstairs: ['跑上楼梯', 'locomotion'],
  run: ['奔跑', 'locomotion'],
  scared: ['惊恐', 'emotion'],
  scratch: ['挠痒', 'daily'],
  shoot: ['射击', 'combat'],
  shovel: ['铲土', 'daily'],
  sing: ['唱歌', 'social'],
  sit: ['坐下', 'basic'],
  slash: ['挥砍', 'combat'],
  sob: ['啜泣', 'emotion'],
  standing_relax: ['站立放松', 'basic'],
  surf: ['冲浪', 'sport'],
  swagger: ['大摇大摆', 'locomotion'],
  swim: ['游泳', 'sport'],
  turn: ['转身', 'locomotion'],
  victory_celebration: ['胜利庆祝', 'emotion'],
  volleyball: ['排球', 'sport'],
  wait: ['等待', 'basic'],
  walk: ['行走', 'locomotion'],
  warm_up: ['热身', 'sport'],
  wave_goodbye: ['挥手告别', 'social']
}

const SHORT_IDS: ReadonlySet<string> = new Set(SHORT_PRESETS.map(([id]) => id))

function bipedPreset(name: string): AnimationPreset {
  const match = /^(.*?)_(\d{2})$/.exec(name)
  const base = match?.[1] ?? name
  // walk, run and nine others are also short presets
  const variant = match?.[2] ? ` ${Number(match[2])}` : SHORT_IDS.has(`preset:${name}`) ? ' 2' : ''
  const words = BIPED_WORDS[base]
  const english = base.replace(/[_-]+/g, ' ')
  return {
    id: `preset:biped:${name}`,
    label: {
      zh: `${words?.[0] ?? english}${variant}`,
      en: `${english.charAt(0).toUpperCase()}${english.slice(1)}${variant}`,
      ja: `${english.charAt(0).toUpperCase()}${english.slice(1)}${variant}`
    },
    category: words?.[1] ?? 'other',
    rigModels: [RIG_V10],
    rigTypes: ['biped']
  }
}

export const TRIPO_ANIMATION_PRESETS: readonly AnimationPreset[] = [
  ...SHORT_PRESETS.map(
    ([id, zh, en, category, rigTypes, rigModels]): AnimationPreset => ({
      id,
      label: { zh, en, ja: en },
      category,
      rigModels: [...rigModels],
      rigTypes
    })
  ),
  ...BIPED_NAMES.map(bipedPreset)
]

const BY_ID = new Map(TRIPO_ANIMATION_PRESETS.map((p) => [p.id, p]))

export function findAnimationPreset(id: string): AnimationPreset | undefined {
  return BY_ID.get(id)
}
