# GuRaph Phase 2 — Task C6a: AM シンセ + VoiceBase 抽象

日付: 2026-07-19
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-19-guraph-vision-revision.md`（v2 §4/§5）、`HANDOVER.md`

## 1. スコープ

音源モジュールを**選択装着可能**にする土台（`VoiceBase` 抽象）を導入。最初の適用例として AM シンセ（`AmVoice`）を追加。`FmVoice` を `VoiceBase` にリファクタ。Slot が音源タイプ（FM/AM）を選択。

**ビジョン v2 動機**: 汎用モジュラー音楽実験ソフト。音源を並列ツールとして揃える（FM/AM/サンプラー/グラニュラー）。`VoiceBase` はその共通インターフェースで、C6b サンプラー・C8 グラニュラーもこれに乗る。

## 2. アーキテクチャ

### VoiceBase 抽象（`Source/dsp/VoiceBase.h` 新設、JUCE 非依存・ヘッダオンリー）

```cpp
class VoiceBase {
public:
    virtual ~VoiceBase() = default;
    virtual void prepare(double sampleRate) = 0;
    virtual void noteOn(int note, float velocity) = 0;
    virtual float process() = 0;        // returns 1 sample
    virtual bool isActive() const = 0;
    virtual void setParam(uint32_t id, float v) = 0;
};
```

`FxBase` と対の構造。Slot は `unique_ptr<VoiceBase>` で音源を持つ（nullptr 不可、デフォルトは `FmVoice`）。

### FmVoice リファクタ
`FmVoice` に `VoiceBase` を継承させる。既存 API（prepare/noteOn/process/isActive/setParam）は既に一致 → `virtual`/`override` を追加するだけ。**振る舞い不変**（既存テスト全 PASS で検証）。

### AmVoice（新規、`Source/dsp/AmVoice.h`）
- キャリア（サイン）× モジュレーター（サイン）= AM 変調
- `output = carrier * (1 - depth + depth * mod) * ampEnv * velocity`
- `depth=0` で carrier のみ（純サイン）、`depth=1` で ring mod に近い、中間でトレモロ〜鐘的
- `AdEnvelope` 1つ（アンプのみ、ピッチエンベロープなし — 音色は depth/ratio で特徴付け）
- params: `kModRatio`（0..1 → 0.5..8 倍）、`kDepth`（0..1）、`kAmpDecay`（0..1）

### Slot 拡張
- `voice` を `unique_ptr<VoiceBase>` に（現在は `FmVoice` 値）
- 音源タイプ選択: Slot に `setVoiceType(VoiceType)`、`make_unique<FmVoice>` / `make_unique<AmVoice>`
- `baseParams` を `std::array<float, kMaxVoiceParams>`（=16）に汎用化。`FmVoice::kNumParams=7`、`AmVoice::kNumParams=3` の最大を吸収

### Engine API
- `enum class VoiceType { Fm, Am }`
- `setVoiceType(int slot, VoiceType)` — non-RT（make_unique）、prepare 後に呼ぶ
- 既存 `setVoiceParam` は `voice->setParam` へ（型不問）

## 3. 設計決定（Why / Why-not）

### D1: VoiceBase は 1サンプル process
FmVoice と同じ。Engine の `renderSample` が `voice->process()` を呼ぶ。1 Slot = 1 voice（ポリフォニック重ねは C1b の複数 Slot で表現）。

### D2: AM の波形はサイン（v1）
キャリア・モジュレーターともサイン。複雑波形（サンプラー等）は C6b 以降。サイン AM でも ratio/depth で十分 Autechre 的鐘/トレモロ音色が出る。

### D3: `depth=0` で carrier のみ
`carrier * (1 - depth + depth * mod)` 形式。`depth=0` で純サイン、`depth=1` で完全 ring mod。連続操作で音色が飛躍的に変わる（触り応え）。

### D4: baseParams を汎用配列に
FmVoice 固定の `array<float, FmVoice::kNumParams>` を `array<float, 16>` に。plock revert は `id < 16` で。param id 空間は各 voice 独自（`FxBase` と同じ方針）。

### D5: ピッチエンベロープは FM のみ
AmVoice はアンプエンベロープのみ。ピッチ掃引は FM の金属性向け。AM は depth/ratio 変調で特徴付ける（v1、必要なら追加）。

## 4. テスト戦略

### AmVoice 単体（`Source/dsp/tests/AmVoiceTests.cpp` 新規）
- noteOn → process で非ゼロ出力
- depth=0 で振幅一定のサイン周期（ゼロ交差が規則的）
- 決定性（a==b）
- isActive が noteOn 後 true、decay 後 false
- param クランプ

### Engine 統合
- Slot 0 を FM → AM に切り替え、音が変わる
- a==b / blockSize 非依存
- 既存テスト（FmVoice）は振る舞い不変で PASS（VoiceBase 化の回帰保証）

## 5. 実装ステップ

- [ ] `Source/dsp/VoiceBase.h` 新設
- [ ] `Source/dsp/FmVoice.h` を VoiceBase 継承に（virtual/override、振る舞い不変）
- [ ] `Source/dsp/AmVoice.h` 新設
- [ ] `Source/engine/Engine.h`: Slot の voice を `unique_ptr<VoiceBase>`、`setVoiceType`、baseParams 汎用化
- [ ] `Source/dsp/tests/AmVoiceTests.cpp` 新規 + CMakeLists
- [ ] ビルド + テスト（全パス）
- [ ] commit + HANDOVER + graphify
