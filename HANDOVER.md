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

### Phase 2 Task C3a（FX ノード UI 完了 — 触れるようになった）
- CanvasGeometry に FX ノード追加: `Layout.fx`、`layoutFor` 4ノード等間隔（SEQ-FM-FX-OUT）、`Target::fxCore/fxRing`、`hitTest` core/ring 分離（`kFxCoreRatio=0.5`）、`cycleFxType`/`kNumFxTypes=6`
- CanvasView: FX ノードはワイヤーフレーム菱形（SEQ三角/FM六角/OUT円と**形で区別**）+ 外周 param arc（SEQ の dejavu 弧と同パターン）。接続線 `seq-fm-fx-out`。`fxCore` クリック=種サイクル、`fxRing` 回転=代表 param
- PluginProcessor: `atomic<int> fxTypeValue` / `atomic<float> fxParamValue` 追加、`prepareToPlay`/`processBlock` で `setFx`/`setFxParam` へブリッジ（`lastFxType_`/`lastFxParam_` で変更検知）
- **代表 param + 固定 param**: ring 1軸で各 FX を試せる（Bitcrush=kBits / Delay=kMix / Comb=kFeedback / RingMod=kDepth / Stutter=kInterval）。固定 param は中間値で audible ベースライン（Delay の time=1sample/fb=0 退化を防止）
- **standalone 簡易策**: `setFx`（make_unique）を processBlock で呼ぶ（型変更検知時のみ、低頻度）。C3b で lock-free queue + message-thread handoff に置換。VST3 検証時に厳格化
- **ユーザー確認（C 選択）**: Max/MSP 的完全動的グラフは設計 doc §2 で却下維持。UI/ジェスチャの奇妙さは Phase 3「オーガニズム」で強化
- 設計 doc: `docs/plans/2026-07-19-guraph-phase2-task-c3a-fx-ui.md`
- テスト: **101 ケース / 182457 assertions 全パス**（CanvasGeometry +2: 4ノード layout / FX hitTest / cycleFxType、既存99は不変）

### ビジョン改訂 v2（汎用モジュラー音楽実験ソフト）
- ユーザー指摘「オウテカはヒップホップの分解」→ v1 で Hip-hop 特化に過剰反応 → v2 で**「特定ジャンルに縛られず、様々なツール（シンセ AM/FM、サンプラー、フィルター、LFO/S&H、グラニュラー、グリッチ FX）を組み合わせて独自の音楽を作る汎用モジュラー」**に修正
- **UI ビジョン = 彫刻/粘土メタファー**（Phase 3）: マテリアルを変形/引き伸ばし/潰し/回転/接着/削り出し、3D + 物理シミュ
- ユーザー洞察: S&H LFO でスライス選択、LFO 同期ディレイで「ドン→ブー」
- **C5（複数スロット+ポリメーター）revert**: techno 寄りで汎用モジュラーではない
- 設計 doc: `docs/plans/2026-07-19-guraph-vision-revision.md`

### Phase 2 Task C6a（AM シンセ + VoiceBase 抽象完了）
- `Source/dsp/VoiceBase.h` 新設: 音源抽象基底（prepare/noteOn/process/isActive/setParam）。`FxBase` と対。Slot は `unique_ptr<VoiceBase>` で音源を持ち、タイプ選択で swap
- `FmVoice` を VoiceBase 継承にリファクタ（virtual/override、**振る舞い不変**）
- `Source/dsp/AmVoice.h` 新規: キャリア(サイン) × モジュレーター(サイン) AM。`carrier * (1-depth+depth*mod) * ampEnv * velocity`。params: kModRatio(0.5..8x)/kDepth(0..1, 0=純サイン/1=ring mod)/kAmpDecay
- Engine: `enum VoiceType { Fm, Am }`、`setVoiceType(slot, type)`（non-RT）、`kMaxVoiceParams=16`（baseParams 汎用化）。`voice()`/`voice(int)` accessor を `VoiceBase&` に
- **音源選択の土台**: C6b サンプラー / C8 グラニュラーも VoiceBase に乗る
- 設計 doc: `docs/plans/2026-07-19-guraph-phase2-task-c6a-am-voice.md`
- テスト: **108 ケース / 182573 assertions 全パス**（AmVoice 単体5 + Engine 統合2 追加、既存101は不変＝VoiceBase 化の回帰保証）

