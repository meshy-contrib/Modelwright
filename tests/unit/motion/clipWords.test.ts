import fs from 'node:fs'
import { expect, it } from 'vitest'
import { CLIP_WORDS, clipLoops, clipLoopsInUnity, guessableClips, isOneShot } from '@shared/motion/clipWords'

it('loops clips that do not name a single action, in three languages', () => {
  for (const name of ['待机', '走路', '跑步', '待機', '歩行', '走る', '跳舞', '刺客走路', '射手跑步', '攻击待机', '跳跃循环', 'Standing Idle', 'Falling Idle', 'Jump Loop', 'WhiteWalk', 'Hip Hop Dancing']) expect(clipLoops(name), name).toBe(true)
  for (const name of ['跳跃', '攻击', '死亡', '挥手', 'ジャンプ', '攻撃', 'Headshot Death', 'JumpAttack', 'Bicycle Kick']) expect(clipLoops(name), name).toBe(false)
})

it('loops only clips with a known word in Unity', () => {
  for (const name of ['待机', '走路', '走る', 'ループ', '游泳', 'Falling Idle', 'Jump_Loop', 'AttackCycle']) expect(clipLoopsInUnity(name), name).toBe(true)
  for (const name of ['挥手', '攻击', 'golf', 'processed_armature', 'Running Jump', 'Walking Death', 'Motorcycle Jump']) expect(clipLoopsInUnity(name), name).toBe(false)
})

it('tells walking from running', () => {
  const walks = ['行走', '走路', '步行', '持步枪行走', '歩く', 'ウォーキング', 'Drunk Walk']
  const runs = ['奔跑', '跑步', '冲刺', '走る', '走行']
  expect([...walks, ...runs].filter((name) => CLIP_WORDS.walk.test(name))).toEqual(walks)
  expect([...walks, ...runs].filter((name) => CLIP_WORDS.run.test(name))).toEqual(runs)
})

it('does not read a standing walk as idle or a hip hop dance as a jump', () => {
  const names = ['Standing Walk Forward', 'Standing Death', 'Hip Hop Dancing', 'Bunny Hop', '攻击待机', 'Walking With Shopping Bag', '冲刺', 'hit_to_body_01']
  expect(names.filter((name) => CLIP_WORDS.idle.test(name))).toEqual(['攻击待机'])
  expect(names.filter(isOneShot)).toEqual(['Standing Death', 'Bunny Hop', 'hit_to_body_01'])
})

it('does not guess a role for a death, a hit or a gesture', () => {
  expect(guessableClips(['死亡', '受击', '挥手', 'Take 001'], new Set())).toEqual(['Take 001'])
})

it('has the same words as the Unity plugin', () => {
  const plugin = fs.readFileSync(new URL('../../../unity/com.modelwright.bridge/Runtime/ModelwrightMotionBindings.cs', import.meta.url), 'utf8')
  for (const key of ['idle', 'walk', 'run', 'jump', 'death', 'hit', 'fire', 'reload', 'melee', 'repeats', 'loop'] as const) expect(plugin).toContain(CLIP_WORDS[key].source)
})
