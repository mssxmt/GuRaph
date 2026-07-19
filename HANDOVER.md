# HANDOVER — GuRaph Phase 2 進行中 (2026-07-19)

Phase 1 完了（main マージ `ef16cfd`）、Phase 2 Task A（Phase 1 リファクタ）の主要 4 項目完了。作業ブランチ: `feat/phase-2`(repo: `/Users/***/Documents/SoftwareProject/GuRaph`)

## Phase 2 の進め方（合意済み）

A（Phase 1 リファクタ）→ B（Dejavu エンジン）→ C（8スロット + パッチング + mod マトリクス）。A の中は独立性の高い順に A1→A5→A3→A4→A6、A2 は C の直前。

## やったこと

### Phase 1（完了、main マージ `ef16cfd`）
エンジン + 4op FMシンセ + Rhythmシーケンサー + ノードキャンバス UI。音が出てノード操作で変化する状態。詳細は Phase 1 完了版 HANDOVER（git history `b0c3b64`）と README。

### Phase 2 Task A（主要 4 項目完了）
- **A1** `939c848`: Engine の sampleOffset クーランプを cross-block carry-over に置換。blockSize 非依存の決定性を完全保証（テスト: blockSize {1,64,128,256,512,1000,1024,2048} でバイト一致）
- **A5** `823e0a1`: plock revert。次ヒット前にパラメータをベース値へ戻し、plock 値の漏れを防止（Phase 1 Task 8 レビュー LOW-2 解消）
- **A3** `9ea8353`: FmVoice の phase1_ 削除（op1 は unison 固定で phase0_ と同値、bit-identical）。8voice 化の CPU 前提
- **A4** `834a0f6`: Engine の Idle 時 `voice.process()` ショートサーキット。8voice で大半 idle の CPU 削減
- テスト: **41 ケース / 143163 assertions 全パス**

### Phase 2 Task B（Dejavu エンジン完了）
- Dejavu クラス新設（`Source/core/Dejavu.h`）: 16チャンネル × 32世代リングバッファ。「新規 ⇄ 過去再呼出し」を確率制御（設計 doc §3.2 / dubrussell「2020」）。全シーケンサー型の乱数基盤
- RhythmSeq の確率判定を Dejavu 経由に移行
- Engine に Dejavu 保持 + `setDejavuProbability` RT セッター追加
- **回帰安全性**: `prob=0`（デフォルト）の fast path を `Rng::nextFloat()` と bit-identical に保ち、channel 0 の seed を legacy（42）保持。乱数消費順序を完全保存し、既存41ケースを一切書き直さず維持（HANDOVER 警告を設計で解消）
- 設計 doc: `docs/plans/2026-07-18-guraph-phase2-task-b-dejavu.md`
- テスト: **54 ケース / 167785 assertions 全パス**（Dejavu 単体 10 + Engine 統合 3 追加、既存 41 は変更なし）

### Phase 2 Task A2（non-copyable 化のみ実装）
- `Engine(const Engine&) = delete` + `RhythmSeq` も同様。Task B で RhythmSeq が `Dejavu&` 参照メンバを持ったことで生じたコピー dangling を型レベルで防止
- **const& 化 / param FIFO は見送り（YAGNI）**: const& 化は C（8スロット）で Engine API が大きく変わるので今固定するとやり直し。param FIFO は現状の PluginProcessor の atomic 方式で data race 回避済み、FIFO の「順次適用」は音楽パラメータに不要（最新値が勝つ方が自然）。C でスロット毎パラメータ配信の実態が見えてから導入