### Phase 2 Task C6b-1（SamplerVoice コア完了）
- `Source/dsp/SamplerVoice.h` 新規: `VoiceBase` 継承。borrowed `const float*` バッファ、スライステーブル（`setNumSlices`、`note%n` でスライス選択）、ピッチ（note+`kPitchShift` → 再生レート、root=60）、リバース（`kReverse`）、線形補間、one-shot 再生（スライス終端で停止）
- Engine: `VoiceType::Sampler`、`setSamplerBuffer`/`setSamplerNumSlices`（`dynamic_cast<SamplerVoice*>`、non-RT）。3つ目の音源
- **C6b-2（後続）**: WAV 読み込み（PluginProcessor で JUCE `AudioFormatManager`）、アプリでサンプル鳴らす。ジャグル（スライス内反復）は C7（mod）
- 設計 doc: `docs/plans/2026-07-19-guraph-phase2-task-c6b-sampler.md`
- テスト: **115 ケース / 182688 assertions 全パス**（SamplerVoice 単体6 + Engine 統合1 追加、既存108は不変）

### Phase 2 Task C6b-2（WAV 読み込み + 音源切替キー完了）
- PluginProcessor: `loadSampleFile(File)`（JUCE `AudioFormatManager`、モノラル mixdown、`sampleBuffer_` 保持）。`voiceTypeValue` atomic、processBlock で `setVoiceType` + `setSamplerBuffer` ブリッジ（standalone 簡易策、C3b で queue 化）
- CanvasView: `keyPressed` で `f`=Fm / `a`=Am / `o`=FileChooser→Sampler。FileChooser は JUCE 8 の `launchAsync`（非同期、`JUCE_MODAL_LOOPS_PERMITTED` 不要）。`shared_ptr<juce::FileChooser>` でコールバック中保持
- **3音源をアプリから切替可能**: FM（デフォルト）/ AM / Sampler（任意 WAV 読み込み）
- **throwaway-grade UI**: キー入力は Phase 3 彫刻 UI のつなぎ。音源切替/サンプル選択は彫刻 UI で再実装

### Phase 2 Task C7-1（mod マトリクス コア完了）
- `Source/dsp/Modulator.h` 新規: LFO（sine/tri/saw/square）+ S&H。Free=hz / TempoSync=BPM の整数分倍。S&H の乱数は Dejavu channel で再現性付き。出力 [0,1]（0.5 中心、depth で振幅）
- Engine: `ModRoute` 構造体（source→target param + amount）、`std::array<Modulator, 4>`、`std::vector<ModRoute>`、process で毎サンプル Modulator を進め ~1ms 毎（`kModUpdateSamples=48`、dirty tracking）に `applyModMatrix`
- **bipolar 変調**: `delta = amount * (modOut - 0.5) * 2`、`effective = clamp(base + delta, 0, 1)`
- SamplerVoice に `kSliceSelect`（0..1→スライスインデックス、S&H で駆動、デフォルト -1 で note%n 互換）追加
- **ユーザー洞察の実現**: S&H でスライス選択（各ステップで異なるスライス）、LFO 同期ディレイで「ドン→ブー」（C7-2 で）
- 設計 doc: `docs/plans/2026-07-19-guraph-phase2-task-c7-mod-matrix.md`
- テスト: **122 ケース / 183282 assertions 全パス**（Modulator 単体5 + Engine 統合2 追加、既存115は不変）
- **次に C8（エンベロープ見直し）が最優先**: 現状 AD でブツブツ、mod は ADSR 後に本領発揮

