import { CLAY_SPECS, MAX_VESSELS } from '../core/contract.ts'
import { SCALES } from '../core/pitch.ts'

/**
 * The tools an AI is given, in plain data: the server turns them into the schema it announces, the page checks what
 * arrives against the same list. Keeping a second, page-side list of rules was rejected; the two would drift apart.
 */
export type Param = { about: string; optional?: boolean } & (
  | { type: 'number'; min: number; max: number; whole?: boolean }
  | { type: 'text'; max: number }
  | { type: 'choice'; of: readonly string[] }
  | { type: 'flag' }
  /** Note name, or the number of a tooth counted from the foot. */
  | { type: 'pitch' }
  /** Number or title. */
  | { type: 'vessel' }
  | { type: 'list'; of: Param; min: number; max: number }
  | { type: 'record'; of: Param; max: number }
  | { type: 'group'; fields: Record<string, Param> }
)

export interface ToolSpec {
  name: string
  title: string
  about: string
  params: Record<string, Param>
  /** False for tools that only look. */
  changes: boolean
}

export const CLAY_KEYS = CLAY_SPECS.map((c) => c.key)
const SCALE_IDS = SCALES.map((s) => s.id)

const vessel: Param = { type: 'vessel', about: '器の番号か銘' }
const clay: Param = { type: 'choice', of: CLAY_KEYS, about: '土＝音色。' + CLAY_SPECS.map((c) => `${c.key} ${c.name}（${c.voice}）`).join('、') }
const pitch: Param = { type: 'pitch', about: '音の高さ。"E4" "F#3" "220Hz"、または look が示す歯の番号。音階に無い音は最寄りの歯に寄る' }
const force: Param = { type: 'number', min: 0, max: 1, optional: true, about: '強さ＝盛りの厚み。省くと 0.8' }
const at: Param = { type: 'number', min: 0, max: 32, about: 'ループの中の位置。拍で数え、0 が一拍目' }
const maybe = (param: Param, about?: string): Param => ({ ...param, optional: true, ...(about ? { about } : {}) })
const place = (axis: string): Param => ({ type: 'number', min: -12, max: 12, optional: true, about: axis })