### Phase 2 Task A6（CanvasView 改善 + Dejavu UI 接続完了）
- `Source/ui/CanvasGeometry.h` 新設: JUCE 非依存の pure functions（`layoutFor` / `hitTest` / `verticalFraction` / `angularDelta` / `bpmFromFraction` / `angleAt`）。POD 型 `Vec2`/`Rect`。core/seq/dsp と同じ JUCE 非依存 + Catch2 方針を UI 層に拡張
- `CanvasView` を thin JUCE adapter にリファクタ（描画は残し、ジェスチャー/レイアウト計算を CanvasGeometry へ移譲）
- **Dejavu UI 接続**: SEQ ノードを core（クリック=play/stop）+ ring（回転ドラッグ=dejavu確率）に分割。FM ノードの core/ring と一貫した角度差方式（atan2 seam 吸収済み）。PluginProcessor に `dejavuProbValue` atomic 追加、`processBlock` で `setDejavuProbability(0, ...)`
- ドラッグフィードバック（対象ノードのアウトライン太線化）、アイドル最適化（RMS 閾値で repaint を 60→20fps にスロットル）
- **見送り**: ノードサイズのウィンドウ追従スケール（`kNodeSize` 固定のまま、`layoutFor` は bounds 追従のみ）。必要になれば追加
- テスト: **64 ケース / 167818 assertions 全パス**（CanvasGeometry 単体 10 追加、既存 54 は変更なし）
- **ハマり**: CanvasView は `juce::Component` 継承のため、unqualified `hitTest` が `juce::Component::hitTest(int,int)` に隠される。`guraph::canvas::hitTest` の完全修飾で解決

### Phase 2 Task C1（マルチスロット化完了）
- **C1a**: `Slot` 構造体（seq + voice + gain + active + carry/plock-revert 状態）に単一 voice ロジックを抽出。`kNumSlots=1` で**振る舞い不変**（既存テスト全 PASS で検証、blockSize 非依存含む）
- **C1b**: `kNumSlots=8`、複数スロットのミックス、per-slot アクセサ（`seq(int)`/`voice(int)`/`setActive`/`setGain`/`numSlots()`）。`loadDefaultPattern` は Slot 0 のみアクティブ
- **設計判断**: Slot は non-copyable（RhythmSeq の `Dejavu&` 参照）のため `std::array<std::unique_ptr<Slot>, N>` で保持。`make_unique` で Engine ctor に直接構築（初期化時のみのアロケーション、RT 非関連。毎サンプルの間接参照は FM/tanh に比べ微小）
- 設計 doc: `docs/plans/2026-07-18-guraph-phase2-task-c1-slots.md`
- テスト: **69 ケース / 167829 assertions 全パス**（C1b で5テスト追加: 複数スロット和、inactive 無音、a==b、blockSize 非依存、per-slot gain）

### Phase 2 Task C2a（FX バス基盤 + Bitcrush 完了）
- `Source/dsp/Fx.h` 新設: `FxBase` 抽象クラス（prepare/process/setParam、in-place mono）+ `Bitcrush`（kBits=1..16bit、kRate=1..33sample hold、mid-tread 量子化 + [-1,1] clamp）
- Engine に `std::array<unique_ptr<FxBase>, 1>` のマスターFXチェイン追加。`setFx(slot, FxType)` / `fx(slot)` / `setFxParam(slot, id, v)`。process を「ミックス → FX → マスター」に変更
- **C1 回帰保証**: FX チェイン全 nullptr なら FX 処理スキップで C1 と bit-identical（既存テストで検証）
- 設計 doc: `docs/plans/2026-07-19-guraph-phase2-task-c2-fx.md`
- テスト: **80 ケース / 167927 assertions 全パス**（Bitcrush 単体6 + Engine FX 統合5 追加、既存69は変更なし）

