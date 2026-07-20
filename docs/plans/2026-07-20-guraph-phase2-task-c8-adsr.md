# GuRaph Phase 2 — Task C8: エンベロープ見直し（ADSR + noteOff）

日付: 2026-07-20
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-19-guraph-vision-revision.md`、`HANDOVER.md`

## 1. スコープ

現状の音源は**全て AD エンベロープ**（Phase 1 の percussive-only 前提の AdEnvelope を流用）。サステインがないため、FM/AM/Sampler どれも**ブツブツのヒット連続**になる（ユーザー指摘「エンベロープがないから全部ブツブツ」）。ADSR（サステイン + リリース）+ noteOff で**持続音**を実現し、音が伸びて初めて mod/FX/音源差が活きるようにする。

- **C8-1**: AdEnvelope を ADSR に拡張（sustain + release、`sustainLevel=0` で AD 互換）
- **C8-2**: NoteEvent に `duration`、VoiceBase に `noteOff`、各音源で release、Engine で noteOff スケジュール
- **C8-3**: サンプラーループ再生（`kLoop` param、ブレイク全体を伸ばす）

## 2. アーキテクチャ

### AdEnvelope → ADSR（C8-1）
- Stage: `Idle, Attack, Decay, Sustain, Release`
- `setAdsrTimes(attackSec, decaySec, releaseSec)`
- `setSustainLevel(float)`（0..1、**デフォルト 0 = AD 互換**）
- `trigger()`: Attack 開始
- `release()`: 現在の level から Release へ（Sustain 中に呼ばれる想定、それ以外は無害）
- `process()`: Attack → Decay → Sustain（sustainLevel で保持）→ Release → Idle
- **sustainLevel=0** で Decay → 0 → Idle（AD 互換、既存 FmVoice/AmVoice/SamplerVoice は変わらず）

### NoteEvent に duration（C8-2）
```cpp
struct NoteEvent {
    int    sampleOffset;   // noteOn タイミング
    int    note;
    float  velocity;
    int    duration;       // サンプル数（noteOn〜noteOff）。0 = noteOff なし（AD 互換）
    std::array<ParamLock, 4> plocks; int plockCount;
};
```

RhythmSeq の `setStep` に duration 引数追加（デフォルト 0 で後方互換）。

### VoiceBase に noteOff（C8-2）
```cpp
virtual void noteOff() = 0;
```
- FmVoice / AmVoice / SamplerVoice: `ampEnv_.release()`

### Engine で noteOff スケジュール（C8-2）
- Slot に `noteOffOffset_`（block 内オフセット、-1 = 無効）
- `applyEvent`（noteOn）で `duration > 0` なら `noteOffOffset_ = e.sampleOffset + e.duration`
- `renderSample(i)` で `i == noteOffOffset_` なら `voice->noteOff()`、`noteOffOffset_ = -1`
- `flushCarryOver` で `noteOffOffset_ >= n` なら `-= n`（次 block へ繰越）

### サンプラーループ（C8-3）
- SamplerVoice に `kLoop` param（>=0.5 でループ）
- スライス終端到達時: `loop_=true` なら先頭に戻る（`pos_ = sliceStart_`）、`false` なら停止（現状）

## 3. 設計決定（Why / Why-not）

### D1: AdEnvelope を拡張（新規クラスでなく）
既存 AdEnvelope を ADSR に拡張。`sustainLevel=0` で AD 互換、既存テスト（FmVoice/AmVoice/SamplerVoice の AD 使用）を一切変えず維持。新規 AdsrEnvelope クラスは重複。

### D2: noteOff は Slot でスケジュール
NoteEvent に duration を持たせ、Slot が noteOffOffset_ を管理。Engine の renderSample で毎サンプル判定。noteOff 専用の NoteEvent 型を作るより、duration 1フィールドで表現。

### D3: duration=0 で AD 互換
duration=0（デフォルト）で noteOff なし。既存 RhythmSeq（duration 設定なし）は 0 で AD のまま。段階的に持続音を導入できる。

### D4: サンプラーループは kLoop param
one-shot（kLoop=0、現状）+ ループ（kLoop=1）。ブレイク全体を pad 的に伸ばす、あるいは slice をループ。グラニュラー（C8b）とは別軸。

### D5: release は Sustain 中のみ有効
release() は Sustain stage で Release へ移行。Attack/Decay 中の release は無害（その stage を継続、自然に Sustain → Release）。AD 使用時（sustainLevel=0）は release しても既に Idle 向けで無害。

## 4. テスト戦略

### AdEnvelope ADSR（C8-1）
- `sustainLevel=0` で AD 互換（既存テスト維持）
- `sustainLevel=0.7` で trigger → Decay 後に level=0.7 で保持
- `release()` で Sustain → Release へ、level が 0 へ
- 決定性

### NoteEvent duration（C8-2）
- duration>0 で noteOff がスケジュール、音が release で減衰
- duration=0 で AD のまま（既存互換）

### サンプラーループ（C8-3）
- kLoop=1 でスライスがループ、長く鳴る

## 5. 実装ステップ

- [ ] C8-1: `AdEnvelope` に Sustain/Release 追加 + `AdsrEnvelopeTests`
- [ ] C8-2: `NoteEvent` に duration、`VoiceBase::noteOff`、各音源、Engine スケジュール
- [ ] C8-3: `SamplerVoice::kLoop`
- [ ] ビルド + テスト（既存122 + ADSR 新規、全維持）
- [ ] commit + HANDOVER + graphify
