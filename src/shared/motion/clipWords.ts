// What a clip shows, read from its name in English, Chinese or Japanese.
// The plugin has the same words in `ModelwrightMotionBindings.cs`, except `stand` and `gesture`.

export const CLIP_WORDS = {
  idle: /idle|待机|待機|アイドル/i,
  // also in names of other clips: "Standing Walk Forward"
  stand: /stand|breath|rest|站|呼吸|立ち/i,
  // 走 is "walk" in Chinese, 走る "run" in Japanese, 步枪 is a rifle, 冲刺 a sprint; "drunk" and "crunch" contain "run"
  walk: /walk|move|step|走(?![りる行])|(?<!跑)步(?!枪)|歩|ウォー[クキ]/i,
  run: /run(?!k|ch)|sprint|jog|dash|跑|冲刺|走[りる行]|ランニング|ダッシュ/i,
  jump: /jump|(?<!hip[\s_-]?|s)hop|leap|跳(?!舞)|ジャンプ/i,
  death: /death|dying|(?<![a-z])(die|dead)(?![a-z])|死/i,
  hit: /(?<![a-z])hit(?![a-z])|hurt|damage|react|flinch|受击|受伤|被击|被弾|ダメージ/i,
  fire: /(?<![a-z])fir(e|ing)(?![a-z])|(?<![a-z])shoot|(?<![a-z])shot(?![a-z])|recoil|开火|开枪|射(?!手)|発砲/i,
  reload: /reload|装填|换弹|リロード/i,
  melee: /slash|stab|attack|punch|kick|swing|melee|strike|combo|攻击|攻撃|砍|劈|斩|斬|(?<!冲)刺(?!客)|拳|踢|パンチ|キック/i,
  gesture: /wav(e|ing)|danc|cheer|emote|(?<![a-z])bow|greet|salute|clap|taunt|celebrat|victory|(?<![a-z])action(?![a-z])|动作|挥手|手を振|舞|ダンス|欢呼|鞠躬|お辞儀|招呼|敬礼|鼓掌|拍手/i,
  // in Unity a clip without a known word plays once
  repeats: /swim|fly|crawl|climb|泳|飞|飛|爬/i,
  // "Jump Loop", "WalkCycle", not "Bicycle Kick"
  loop: /loop|(?<!bi|motor|uni|tri)cycle|循环|ループ/i
}

export const isOneShot = (name: string): boolean =>
  !CLIP_WORDS.idle.test(name) && [CLIP_WORDS.jump, CLIP_WORDS.death, CLIP_WORDS.hit, CLIP_WORDS.fire, CLIP_WORDS.reload, CLIP_WORDS.melee].some((words) => words.test(name))

/** For models without a clip named idle or walk: the clips that can stand in, without a death, a hit or a gesture. */
export function guessableClips(names: readonly string[], taken: ReadonlySet<string>): string[] {
  return names.filter((name) => !taken.has(name) && !isOneShot(name) && !CLIP_WORDS.gesture.test(name))
}

/** Whole words in names of clips that play once, with their other forms. */
const ONCE_WORDS: ReadonlySet<string> = new Set([
  ...['jump', 'hop', 'leap', 'shoot', 'fire', 'slash', 'attack', 'stab', 'punch', 'kick', 'hit', 'hurt', 'fall', 'reload', 'wave', 'bow', 'throw', 'cast', 'roll', 'dodge', 'land'].flatMap((w) => [w, `${w}s`, `${w}ed`, `${w}ing`]),
  ...['jumping', 'hopping', 'hopped', 'shot', 'firing', 'fired', 'slashing', 'stabbing', 'stabbed', 'hitting', 'falling', 'fallen', 'fell', 'waving', 'waved', 'throwing', 'threw', 'thrown', 'casting', 'rolling', 'rolled', 'dodging', 'dodged', 'landing', 'landed', 'leapt'],
  ...['death', 'die', 'dies', 'died', 'dying', 'dead']
])
const ONCE_CJK = /挥手|手を振|鞠躬|お辞儀|投|扔|施法|翻|闪避|回避|落地|着地|摔|跌|倒(?!退)/
/** Phases that repeat, also of an action: 攻击待机, 跳跃循环. */
const inPhase = (name: string): boolean => CLIP_WORDS.idle.test(name) || CLIP_WORDS.loop.test(name)

export function clipLoops(name: string): boolean {
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/hip[\s_-]?hop/gi, '')
    .split(/[^A-Za-z]+/)
    .map((w) => w.toLowerCase())
  if (inPhase(name)) return true
  if (words.some((w) => ONCE_WORDS.has(w))) return false
  return !ONCE_CJK.test(name) && !isOneShot(name.replace(/[ -~]+/g, ' '))
}

/** The loop flag for Unity, where a clip without one of these words plays once. */
export function clipLoopsInUnity(name: string): boolean {
  return inPhase(name) || (!isOneShot(name) && [CLIP_WORDS.walk, CLIP_WORDS.run, CLIP_WORDS.repeats].some((words) => words.test(name)))
}
