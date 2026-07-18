# GuRaph Phase 2 — Task B: Dejavu エンジン設計

日付: 2026-07-18
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-18-guraph-design.md` §3.2、`HANDOVER.md`

## 1. スコープ

設計 doc §3.2 の Dejavu エンジンを実装する。「全シーケンサー型の乱数はここを通す」基盤クラス `Dejavu`（`Source/core/`、JUCE 非依存・ヘッダオンリー）を新設し、`RhythmSeq` の確率判定をこれ経由に切り替える。Phase 2 Task B の範囲は**基盤クラス + RhythmSeq 統合 + Engine API** まで。Melody/Pulse シーケンサーからの利用は後続タスク。

## 2. 概念

dubrussell「2020」の制御された反復: ランダム決定を世代リングバッファ（32世代）に保存し、「新規ランダム ⇄ 過去再呼出し」を1つの確率で連続制御する。確率 0 = 常に新規（純粋乱数）、確率 1 = 常に過去再利用。中間値で反復と変化のバランスが連続的に操作できる。これが純粋アルゴリズム生成（GuRove の反省）に欠けていた音楽性の源泉。

## 3. アーキテクチャ

### 3.1 Dejavu クラス（`Source/core/Dejavu.h`）

- `kMaxChannels = 16` — 将来の Melody 音高/オクターブ、マイクロタイミング等の独立ストリーム用
- `kGenerations = 32` — 設計 doc 指定
- 各チャンネル: 独立 `Rng` + 32世代リングバッファ（`history` / `writeIdx` / `filled`）+ `prob`

### 3.2 API

| メソッド | スレッド | 役割 |
|---|---|---|
| `Dejavu(uint32_t seed)` | setup | 全チャンネルの Rng を seed 派生で初期化 |
| `setProbability(ch, prob)` | RT | 確率 [0,1] クランプ。0=常新規、1=常過去 |
| `nextFloat(ch)` | audio | 新規または過去再利用の値 [0,1) を返す |
| `probability(ch)` / `generations(ch)` | const | 検証用アクセサ |

### 3.3 nextFloat のアルゴリズム

```
prob <= 0 (fast path):
    fresh = rng.nextFloat(); push(fresh); return fresh;
    // Rng::nextFloat() と bit-identical。過去判定に乱数を使わない。

prob > 0 (dejavu path):
    decision = rng.nextFloat();
    if (decision < prob && filled > 0):
        normalized = decision / prob;               // [0,1)
        gen = int(normalized * filled);             // 0..filled-1
        return history[(writeIdx-1-gen) mod 32];    // 過去再生（消費 1 回）
    else:
        fresh = rng.nextFloat(); push(fresh); return fresh;  // 新規（消費計 2 回）
