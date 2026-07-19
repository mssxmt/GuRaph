# GuRaph Phase 2 — Task C7: mod マトリクス（LFO/S&H → param）

日付: 2026-07-19
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-19-guraph-vision-revision.md`（v2 §3）、`HANDOVER.md`

## 1. スコープ

汎用モジュレーター（LFO/S&H）を任意 param へパッチする **mod マトリクス**。音が動き出す（時間変化）。ユーザー洞察の実現:

- **S&H LFO でスライス選択**（`SamplerVoice::kSliceSelect`、C7 で追加）
- **LFO 同期ディレイで「ドン→ブー」**（キック直後にグリッチ連発、1ループ内で同期）

- **C7-1（本 doc）**: `Modulator` + `ModMatrix` + Engine 統合 + `SamplerVoice::kSliceSelect`。テストは合成
- **C7-2（後続）**: UI（モジュレーターノード + パッチ）

## 2. アーキテクチャ

### Modulator（`Source/dsp/Modulator.h` 新規、JUCE 非依存）

```cpp
class Modulator {
public:
    enum class Type     { LfoSine, LfoTri, LfoSaw, LfoSquare, SampleHold };
    enum class SyncMode { Free, TempoSync };

    void setType(Type);
    void setRateHz(float);          // Free 用
    void setSyncDivision(int);      // TempoSync 用（1/4, 1/8, 1/16... を分母で）
    void setDepth(float);           // 0..1
    void setSyncMode(SyncMode);
    void prepare(double sampleRate);
    // TempoSync は Transport.bpm を process 引数で受け取る（依存を切る）
    float process(double bpm);      // 出力 [0,1] に正規化（param 加算向け）
};
```

- **LFO**: サイン/三角/锯齿/矩形。Free=hz、TempoSync=BPM の整数分倍
- **S&H**: 周期で値を標本化して保持。乱数は Dejavu channel 経由（再現性）

### ModMatrix（Engine に統合、data 構造）

```cpp
struct ModRoute {
    int       sourceId;    // Modulator index
    int       targetSlot;  // Engine slot (-1 = master FX)
    uint32_t  paramId;     // target param（voice or FX の paramId 空間）
    float     amount;      // -1..1
};
```

source → target param の経路。複数経路可（source 複数 target、target 複数 source）。

### Engine 統合

- Engine が `std::array<Modulator, kNumMods>` と `std::vector<ModRoute>` を持つ
- process で各 Modulator を進め、ModRoute に従い target param にモジュレーション加算
  - `effective = baseParam + amount * modulatorOutput`
- **dirty tracking**: mod 出力を量子化（例: サンプル毎でなく 1ms 単位）し、変更時のみ `voice->setParam` / `fx->setParam`（毎サンプル setParam は重い）

### target param
- Slot の voice param（`FmVoice::kFmIndex` / `AmVoice::kDepth` / `SamplerVoice::kPitchShift` 等）
- **`SamplerVoice::kSliceSelect`**（C7 で追加、S&H でスライス選択）
- FX の param（`Delay::kTime` 等）

## 3. 設計決定（Why / Why-not）

### D1: Modulator は独立クラス（VoiceBase/FxBase と同じ）
モジュレーターは音源でも FX でもない第三のカテゴリ。Engine が配列で持つ。Phase 3 彫刻 UI では「別の形の塊」として表現。

### D2: ModRoute は data 構造（UI で編集）
パッチ情報は `ModRoute` 構造体。UI で source/target/amount を設定 → Engine の vector へ。C7-1 ではテストから設定。

### D3: target param は dirty tracking
毎サンプル `setParam` は重い（FM/AM/Sampler は param 毎に係数再計算）。mod 出力を量子化（~1ms 単位）し、変更時のみ setParam。音質への影響は無視できる（param は control-rate）。

### D4: S&H は Dejavu 連動
S&H の標本値は乱数。Dejavu channel で生成（再現性）。prob で「新規乱数 ⇄ 過去再利用」（C2 Task B の基盤）。

### D5: TempoSync は Transport.bpm を参照
LFO の Free/TempoSync。TempoSync は Transport.bpm を process 引数で受け取り、1/4/1/8/1/16 等で同期。「ドン→ブー」は同期ディレイで実現（同期点をディレイ）。

### D6: kSliceSelect は note オフセット
SamplerVoice のスライス選択は、noteOn 時（`note % numSlices`）に加え、`kSliceSelect` param（0..1 → スライスインデックス）で上書き可能に。S&H がこれを駆動。

## 4. テスト戦略

### Modulator 単体（`Source/dsp/tests/ModulatorTests.cpp` 新規）
- LFO sine: 周期性、出力 [0,1]、ゼロ交差
- LFO TempoSync: BPM 同期（120 BPM で 1/4 = 2s 周期）
- S&H: 階段状出力、周期で標本
- 決定性（a==b）

### ModMatrix 統合
- Modulator → Slot 0 voice param（kFmIndex）を変調 → 音が変わる（mod なしと differ）
- S&H → SamplerVoice kSliceSelect でスライス切替 → 異なるスライスが鳴る
- 決定性 / blockSize 非依存

## 5. 実装ステップ

- [ ] `Source/dsp/Modulator.h` 新設（LFO + S&H、Dejavu 連動）
- [ ] `Engine.h`: Modulator 配列、ModRoute 配列、process で mod 適用（dirty tracking）
- [ ] `Source/dsp/SamplerVoice.h`: `kSliceSelect` param 追加
- [ ] `Source/dsp/tests/ModulatorTests.cpp` 新規 + CMakeLists
- [ ] ビルド + テスト
- [ ] commit + HANDOVER + graphify
- [ ] C7-2: UI（モジュレーターノード + パッチ）