### Phase 2 Task C8（ADSR + noteOff 基盤完了）
- AdEnvelope を ADSR に拡張: Stage に Sustain/Release 追加。`setAdsrTimes(attack, decay, release)`、`setSustainLevel`、`release()`。**sustainLevel=0（デフォルト）で AD 互換**（既存テスト維持）
- NoteEvent に `duration`、VoiceBase に `noteOff`、各音源（FmVoice/AmVoice/SamplerVoice）で `noteOff()` → `ampEnv_.release()`
- Engine の Slot で noteOff をスケジュール: `noteOffSamplesLeft_` カウンタ（applyEvent で duration 設定、renderSample で減算、0 で noteOff）。block 境界を跨いで継続
- 各音源に `kAmpSustain`/`kAmpRelease` param 追加（C8-3）
- **ユーザー指摘「エンベロープがないからブツブツ」への第一歩**: 持続音（sustain>0 + duration>0）が可能に。ただし**音源内蔵で柔軟でない** → C9 で独立 Envelope modulator へ
- 設計 doc: `docs/plans/2026-07-20-guraph-phase2-task-c8-adsr.md`
- テスト: **122 ケース / 183282 assertions 全パス**（sustainLevel=0 で AD 互換、既存テスト維持）

### Phase 2 Task C9（独立 Envelope modulator 完了）
- Modulator に `Type::Envelope`（ADSR）追加。`trigger()`/`release()` で noteOn/noteOff 駆動。内部 `AdEnvelope`、`setEnvAdsr(attack, decay, sustain, release)`
- Engine: Slot の noteOn/noteOff エッジ（`noteOnFired_`/`noteOffFired_`、`consumeNoteOn/Off`）で全 Envelope modulator を trigger/release
- `isUnipolar()`（Envelope/S&H = unipolar、LFO = bipolar）。`applyModMatrix` で unipolar（`amount*out`）と bipolar（`amount*(out-0.5)*2`）を使い分け
- **音源に縛られない**変調: Envelope → FM index / pitch / cutoff 等の任意 param。Max/MSP 的
- **ユーザー指摘「エンベロープは独立モジュールで」を実現**: LFO/S&H/Envelope が並列の mod ソース
- テスト: **122 ケース / 183282 assertions 全パス**（既存維持）
- **次は視覚化が急務**: モジュールが裏設定で UI に現れない（ユーザー指摘）→ モジュールノード + パッチ線を CanvasView に

### Phase 3-1（3D 彫刻 UI 開始 — SculptView + FM 塊完了）
- `Source/ui/SculptView.{h,cpp}` 新規: `juce::Component` + `juce::OpenGLRenderer`。GLSL `#version 150` シェーダー + VBO/IBO で ICO 球ワイヤーフレーム描画。`Matrix3D::fromFrustum`（perspective）+ 手作り translation/scale + `rotation`
- **ドラッグでカメラ orbit**（yaw/pitch）。**RMS で塊が脈動**（拡大縮小）
- CanvasView（2D ノード）を置き換え。PluginEditor は SculptView を持つ
- `CMakeLists.txt`: `juce_opengl` リンク、`SculptView.cpp` 追加
- JUCE 8 API の落とし穴: `getUniformIDFromName`（getUniformID でない）、`glGetAttribLocation`（getAttributeID でない）、GLuint/GLint は生（`juce::gl::` でなく）、`fromFrustum`（`fromPerspective` なし）、translation/scaling コンストラクタなし（手作り）
- 設計 doc: `docs/plans/2026-07-20-guraph-phase3-sculpt-ui.md`
- **ユーザー確認: 3D 空間で塊が見える / ドラッグで視点回転 / 音で脈動、全 OK**
- テスト: **122 ケース**（guraph_tests 影響なし、SculptView は UI 層）

### Phase 3-2（軟体物理 — 塊をこねて param 操作完了）
- `SculptView` に質点-バネ軟体物理: ICO 球の頂点が `Mass`（pos/vel）、エッジがバネ。`physicsStep`（Hooke 復元力 + ダンピング + ドラッグ力）。VBO を毎フレーム動的更新（`GL_DYNAMIC_DRAW` + `glBufferSubData`）
- **左ドラッグ = こねる**: ドラッグ力（bipolar factor `pos.x` で剛体移動を相殺、純粋なせん断変形）+ **FM index マッピング**（ドラッグ位置 → 音色）。**右ドラッグ = orbit**。離すと バネで戻る
- **dragFx_/dragFy_ atomic**: message thread（mouseDrag）/ render thread（physicsStep）の data race 解消
- カメラ: view z -6、scale 1.0（塊が画面内に収まる）
- **バグ修正履歴**: 全質点同じ力 → 剛体移動で変形しない → 位置スケール（せん断）。0.5+0.5*pos.x → 全体移動残る → bipolar（pos.x）で相殺
- **ユーザー確認: 変形する、戻る、画面外に出ない、良さそう**
- **TODO**: カメラ操作（ズーム/パン）追加
- テスト: **122 ケース**（guraph_tests 影響なし）

