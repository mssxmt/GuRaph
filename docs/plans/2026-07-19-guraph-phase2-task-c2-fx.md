# GuRaph Phase 2 — Task C2: FX バス設計

日付: 2026-07-19
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-18-guraph-design.md` §4、`HANDOVER.md`

## 1. スコープ

C1 のスロットミックス（voice → マスター）の間に **FX チェイン**を挟む（設計 doc §4）。C2 全体は「FX プール + 4バス×2スロット + パッチング」だが、一度にやると大きいので:

- **C2a（本 doc の対象）**: `FxBase` 抽象 + `Bitcrush`（1種）+ Engine のマスターFXチェイン（1スロット）
- **C2b（後続）**: FX プール拡張（Delay / Comb / RingMod / Stutter 等）+ 4バス構造 + slot→bus→master パッチング

## 2. C2a アーキテクチャ

### 2.1 FxBase（`Source/dsp/Fx.h`、JUCE 非依存・ヘッダオンリー）

```
class FxBase {
    virtual void prepare(double sampleRate);
    virtual void process(float* io, int n);   // in-place mono block
    virtual void setParam(uint32_t id, float v);
};
```

- **抽象クラス（仮想関数）**: 拡張が容易。RT の仮想呼び出しは現代 CPU で微小（FM/tanh に比べ無視できる）
- **in-place mono**: メモリ効率。ステレオ化は Phase 2 後半
- **paramId は各FX独自 enum**: FxBase は抽象、Bitcrush::kBits/kRate 等

### 2.2 Bitcrush

サンプルレートデシメーション + ビット深度削減。Gantz Graf 的金属グリッチの核。
- `kBits`（0→1）: 1..16 bit。低いほど荒い
- `kRate`（0→1）: 1..33 sample hold。サンプル保持間隔

mid-tread 量子化（ゼロ対称、DC オフセットなし）+ [-1,1] クランプ。

### 2.3 Engine の FX チェイン

```
static constexpr int kNumFxSlots = 1;  // C2a; C2b で バス構造へ拡張
std::array<std::unique_ptr<FxBase>, kNumFxSlots> fxChain_{};
```

- nullptr = bypass（process 呼ばない）
- `setFx(slot, FxType)` で装着/解除、`fx(slot)` でアクセス、`setFxParam(slot, id, v)` で RT セット
- Engine は `sampleRate_` を保持し、`setFx` 後の遅延 prepare に使う

### 2.4 process の変更

```
void process(float* mono, int n) {
    // 1. スロットミックス（C1）
    for (i) { sum = Σ active slots; mono[i] = sum; }
    // 2. FX チェイン（直列、新規）
    for (auto& fx : fxChain_) if (fx) fx->process(mono, n);
    // 3. マスター（C1 と同一）
    for (i) mono[i] *= kMasterGain;
}
```

**C1a bit-identical 保証**: fxChain_ が全 nullptr なら FX 処理は完全スキップ。`mono[i] = sum; mono[i] *= kMasterGain` は `kMasterGain * sum` と IEEE 同一。既存テスト（FX なし）は変更なく PASS。

## 3. 設計決定（Why / Why-not）

### D1: 抽象クラス vs `std::variant`

抽象クラス（`unique_ptr<FxBase>`）採用。variant は型追加時に visit 分岐が膨張し、サードパーティ拡張も困難。仮想呼び出しコストは1サンプルあたり1回（FX チェイン長）で FM/tanh に比べ無視できる。

### D2: in-place mono vs 別バッファ

in-place（`float* io, int n`）。バス分岐がない C2a ではメモリ効率が最良。C2b でバスが分かれる時に見直す。

### D3: C2a は1スロット直列、バス構造は C2b

設計 doc §2「4バス×2スロット」は C2b で実装。C2a は基盤検証（1スロットで FX が効く、bypass で透過）。バス構造を先に作ると、FX が1種（Bitcrush）の時点で過剰。

### D4: FX は RT セッター経由、Engine が所有

`setFxParam` は RT-safe（各 FX の setParam は float 代入のみ）。UI からの FX 装着/解除（`setFx`）は non-RT（make_unique）なので、PluginProcessor の non-audio 経路で呼ぶ（C2b で整備）。

## 4. テスト戦略

### Bitcrush 単体（`Source/dsp/tests/FxTests.cpp`、新規）
- kBits=0（1 bit）で出力が {-1,0,1} に量子化
- kRate=1（最大ホールド）で階段状出力
- ゼロ入力でゼロ出力
- 範囲外 param クランプ

### Engine 経由
- FX なし（nullptr）で従来と bit-identical（C1 回帰）
- Bitcrush 装着で出力が変わる
- FX ありでも a==b / blockSize 非依存

## 5. 実装ステップ

- [ ] `Source/dsp/Fx.h` 新設（FxBase + Bitcrush）
- [ ] Engine.h に fxChain_ / setFx / fx / setFxParam / sampleRate_ 追加、process 変更
- [ ] `Source/dsp/tests/FxTests.cpp` 新設 + CMakeLists 追加
- [ ] ビルド + テスト（C1 既存 + C2a 新規）
- [ ] commit
- [ ] HANDOVER.md 更新
- [ ] `graphify update .`