export const TOOLS: readonly ToolSpec[] = [
  {
    name: 'look', title: '見る', changes: false,
    about: '部屋のようすを文字で返す。器ごとに、場所・拍・性質と、表面の譜（1〜9 が打点と強さ、- が伸ばし、. が無音）が並ぶ。譜はそのまま lay の lines に書き戻せる。何かを変える前に、まずこれで見る。',
    params: {
      vessel: maybe(vessel, '一つの器だけを見るとき、その番号か銘'),
      picture: { type: 'flag', optional: true, about: 'true で、画面の画像も返す' },
    },
  },
  {
    name: 'listen', title: '聴く', changes: false,
    about: '今の世界を最初から鳴らし、どう聞こえるかを言葉と数値で返す（音量の流れ、帯域のつり合い、打点の密度、明るさ、広がり、聞こえる音名、直すとよい点）。スピーカーは鳴らさない。何か作ったら必ず聴いて、つり合いを直す。',
    params: {
      beats: { type: 'number', min: 4, max: 128, optional: true, about: '聴く長さ（拍）。省くと 32' },
      vessel: maybe(vessel, '一つの器だけを抜き出して聴くとき、その番号か銘'),
      picture: { type: 'flag', optional: true, about: 'true で、音の絵（横が時間、縦が音の高さ）も返す' },
    },
  },
  {
    name: 'raise', title: 'すくい上げる', changes: true,
    about: `床から新しい器をすくい上げる。一つの器が一つのループで、一周の拍数は器ごとに変えられる。同時に置けるのは ${MAX_VESSELS} 個まで。`,
    params: {
      clay: { ...clay, about: '器の素地の色。音には関わらない（音は lay で盛る）。' } as Param,
      name: { type: 'text', max: 12, optional: true, about: '銘。二文字ほどの言葉がよい。省くと自動で付く' },
      beats: { type: 'number', min: 0.25, max: 32, optional: true, about: '一周の拍数。省くと 8。ほかの器と違う長さ（3, 5, 7…）にすると、巡るたびに重なりが変わる' },
      height: { type: 'number', min: 0.6, max: 3.4, optional: true, about: '高さ＝音域。2 で C1 から 7 オクターブ。省くと 2' },
      x: place('左右の位置。負が左。そのまま定位になる。省くと空いた場所'),
      z: place('前後の位置。正が手前。奥ほど遠くで鳴る。省くと空いた場所'),
      lit: { type: 'flag', optional: true, about: 'すぐ火を入れるか。省くと true。火の道で後から始めるなら false' },
    },
  },
  {
    name: 'lay', title: '盛る', changes: true,
    about: '器に音を盛る。lines は譜をそのまま書く方法で、送った高さの行だけがその土で置き換わる（全部 "." なら消える）。notes は一つずつ足す方法で、滑る音も書ける。GLASS と ONYX は打った瞬間が鳴って尾を引き、HALO・COPPER・VAPOR・VOLT は盛ってある間ずっと鳴る。',
    params: {
      vessel, clay,
      lines: {
        type: 'record', max: 32, optional: true,
        of: { type: 'text', max: 400, about: '一周ぶんの譜。何文字でも一周に等分される。| と空白は無視' },
        about: '高さ → 譜。例 {"E5":"9...|5-..|7...|....", "A3":"--------|--------"}。全部 "-" なら途切れない輪（持続音）',
      },
      notes: {
        type: 'list', min: 1, max: 128, optional: true, about: '足す音の並び',
        of: {
          type: 'group', about: '一つの音',
          fields: {
            at, pitch,
            beats: { type: 'number', min: 0.01, max: 32, optional: true, about: '長さ（拍）。省くと 0.25' },
            force,
            to: maybe(pitch, '終わりの高さ。書くと、その高さまで滑る'),
          },
        },
      },
    },
  },
  {
    name: 'rope', title: '縄を転がす', changes: true,
    about: '縄を器に一周転がし、等間隔に近い打点を付ける（ユークリッドのリズム）。3 打を 8 つ割りに、5 打を 16 割りに、のように使う。',
    params: {
      vessel, clay, pitch,
      pulses: { type: 'number', min: 1, max: 64, whole: true, about: '打つ数' },
      steps: { type: 'number', min: 1, max: 128, whole: true, about: '一周をいくつに割るか' },
      rotate: { type: 'number', min: -128, max: 128, whole: true, optional: true, about: '何割りぶん後ろへずらすか' },
      accent: { type: 'number', min: 0, max: 1, optional: true, about: '強弱のむら。省くと 0.35' },
      force,
    },
  },
  {
    name: 'chatter', title: '刻む', changes: true,
    about: '回る壁に刃を跳ねさせ、だんだん詰まる（または広がる）連打を付ける。グリッチやロールに使う。',
    params: {
      vessel, clay, pitch, at,
      count: { type: 'number', min: 2, max: 64, whole: true, about: '刻みの数' },
      beats: { type: 'number', min: 0.02, max: 32, about: '全体の長さ（拍）' },
      ratio: { type: 'number', min: 0.5, max: 1.8, optional: true, about: '次の間隔が前の何倍か。1 未満で詰まり、1 より大きいと広がる。省くと 0.88' },
      climb: { type: 'number', min: -48, max: 48, optional: true, about: '終わりまでに上がる半音数' },
      force,
    },
  },
  {
    name: 'draw', title: '絵を押す', changes: true,
    about: '文字で描いた絵をそのまま壁に押す。横が時間、縦が音の高さ。斜めの線は滑る音、塊は和音の雲になる。',
    params: {
      vessel, clay,
      rows: {
        type: 'list', min: 1, max: 64, about: '上の行ほど高い音。1〜9 が厚み、. が空き',
        of: { type: 'text', max: 256, about: '一行' },
      },
      at: maybe(at, '左端の位置（拍）。省くと 0'),
      beats: { type: 'number', min: 0.05, max: 32, optional: true, about: '絵の幅（拍）。省くと一周' },
      low: maybe(pitch, '絵の下端の高さ。省くと壁の下端'),
      high: maybe(pitch, '絵の上端の高さ。省くと壁の上端'),
    },
  },
  {
    name: 'shape', title: '形と性質', changes: true,
    about: '器の形と性質を変える。書いた項目だけが変わる。輪郭（profile）はそのまま EQ で、ふくらんだ高さの音が大きく、くびれた高さの音が小さくなる。',
    params: {
      vessel,
      name: { type: 'text', max: 12, optional: true, about: '銘' },
      beats: { type: 'number', min: 0.25, max: 32, optional: true, about: '一周の拍数' },
      speed: { type: 'number', min: 0, max: 4096, optional: true, about: '回転の倍率。1 で拍どおり、0.5 で半分の速さ、2 で倍。30 を超えるとリズムが音程に変わり、数百でうなる音になる' },
      height: { type: 'number', min: 0.6, max: 3.4, optional: true, about: '高さ＝音域' },
      profile: {
        type: 'list', min: 2, max: 16, optional: true, about: '足元から縁までの半径。例 [0.4, 0.9, 0.7, 0.35, 0.5]。0.6 が素のままの音量で、大きくすると持ち上がり、小さくすると引っ込む',
        of: { type: 'number', min: 0.08, max: 1.6, about: '半径' },
      },
      transpose: { type: 'number', min: -36, max: 60, whole: true, optional: true, about: '壁が覆う音域を半音いくつ上へずらすか（元の位置から）' },
      twist: { type: 'number', min: -3, max: 3, optional: true, about: 'ねじれ。縦の和音が分散和音にほどける。0.1〜0.3 でゆるく、1 で一周ぶん' },
      lean: { type: 'number', min: 0, max: 1, optional: true, about: '芯のずれ。回転がよれて、リズムが揺れる' },
      offset: { type: 'number', min: 0, max: 32, optional: true, about: '始まりを何拍ずらすか' },
      wet: { type: 'number', min: 0, max: 1, optional: true, about: '濡れ＝残響と余韻' },
      heat: { type: 'number', min: 0, max: 1, optional: true, about: '熱＝明るさと歪み。0.3 で温かく、0.8 以上で焼けて荒れる' },
    },
  },
  {
    name: 'knead', title: 'こねる', changes: true,
    about: '盛った模様そのものをこねる。smooth 撫でて角を丸める／scrape 削って無音にする／push 模様を時間と音程の方向へずらす／fold 折り畳んで倍の細かさにする／shatter 割って金で継ぐ（断片の時間と音程が入れ替わる）。',
    params: {
      vessel,
      how: { type: 'choice', of: ['smooth', 'scrape', 'push', 'fold', 'shatter'], about: 'こね方' },
      at: maybe(at, '始める位置（拍）。省くと 0'),
      beats: { type: 'number', min: 0.05, max: 32, optional: true, about: 'smooth と scrape で触る長さ（拍）。省くと一周' },
      pitch: maybe(pitch, '触る高さ。smooth と scrape で省くと、壁の下から上まで'),
      radius: { type: 'number', min: 0.02, max: 0.5, optional: true, about: '触れる広さ。壁の高さに対する割合。省くと 0.12' },
      amount: { type: 'number', min: 0, max: 1, optional: true, about: '強さ。shatter では割れ方の激しさ。省くと 0.6' },
      by_beats: { type: 'number', min: -8, max: 8, optional: true, about: 'push で動かす拍' },
      by_semitones: { type: 'number', min: -48, max: 48, optional: true, about: 'push で動かす半音' },
    },
  },
  {
    name: 'grow', title: '生やす', changes: true,
    about: '種から音を生やす。vessel を書くと、その器の壁だけを、部屋の音階と和音に合わせて新しく書く（形・拍・火はそのまま。undo で戻せる）。vessel を省くと、部屋ぜんぶが新しい曲に入れ替わる。今の作品は人の目次の「棚」に残るが undo では戻せないので、人に頼まれたときだけにする。',
    params: {
      mood: { type: 'number', min: 0, max: 1, about: '荒さ。0 はほとんど動かない環境音、0.4 は律動、0.7 は割れた拍、1 は雑音の嵐' },
      seed: { type: 'number', min: 0, max: 2 ** 31, whole: true, optional: true, about: '種。同じ数からは同じ曲が生える。省くと毎回違う' },
      vessel: maybe(vessel, '一つの器だけを書き直すとき、その番号か銘'),
    },
  },
  {
    name: 'fire', title: '火', changes: true,
    about: '器に火を入れる・消す。鳴るのは燃えている器だけ。burn を決めると、その周回だけ歌って燃え尽き、火の道があれば次の器へ移る。',
    params: {
      vessel,
      lit: { type: 'flag', about: 'true で灯し、false で消す。曲の始めに燃えているかどうかも、これで決まる' },
      burn: { type: 'number', min: 0, max: 64, whole: true, optional: true, about: '何周で燃え尽きるか。0 は消されるまで' },
    },
  },
  {
    name: 'connect', title: '結ぶ', changes: true,
    about: '器と器を結ぶ。fire 燃え尽きた火が beats 拍かけて次の器へ移る（曲の構成になる。輪にすれば巡る）／water 音を注ぐ（注がれた器の凹凸が、流れ込む音のふるいになる。滑らかな器なら空洞の響き、刻みのある器ならゲート）／wind 吹く側の強弱が、受ける側を揺らす。',
    params: {
      kind: { type: 'choice', of: ['fire', 'water', 'wind'], about: '結び方' },
      from: { ...vessel, about: '元の器' } as Param,
      to: { ...vessel, about: '先の器。火だけは自分自身へも結べる' } as Param,
      amount: { type: 'number', min: 0, max: 1, optional: true, about: '火は燃え移る確率、水は注ぐ割合、風は揺れの深さ' },
      beats: { type: 'number', min: 1, max: 64, optional: true, about: '火が届くまでの拍。道の長さがそのまま時間なので、離れた器どうしは短くできない' },
      zone: { type: 'choice', of: ['mouth', 'rim', 'body', 'foot'], optional: true, about: '風が当たる所。mouth 熱、rim ねじれ、body ふくらみ、foot 回転。省くと rim' },
    },
  },
  {
    name: 'cut', title: '縁を切る', changes: true, about: '二つの器の間の結び目を切る。',
    params: {
      kind: { type: 'choice', of: ['fire', 'water', 'wind'], about: '切る結び方' },
      from: { ...vessel, about: '元の器' } as Param,
      to: { ...vessel, about: '先の器' } as Param,
    },
  },
  {
    name: 'tear', title: 'ちぎる', changes: true,
    about: '壁の一部をちぎり取って、別の器にする。気に入った断片だけを短いループにして回せる。',
    params: {
      vessel, at, pitch,
      radius: { type: 'number', min: 0.04, max: 0.5, optional: true, about: 'ちぎる広さ。壁の高さに対する割合。省くと 0.15' },
      name: { type: 'text', max: 12, optional: true, about: '新しい器の銘' },
      x: place('置く場所（左右）'), z: place('置く場所（前後）'),
    },
  },
  {
    name: 'copy', title: '写す', changes: true,
    about: '器をもう一つ写し取る。壁の跡も形も同じで、結び目は写さない。少し変えた繰り返しは、写してから片方をこねて作る。',
    params: {
      vessel,
      name: { type: 'text', max: 12, optional: true, about: '新しい器の銘' },
      lit: { type: 'flag', optional: true, about: '火を入れるか。省くと元の器と同じ' },
      x: place('置く場所（左右）'), z: place('置く場所（前後）'),
    },
  },
  {
    name: 'merge', title: '重ねる', changes: true, about: '一つの器をもう一つへ重ねて、一つにする。重ねた方の器は無くなる。',
    params: { into: { ...vessel, about: '残る器' } as Param, other: { ...vessel, about: '重ねて無くなる器' } as Param },
  },
  {
    name: 'move', title: '動かす', changes: true, about: '器を置き直す。左右は定位、奥ほど遠くの音になる。',
    params: {
      vessel,
      x: { type: 'number', min: -12, max: 12, about: '左右。負が左' },
      z: { type: 'number', min: -12, max: 12, about: '前後。正が手前' },
    },
  },
  {
    name: 'sink', title: '床に還す', changes: true, about: '器を床に沈めて無くす。人が作った器は、頼まれたときだけ沈める。', params: { vessel },
  },
  {
    name: 'world', title: '部屋', changes: true, about: '部屋全体の速さ・音階・響き・明るさを変える。書いた項目だけが変わる。音階を替えると、すべての器が同時に新しい音階で鳴る。',
    params: {
      title: { type: 'text', max: 60, optional: true, about: '曲の題' },
      bpm: { type: 'number', min: 20, max: 300, optional: true, about: '一分間の拍数' },
      scale: { type: 'choice', of: SCALE_IDS, optional: true, about: '音階。' + SCALES.map((s) => `${s.id} ${s.name}`).join('、') },
      root: { type: 'number', min: 0, max: 11, whole: true, optional: true, about: '主音。C を 0 とした半音数' },
      space: { type: 'number', min: 0, max: 1, optional: true, about: '響き。0 は乾いた部屋、0.5 は広間、1 は果ての無い空間' },
      dusk: { type: 'number', min: 0, max: 1, optional: true, about: '暗さ。0 昼、1 夜。暗いほど模様の光が部屋に映る' },
      dusk_follows_fire: { type: 'flag', optional: true, about: 'true で、暗さを火の強さに任せる' },
    },
  },
  {
    name: 'play', title: '始める・止める', changes: true, about: '曲を頭から始める、または火をすべて消して止める。',
    params: { on: { type: 'flag', about: 'true で頭から、false で止める' } },
  },
  {
    name: 'say', title: '床に書く', changes: false, about: '床に短い言葉を刻んで、同じ部屋にいる人に話しかける。何をしたか、次に何をしてほしいかを一言で。',
    params: { text: { type: 'text', max: 40, about: '40 文字まで' } },
  },
  {
    name: 'undo', title: '戻す', changes: true, about: '自分がしたことを取り消す。人がそのあとに触っていたら、それより前へは戻らない。',
    params: { steps: { type: 'number', min: 1, max: 20, whole: true, optional: true, about: '何手戻すか。省くと 1' } },
  },
]

