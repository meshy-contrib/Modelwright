// Chinese characters to pinyin without tone marks, `ü` as `v` (绿 -> lv). The reading depends on the word: 长剑 chang
// jian, 成长 cheng zhang. Traditional characters get their most common reading (成長 -> cheng chang).

import { customPinyin, pinyin } from 'pinyin-pro'

export const HAN = /\p{Script=Han}/u

/** Readings that `pinyin-pro` lacks or has in another sense. A single character beats the library's own words: 弹 = dan
 *  (闪光弹, 弹匣) needs its `tan` words listed too. */
const GAME_WORDS: Record<string, string> = {
  弹: 'dan',
  弹簧: 'tan huang',
  弹球: 'tan qiu',
  弹力: 'tan li',
  弹性: 'tan xing',
  弹跳: 'tan tiao',
  弹射: 'tan she',
  弹出: 'tan chu',
  弹起: 'tan qi',
  弹开: 'tan kai',
  弹窗: 'tan chuang',
  弹琴: 'tan qin',
  弹奏: 'tan zou',
  弹唱: 'tan chang',
  弹指: 'tan zhi',
  弹钢琴: 'tan gang qin',
  弹吉他: 'tan ji ta',
  反弹: 'fan tan',
  回弹: 'hui tan',
  动弹: 'dong tan',
  镐: 'gao',
  車: 'che',
  船长: 'chuan zhang',
  舰长: 'jian zhang',
  兵长: 'bing zhang',
  馆长: 'guan zhang',
  店长: 'dian zhang',
  警长: 'jing zhang',
  军士长: 'jun shi zhang',
  十夫长: 'shi fu zhang',
  千夫长: 'qian fu zhang',
  藏獒: 'zang ao',
  伽马: 'ga ma',
  雪茄: 'xue jia',
  薄膜: 'bo mo'
}

let prepared = false

/** One entry per code point, `null` for anything but Chinese. Pass whole phrases, readings depend on neighbours. */
export function pinyinOf(text: string): Array<string | null> {
  if (!prepared) {
    customPinyin(GAME_WORDS)
    prepared = true
  }
  const chars = Array.from(text)
  if (!chars.some((char) => HAN.test(char))) return chars.map(() => null)
  const read = pinyin(text, { toneType: 'none', type: 'all', v: true })
  const aligned = read.length === chars.length && read.every((entry, index) => entry.origin === chars[index])
  const syllables = aligned ? read.map((entry) => entry.pinyin) : chars.map((char) => (HAN.test(char) ? pinyin(char, { toneType: 'none', type: 'string', v: true }) : ''))
  return syllables.map((syllable, index) => (HAN.test(chars[index] ?? '') && /^[a-z]+$/.test(syllable) ? syllable : null))
}
