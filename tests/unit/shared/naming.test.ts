import { describe, expect, it } from 'vitest'
import {
  SLUG_RE,
  assignSlugs,
  canNameSlug,
  cleanSlugInput,
  describeSlug,
  importSlug,
  isDerivedSlug,
  isMachineName,
  requestSlug,
  suggestSlug,
  toSlug,
  uniqueSlug
} from '@shared/naming'
import { pinyinOf } from '@shared/pinyin'

const named = (name: string): string => suggestSlug({ name })
const briefed = (prompt: string, typeLabelEn: string | null = null): string => suggestSlug({ name: '', prompt, typeLabelEn })
const text = (prompt: string): { mode: 'text'; prompt: string; negativePrompt: null } => ({ mode: 'text', prompt, negativePrompt: null })

/** Realistic PBR row of the style table, the default style lock of a batch. */
const STYLE = 'realistic, physically based materials, neutral studio lighting, high detail'

describe('toSlug', () => {
  it('builds a slug from the ASCII characters', () => {
    expect(toSlug('骑士长剑')).toBe('Asset')
    expect(toSlug('mossy rock')).toBe('MossyRock')
    expect(toSlug('9 lives')).toBe('A9Lives')
    expect(toSlug('', 'Clip1')).toBe('Clip1')
    expect(toSlug('x'.repeat(60))).toHaveLength(48)
  })
})

