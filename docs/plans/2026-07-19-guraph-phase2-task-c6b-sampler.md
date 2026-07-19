# GuRaph Phase 2 — Task C6b: サンプラー

日付: 2026-07-19
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-19-guraph-vision-revision.md`（v2 §3）、`HANDOVER.md`

## 1. スコープ

`SamplerVoice`（`VoiceBase` 継承）を実装。サンプルバッファ読み込み、スライステーブル、ピッチ、リバース。Hip-hop 的ブレイク切り貼り + 汎用サンプリングの土台。

- **C6b-1（本 doc）**: `SamplerVoice` コア + Engine 連携 + テスト（合成バッファ）
- **C6b-2（後続）**: WAV 読み込み（PluginProcessor で JUCE `AudioFormatManager`）、アプリでサンプルを鳴らす

ジャグル（スライス内反復）は C7（mod）で、S&H LFO でスライス選択と組み合わせる。

## 2. アーキテクチャ

### SamplerVoice（`Source/dsp/SamplerVoice.h` 新規、JUCE 非依存）

```cpp
class SamplerVoice : public VoiceBase {
public:
    enum Param : uint32_t { kPitchShift = 0, kReverse = 1, kAmpDecay = 2 };
    void setBuffer(const float* data, int length, double originalSampleRate);
    void setNumSlices(int n);
    // VoiceBase: prepare / noteOn / process / isActive / setParam
};
```

- **バッファ**: モノラル float 配列。`setBuffer` がポインタを受ける（呼び出し側が所有）。バッファが生きている間のみ有効
- **スライス**: `setNumSlices(n)` でバッファを n 等分。`note % n` でスライス選択（シーケンサーが note を発行 → スライス）。S&H LFO で param 駆動選択は C7（`kSliceSelect` を追加）
- **ピッチ**: note → 再生レート。root note = 60（C5）。`rate = 2^((note-60)/12) * (originalSr/sampleRate)`。`kPitchShift` param で追加 ±12 semitones
- **リバース**: `kReverse` param（>=0.5 で逆再生）
- **再生**: 線形補間でバッファ読み出し。スライス終端で停止（ampEnv で減衰）。1回再生（ループは別モード、ジャグルは C7）
- **アンプエンベロープ**: `AdEnvelope`（FmVoice/AmVoice と同じ）

### Engine 連携
- `enum class VoiceType { Fm, Am, Sampler }`（Sampler 追加）
- `setVoiceType(slot, Sampler)`
- `setSamplerBuffer(slot, const float*, int, double)` — `dynamic_cast<SamplerVoice*>` でバッファ設定（non-RT、初期化時）

### 音源選択の土台
C6a の `VoiceBase` に乗る。`SamplerVoice` が3つ目の音源。C8 グラニュラーも同様に。

## 3. 設計決定（Why / Why-not）

### D1: バッファはポインタ参照（コピーでなく）
サンプルバッファは大きい（数秒 = 数万サンプル）。コピーは非効率。呼び出し側（PluginProcessor が JUCE `AudioBuffer` を保持）が所有。`VoiceBase` はポインタ参照。バッファ差し替えは `setBuffer` で。

### D2: スライス選択は note（C6b-1）
シーケンサーが note を発行 → `note % numSlices` でスライス。Hip-hop 的（ステップでスライス指定）。S&H LFO で param 駆動は C7（`kSliceSelect` 追加、mod マトリクス経由）。

### D3: ピッチは note + kPitchShift
root=60 を基準に note でピッチ。`kPitchShift` param で微調整（±12）。サンプルの原本ピッチは不明なので root=60 を仮定、ユーザーが `kPitchShift` で補正。

### D4: スライス終端で停止（ループでなく）
1回再生 → ampEnv 減衰。パーカッシブ素材（ブレイクのヒット等）向け。ループ再生モードは必要になれば追加。ジャグル（反復）は C7 の mod で。

### D5: WAV 読み込みは C6b-2
`VoiceBase` は JUCE 非依存。`SamplerVoice` は `const float*` を受け取るだけ。WAV デコード（JUCE `AudioFormatManager`）は PluginProcessor 側。C6b-1 では合成バッファでテスト。

### D6: 線形補間
高速・シンプル。サンプラーのピッチシフトで高周波エイリアスが出るが、v1 は許容（ローファイなブレイク切り貼りには妥当）。高品質補間（sinc 等）は必要になれば。

## 4. テスト戦略

### SamplerVoice 単体（`Source/dsp/tests/SamplerVoiceTests.cpp` 新規）
- 合成バッファ（サイン波 / 単位インパルス / 特定パターン）を設定
- noteOn → process で非ゼロ、バッファ内容が再現される
- スライス選択（異なる note で異なるスライス → 異なる音）
- ピッチシフト（高 note → 高レート → 高ピッチ）
- リバース（kReverse=1 → 逆再生、サンプル順序が逆）
- 決定性（a==b）
- isActive / param クランプ

### Engine 統合
- Slot を Sampler に切り替え、合成バッファ設定、再生
- a==b / blockSize 非依存

## 5. 実装ステップ

- [ ] `Source/dsp/SamplerVoice.h` 新設
- [ ] `Engine.h`: `VoiceType::Sampler`、`setVoiceType`、`setSamplerBuffer`
- [ ] `Source/dsp/tests/SamplerVoiceTests.cpp` 新規 + CMakeLists
- [ ] ビルド + テスト
- [ ] commit + HANDOVER + graphify
- [ ] C6b-2: WAV 読み込み（PluginProcessor で JUCE）