### Phase 2 Task C2b（FX プール拡張完了）
- `Source/dsp/Fx.h` に4種追加: **Delay**（kTime/kFeedback/kMix、リングバッファ+FB）、**Comb**（kFreq/kFeedback、IIR 共鳴 `y[n]=x[n]+fb·y[n-D]`、D=round(sr/freq)）、**RingMod**（kFreq/kDepth、サインキャリア、depth=0 で dry bit-identical）、**Stutter**（kInterval、capture/repeat 交互リピート）
- Engine `FxType` enum に4種追加、`setFx` switch 拡張。**`kNumFxSlots=1` 維持、`process` 変更なし**（C2a の `for (auto& fx : fxChain_)` ループが新 FX も透過処理）
- **共通規約**: 全 param 0..1 正規化、フィードバック系（Delay/Comb）は [-1,1] 出力 clamp で発散防止、prepare で状態ゼロリセット → 決定性（a==b）/ blockSize 非依存は Bitcrush と同一契約
- **スコープ A（FX 種類追加のみ）**: バス構造（4バス×2スロット）・動的パッチ・Engine const& 化 / param FIFO は C2c/C3。Morph Filter（係数計算が重く別設計）/ Reverb（FDN 等の設計判断、ドライな Gantz Graf には不要の可能性）は見送り
- **UI 接続は C2a/C2b ともに無し**: FX はテストからのみ駆動。FX ノード・パッチング UI は C3
- 設計 doc: `docs/plans/2026-07-19-guraph-phase2-task-c2b-fx.md`
- テスト: **99 ケース / 182444 assertions 全パス**（C2b で19追加: 単体14 + Engine 統合5、既存80は変更なし）
- **申し送り**: RT param 変更時のクリック（Delay/Comb の readIdx ジャンプ、Comb/Stutter の L 変更）は C3 でスムージング

## 次にやること（優先度順）

1. **C2c: バス構造** — 設計 doc §2「4バス×2スロット」。slot→bus→master のハードワイヤード配線（動的パッチは C3）。C2b で揃った4種 FX がバス上でどう使われるかの実態が見えるタイミングで導入
2. **C3: パッチングモデル** — slot→FX bus→master 接続の動的変更・データ構造・UI状態。**Engine const& 化 / param FIFO はここで**（スロット毎パラメータ配信の実態が見えてから — A2 で推測導入を避けた所以）。ノードサイズ追従等の UI 改善も C3 のパッチング UI と合わせて。**RT param 変更時のスムージング（C2b 申し送り）もここで**
3. **C4: mod マトリクス** — モジュレーター（LFO/S&H）→ パラメータ
4. その他 Phase 2 項目（設計 doc §7）: Melody/Pulse シーケンサー（**Dejavu channel 1+ を使用**）、サンプラー/グラニュラー、グループ化ランダマイザー

## A4 で残した申し送り

- 毎ブロック `events{}` 零初期化の削減（std::array の default-init で効果薄、必要なら生配列化）
- Engine/FmVoice `prepare` 再呼び出しの state リセット（AdEnvelope に `reset()` 追加 → FmVoice.prepare で呼ぶ）
- FmVoice の毎サンプル `std::pow`（pitch env freqMult）のテーブル化 + 音質評価（C の CPU 実測後に）

## 決定事項（Phase 1 に引き継ぎ + Phase 2 追加）

- コンセプト: Gantz Graf 型グリッチコアのセミモジュラー・グルーブボックス。ノードキャンバス + オーガニズム UI、つまみ禁止
- セミモジュラー: 固定スロット（8音源 + 4FX + マスター + mod マトリクス）内で自由パッチ。完全動的グラフは却下
- core/seq/dsp/engine はヘッダオンリー・JUCE 非依存・namespace `guraph`。全セッター入力クランプ必須
- コミット: 日本語・conventional prefix・**Co-Authored-By 禁止**
- 実行方式: メインスレッド実装 + レビュー2件を並行サブエージェント(Opus)
- **Engine API（Phase 2-C1 更新）**: `prepare(sampleRate, blockSize)`、`loadDefaultPattern()`（Slot 0 のみ）、RT セッター（requestPlay/setBpm/setVoiceParam/setDejavuProbability、当面 Slot 0 delegate）。**per-slot アクセサ（C1b）**: `seq(int)`/`voice(int)`/`setActive(int,bool)`/`setGain(int,float)`/`numSlots()`。内部は `std::array<std::unique_ptr<Slot>, 8>`（各 Slot = seq+voice+carry+plock-revert）。const& 化 / param FIFO は C3 で
- **M1(data race)**: engine_ を private に封じ UI を atomic 経由のみ。const& 化 + param FIFO は A2 で