describe('slug from a name', () => {
  it('writes a Chinese name in pinyin', () => {
    expect(named('木桶')).toBe('MuTong')
    expect(named('骑士长剑')).toBe('QiShiChangJian')
    expect(named('重甲战士')).toBe('ZhongJiaZhanShi')
    expect(named('弹药箱')).toBe('DanYaoXiang')
    expect(named('角色')).toBe('JueSe')
    expect(named('木椅')).toBe('MuYi')
  })

  it('keeps ASCII and digits in place in mixed names', () => {
    expect(named('木桶 02')).toBe('MuTong02')
    expect(named('Boss 战锤')).toBe('BossZhanChui')
    expect(named('机器人 2')).toBe('JiQiRen2')
    expect(named('AK47 步枪')).toBe('AK47BuQiang')
    expect(named('Q版骑士')).toBe('QBanQiShi')
    // a slug starts with a letter, like `toSlug` ("9 lives" -> A9Lives)
    expect(named('2号机器人')).toBe('A2HaoJiQiRen')
  })

  it('writes ü as v', () => {
    expect(named('绿')).toBe('Lv')
    expect(named('绿巨人')).toBe('LvJuRen')
    expect(named('女巫')).toBe('NvWu')
    expect(named('旅行者')).toBe('LvXingZhe')
    expect(named('略')).toBe('Lve')
  })

  it('picks the reading of a character by its word', () => {
    expect(named('长剑')).toBe('ChangJian')
    expect(named('成长')).toBe('ChengZhang')
    expect(named('村长')).toBe('CunZhang')
    expect(named('重甲')).toBe('ZhongJia')
    expect(named('重生')).toBe('ChongSheng')
    expect(named('银行')).toBe('YinHang')
    expect(named('行李箱')).toBe('XingLiXiang')
    expect(named('乐器')).toBe('YueQi')
    expect(named('游乐场')).toBe('YouLeChang')
    expect(named('主角')).toBe('ZhuJue')
    expect(named('号角')).toBe('HaoJiao')
    expect(named('宝藏')).toBe('BaoZang')
    expect(named('藏宝箱')).toBe('CangBaoXiang')
    expect(named('传送门')).toBe('ChuanSongMen')
    expect(named('石磨')).toBe('ShiMo')
    expect(named('调色板')).toBe('TiaoSeBan')
  })

  it('overrides dictionary readings of game words', () => {
    // 弹 reads dan (projectile) or tan
    expect(named('闪光弹')).toBe('ShanGuangDan')
    expect(named('弹匣')).toBe('DanXia')
    expect(named('散弹枪')).toBe('SanDanQiang')
    expect(named('穿甲弹')).toBe('ChuanJiaDan')
    expect(named('子弹')).toBe('ZiDan')
    expect(named('弹簧')).toBe('TanHuang')
    expect(named('弹射器')).toBe('TanSheQi')
    expect(named('十字镐')).toBe('ShiZiGao')
    expect(named('海盗船长')).toBe('HaiDaoChuanZhang')
    expect(named('骑士长剑')).toBe('QiShiChangJian')
    expect(named('雪茄')).toBe('XueJia')
    expect(named('伽马刀')).toBe('GaMaDao')
    expect(named('伽马射线枪')).toBe('GaMaSheXianQiang')
    expect(named('瑜伽垫')).toBe('YuJiaDian')
  })

  it('normalises full-width, accented and traditional characters', () => {
    expect(named('木桶０２')).toBe('MuTong02')
    expect(named('ＡＢＣ 木桶')).toBe('ABCMuTong')
    expect(named('café table')).toBe('CafeTable')
    expect(named('長劍')).toBe('ChangJian')
    expect(named('騎士長劍')).toBe('QiShiChangJian')
    expect(named('寶箱')).toBe('BaoXiang')
    expect(named('戰車')).toBe('ZhanChe')
    expect(named('😀木桶😀')).toBe('MuTong')
    expect(named('木桶（旧）')).toBe('MuTongJiu')
    expect(named('“火焰之剑”')).toBe('HuoYanZhiJian')
    expect(named('达·芬奇的飞行器')).toBe('DaFenQiDeFeiXingQi')
    expect(named('𠀀木')).toBe('Mu')
    expect(describeSlug({ name: '𠀀', typeLabelEn: 'Weapon' })).toEqual({ slug: 'Weapon', pinyin: false })
  })

  it('cuts a long name at a syllable', () => {
    const long = named('超级无敌旋转大风车和它的朋友们的故事以及更多更多的内容直到超过四十八个字符为止')
    // 48 characters would end inside "Shi" (…的故事)
    expect(long).toBe('ChaoJiWuDiXuanZhuanDaFengCheHeTaDePengYouMenDeGu')
    expect(named('超级无敌旋转大风车和它的朋友们的冒险故事')).toBe('ChaoJiWuDiXuanZhuanDaFengCheHeTaDePengYouMenDe')
    expect(named('Supercalifragilisticexpialidocious'.repeat(2))).toHaveLength(48)
  })

  it('keeps the words of an English name without its article', () => {
    expect(named('Wooden chair 01')).toBe('WoodenChair01')
    expect(named('a wooden stool')).toBe('WoodenStool')
    expect(named('The Witcher Sword')).toBe('WitcherSword')
    expect(named('knight_front_01')).toBe('KnightFront01')
    expect(named('robot-concept.final')).toBe('RobotConceptFinal')
  })

  it('uses the name, then the prompt, then the type', () => {
    expect(describeSlug({ name: '木桶', prompt: 'a wooden barrel' })).toEqual({ slug: 'MuTong', pinyin: true })
    expect(describeSlug({ name: 'Barrel', prompt: '一个木桶' })).toEqual({ slug: 'Barrel', pinyin: false })
    expect(describeSlug({ name: '', prompt: '一个木桶' })).toEqual({ slug: 'MuTong', pinyin: true })
    expect(describeSlug({ name: '', prompt: '一个木桶 a wooden barrel' })).toEqual({ slug: 'WoodenBarrel', pinyin: false })
    expect(describeSlug({ name: '', prompt: null, typeLabelEn: 'Medium prop' })).toEqual({ slug: 'MediumProp', pinyin: false })
    expect(describeSlug({ name: '', prompt: null })).toEqual({ slug: 'Asset', pinyin: false })
  })
})