```

## 4. 設計決定（Why / Why-not）

### D1: prob=0 の高速パスで Rng と bit-identical（核心）

HANDOVER 警告「Rng を Dejavu 内部に移設する際、乱数消費順序が変わると既存の決定性テストが壊れる」を設計レベルで解消する。`prob=0`（デフォルト）は毎回1回消費して fresh を返すのみで、過去再生の判定に乱数を使わない。結果として既存の RhythmSeq/Engine テスト（a==b、blockSize 非依存、発火パターン、`loadDefaultPattern` の 0.6 確率）は**一切変更不要**。`prob>0` で消費回数が決定論的に変動（replay=1回 / fresh=2回）するが、固定 prob に対して a==b・blockSize 非依存は維持される。

**Why-not「過去判定と値生成を同一乱数で兼ねる（消費1回固定）」**: fresh 値が `[prob,1)` に偏り分布が歪む。独立判定で分布を綺麗に保ち、回帰安全性は fast path で別途確保する。

### D2: channel 0 は legacy seed をそのまま使用

channel 0 の Rng seed = Dejavu の seed（42）そのもの。既存の `RhythmSeq{42}` → `rng_.nextFloat()` シーケンスを channel 0 で完全再現し、`"probability 0.5 fires deterministically per seed"`（seed=7）等の厳密値テストも保つ。他チャンネルは splitmix64 mixing で派生 seed を生成し、チャンネル間で乱数消費が耦合しない。

**Why-not「全チャンネルを派生 seed」**: 既存テストの期待値（Rng の生シーケンス）が変わり回帰テストの書き直しが必要。channel 0 特別扱いのコード的不自然さはコメントで補う方が安い。

### D3: チャンネル独立 Rng（共有ストリームでない）

将来 Melody/Pulse が channel 1+ を使っても RhythmSeq（channel 0）の消費順序に影響しない。1つの共有 Rng をラウンドロビン消費すると、新規シーケンサー追加で既存ストリームがずれる耦合問題を生む。

### D4: 世代選択は uniform ランダム

`decision`（既に消費済み）を正規化して世代インデックスを選ぶ。常に直近（gen=0）固定だと反復が硬く音楽的に不自然。uniform で過去のどれかを確率的に再呼び出し。`decision` は `[0,prob)` 条件付きで一様なので、`decision/prob` は `[0,1)` 一様となる。

## 5. 統合

### 5.1 RhythmSeq（`Source/seq/RhythmSeq.h`）

- メンバ `Rng rng_` → `Dejavu& dejavu_` + `int channel_`
- コンストラクタ: `RhythmSeq(Dejavu& dejavu, int channel = 0)`
- `process()`: `rng_.nextFloat()` → `dejavu_.nextFloat(channel_)`

### 5.2 Engine（`Source/engine/Engine.h`）

- `Dejavu dejavu_{kDefaultSeed}` を `seq_` の直前に宣言（初期化順序依存）
- `seq_` を `seq_(dejavu_, 0)` で初期化
- `Dejavu& dejavu()` アクセサ + `void setDejavuProbability(int channel, float prob)` RT セッター追加（Phase 2-C の param FIFO / atomic 連携の受口）

## 6. テスト戦略

設計 doc §6「ゴールデンシーケンス回帰テスト」に準拠。

### 6.1 Dejavu 単体（`Source/core/tests/DejavuTests.cpp`、新設）

- prob=0 で `Rng{同seed}` と bit-identical（channel 0）
- 同 seed でインスタンス間一致（a==b）
- nextFloat ∈ [0,1)（10000 サンプル）
- prob=1 で warmup 後は常に過去再生（filled 増加なし）
- prob=1 の replay 値は必ず履歴中の値
- 世代バッファが32回でラップ（filled cap）
- チャンネル間独立性（channel 1 消費が channel 0 に無影響）
- setProbability の [0,1] クランプ
- 範囲外 channel の無視/フォールバック
- prob=0.5 で fresh/replay が確定的に混在（distinct < total）

### 6.2 RhythmSeq テスト更新

コンストラクタ変更に追随（`Dejavu dej{seed}; RhythmSeq s{dej}`）。発火ロジックの期待値は prob=0 で不変。

### 6.3 Engine テスト追加

- dejavu prob=0 でデフォルト Engine と同一（回帰）
- prob>0 で a==b（seed 決定）
- prob>0 で blockSize 非依存
- `setDejavuProbability` のクランプ

## 7. 実装ステップ

- [ ] Dejavu.h 新設
- [ ] DejavuTests.cpp 新設 + CMakeLists 追加
- [ ] ビルド + Dejavu 単体テスト GREEN
- [ ] RhythmSeq.h を Dejavu 経由に変更
- [ ] RhythmSeqTests.cpp をコンストラクタ変更に追随
- [ ] 全 RhythmSeq テスト PASS（回帰確認）
- [ ] Engine.h に Dejavu 保持 + RT セッター追加
- [ ] EngineTests.cpp に Dejavu テスト追加
- [ ] 全テスト PASS（41+ ケース）
- [ ] commit
- [ ] HANDOVER.md 更新
- [ ] `graphify update .`