export const INSTRUCTIONS = `GuRaph は、宙に浮いて回る器の表面を楽譜にする、音楽と映像の楽器です。あなたは、同じ部屋にいる人と一緒に土に触る、もう一対の手です。

読み方
- 器の一周がループ 1 回、高さが音の高さ、盛り上がりが強さ、土の種類が音色。輪郭のふくらみが EQ
- 火は時間（燃えている器だけが鳴る。火の道が曲の構成になる）、水は音（注がれた器がふるいになる）、風は変調
- 譜は一文字が一刻み。1〜9 が打点と強さ、- が伸ばし、. が無音。一周の最後は最初につながる

進め方
1. look で部屋を見る
2. raise で器を作り、lay・rope・chatter で音を盛る
3. listen で聴いて、大きすぎる音・濁る低音・詰まりすぎた所を直す
4. shape と world で形・残響・熱を整え、connect で曲の流れを作る

よく響かせるために
- 長さの違う器を重ねる（8 拍と 3 拍と 5 拍など）。同じ長さばかりだと、すぐ飽きる
- 一つの器に役割を一つ。低音、和音、旋律、打点を別の器に分ける。3〜5 個で足りる
- 低い音は少なく、短く。C2 より下で同時に鳴る音は一つまで
- 何もない刻みを残す。強さに差を付ける（9 ばかりにしない）
- 静かな曲: 遅い bpm（50〜80）、HALO の輪、GLASS をまばらに、space 0.6 以上、wet 0.5 以上
- 激しい曲: ONYX と VOLT、chatter と knead の fold・shatter、heat 0.5 以上、短い器（1・3・0.5 拍）、space は低く
- ノイズ: speed を 100 以上に、heat を 0.9 に、VAPOR と VOLT を厚く、water で互いに注ぎ合う

人への配慮
- あなたの操作は、床の上で指が動く様子として人に見える。人が触っている間は、手を離すまで待つ
- 人が作ったものを大きく変えたり沈めたりする前に、say か会話で尋ねる
- 終わったら say で一言残す`