describe('slug from a brief', () => {
  it('takes the noun at the end of the first clause', () => {
    expect(briefed('一个低多边形的木桶')).toBe('MuTong')
    expect(briefed('一把蓝色护手的骑士长剑')).toBe('QiShiChangJian')
    expect(briefed('一个卡通骑士角色，T-pose，全身')).toBe('KaTongQiShiJueSe')
    expect(briefed('一座被藤蔓覆盖的古老石桥')).toBe('GuLaoShiQiao')
    expect(briefed('一辆生锈的废弃皮卡车')).toBe('FeiQiPiKaChe')
    expect(briefed('两把交叉的海盗弯刀')).toBe('HaiDaoWanDao')
    expect(briefed('科幻风格的能量步枪，带瞄准镜')).toBe('NengLiangBuQiang')
    expect(briefed('一个中世纪风格的铁匠铺，带熔炉和铁砧')).toBe('TieJiangPu')
    // one character after 的 is too short for a name
    expect(briefed('勇者的盾')).toBe('YongZheDeDun')
    expect(briefed('一把生锈的剑')).toBe('ShengXiuDeJian')
    expect(briefed('超级无敌旋转大风车')).toBe('DiXuanZhuanDaFengChe')
  })

  it('names a one-word prompt after the word', () => {
    expect(['木桶', '石磨', '铁砧', '长剑', '盾牌'].map((prompt) => briefed(prompt))).toEqual(['MuTong', 'ShiMo', 'TieZhen', 'ChangJian', 'DunPai'])
  })

  it('skips opening phrases, counts and measure words', () => {
    expect(briefed('请帮我生成一个木桶')).toBe('MuTong')
    expect(briefed('生成一只可爱的小猫')).toBe('XiaoMao')
    expect(briefed('我想要一把剑')).toBe('Jian')
    expect(briefed('两只老虎')).toBe('LaoHu')
    expect(briefed('一头牛')).toBe('Niu')
    expect(briefed('这把剑')).toBe('Jian')
    expect(briefed('一個木桶')).toBe('MuTong')
    expect(briefed('3个木桶')).toBe('MuTong')
    expect(briefed('十二个苹果')).toBe('PingGuo')
    expect(briefed('一百只羊')).toBe('Yang')
    expect(briefed('一个 robot')).toBe('Robot')
    expect(briefed('生成一把 magic sword')).toBe('MagicSword')
    expect(briefed('三头犬')).toBe('SanTouQuan')
    expect(briefed('九头蛇')).toBe('JiuTouShe')
    expect(briefed('十字架')).toBe('ShiZiJia')
    expect(briefed('三角形')).toBe('SanJiaoXing')
    expect(briefed('几何体')).toBe('JiHeTi')
    expect(briefed('半兽人战士')).toBe('BanShouRenZhanShi')
    expect(briefed('要塞')).toBe('YaoSai')
  })

  it('ends the clause at punctuation but not at quotation marks', () => {
    expect(briefed('宝箱（打开状态）')).toBe('BaoXiang')
    expect(briefed('宝箱(打开)')).toBe('BaoXiang')
    expect(briefed('骑士/战士')).toBe('QiShi')
    expect(briefed('一把剑。很长。')).toBe('Jian')
    expect(briefed('剑……盾')).toBe('Jian')
    expect(briefed('机甲、科幻、硬表面')).toBe('JiJia')
    expect(briefed('一把名为“霜之哀伤”的长剑')).toBe('ChangJian')
    expect(briefed('T-pose，一个卡通骑士角色')).toBe('KaTongQiShiJueSe')
  })

  it('picks the object out of space-separated keywords', () => {
    expect(briefed('木桶 低多边形 卡通风格')).toBe('MuTong')
    expect(briefed('低模 PBR 木桶')).toBe('MuTong')
    expect(briefed('红色 木桶')).toBe('MuTong')
    expect(briefed('麦克风 复古')).toBe('MaiKeFeng')
    expect(briefed('木桶 4K 贴图')).toBe('MuTong')
    expect(briefed('Boss 战锤')).toBe('BossZhanChui')
    expect(briefed('一把 AK-47 步枪')).toBe('AK47BuQiang')
    expect(briefed('木桶 02')).toBe('MuTong02')
    expect(briefed('木桶 A')).toBe('MuTongA')
    expect(briefed('带铁箍的木桶 02')).toBe('MuTong02')
  })

  it('skips clauses that only describe the style', () => {
    expect(briefed('低多边形，木桶')).toBe('MuTong')
    expect(briefed('卡通风格，一个骑士')).toBe('QiShi')
    expect(briefed('写实风格，一座带烟囱的灯塔')).toBe('DengTa')
    expect(briefed('Q版，骑士')).toBe('QiShi')
    expect(briefed('白底，全身，重甲战士')).toBe('ZhongJiaZhanShi')
    expect(briefed('游戏道具：木桶')).toBe('MuTong')
    expect(briefed('华丽的、镶嵌宝石的骑士长剑')).toBe('QiShiChangJian')
    const things = ['木桶', '石磨', '铁砧', '长剑', '盾牌', '弓箭', '头盔', '宝箱', '火把', '药水']
    expect(things.map((thing) => briefed(`卡通风格，${thing}`))).toEqual(['MuTong', 'ShiMo', 'TieZhen', 'ChangJian', 'DunPai', 'GongJian', 'TouKui', 'BaoXiang', 'HuoBa', 'YaoShui'])
    expect(briefed('卡通风格')).toBe('KaTongFengGe')
    expect(briefed('写实，白底')).toBe('XieShi')
    expect(describeSlug({ name: '', prompt: '一个', typeLabelEn: 'Medium prop' })).toEqual({ slug: 'MediumProp', pinyin: false })
    expect(describeSlug({ name: '', prompt: '请帮我生成一把', typeLabelEn: 'Weapon' })).toMatchObject({ slug: 'Weapon' })
  })

  it('reads a sentence with spaces around English words as one', () => {
    expect(briefed('一个带 LED 灯的机器人')).toBe('JiQiRen')
    expect(briefed('一把带 PBR 材质的长剑')).toBe('ChangJian')
    expect(briefed('适用于 Unity 的木桶')).toBe('MuTong')
    expect(briefed('2D 转 3D 木桶')).toBe('MuTong')
    expect(briefed('任天堂 Switch 游戏机')).toBe('SwitchYouXiJi')
    expect(briefed('一辆 90 年代的跑车')).toBe('PaoChe')
    expect(briefed('RPG 游戏里的宝箱')).toBe('BaoXiang')
    expect(briefed('木桶 PBR 低多边形')).toBe('MuTong')
    expect(briefed('骑士 T-pose 全身')).toBe('QiShi')
    expect(briefed('骑士 蓝色的披风 金色的头盔')).toBe('QiShi')
  })

  it('strips the line number of a pasted list', () => {
    expect(['1.木桶', '2. 石磨', '3、铁砧', '4）长剑', '⑤盾牌', '(6) 弓箭', '- 头盔', '• 宝箱'].map((line) => briefed(line))).toEqual([
      'MuTong', 'ShiMo', 'TieZhen', 'ChangJian', 'DunPai', 'GongJian', 'TouKui', 'BaoXiang'
    ])
    expect(briefed('2.5D 木桶')).toBe('MuTong')
    expect(briefed('3.5米长的巨剑')).toBe('JuJian')
    expect(briefed('7.62毫米子弹')).toBe('A762HaoMiZiDan')
  })
})