### Phase 3-3a（Engine 動的モジュール管理完了）
- `slots_`/`modulators_`/`fxChain_` を `std::array` → `std::vector` に。動的 add/remove
- `addSlot(VoiceType)`/`removeSlot(int)`、`addModulator()`/`removeModulator(int)`、`addFx(FxType)`/`removeFx(int)` API
- `numSlots()`/`numModulators()`/`numFx()` を `vector.size()`
- `kNumSlots`/`kNumMods`/`kNumFxSlots` 廃止 → `kInitialSlots=8`/`kInitialMods=4`（ctor で初期 push、既存テスト互換）
- `setFx(slot, type)` は `slot >= size` なら `resize` で拡張
- **既存テスト 122 全パス**（vector 化の回帰なし）、PluginProcessor も動作
- **削除でインデックスずれ**（簡易許容）: 3-3c で id ベースに
- 設計 doc: `docs/plans/2026-07-20-guraph-phase3-3-palette-dnd.md`
- 次は **Phase 3-3b パレット UI + DnD + 削除（引き剥がす）**

### Phase 3-3b-1（SculptView 複数塊対応完了）
- SculptView を単一 FM 塊 → `std::vector<Lump>` に。各 Lump が独立の質点-バネ + 3D `offset` + Engine モジュール参照（`moduleKind`/`moduleIndex`）
- `physicsStep(Lump&, dt, lumpIndex)`: draggedLump_ のみドラッグ力（bipolar せん断）。他は settle
- 初期 1 塊（Slot 0, FM）で **Phase 3-2 と同じ動作**（複数塊の基盤、見た目不变）
- mouseDown で `draggedLump_ = 0`（簡易、単一塊）。複数塊のレイキャスト拾いは 3-3b-2
- renderOpenGL で各 Lump を `offset` translation で配置、独立描画
- テスト: **122 ケース**（guraph_tests 影響なし）

### Phase 3-3b-2（パレット UI + クリックで追加完了）
- `PaletteView`（画面左、モジュール種ボタン: FM/AM/Sampler/LFO/S&H/Env/Bitcrush/Delay/Comb/RingMod/Stutter）。クリック → `onAddModule(kind, sub)` コールバック
- `PluginProcessor`: `addSlotModule`/`addModulatorModule`/`addFxModule`（public、Engine の addSlot/addModulator/addFx へ）
- `SculptView`: `addLump(kind, index, offset)`、`numLumps()`。新塊は x 方向にずらして配置
- `PluginEditor`: PaletteView + SculptView を配置（左 120px + 残り）、`onAddModule` で Engine 追加 + SculptView::addLump
- **ユーザー確認: 塊が増える、OK**

