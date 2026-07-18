# GuRaph Phase 2 — Task C1: マルチスロット化設計

日付: 2026-07-18
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-18-guraph-design.md` §2/§4、`HANDOVER.md`

## 1. スコープ

C（8スロット + パッチング + mod マトリクス）の第一段。現状の「単一 RhythmSeq→FmVoice→マスター」を、**N 個のスロット（各: seq + voice + gain + active）のミックス**に再構成する。FX バス・パッチング・mod マトリクスは C2/C3/C4 で後続。C1 が終わると「複数シーケンサーが同時に鳴る」状態になる。

## 2. 分解（C1 の中）

- **C1a（振る舞い不変リファクタ）**: `Slot` 構造体に単一 voice ロジックを抽出。`kNumSlots=1`。既存 EngineTests が PASS することで検証。
- **C1b（スロット拡張）**: `kNumSlots=8`。複数スロットのアクティブ化とミックスの新テストを追加。

C1a で正しさを既存テストで担保してからスロット数を増やす。blockSize 非依存・seed 決定性も C1a で bit-identical を保つ。

## 3. アーキテクチャ

### 3.1 Slot 構造体（Engine の private ネスト型）

現状 Engine の持っていた「seq + voice + plock revert + carry-over + baseParams」を丸ごと Slot に移動。1 Slot = 1音源スロット。

```
struct Slot {
    Slot(Dejavu& d, int ch);
    void prepare(double sr);
    void loadDefaultPattern();           // デモパターン（C1a では Slot 0 のみ）
    void setVoiceParam(uint32_t, float); // plock revert 用 baseParams 同期
    void collectEvents(const BeatRange&, const Transport&);
    float renderSample(int i);           // 1 サンプル分（carry適用+イベント適用+voice.process）
    void flushCarryOver();               // ブロック末尾で残イベントを carry へ

    RhythmSeq seq;  FmVoice voice;
    float gain = 1.0f;  bool active = true;
    // events buffer / cursor / carry / reverted / baseParams（現状 Engine と同一）
};
```

### 3.2 Engine の再構成

```
class Engine {
    static constexpr int kNumSlots = 1;  // C1a; C1b で 8 へ
    Dejavu dejavu_;
    Transport transport_;
    std::array<Slot, kNumSlots> slots_;  // aggregate init: { Slot{dejavu_, 0}, ... }
    ...
};
```

- `slots_` の構築は aggregate init（`{{ Slot{dejavu_, 0}, ... }}`）。`dejavu_` が先に初期化されるよう宣言順を維持。
- RT セッターは当面 Slot 0 に delegate（C1b でスロット指定 API に拡張）。

### 3.3 process の分離

```
void Engine::process(float* mono, int n) {
    const BeatRange range = transport_.advance(n);
    for (auto& s : slots_) s.collectEvents(range, transport_);
    for (int i = 0; i < n; ++i) {
        float sum = 0.0f;
        for (auto& s : slots_) if (s.active) sum += s.gain * s.renderSample(i);
        mono[i] = kMasterGain * sum;
    }
    for (auto& s : slots_) s.flushCarryOver();
}
```

イベント収集 → サンプルレンダリング（ミックス） → carry-over フラッシュの3フェーズに。

## 4. 設計決定（Why / Why-not）

### D1: Slot は値型（`std::array<Slot, N>`）、unique_ptr でない

Slot は `RhythmSeq`（`Dejavu&` 参照メンバ）を含むが、aggregate init `{{ Slot{dejavu_, 0}, ... }}` で Engine のコンストラクタ初期化子から直接構築できる。`dejavu_` が `slots_` より先に宣言されることで参照は有効。unique_ptr だと間接参照オーバーヘッドと初期化時アロケーションが増え、メリット（動的スロット数）が C1 では不要。

### D2: ゲインは per-slot、マスターは Engine

`Slot::gain`（デフォルト1.0）× `Engine::kMasterGain`（0.8）。C1b でスロット毎のミックスバランスを調整可能に。マスターは最終段のクリッピング保護。

### D3: C1a で bit-identical を保つ演算順序

C1a は `kNumSlots=1`, `gain=1.0`, `active=true` なので、`sum = 0.0f + 1.0f * renderSample(i)` = `renderSample(i)`（IEEE で正確）。`mono[i] = kMasterGain * sum` は現状と同一。blockSize 非依存・seed 決定テストが変わらず PASS することを検証。

### D4: RT セッターは当面 Slot 0 delegate

C1a では `setVoiceParam`/`seq()`/`voice()` は Slot 0 へ。C1b で `setSlotParam(slotId, ...)` のスロット指定 API に拡張。PluginProcessor の atomic 経路も C1b で再設計。

## 5. テスト戦略

### C1a（既存テスト維持）
- 既存 EngineTests 全ケース（a==b / blockSize 非依存 / plock revert / dejavu）が**変更なしで PASS**。Slot 抽出が振る舞い不変であることの証明。

### C1b（新規テスト追加）
- 複数スロット・アクティブでミックスされる（peak が単独より大きい）
- スロット毎に独立したパターン・BPM 共通
- `active=false` のスロットは無音
- 複数スロットでも a==b / blockSize 非依存

## 6. 実装ステップ

- [ ] C1a: `Slot` 構造体導入、`kNumSlots=1`、Engine.h 全面リファクタ
- [ ] ビルド + 既存テスト全 PASS（振る舞い不変の検証）
- [ ] C1b: `kNumSlots=8`、loadDefaultPattern で Slot 0 のみアクティブ
- [ ] C1b 新テスト追加（複数スロット）
- [ ] commit
- [ ] HANDOVER.md 更新
- [ ] `graphify update .`