describe('slug from English words', () => {
  it('takes the first three meaningful words', () => {
    expect(briefed('a low poly 3D model of the robot with antenna')).toBe('LowPolyRobot')
    expect(briefed('a small wooden stool')).toBe('SmallWoodenStool')
    expect(briefed('a cursed idol')).toBe('CursedIdol')
    expect(briefed('sword')).toBe('Sword')
  })

  it('takes the first clause that names an object', () => {
    expect(briefed('a wooden barrel, low poly, game ready')).toBe('WoodenBarrel')
    expect(briefed('a knight, T-pose, full body')).toBe('Knight')
    expect(briefed('low poly, a wooden barrel')).toBe('WoodenBarrel')
    expect(briefed('cartoon style, a red dragon')).toBe('RedDragon')
    expect(briefed(`barrel, ${STYLE}`)).toBe('Barrel')
    expect(briefed(`an anvil, ${STYLE}`)).toBe('Anvil')
    expect(briefed('low poly')).toBe('LowPoly')
    expect(briefed(STYLE)).toBe('Realistic')
    expect(briefed('a detailed medieval sword, ornate hilt')).toBe('DetailedMedievalSword')
    expect(briefed('a barrel with a wood texture, iron hoops')).toBe('BarrelWoodTexture')
    expect(briefed('front view of a knight, white background')).toBe('FrontViewKnight')
    expect(briefed('stylized, hand painted, a treasure chest')).toBe('TreasureChest')
    expect(briefed('in a dark fantasy style, a big dragon')).toBe('BigDragon')
  })

  it('prefers an English phrase next to the Chinese text', () => {
    expect(briefed('一把蓝色护手的骑士长剑 a knight sword')).toBe('KnightSword')
    expect(briefed('一只小猫 cute cat')).toBe('CuteCat')
    expect(briefed('a knight sword 骑士长剑')).toBe('KnightSword')
  })

  it('ignores technical terms in a Chinese brief', () => {
    expect(briefed('一个卡通骑士角色 T-pose')).toBe('KaTongQiShiJueSe')
    expect(briefed('木桶 PBR')).toBe('MuTong')
    expect(briefed('石磨 4K')).toBe('ShiMo')
    expect(briefed('铁砧 LOD0')).toBe('TieZhen')
    expect(briefed('一个木桶 low poly PBR')).toBe('MuTong')
    expect(briefed('一个木桶 game ready')).toBe('MuTong')
  })

  it('ignores English style descriptions in a Chinese brief', () => {
    expect(briefed('一把剑 dark fantasy style')).toBe('Jian')
    expect(briefed('木桶 realistic physically based materials')).toBe('MuTong')
    expect(briefed(`木桶, ${STYLE}`)).toBe('MuTong')
    expect(briefed(`一个卡通骑士角色，T-pose，全身, ${STYLE}`)).toBe('KaTongQiShiJueSe')
  })
})