### Phase 3-3b-2b（DnD 追加 + ヒットテスト + 削除 + 音的接続 完了）
- **DnD 追加**: `PaletteView::mouseDrag` → `findParentDragContainerFor` → `startDragging`（description "kind:sub" を pack、クリック追加廃止）。`PluginEditor` を `DragAndDropContainer` 化、`SculptView` を `DragAndDropTarget` 化（`itemDropped` で `SculptGeometry::screenToWorld` によりドロップ位置→3D offset → `onDropAddModule`）
- **複数塊ヒットテスト**: `SculptGeometry::pickNearestLump`（各 lump の offset をスクリーン投影、最近傍を閾値 120px で選択）。`mouseDown` が常に index 0 だったのを切替
- **削除（画面外ドラッグ）**: lump を SculptView bounds 外に左ドラッグ → `removeOnRelease_`（赤 tint でフィードバック）→ `mouseUp` で `removeLump` + `onRemoveLump` → `removeSlot/Modulator/FxModule`
- **音的接続（TEMPORARY）**: `addSlotModule` = Slot 0 の rhythm コピー（`RhythmSeq::copyPatternFrom` 新設）+ `setActive` + `setGain(0.5)`。`addModulatorModule` = FM index へ mod route（amount 0.5）。`addFxModule` = fixed params + representative param(0.5)。本来モジュラーでは「SEQ をパッチで繋いではじめて発音」であり Phase 3-4 までの暫定ハック（[[guraph-modular-philosophy]] 参照）
- `Source/ui/SculptGeometry.h` 新設（JUCE 非依存 pure: screenToWorld/worldToScreen/pickNearestLump）。`RhythmSeq::copyPatternFrom` 追加（non-copyable 維持で pattern のみ複製）
- **JUCE 8 落とし穴**: `findParentDragContainerFor`（`findDragContainerFor` でない）、`isAlreadyDragging` は private（`pressedItem_` クリアでリエントラ防止）
- テスト: **128 ケース / 183295 assertions 全パス**（SculptGeometry 単体 6 追加、既存 122 は不変）
- **手動テスト**: DnD 追加/ヒットテスト/削除の実機操作はユーザー確認待ち
- **申し送り**: ~~削除後インデックスずれ~~（→ Phase 3-3c で解消）。FM index ジェスチャは Slot 0 固定（per-module param マッピングは Phase 3-4+）。**塊のドラッグ移動**（現状は左ドラッグ=変形のみ、位置移動は別ジェスチャーが必要 — 画面外ドラッグ削除も、本来は「掴んで放り出す」形へ）。SEQ/Voice 分離 + 本格パッチは Phase 3-4

### Phase 3-3c（id ベース参照 完了）
- **安定 id**: Slot/Modulator/Fx に id（0 から採番、削除で変わらない）。`addSlot/addModulator/addFx` が id を返す（従来 index）。`removeSlot/removeModulator/removeFx(id)`。id→index lookup（`slotIndexForId/modIndexForId/fxIndexForId`）
- **ModRoute**: `targetSlot` → `targetSlotId`（id 参照）。`sourceId` も modulator id。`applyModMatrix` は id lookup → 削除で壊れない
- **lumps_**: `Lump.moduleIndex` → `moduleId`。`onRemoveLump(kind, moduleId)`。UI は id で安定参照
- **setFx は id 管理外**: index ベース（Phase 3-3a）を維持、`fxIds_[slot] = -1`。UI は `addFx` で追加した FX のみ id 削除
- **index API 維持**: `seq(i)/voice(i)/setActive(i)` 等は index のまま（既存テスト互換、id == index は削除前）
- **id 採番 0 開始**: 削除を呼ばない既存テスト（`ModRoute{0,0,...}` 等）は id == index で維持
- テスト: **133 ケース / 183320 assertions 全パス**（id 安定性 5 追加、既存 128 は不変）
- **解消**: Phase 3-3b-2b の「削除後インデックスずれ」申し送り

### Phase 3-4a（粘土癒着パッチ — Mod→Slot 接着 完了）
- **lump ドラッグ移動**: 左ドラッグで lump の **core（中心 40%）= 移動**、**ring = 変形**（FM index）。`lumpCentreWorld/OnScreen`（カメラ rot+scale 畳み込み）で core/ring 判定
- **粘土癒着**: Mod lump を Slot lump に近接（距離 < 1.2）→ **接着**（緑の線 + Engine ModRoute Mod→FM index）。引き離し（> 2.0）→ **解除**。ヒステリシス（kWeld < kUnweld）でチャタリング防止
- **onWeld/onUnweld**: `MessageManager::callAsync` で message thread に deferred（Engine の ModRoute 追加/削除は message thread、GL thread で直接触らない）
- **addModulatorModule 仮接続廃止**: Modulator 単体は無効、接着で初めて変調（**モジュラー原則**: パッチされて初めて効く、[[guraph-modular-philosophy]]）
- **Engine**: `removeModRoute(sourceId, targetSlotId, paramId)` 追加（unweld 用、id ベース）
- **PluginProcessor**: `addModRouteForModule/removeModRouteForModule`（target=FM index 固定、amount 0.5）
- **削除時の weld 解除**: `severWeldsForModule` が lump 削除前にその lump の weld を解除（onUnweld で ModRoute 削除、dangle 防止）
- テスト: **133 ケース / 183320 assertions 全パス**（Phase 3-4a は UI 層、既存維持）
- **手動テスト**: lump 移動/接着/解除の実機操作はユーザー確認待ち
- **申し送り**: ~~target param が FM index 固定~~（→ Phase 3-4b で VoiceType 別に解消）。Slot/Slot、FX 系の接着は未対応（現状 Mod→Slot のみ）。SEQ/Voice 分離は別 Phase（3-4c or 3-6）

