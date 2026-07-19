# GuRaph Phase 2 — Task C2b: FX プール拡張

日付: 2026-07-19
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-19-guraph-phase2-task-c2-fx.md`（C2a）、`docs/plans/2026-07-18-guraph-design.md` §4、`HANDOVER.md`

## 1. スコープ

C2a で確立した `FxBase` 抽象 + 単一マスターFXチェイン（`kNumFxSlots=1`）の **アーキテクチャを維持したまま**、FX プールを拡張する。設計 doc §4 の7種のうち、Gantz Graf 的グリッチコアに直結する4種を実装:

- **Delay**: フィードバックディレイ。空間テクスチャ
- **Comb**: IIR コム共鳴器。金属的共鳴
- **RingMod**: リングモジュレーション。非和音グリッチ
- **Stutter**: バッファリピート。1区間キャプチャ → 1区間リピートの交互

**見送り**: Morph Filter（LP/BP/HP モーフ、係数計算が重く別設計）、Reverb（FDN 等の設計判断が必要、ドライな Gantz Graf には不要の可能性）。

**含まない**: バス構造（4バス×2スロット）・パッチング UI・Engine const& 化 / param FIFO。これらは C2c / C3（HANDOVER §58-59）。C2b は純粋に FX 種類を増やす段階。

## 2. アーキテクチャ

C2a の `FxBase`（prepare / process / setParam、in-place mono）を拡張点に使う。4種とも `FxBase` を継承、ヘッダオンリー・JUCE 非依存・namespace `guraph`。

### 2.1 共通規約

- **param 正規化**: 全 param `0..1`（Bitcrush と同一）。各 FX の `setParam` が内部表現へ射影し、範囲外は `std::clamp(0,1)` で受ける
- **[-1,1] 出力クランプ**: フィードバック系（Delay/Comb）は発散防止。RingMod/Stutter も安全のため最終出力を clamp する
- **決定性**: prepare で状態ゼロリセット、params 固定でサンプル決定的、blockSize 非依存（状態はメンバで cross-block 継続）。Bitcrush と同じ契約

### 2.2 Delay（フィードバックディレイ）

params:
- `kTime` (0..1): 1..12000 samples (≈0.02ms..250ms @48kHz)
- `kFeedback` (0..1): 0..0.95
- `kMix` (0..1): wet 量 0..1

```
ring buffer size = kMaxDelaySamples (12000)
read = buf[readIdx]
buf[writeIdx] = input + read * feedback
output = input * (1 - mix) + read * mix
advance read/write indices (mod delaySamples)
```

`delaySamples` は `setParam(kTime)` で更新。read/write インデックスは `delaySamples` 変更時に破綻しないよう、相対オフセットで管理。

### 2.3 Comb（IIR コム共鳴器）

params:
- `kFreq` (0..1): 50..4000 Hz
- `kFeedback` (0..1): 0..0.99

```
D = max(1, round(sampleRate / freq))
read = buf[readIdx]
out = clamp(input + feedback * read, -1, 1)
buf[writeIdx] = out
output = out
```

IIR（出力をバッファへ戻す）で共振ピークを作る。`D` は `prepare`/`setParam` 時に再計算。

### 2.4 RingMod

params:
- `kFreq` (0..1): 1..2000 Hz（キャリア周波数）
- `kDepth` (0..1): 0..1

```
osc = sin(phase)
phase += 2*PI * freq / sampleRate   (wrap [0, 2*PI))
output = clamp(input * (1 - depth + depth * osc), -1, 1)
```

`depth=0` で dry、`depth=1` で full ring mod。キャリアはサイン1波（複雑キャリアは C3 以降）。

### 2.5 Stutter（バッファリピート）

params:
- `kInterval` (0..1): 32..1024 samples（リピート区間長 L）

```
capture / repeat を L サンプル毎に交互切替
capture 区間: buf[pos] = input, output = input  (dry)
repeat 区間:  output = buf[pos]
pos++; if pos >= L: pos = 0, capturePhase = !capturePhase
```

「1区間キャプチャ → 1区間リピート」の固定周期。Gantz Graf 的スタッター。確率駆動（Dejavu 連動）は mod マトリクス（C4）経由で後ほど。

### 2.6 Engine 拡張

```cpp
enum class FxType { None, Bitcrush, Delay, Comb, RingMod, Stutter };
// kNumFxSlots = 1 は維持（バス構造は C2c/C3）
```

`setFx` の switch に4種追加。`process` は**変更なし**（C2a の `for (auto& fx : fxChain_) if (fx) fx->process(mono, n);` が新しい FX も透過的に処理）。

## 3. 設計決定（Why / Why-not）

### D1: IIR Comb vs FIR Comb
IIR（`y[n] = x[n] + fb * y[n-D]`）を採用。FIR（`x[n] + fb * x[n-D]`）は入力履歴のみで共振が弱く、金属的共鳴には IIR のフィードバック共振が必要。発散防止に `[-1,1]` 出力 clamp。

### D2: Stutter は確率ではなく固定交互
確率（Dejavu 連動）は C3/C4 のパッチング・mod マトリクスで実現。C2b は FX 単体の決定性を保証するため固定周期交互。これにより a==b / blockSize 非依存が Bitcrush と同列に検証できる。

### D3: RingMod のキャリアはサイン only
サイン1波。複雑なキャリア（サンプル・波形モーフ）は C3 以降。`depth` で dry〜full を連続操作することで、キャリア固定でも表現幅を確保。

### D4: Mix は Delay のみ
Delay は wet/dry レイヤリングが必須（原音 + ディレイ音）。Comb/RingMod/Stutter はエフェクト音で入力を置換する設計で、dry レイヤーが必要なら並列チェイン（C2c バス構造）で実現。

### D5: UI 接続は C2b に含めない
C2a と同様、テストからのみ FX を駆動。FX ノード・パッチング UI は C3。C2b の成果物は「FX プール4種が Engine 単一チェインで動く + 決定性テスト」。

### D6: param 範囲の根拠
- Delay 250ms: グリッチコアでは長いディレイより短いスラップバックが主役。12000 samples (48k) で十分
- Comb 50-4000Hz: 人耳的に共鳴として知覚できる範囲。低域は共振 qp が鋭くなりすぎるため下限 50Hz
- RingMod 1-2000Hz: 1Hz（AM）、数十Hz（グリッチ）、数百〜2000Hz（金属非和音）をカバー
- Stutter 32-1024: 32 sample（サンプルレートグリッチ）〜 1024 sample（≈21ms、リズム的に認識可能な反復）

## 4. テスト戦略

### 各 FX 単体（`Source/dsp/tests/FxTests.cpp` に追加）
- **ゼロ入力 → ゼロ出力**: Delay/Comb/Stutter はゼロを維持、RingMod は `depth=0` で dry = ゼロ
- **範囲外 param で crash しない**（clamp）
- **出力 `[-1,1]`**: フィードバック系でホット入力でも発散しない
- **決定性（a==b）**: 同 params・同入力でバイト一致
- **blockSize 非依存**: `{1, 64, 128, 256, 512, 1024}` でバイト一致
- **特性**:
  - Delay: `kMix=1, kFeedback=0` でディレイ長以降に元信号が現れる
  - Comb: ゼロ入力ではゼロ出力（共振なし）
  - RingMod: `kDepth=0` で入力をそのまま返す（bit-identical）
  - Stutter: `kInterval` 最小で高密度リピート、capture 区間 = dry

### Engine 統合
- 各 FX で **a==b / blockSize 非依存**
- bypass（`setFx(slot, None)`）で **C1 bit-identical**（既存テストで回帰保証）
- 各 FX 装着で出力が clean と異なる

## 5. 実装ステップ

- [ ] `Source/dsp/Fx.h` に Delay / Comb / RingMod / Stutter 追加
- [ ] `Source/engine/Engine.h` の `FxType` enum に4種追加、`setFx` switch 拡張
- [ ] `Source/dsp/tests/FxTests.cpp` に各 FX 単体 + Engine 統合テスト追加
- [ ] ビルド + テスト（C2a 既存 + C2b 新規、全パス）
- [ ] commit（日本語・conventional・Co-Authored-By 禁止）
- [ ] HANDOVER.md 更新
- [ ] `graphify update .`
