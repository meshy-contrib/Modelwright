// Real-world sizes per asset type. Published anchors are Unity's player box (1.0 × 1.8 m), door (1.25 × 2.5 m) and
// wall (3.0 m) and Meshy's rigging height of 1.7 m, the rest are ordinary dimensions.

import { sameText } from '../common'
import type { LocalizedText } from '../common'
import type { ScaleAxis, ScaleTable, ScaleTableRow } from '../domain/preset'

/** Metres along each type's scale axis (`h` = height, `longest` = longest side). */
export const SCALE_TABLE: ScaleTable = {
  character_humanoid: { default: { h: 1.75 }, subtypes: { adult: 1.75, tall_hero: 1.9, child: 1.2, chibi: 1.0, giant: 3.0 } },
  creature_quadruped: {
    default: { h: 1.0 },
    subtypes: { cat: 0.3, dog: 0.6, wolf: 0.85, deer: 1.2, horse: 1.6, bear: 1.4, dragon: 4.0, rat: 0.1 }
  },
  prop_small: {
    default: { longest: 0.2 },
    subtypes: { coin: 0.03, key: 0.07, mug: 0.1, potion: 0.15, book: 0.25, bottle: 0.3, lantern: 0.35, skull: 0.2 }
  },
  prop_medium: {
    default: { longest: 1.0 },
    subtypes: { crate: 1.0, barrel: 0.9, chest: 0.8, sack: 0.7, signpost: 1.8, campfire: 0.9 }
  },
  prop_large: {
    default: { longest: 3.0 },
    subtypes: { cart: 3.0, statue: 3.0, well: 2.0, market_stall: 3.0, boulder: 2.5, container: 6.0 }
  },
  weapon: {
    default: { longest: 1.0 },
    subtypes: {
      dagger: 0.35,
      sword: 1.0,
      greatsword: 1.6,
      axe: 0.8,
      mace: 0.7,
      spear: 2.2,
      staff: 1.8,
      bow: 1.5,
      shield: 0.8,
      pistol: 0.2,
      rifle: 1.0,
      wand: 0.35
    }
  },
  vehicle: {
    default: { longest: 4.5 },
    subtypes: { bicycle: 1.8, motorcycle: 2.1, car: 4.5, van: 5.5, truck: 7.5, bus: 12.0, tank: 7.0, rowboat: 4.0 }
  },
  building: {
    default: { h: 6.0 },
    subtypes: { hut: 3.5, house_1_storey: 5.0, house_2_storey: 8.0, tower: 15.0, shed: 3.0 },
    rules: { storeyHeight: 3.0, doorHeight: 2.1, doorWidth: 0.9 }
  },
  furniture: {
    default: { h: 0.9 },
    subtypes: {
      chair: 0.9,
      stool: 0.5,
      table: 0.75,
      desk: 0.75,
      bed: 0.6,
      sofa: 0.85,
      wardrobe: 2.0,
      bookshelf: 1.8,
      nightstand: 0.55,
      floor_lamp: 1.6
    }
  },
  env_modular: {
    default: { longest: 4.0 },
    subtypes: { wall_4x3: 4.0, floor_2x2: 2.0, floor_4x4: 4.0, pillar: 3.0, stairs: 3.0, fence_section: 2.0, doorframe: 2.4 },
    grid: 0.5
  },
  foliage: {
    default: { h: 6.0 },
    subtypes: { grass_clump: 0.4, flower: 0.3, bush: 1.0, sapling: 2.0, tree: 6.0, big_tree: 15.0, rock: 1.0, mushroom: 0.15, stump: 0.6 }
  },
  clothing_accessory: {
    default: { longest: 0.4 },
    subtypes: { hat: 0.3, helmet: 0.3, backpack: 0.5, boots: 0.3, cape: 1.3, belt: 0.4, glasses: 0.15 }
  },
  food: {
    default: { longest: 0.12 },
    subtypes: { apple: 0.08, bread: 0.25, cheese: 0.15, plate: 0.25, fish: 0.3, cake: 0.25, mug: 0.1 }
  },
  vfx_mesh: { default: { longest: 1.0 } }
}