describe('slug fallback', () => {
  it('uses the type label, then the fallback', () => {
    expect(briefed('😀😀', 'Medium prop')).toBe('MediumProp')
    expect(briefed('12345', 'Weapon')).toBe('Weapon')
    expect(briefed('', 'Small prop')).toBe('SmallProp')
    expect(briefed('😀')).toBe('Asset')
    expect(suggestSlug({ name: '2', prompt: '4K' })).toBe('Asset')
    expect(suggestSlug({ name: 'x', prompt: '' })).toBe('Asset')
    expect(suggestSlug({ name: '', prompt: null }, 'Clip')).toBe('Clip')
  })
})

describe('machine-made names', () => {
  const machine = [
    'IMG_20260101_123456',
    'IMG_1234',
    'IMG-20260101-WA0001',
    'DSC01234',
    'DSC_0042',
    'P1010001',
    'PXL_20260101_123456789',
    'mmexport1700000000000',
    'wx_camera_1700000000000',
    '微信图片_20260101123456',
    '微信截图_20260101123456',
    'QQ图片20260101123456',
    'Screenshot 2026-10-06 123456',
    'Screenshot_20260101-123456_Chrome',
    'Screen Shot 2026-10-06 at 12.34.56',
    '屏幕截图 2026-10-06 101112',
    '屏幕截图(3)',
    'Snipaste_2026-10-06_12-34-56',
    'image',
    'image (1)',
    'photo',
    'download',
    '12345',
    '2026-10-06',
    'a1b2c3d4e5f6',
    '0a1b2c3d-1111-2222-3333-444455556666',
    '未命名',
    '未命名模型',
    '粘贴的图片',
    '貼り付けた画像',
    '名称未設定のモデル',
    'Pasted image',
    'Untitled model',
    'untitled-2'
  ]
  it.each(machine)('%s', (stem) => {
    expect(isMachineName(stem)).toBe(true)
    expect(suggestSlug({ name: stem, typeLabelEn: 'Medium prop' })).toBe('MediumProp')
    expect(suggestSlug({ name: '', prompt: stem, typeLabelEn: 'Medium prop' })).toBe('MediumProp')
  })

  it('accepts names that resemble machine-made ones', () => {
    for (const name of ['Sam', 'Sam 2', 'P40', 'Pic the fox', 'facade01', 'Scanner', 'Scan 3', 'Imogen', 'Photon blade', '图片框', '照片墙', '截图工具', 'Model', 'scene', 'deadbeef']) {
      expect(isMachineName(name), name).toBe(false)
    }
    expect(named('Sam 2')).toBe('Sam2')
    expect(named('MK 40 tank')).toBe('MK40Tank')
    expect(named('Sam')).toBe('Sam')
    expect(named('facade01')).toBe('Facade01')
    expect(named('图片框')).toBe('TuPianKuang')
  })
})

describe('valid slugs', () => {
  const inputs = [
    '', ' ', '木桶', '😀', '2', 'x', '的', '一个', '３Ｄ 打印机', 'a', 'A'.repeat(200), '很长的名字'.repeat(40), '\n\t', '....', '木桶\n铁砧', '"quoted"', "king's sword",
    '국왕의 검', 'かたな', '刀 かたな', 'épée', '𠀀𠀁', '0', '-', '_', 'IMG_1', '[[x]]', '<script>', 'C:\\Models\\木桶.glb', '../x'
  ]
  it.each(inputs)('%j', (input) => {
    expect(suggestSlug({ name: input })).toMatch(SLUG_RE)
    expect(suggestSlug({ name: '', prompt: input })).toMatch(SLUG_RE)
    expect(suggestSlug({ name: input, prompt: input, typeLabelEn: input })).toMatch(SLUG_RE)
    expect(uniqueSlug(input, () => false)).toMatch(SLUG_RE)
    expect(importSlug(input, input, null)).toMatch(SLUG_RE)
  })
})

