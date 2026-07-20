# GuRaph Phase 3-3 — パレット DnD + 動的モジュール管理

日付: 2026-07-20
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-20-guraph-phase3-sculpt-ui.md`、`HANDOVER.md`

## 1. スコープ

ユーザーがパレットからモジュール（音源/mod/FX）を DnD でキャンバスに追加/削除。Max/MSP 的な自由構成を実現する最後のピース。

- **Phase 3-3a（本 doc の対象）**: Engine の動的モジュール管理（vector 化、add/remove API）
- **Phase 3-3b（後続）**: パレット UI + DnD + 削除（画面外ドラッグ = 引き剥がす）
- **Phase 3-3c（更に後続）**: id ベース参照（削除でインデックスずれを解消）

## 2. Engine 動的モジュール管理（3-3a）

### 現状（固定）
```cpp
std::array<std::unique_ptr<Slot>, kNumSlots=8>     slots_;
std::array<std::unique_ptr<Modulator>, kNumMods=4> modulators_;
std::array<std::unique_ptr<FxBase>, kNumFxSlots=1> fxChain_;
```

### 動的化
```cpp
std::vector<std::unique_ptr<Slot>>     slots_;
std::vector<std::unique_ptr<Modulator>> modulators_;
std::vector<std::unique_ptr<FxBase>>   fxChain_;
```

### API（新規）
- `int  addSlot(VoiceType)` — 新スロット追加、インデックス返す
- `void removeSlot(int)`
- `int  addModulator()` — `int  removeModulator(int)`
- `int  addFx(FxType)` / `void removeFx(int)` — ※既存 `setFx(slot, type)` は setFx のエイリアスとして残すか廃止
- `numSlots()` / `numModulators()` / `numFx()` は `vector.size()`

### 既存 API の調整
- `seq(int)` / `voice(int)` / `setActive(int,bool)` / `setGain(int,float)` — vector インデックス。範囲外は no-op（assert でなく）
- `setFx(int, FxType)` — インデックスが vector サイズ以上なら拡張してからセット
- `kNumSlots` / `kNumMods` / `kNumFxSlots` — 廃止（`numSlots()` 等を使用）

### 既存テストへの影響
- Engine ctor で**初期 8 スロットを push**（Phase 1/2 デモ + 既存テスト互換）
- 初期 4 modulator、初期 1 FX も push
- 既存テスト（`seq(0)`, `setActive(0, true)`, `setFx(0, Bitcrush)` 等）はインデックス 0..7/0..3/0..0 でそのまま動作

### 課題: 削除でインデックスずれ
- `ModRoute.targetSlot` が無効に。
- **3-3a では簡易対応**: インデックスベースのまま、削除で `erase` + ずれ。UI/ModRoute は都度更新。
- **3-3c で id ベース**: Slot/Modulator/Fx に固定 id を持たせ、ModRoute は id 参照。

## 3. パレット UI + DnD（3-3b）

### パレット
- 画面端にパレット（モジュール種: FM / AM / Sampler / LFO / S&H / Envelope / Bitcrush / Delay / Comb / RingMod / Stutter / Filter（将来））
- 各項目をドラッグ → キャンバスに追加

### DnD
- JUCE の `DragAndDropContainer` / `DragAndDropTarget`
- パレット項目をドラッグ、SculptView にドロップ
- ドロップ位置（3D レイキャスト）に 3D 塊を追加 → Engine の `addSlot`/`addModulator`/`addFx`

### 削除
- 塊を画面外へドラッグ → 引き剥がす → Engine の `removeSlot`/`removeModulator`/`removeFx`

### 3D 塊の管理
- SculptView がモジュール毎の 3D 塊（質点-バネ、Phase 3-2）を管理
- Engine のモジュール追加/削除に連動（atomic で通知、あるいは message thread で同期待ち）

## 4. 設計決定

### D1: vector 化で固定 array を廃止
モジュール数が不定。vector で管理。初期値（8 slot/4 mod/1 fx）は ctor で push。

### D2: 削除でインデックスずれは 3-3a では許容
UI が都度インデックスを取り直す。3-3c で id ベースに。

### D3: setFx は拡張可能に
`setFx(slot, type)` で slot >= size なら vector を拡張。既存の `kNumFxSlots=1` を廃止。

### D4: RT 安全性
add/remove は non-RT（make_unique/erase）。UI スレッドから呼ぶ。process は vector を読むのみ（ロック不要、UI が停止中に add/remove）。
※厳密な RT 安全性は C3b の lock-free queue で。3-3a は standalone 簡易。

## 5. 実装ステップ（3-3a）

- [ ] `Engine.h`: `slots_`/`modulators_`/`fxChain_` を `std::vector` 化
- [ ] `addSlot`/`removeSlot`/`addModulator`/`removeModulator`/`addFx`/`removeFx` API
- [ ] `numSlots`/`numModulators`/`numFx` を `size()` に
- [ ] `kNumSlots`/`kNumMods`/`kNumFxSlots` 廃止（または非推奨）
- [ ] Engine ctor で初期 8 slot/4 mod/1 fx を push
- [ ] 既存テスト（122）が通るか確認
- [ ] commit + HANDOVER

## 6. 次のアクション

- 本 doc の要点確認
- 3-3a 実装（Engine 動的化）
- 3-3b（パレット UI + DnD）は 3-3a 完了後