## ハマりどころ（Phase 2）

- **A3 の std::pow 最適化は見送り**: 近似で音質が変わる（IEEE 丸め誤差）。a==b・blockSize 非依存は保つが Phase 1 の音とは変わる。テーブル化 + 音質評価を C の CPU 実測後に慎重に
- **A4 の Idle ショートサーキット**: 既存テスト（a==b、blockSize 非依存）で決定性への影響なしを確認してから採用。phase 停止は次 noteOn でリセットされるため無害

## 学び（Phase 2）

- **リファクタ（振る舞い不变）の TDD**: 「既存テスト PASS を維持」で検証。RED→GREEN ではなく、PASS を保ちつつ内部改善。blockSize 非依存テスト（A1）は「現状でも PASS だが暫定対処を廃止して完全保証」もこの範疇
- **最適化は「音質不変」を厳密に守る**: 近似で音が変わるなら見送り、別案（テーブル化 + 評価）で慎重に。phase1_ 削除（A3）のように「数学的に同値」なら確実
- **レビュー指摘の前提を検証**: Phase 1 に引き続き。A3 で「std::pow 除去」を見送った判断も、音質影響を検証した結果
- **破壊的変更の「回帰テスト張り直し」を設計で回避**: Task B で Dejavu に Rng を移設する際、HANDOVER は「乱数消費順序が変わると決定性テストが壊れる → 回帰テストを張り直す」と予告していた。実際は `prob=0` fast path を `Rng::nextFloat()` と bit-identical に保ち、channel 0 の seed を legacy 保持することで消費順序を完全保存。結果、既存41ケースを1行も変えずに維持。「張り直す」より「保存する」設計を先に探る
- **参照メンバはコピー安全性を壊す**: RhythmSeq が `Dejavu&` を持つことで Engine のコピーで dangling が生じうる。運用上コピーしないので顕在化しないが、A2 で non-copyable 化して型レベルで護る
- **計画項目を YAGNI で縮小する判断**: A2 は「const& 化 + param FIFO + non-copyable」と計画されていたが、const&/FIFO は C の設計待ちと判断し non-copyable のみ実装。推測で作ると C の 8 スロット設計で無駄になる。スタッフエンジニアは「何を作るか」だけでなく「いつ作るか」も問う

## 関連ファイル

- 設計: `docs/plans/2026-07-18-guraph-design.md`（§3 シーケンサー、§4 エンジン、§7 フェーズ計画）
- Phase 2 Task B 設計: `docs/plans/2026-07-18-guraph-phase2-task-b-dejavu.md`
- Phase 2 Task C1 設計: `docs/plans/2026-07-18-guraph-phase2-task-c1-slots.md`
- Phase 2 Task C2 設計: `docs/plans/2026-07-19-guraph-phase2-task-c2-fx.md`
- Phase 2 Task C2b 設計: `docs/plans/2026-07-19-guraph-phase2-task-c2b-fx.md`
- Phase 1 実装計画: `docs/plans/2026-07-18-guraph-phase1-implementation.md`
- 実装済み（Phase 1 + Phase 2-A/B/A6/C1/C2）: `Source/core/{Rng,Dejavu,Event,Transport}.h`, `Source/seq/RhythmSeq.h`, `Source/dsp/{AdEnvelope,FmVoice,Fx}.h`, `Source/engine/Engine.h`, `Source/ui/{CanvasGeometry.h,CanvasView.{h,cpp}}`, `Source/Plugin{Processor,Editor}.{h,cpp}`
- テスト: `Source/core/tests/`(CMakeLists 集約), `Source/seq/tests/`, `Source/dsp/tests/`, `Source/engine/tests/`
- README: `README.md`
- 参照リポジトリ: `../drum-synth`(GuRove)