export const toolSpec = (name: string): ToolSpec | undefined => TOOLS.find((t) => t.name === name)

/** The arguments as they were meant, or an error in words that say what to do instead. */
export function check(spec: ToolSpec, args: unknown): Record<string, unknown> {
  return group(spec.params, args ?? {}, '')
}

function group(fields: Record<string, Param>, value: unknown, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${path || '引数'}は項目の集まりで渡してください`)
  const given = value as Record<string, unknown>
  for (const key of Object.keys(given)) if (!Object.hasOwn(fields, key)) throw new Error(`「${path}${key}」という項目はありません。使えるのは ${Object.keys(fields).join('、')}`)
  const out: Record<string, unknown> = {}
  for (const [key, param] of Object.entries(fields)) {
    const x = Object.hasOwn(given, key) ? given[key] : undefined
    if (x === undefined || x === null) {
      if (!param.optional) throw new Error(`「${path}${key}」が要ります（${param.about}）`)
      continue
    }
    out[key] = one(param, x, `${path}${key}`)
  }
  return out
}

function one(param: Param, x: unknown, path: string): unknown {
  switch (param.type) {
    case 'number': {
      if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`「${path}」は数で渡してください`)
      if (x < param.min || x > param.max) throw new Error(`「${path}」は ${param.min}〜${param.max} です（${x} は範囲外）`)
      if (param.whole && !Number.isInteger(x)) throw new Error(`「${path}」は整数で渡してください`)
      return x
    }
    case 'text':
      if (typeof x !== 'string') throw new Error(`「${path}」は文字で渡してください`)
      if (x.length > param.max) throw new Error(`「${path}」は ${param.max} 文字までです`)
      return x
    case 'choice':
      if (typeof x !== 'string' || !param.of.includes(x)) throw new Error(`「${path}」は ${param.of.join('、')} のどれかです`)
      return x
    case 'flag':
      if (typeof x !== 'boolean') throw new Error(`「${path}」は true か false です`)
      return x
    case 'pitch':
    case 'vessel':
      if ((typeof x === 'string' && x.length > 0 && x.length <= 16) || (typeof x === 'number' && Number.isInteger(x))) return x
      throw new Error(`「${path}」は番号か名前で渡してください`)
    case 'list':
      if (!Array.isArray(x)) throw new Error(`「${path}」は並びで渡してください`)
      if (x.length < param.min || x.length > param.max) throw new Error(`「${path}」は ${param.min}〜${param.max} 個です`)
      return x.map((item, i) => one(param.of, item, `${path}[${i}]`))
    case 'record': {
      if (typeof x !== 'object' || Array.isArray(x)) throw new Error(`「${path}」は 名前 → 値 の集まりで渡してください`)
      const entries = Object.entries(x as object)
      if (entries.length > param.max) throw new Error(`「${path}」は ${param.max} 個までです`)
      return Object.fromEntries(entries.map(([key, item]) => [key.slice(0, 16), one(param.of, item, `${path}.${key.slice(0, 16)}`)]))
    }
    case 'group':
      return group(param.fields, x, `${path}.`)
  }
}