### Phase 3-4b（接着 target を VoiceType 別代表 param へ 完了）
- **自動 param マッピング**: 接着 target を FM index 固定から、Slot の VoiceType に応じた代表 param へ（FM→kFmIndex、AM→kDepth、Sampler→kSliceSelect）。完全な param 選択 UI（ポップアップ等）は3D空間で不自然なので、まず自動マッピングで「FM 以外の param にも繋がる」を実感
- **Engine**: Slot に `voiceType` 記録、`slotVoiceType(idx)` / `removeModRouteByPair(modId, slotId)`（param 問わず pair で削除、unweld 用）追加
- **PluginProcessor**: `representativeModParam(VoiceType)`、`addModRouteForModule` で slotId → VoiceType → param
- テスト: **133 ケース / 183320 assertions 全パス**（既存維持）
- **手動テスト**: AM/Sampler Slot への接着で param が変わるかユーザー確認待ち
- **申し送り**: ユーザーが明示的に param を選ぶ UI は将来（3D 空間で自然な操作を要検討）

## 次にやること（優先度順）

1. **Phase 3-5: マルチタッチ、音声リアクティブ変形、グリッチアーティファクト**
2. **SEQ/Voice 分離**（本来モジュラー、Engine 構造の破壊的変更）
3. 音の中身（C8b グラニュラー / C10 フィルター / 動的パッチング）: Phase 3 UI が進んだら並行で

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
- Phase 2 Task C3a 設計: `docs/plans/2026-07-19-guraph-phase2-task-c3a-fx-ui.md`
- ビジョン改訂 v2: `docs/plans/2026-07-19-guraph-vision-revision.md`
- Phase 2 Task C6a 設計: `docs/plans/2026-07-19-guraph-phase2-task-c6a-am-voice.md`
- Phase 2 Task C6b 設計: `docs/plans/2026-07-19-guraph-phase2-task-c6b-sampler.md`
- Phase 2 Task C7 設計: `docs/plans/2026-07-19-guraph-phase2-task-c7-mod-matrix.md`
- Phase 2 Task C8 設計: `docs/plans/2026-07-20-guraph-phase2-task-c8-adsr.md`
- Phase 3 設計: `docs/plans/2026-07-20-guraph-phase3-sculpt-ui.md`
- Phase 3-3 設計: `docs/plans/2026-07-20-guraph-phase3-3-palette-dnd.md`
- Phase 1 実装計画: `docs/plans/2026-07-18-guraph-phase1-implementation.md`
- 実装済み（Phase 1 + Phase 2-A/B/A6/C1/C2）: `Source/core/{Rng,Dejavu,Event,Transport}.h`, `Source/seq/RhythmSeq.h`, `Source/dsp/{AdEnvelope,FmVoice,Fx}.h`, `Source/engine/Engine.h`, `Source/ui/{CanvasGeometry.h,CanvasView.{h,cpp}}`, `Source/Plugin{Processor,Editor}.{h,cpp}`
- テスト: `Source/core/tests/`(CMakeLists 集約), `Source/seq/tests/`, `Source/dsp/tests/`, `Source/engine/tests/`
- README: `README.md`
- 参照リポジトリ: `../drum-synth`(GuRove)
