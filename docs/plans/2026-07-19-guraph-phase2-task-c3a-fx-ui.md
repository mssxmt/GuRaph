# GuRaph Phase 2 — Task C3a: FX ノード UI（タッチ可能化）

日付: 2026-07-19
ステータス: 実装中（`feat/phase-2`）
関連: `docs/plans/2026-07-19-guraph-phase2-task-c2b-fx.md`（C2b）、`docs/plans/2026-07-18-guraph-design.md` §2/§5、`HANDOVER.md`

## 1. スコープ

C2b で追加した5種の FX を、UI（キャンバス）から操作可能にする**最小構成**。バス構造・動的パッチ・lock-free queue 化は C3b 以降。C3a は Engine の単一マスターFXスロット（`kNumFxSlots=1`）に UI からアクセスする。

ユーザー要請: 「Max/MSP 的に触って変わる」体験を最短で。設計 doc §2 のセミモジュラー方針（完全動的グラフは却下）は維持しつつ、UI/ジェスチャの奇妙さ・リッチさは Phase 3「オーガニズム」で強化。

## 2. アーキテクチャ

### 2.1 CanvasGeometry 拡張（JUCE 非依存・ヘッダオンリー）
- `Layout` に `fx` 追加。`layoutFor` を**4ノード等間隔**に（SEQ-FM-FX-OUT）。SEQ 左端・OUT 右端・FM/FX は centre-to-centre span の 1/3・2/3
- `Target` enum に `fxCore` / `fxRing` 追加
- `hitTest` に FX の core/ring 分離（`kFxCoreRatio=0.5`、SEQ/FM と同じ ringTarget lambda を再利用）
- `kNumFxTypes=6`、`cycleFxType(int)` 純粋関数（Engine の FxType 順序と lockstep）

### 2.2 CanvasView 拡張（JUCE adapter）
- **FX ノード描画**: ワイヤーフレーム菱形 + 外周 param arc（SEQ の dejavu 弧と同パターン）。菱形で SEQ三角 / FM六角形 / OUT円と**形で区別**。drag 中は outline 太線化（他ノードと同一フィードバック）
- **接続線**: `seq-fm`, `fm-fx`, `fx-out`（信号で輝度パルス）
- `mouseDown`: `fxCore` クリック → `cycleFxType`、`fxRing` → angular capture（start angle + value）
- `applyDrag`: `fxRing` → `angularDelta` → `fxParamValue`

### 2.3 PluginProcessor 拡張（atomic 通信路）
- `std::atomic<int> fxTypeValue`（0..5）、`std::atomic<float> fxParamValue`（0..1）
- `prepareToPlay` / `processBlock` で `engine_.setFx` / `setFxParam` へブリッジ
- 型変更検知（`lastFxType_`）で `setFx` + 固定 param 再スタンプ、param 変更（`lastFxParam_`）で代表 param 更新

### 2.4 代表 param と固定 param

| FX | 代表（ring） | 固定（中間値） |
|---|---|---|
| Bitcrush | `kBits` | `kRate=0.3` |
| Delay | `kMix` | `kTime=0.3`, `kFeedback=0.5` |
| Comb | `kFeedback` | `kFreq=0.4` |
| RingMod | `kDepth` | `kFreq=0.5` |
| Stutter | `kInterval` | — |

代表 param 1つで各 FX の「効き」が分かる。固定 param は中間値で**ベースラインを audible に**（Delay の `kMix` だけだと `time=1sample / fb=0` で実質 dry になるのを防ぐ）。

## 3. 設計決定（Why / Why-not）

### D1: クリック=サイクル、回転=param
SEQ の `seqCore`（クリック=play/stop）と一貫。**core は離散、ring は連続**の役割分担。

### D2: param は代表1つ（C3b で拡張）
1ノードで複数 param を独立操作するジェスチャ（縦+回転）は FM ノードの core/ring 分離で可能だが、FX は core を「種サイクル」に使うため ring 1軸のみ。複数 param は C3b で別ジェスチャ（縦）を追加、あるいは FX ノードに第2 ring を設ける等。YAGNI で今は代表1つ。

### D3: `setFx` を `processBlock` で呼ぶ（standalone 簡易策）
`setFx` は `make_unique` で non-RT。本来は message thread だが、C3a では `processBlock` 内で「型変更検知時のみ」呼ぶ（standalone で許容、発生頻度も低い）。C3b で lock-free queue + message-thread handoff に置換。VST3 検証時に厳格化。

### D4: 菱形
SEQ=三角、FM=六角形、OUT=円と形で区別。FX=菱形（45度回転四角形）でグリッチらしさ。Phase 3 でオーディオリアクティブ変形（RMS で脈動・捻る等）を追加し、オーガニズム化。

### D5: セミモジュラー維持（完全動的グラフは却下）
ユーザー確認（C 選択）: Max/MSP 的「完全動的グラフ」は設計 doc §2 で却下維持。UI/触り方の奇妙さは Phase 3 で強化。C3a は固定スロット内の FX 操作。

## 4. テスト戦略

### CanvasGeometry 単体（`Source/ui/tests/CanvasGeometryTests.cpp`）
- `layoutFor` 4ノード等間隔（SEQ 左端・OUT 右端・FM/FX は 1/3・2/3）
- `hitTest` が FX を `fxCore` / `fxRing` に分離
- `cycleFxType` が `kNumFxTypes` でラップ

### Engine 側
C2b で検証済み（`setFx` / `setFxParam` / 全 FX の a==b / blockSize / bypass）。C3a は UI → atomic → Engine のブリッジ追加で、Engine の振る舞いは不変。

### PluginProcessor の FX ブリッジ
Standalone 起動で手動確認（FX クリックで切替、回転で param 変化）。

## 5. 実装ステップ

- [x] `Source/ui/CanvasGeometry.h` 拡張（Layout.fx / layoutFor 4ノード / Target / hitTest / kFxCoreRatio / cycleFxType）
- [x] `Source/ui/tests/CanvasGeometryTests.cpp` 更新（4ノード + FX hitTest + cycleFxType）
- [x] `Source/ui/CanvasView.cpp` 拡張（FX 菱形 + param arc / 接続線 / ジェスチャー）
- [x] `Source/PluginProcessor.{h,cpp}` 拡張（atomic / setFx-setFxParam ブリッジ / 代表+固定 param ヘルパー）
- [x] ビルド + テスト（**101 ケース / 182457 assertions 全パス**、CanvasGeometry +2）+ Standalone 起動
- [ ] commit
- [ ] HANDOVER 更新
- [ ] `graphify update .`