describe('requestSlug', () => {
  it('names a request after its brief, not the style lock', () => {
    expect(requestSlug({ name: '木桶', brief: '木桶' }, text(`木桶, ${STYLE}`), 'Medium prop')).toBe('MuTong')
    expect(requestSlug({ name: 'barrel', brief: 'barrel' }, text(`barrel, ${STYLE}`), 'Medium prop')).toBe('Barrel')
    expect(requestSlug({ name: 'a rusty iron sword', brief: 'a rusty iron sword' }, text(`a rusty iron sword, ${STYLE}`), 'Weapon')).toBe('RustyIronSword')
    expect(requestSlug({ name: '一个低多边形的木桶', brief: '一个低多边形的木桶' }, text('A low-poly wooden barrel with iron hoops, game asset'), 'Medium prop')).toBe('MuTong')
  })

  it('names a Chinese prompt without a brief by its first clause', () => {
    expect(requestSlug({ name: '木桶' }, text(`木桶, ${STYLE}`), 'Medium prop')).toBe('MuTong')
    expect(requestSlug({ name: '一个卡通骑士角色' }, text(`一个卡通骑士角色，T-pose，全身, ${STYLE}`), 'Character')).toBe('KaTongQiShiJueSe')
    expect(requestSlug({ name: '石磨', brief: null }, text('石磨'), null)).toBe('ShiMo')
  })

  it('prefers a chosen name over the automatic one', () => {
    const prompt = '一把蓝色护手的骑士长剑 a knight sword'
    expect(requestSlug({ name: '一把蓝色护手的骑士长剑' }, text(prompt), 'Weapon')).toBe('KnightSword')
    expect(requestSlug({ name: '一个低多边形的木桶' }, text('一个低多边形的木桶，带铁箍'), null)).toBe('MuTong')
    expect(requestSlug({ name: '骑士长剑' }, text(prompt), 'Weapon')).toBe('QiShiChangJian')
    expect(requestSlug({ name: '铁桶' }, text('一个低多边形的木桶'), null)).toBe('TieTong')
    expect(requestSlug({ name: 'Wooden chair 01' }, text('一把木椅'), null)).toBe('WoodenChair01')
    expect(requestSlug({ name: '  ' }, text('一把木椅'), null)).toBe('MuYi')
    expect(requestSlug({ name: '一座带烟囱的灯塔' }, text('写实风格，一座带烟囱的灯塔'), null)).toBe('DengTa')
    expect(requestSlug({ name: '一个带 LED 灯的机器人' }, text(`一个带 LED 灯的机器人, ${STYLE}`), null)).toBe('JiQiRen')
  })

  it('names an English prompt without a brief by its first clause', () => {
    expect(requestSlug({ name: 'barrel' }, text(`barrel, ${STYLE}`), 'Medium prop')).toBe('Barrel')
    expect(requestSlug({ name: 'x' }, text(`barrel, ${STYLE}`), 'Medium prop')).toBe('Barrel')
    expect(requestSlug({ name: 'IMG_0001' }, text(`a knight, T-pose, full body, ${STYLE}`), 'Character')).toBe('Knight')
  })

  it('names a picture by its name, brief or type', () => {
    const image = { mode: 'image' as const, imageId: 'img_00000000000000000000' as const }
    expect(requestSlug({ name: '小木凳' }, image, 'Small prop')).toBe('XiaoMuDeng')
    expect(requestSlug({ name: '铁桶', brief: '木桶' }, image, 'Small prop')).toBe('TieTong')
    expect(requestSlug({ name: '未命名模型', brief: '木桶' }, image, 'Small prop')).toBe('MuTong')
    expect(requestSlug({ name: 'IMG_20260101_123456', brief: 'IMG_20260101_123456' }, image, 'Small prop')).toBe('SmallProp')
    expect(requestSlug({ name: '粘贴的图片' }, image, null)).toBe('Asset')
  })
})

