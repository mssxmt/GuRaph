import { createRng } from './rng.ts'

const NAMES = (
  '薄氷 遠雷 残像 月面 磁北 暗号 残響 白夜 極光 彗星 星屑 日蝕 月蝕 黎明 薄明 宵闇 天頂 地平 航跡 潮汐 ' +
  '深海 氷晶 霧氷 樹氷 細氷 初霜 淡雪 風花 雪渓 雨粒 驟雨 霧雨 雷光 陽炎 虹彩 光年 視差 偏光 干渉 共振 ' +
  '位相 回折 屈折 量子 粒子 電離 放電 帯電 磁場 真空 臨界 閾値 零度 絶縁 導線 回路 信号 符号 復号 断片 ' +
  '残滓 余白 空白 静止 慣性 軌道 衛星 銀河 星雲 星間 恒星 惑星 流星 隕石 砂漠 氷河 火口 溶岩 結晶 鉱脈 ' +
  '水脈 水銀 白金 石英 雲母 蛍石 琥珀 瑪瑙 黒点 白点 灯台 夜光 反射 残光 薄暮 未明 夜半 明滅 遠景 記憶 ' +
  '忘却 胎動 羽化 胞子 菌糸 珊瑚 海月 鯨骨 無風 凪間 静穏 遊星 斥力 引力 視界 余震 音叉 時差 光跡 無音'
).split(' ')

/** A two-character title, the way tea bowls are given one. Never repeats inside a world. */
export function nameFor(seed: number, taken: ReadonlySet<string>): string {
  const free = NAMES.filter((n) => !taken.has(n))
  const from = free.length ? free : NAMES
  return from[Math.floor(createRng(seed)() * from.length)]!
}

export const NAME_COUNT = new Set(NAMES).size