export const SCALE_SUBTYPE_LABELS: Record<string, LocalizedText> = {
  adult: { zh: '成年人', en: 'Adult', ja: '成人' },
  tall_hero: { zh: '高大英雄', en: 'Tall hero', ja: '背の高いヒーロー' },
  child: { zh: '儿童', en: 'Child', ja: '子供' },
  chibi: { zh: 'Q 版', en: 'Chibi', ja: 'デフォルメ（ちびキャラ）' },
  giant: { zh: '巨人', en: 'Giant', ja: '巨人' },
  cat: { zh: '猫', en: 'Cat', ja: '猫' },
  dog: { zh: '狗', en: 'Dog', ja: '犬' },
  wolf: { zh: '狼', en: 'Wolf', ja: 'オオカミ' },
  deer: { zh: '鹿', en: 'Deer', ja: '鹿' },
  horse: { zh: '马', en: 'Horse', ja: '馬' },
  bear: { zh: '熊', en: 'Bear', ja: '熊' },
  dragon: { zh: '龙', en: 'Dragon', ja: 'ドラゴン' },
  rat: { zh: '老鼠', en: 'Rat', ja: 'ネズミ' },
  coin: { zh: '硬币', en: 'Coin', ja: 'コイン' },
  key: { zh: '钥匙', en: 'Key', ja: '鍵' },
  mug: { zh: '杯子', en: 'Mug', ja: 'マグカップ' },
  potion: { zh: '药水瓶', en: 'Potion', ja: 'ポーション瓶' },
  book: { zh: '书', en: 'Book', ja: '本' },
  bottle: { zh: '瓶子', en: 'Bottle', ja: '瓶' },
  lantern: { zh: '提灯', en: 'Lantern', ja: 'ランタン' },
  skull: { zh: '头骨', en: 'Skull', ja: '頭蓋骨' },
  crate: { zh: '木箱', en: 'Crate', ja: '木箱' },
  barrel: { zh: '木桶', en: 'Barrel', ja: '樽' },
  chest: { zh: '宝箱', en: 'Chest', ja: '宝箱' },
  sack: { zh: '麻袋', en: 'Sack', ja: '麻袋' },
  signpost: { zh: '路牌', en: 'Signpost', ja: '道標' },
  campfire: { zh: '篝火', en: 'Campfire', ja: '焚き火' },
  cart: { zh: '推车', en: 'Cart', ja: '荷車' },
  statue: { zh: '雕像', en: 'Statue', ja: '彫像' },
  well: { zh: '水井', en: 'Well', ja: '井戸' },
  market_stall: { zh: '集市摊位', en: 'Market stall', ja: '市場の露店' },
  boulder: { zh: '巨石', en: 'Boulder', ja: '巨石' },
  container: { zh: '集装箱', en: 'Shipping container', ja: 'コンテナ' },
  dagger: { zh: '匕首', en: 'Dagger', ja: '短剣' },
  sword: { zh: '单手剑', en: 'Sword', ja: '片手剣' },
  greatsword: { zh: '大剑', en: 'Greatsword', ja: '大剣' },
  axe: { zh: '斧', en: 'Axe', ja: '斧' },
  mace: { zh: '钉锤', en: 'Mace', ja: 'メイス' },
  spear: { zh: '长矛', en: 'Spear', ja: '槍' },
  staff: { zh: '法杖', en: 'Staff', ja: '杖' },
  bow: { zh: '弓', en: 'Bow', ja: '弓' },
  shield: { zh: '盾牌', en: 'Shield', ja: '盾' },
  pistol: { zh: '手枪', en: 'Pistol', ja: '拳銃' },
  rifle: { zh: '步枪', en: 'Rifle', ja: 'ライフル' },
  wand: { zh: '魔杖', en: 'Wand', ja: '魔法の杖' },
  bicycle: { zh: '自行车', en: 'Bicycle', ja: '自転車' },
  motorcycle: { zh: '摩托车', en: 'Motorcycle', ja: 'オートバイ' },
  car: { zh: '轿车', en: 'Car', ja: '乗用車' },
  van: { zh: '面包车', en: 'Van', ja: 'ワゴン車' },
  truck: { zh: '卡车', en: 'Truck', ja: 'トラック' },
  bus: { zh: '公交车', en: 'Bus', ja: 'バス' },
  tank: { zh: '坦克', en: 'Tank', ja: '戦車' },
  rowboat: { zh: '小木船', en: 'Rowboat', ja: '手漕ぎボート' },
  hut: { zh: '小屋', en: 'Hut', ja: '小屋' },
  house_1_storey: { zh: '单层房屋', en: 'One-story house', ja: '平屋' },
  house_2_storey: { zh: '两层房屋', en: 'Two-story house', ja: '2 階建ての家' },
  tower: { zh: '塔楼', en: 'Tower', ja: '塔' },
  shed: { zh: '棚屋', en: 'Shed', ja: '物置小屋' },
  chair: { zh: '椅子', en: 'Chair', ja: '椅子' },
  stool: { zh: '凳子', en: 'Stool', ja: 'スツール' },
  table: { zh: '桌子', en: 'Table', ja: 'テーブル' },
  desk: { zh: '书桌', en: 'Desk', ja: '机' },
  bed: { zh: '床', en: 'Bed', ja: 'ベッド' },
  sofa: { zh: '沙发', en: 'Sofa', ja: 'ソファ' },
  wardrobe: { zh: '衣柜', en: 'Wardrobe', ja: 'ワードローブ' },
  bookshelf: { zh: '书架', en: 'Bookshelf', ja: '本棚' },
  nightstand: { zh: '床头柜', en: 'Nightstand', ja: 'ナイトスタンド' },
  floor_lamp: { zh: '落地灯', en: 'Floor lamp', ja: 'フロアランプ' },
  wall_4x3: { zh: '墙体 4×3 m', en: 'Wall 4×3 m', ja: '壁 4×3 m' },
  floor_2x2: { zh: '地板 2×2 m', en: 'Floor 2×2 m', ja: '床 2×2 m' },
  floor_4x4: { zh: '地板 4×4 m', en: 'Floor 4×4 m', ja: '床 4×4 m' },
  pillar: { zh: '立柱', en: 'Pillar', ja: '柱' },
  stairs: { zh: '楼梯', en: 'Stairs', ja: '階段' },
  fence_section: { zh: '栅栏段', en: 'Fence section', ja: '柵の一区画' },
  doorframe: { zh: '门框', en: 'Doorframe', ja: 'ドア枠' },
  grass_clump: { zh: '草丛', en: 'Grass clump', ja: '草むら' },
  flower: { zh: '花', en: 'Flower', ja: '花' },
  bush: { zh: '灌木', en: 'Bush', ja: '低木' },
  sapling: { zh: '小树', en: 'Sapling', ja: '若木' },
  tree: { zh: '树', en: 'Tree', ja: '木' },
  big_tree: { zh: '大树', en: 'Big tree', ja: '大木' },
  rock: { zh: '岩石', en: 'Rock', ja: '岩' },
  mushroom: { zh: '蘑菇', en: 'Mushroom', ja: 'キノコ' },
  stump: { zh: '树桩', en: 'Stump', ja: '切り株' },
  hat: { zh: '帽子', en: 'Hat', ja: '帽子' },
  helmet: { zh: '头盔', en: 'Helmet', ja: 'ヘルメット' },
  backpack: { zh: '背包', en: 'Backpack', ja: 'バックパック' },
  boots: { zh: '靴子', en: 'Boots', ja: 'ブーツ' },
  cape: { zh: '披风', en: 'Cape', ja: 'マント' },
  belt: { zh: '腰带', en: 'Belt', ja: 'ベルト' },
  glasses: { zh: '眼镜', en: 'Glasses', ja: 'メガネ' },
  apple: { zh: '苹果', en: 'Apple', ja: 'リンゴ' },
  bread: { zh: '面包', en: 'Bread', ja: 'パン' },
  cheese: { zh: '奶酪', en: 'Cheese', ja: 'チーズ' },
  plate: { zh: '盘子', en: 'Plate', ja: '皿' },
  fish: { zh: '鱼', en: 'Fish', ja: '魚' },
  cake: { zh: '蛋糕', en: 'Cake', ja: 'ケーキ' }
}

export function scaleSubtypeLabel(key: string): LocalizedText {
  return SCALE_SUBTYPE_LABELS[key] ?? sameText(key)
}

export function scaleRowDefault(row: ScaleTableRow, axis: ScaleAxis): number | null {
  const value = axis === 'height' ? row.default.h : row.default.longest
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
}