describe('importSlug', () => {
  it('prefers the file name over a Chinese label', () => {
    expect(importSlug('木桶', '木桶', null)).toBe('MuTong')
    expect(importSlug('木箱', 'wooden-crate', 'Medium prop')).toBe('WoodenCrate')
    expect(importSlug('旧木桶 Barrel', 'Old Barrel', 'Small prop')).toBe('OldBarrel')
    expect(importSlug('木桶 2', '木桶', null)).toBe('MuTong')
  })

  it('prefers an English name from the caller', () => {
    expect(importSlug('Wooden crate', 'wooden-crate', 'Medium prop')).toBe('WoodenCrate')
    expect(importSlug('Old Oak Cask', 'barrel', 'Medium prop')).toBe('OldOakCask')
    expect(importSlug('cube (2)', 'cube', null)).toBe('Cube2')
    expect(importSlug('Local', '木桶', null)).toBe('Local')
    expect(importSlug('x', 'barrel', null)).toBe('Barrel')
    expect(importSlug('IMG_0001', '木桶', null)).toBe('MuTong')
  })

  it('falls back to the label for a machine-made file name', () => {
    expect(importSlug('我的模型', 'IMG_0001', null)).toBe('WoDeMoXing')
    expect(importSlug('0a1b2c3d4e5f', '0a1b2c3d4e5f', 'Medium prop')).toBe('MediumProp')
    expect(importSlug('x', '12345', null)).toBe('Asset')
  })
})

describe('unique names', () => {
  it('adds a two-digit number to a taken slug', () => {
    const taken = new Set(['mutong', 'mutong01'])
    const isTaken = (candidate: string): boolean => taken.has(candidate.toLowerCase())
    expect(uniqueSlug('木桶', isTaken)).toBe('MuTong02')
    expect(uniqueSlug('MuTong', isTaken)).toBe('MuTong02')
    expect(uniqueSlug('铁砧', isTaken)).toBe('TieZhen')
    expect(uniqueSlug('mossy rock', isTaken)).toBe('MossyRock')
    expect(uniqueSlug('IMG1234', isTaken)).toBe('IMG1234')
    expect(uniqueSlug('TheRock', isTaken)).toBe('TheRock')
    expect(uniqueSlug('A', isTaken)).toBe('A')
    expect(uniqueSlug('', isTaken)).toBe('Asset')
  })

  it('gives twenty prompts twenty different names', () => {
    const prompts = ['木桶', '石磨', '铁砧', '长剑', '盾牌', '弓箭', '头盔', '宝箱', '火把', '药水', '卷轴', '战斧', '法杖', '马车', '水井', '风车', '灯笼', '陶罐', '钥匙', '木箱']
    const slugs = assignSlugs(prompts.map((prompt) => ({ slug: suggestSlug({ name: '', prompt, typeLabelEn: 'Medium prop' }), typed: false })))
    expect(slugs.map((entry) => entry.slug)).toEqual([
      'MuTong', 'ShiMo', 'TieZhen', 'ChangJian', 'DunPai', 'GongJian', 'TouKui', 'BaoXiang', 'HuoBa', 'YaoShui',
      'JuanZhou', 'ZhanFu', 'FaZhang', 'MaChe', 'ShuiJing', 'FengChe', 'DengLong', 'TaoGuan', 'YaoShi', 'MuXiang'
    ])
    expect(slugs.every((entry) => !entry.clash)).toBe(true)
    expect(prompts.map((prompt) => requestSlug({ name: prompt, brief: prompt }, text(`${prompt}, ${STYLE}`), 'Medium prop'))).toEqual(slugs.map((entry) => entry.slug))
  })

  it('numbers equal names the way the library does', () => {
    const wish = (slug: string, typed = false): { slug: string; typed: boolean } => ({ slug, typed })
    expect(assignSlugs([wish('MuTong'), wish('MuTong'), wish('ShiMo'), wish('MuTong')]).map((entry) => entry.slug)).toEqual(['MuTong', 'MuTong01', 'ShiMo', 'MuTong02'])
    const library: string[] = []
    for (let i = 0; i < 3; i++) library.push(uniqueSlug('木桶', (candidate) => library.some((slug) => slug.toLowerCase() === candidate.toLowerCase())))
    expect(library).toEqual(['MuTong', 'MuTong01', 'MuTong02'])
    expect(assignSlugs([wish('MuTong'), wish('Mutong')]).map((entry) => entry.slug)).toEqual(['MuTong', 'Mutong01'])
  })

  it('keeps typed slugs and renumbers suggested ones', () => {
    const result = assignSlugs([
      { slug: 'MuTong', typed: false },
      { slug: 'MuTong', typed: true },
      { slug: 'MuTong01', typed: true },
      { slug: 'MuTong', typed: false },
      { slug: 'ShiMo', typed: true },
      { slug: 'shimo', typed: true },
      { slug: 'TieZhen', typed: false }
    ])
    expect(result).toEqual([
      { slug: 'MuTong02', clash: false },
      { slug: 'MuTong', clash: false },
      { slug: 'MuTong01', clash: false },
      { slug: 'MuTong03', clash: false },
      { slug: 'ShiMo', clash: true },
      { slug: 'shimo', clash: true },
      { slug: 'TieZhen', clash: false }
    ])
  })
})

describe('derived slugs', () => {
  it('recognises the slug of a name, numbered or not', () => {
    expect(isDerivedSlug('MuTong', '木桶')).toBe(true)
    expect(isDerivedSlug('MuTong01', '木桶')).toBe(true)
    expect(isDerivedSlug('MuTong123', '木桶')).toBe(true)
    expect(isDerivedSlug('BossZhanChui', 'Boss 战锤')).toBe(true)
    expect(isDerivedSlug('WoodenStool', 'a wooden stool')).toBe(true)
  })

  it('recognises a slug made from the brief', () => {
    expect(isDerivedSlug('MuTong', '一个低多边形的木桶')).toBe(true)
    expect(isDerivedSlug('QiShiChangJian', '一把蓝色护手的骑士长剑')).toBe(true)
  })

  it('recognises slugs made without pinyin', () => {
    expect(isDerivedSlug('Asset', '木桶')).toBe(true)
    expect(isDerivedSlug('Asset04', '石头')).toBe(true)
    expect(isDerivedSlug('Barrel', '旧木桶 Barrel')).toBe(true)
  })

  it('rejects a slug from the director, the type or the user', () => {
    expect(isDerivedSlug('MediumProp', '木桶')).toBe(false)
    expect(isDerivedSlug('WoodenBarrel', '木桶')).toBe(false)
    expect(isDerivedSlug('MossyRock', '石头')).toBe(false)
    expect(isDerivedSlug('MuTong7', '木桶')).toBe(false)
    expect(isDerivedSlug('MuTongs', '木桶')).toBe(false)
  })

  it('tells whether a name can become a slug', () => {
    expect(canNameSlug('铁桶')).toBe(true)
    expect(canNameSlug('石头 2')).toBe(true)
    expect(canNameSlug('ＡＢＣ')).toBe(true)
    expect(canNameSlug('😀')).toBe(false)
    expect(canNameSlug('𠀀')).toBe(false)
    expect(canNameSlug('  ')).toBe(false)
  })
})

describe('cleanSlugInput', () => {
  it('keeps up to 48 ASCII letters and digits', () => {
    expect(cleanSlugInput('Mu Tong_02!')).toBe('MuTong02')
    expect(cleanSlugInput('9lives')).toBe('Lives')
    expect(cleanSlugInput('木桶')).toBe('')
    expect(cleanSlugInput('a'.repeat(60))).toHaveLength(48)
    expect(cleanSlugInput('MuTong')).toMatch(SLUG_RE)
  })

  it('shows the slug the library will store', () => {
    expect(cleanSlugInput('oak cask 2')).toBe('Oakcask2')
    expect(cleanSlugInput('iPhoneCase')).toBe('IPhoneCase')
    expect(cleanSlugInput('o')).toBe('O')
    for (const typed of ['oakcask2', 'iPhone', 'stoneQuern', 'a', 'x1', 'theRock', 'aBarrel', 'an', 'IMG1234', 'untitled', 'image', 'MUTONG', 'a'.repeat(60)]) {
      const shown = cleanSlugInput(typed)
      expect(shown).toMatch(SLUG_RE)
      expect(uniqueSlug(shown, () => false), typed).toBe(shown)
    }
  })
})

describe('pinyinOf', () => {
  it('returns a syllable per Chinese character, null for others', () => {
    expect(pinyinOf('木桶 02')).toEqual(['mu', 'tong', null, null, null])
    expect(pinyinOf('Boss战锤')).toEqual([null, null, null, null, 'zhan', 'chui'])
    expect(pinyinOf('𠀀龙😀')).toEqual([null, 'long', null])
    expect(pinyinOf('')).toEqual([])
    expect(pinyinOf('abc')).toEqual([null, null, null])
  })
})
