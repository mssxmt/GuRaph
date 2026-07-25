# HANDOVER — GuRaph Phase 3-5a 完了 (2026-07-26)

ブランチ: `feat/phase-2`（直近12 commit 未 push）。repo: `/Users/***/Documents/SoftwareProject/GuRaph`

## 現状
彫刻 UI（Phase 3）が「**触れる → 増える → こねる → 消せる → 接着する**」完成済み。Sampler WAV 読み込み退行（Phase 3-fix）修正済み。**Phase 3-5a「音声リアクティブ変形（per-module）」完了** — Slot lump が膨らむ、Modulator が回る+色振れ、FX が光る+種別色、が一目で区別できる。

## 今回やったこと（Phase 3-5a）
設計 spec: `docs/superpowers/specs/2026-07-25-phase3-5a-audio-reactive.md`、実装計画: `docs/superpowers/plans/2026-07-25-phase3-5a-audio-reactive.md`（6タスク・TDD・Subagent-Driven）

- **Task 1** `cf4f68f`→`8e173b5`: Engine に per-slot RMS 計測 + `slotLevel_`/`modLevel_`/`fxLevel_` atomic 配列（`kHardCap=512`）、public getter、`slotSqBuf_`（ctor + addSlot で parallel 维持、RT-safe）。reviewer Approved（独立テスト確認 135/135）。fix: RT-safe 化（assign→fill + lvl private）、ctor 初期 slot の slotSqBuf_ エントリ追加（SIGSEGV 修正）
- **Task 2** `2b090b7`: Engine に modulator/FX level 計測（`lastOutput()`、post-FX RMS）、silence-hold で Task 1 と一貫、setFx 由来（id=-1）は store skip で C2a determinism 保持
- **Task 3** `f8a025e`: `fxTypeForId` + `fxTypes_`（addFx/removeFx で fxChain_ と parallel）、PluginProcessor に `slotLevel/modLevel/fxLevel/fxType` getter 委譲
- **Task 4** `787c869`: SculptGeometry に純粋関数 `lumpScale`/`modTwist`/`hsvToRgb`/`fxBaseColor`（JUCE 非依存、Catch2 単体テスト）。fix: `using Catch::Approx` 追加
- **Task 5** `1093807`: SculptView を per-lump `pulse_`/`twist_` 化（全体 `pulse_` 廃止）、lumpCentreWorld と renderOpenGL を per-lump 化、weld 線 MVP は `camRot` のみ。fix: weld 線が旧 `rot`/`scale` 参照→`camRot` に
- **Task 6** `31a3e2d`: renderOpenGL で FX=種別色×明度パルス、Modulator=色相シフト、Slot=白

テスト: **142 ケース / 183338 assertions 全パス**、Standalone ビルド成功。

## 直近の Phase 3 作業（参考）
- **Phase 3-3b-2b** `3819937`: パレット DnD + 複数塊ヒットテスト + 画面外ドラッグ削除
- **Phase 3-3c** `9f12e11`: id ベース参照
- **Phase 3-4a** `429fb45`: 粘土癒着パッチ（ModRoute）
- **Phase 3-4b** `137384c`: 接着 target を VoiceType 別代表 param へ
- **Phase 3-fix** `afdcf11`: Sampler WAV 読み込み退行修正（broadcast）

## 決定事項
- **モジュラー原則**: SEQ/Voice は本来独立モジュール+パッチ接続。Slot 一体型は暫定。モジュールはパッチされて初めて効く
- **id ベース参照**: `add*` が id 返す、`remove*` は id、level 配列は id 直接インデックス
- **core/ring 分離**: lump 中心=移動、外周=変形
- **Sampler サンプルは全 slot broadcast**: 1ファイル = 全 Sampler 共有
- **リアクティブは per-module**: Slot=音量で膨張、Modulator=LFO値で捻り+色相、FX=音量で明度+種別色。固定 atomic 配列（kHardCap=512）で RT-safe、UI は読むだけ
- **形状は別フェーズ**: 3-5a は動き+色。形状のモジュール別差異は 3-5b（色 β の直後、識別完成）
- **silence-hold**: `sq > 0` guard で無音時に最後の RMS を保持（meter が zero 落ちしない）。視覚減衰は SculptView 側 smoothing で将来調整

## 捨てた選択肢と理由
- **動的 atomic 配列（shared_ptr 交換）**: RT-safe 実装が複雑、data race の温床。固定配列（kHardCap=512）で実質十分
- **FxBase に type() virtual**: FxType が Engine.h に在り、FxBase（dsp 層）に Engine 依存を作ると循環。Engine 側 `fxTypes_` vector で追跡する方が局所的
- **shape 分けの同時実装**: spec 膨張・焦点拡散。3-5a で動き+色を確立し、3-5b で形状
- **スペクトル解析（FFT）の同時実装**: 大規模化。per-module RMS でまず自律振る舞いを確立（3-5c で拡張）
- **outputRms 即廃止**: 互換性。当面残置（CanvasView デッドコードが読む）。クリーンアップは別 commit

## ハマりどころ
- **JUCE 8 API**: `findParentDragContainerFor`、`isAlreadyDragging` は private
- **pickLump が orbit 後にずれる**: lumpCentreWorld で rot+scale を畳み込み
- **LSP が JUCE/Catch2 include path 未解決で大量の誤エラー**: 実ビルド（cmake）で確認。診断は無視
- **`Approx` を非修飾で使うには `using Catch::Approx;` が必要**: `catch_test_macros.hpp` だけでは `Catch::Approx` にしか見えない
- **Engine の初期 slot は addSlot 経由でない**: ctor が直接 `slots_.push_back`。slotSqBuf_ 等の parallel 配列は ctor でも初期化が必要（SIGSEGV の原因になった）
- **renderOpenGL の全体 `rot`/`scale` 廃止時、weld 線描画が旧参照**: per-lump 化で全体変数を消す際、weld ループ等の全使用箇所の洗い出し必要
- **SDD の API usage limit**: sonnet agent が 5h window で limit。inline 実装に切替。Task 1 の reviewer は limit 前に走ったので検証済み、Task 2-6 は controller（私）が brief 対比で検証、formal reviewer は limit 回復後に deferred
- **agent が「baseline 同様」と誤報告**: SIGSEGV を pre-existing と誤認。controller が直接テスト実行で救出。implementer の報告は信用せず独立確認

## 学び
- **破壊的変更の回帰テスト**: id 0 開始で削除なしテストは id == index を維持
- **モジュラー哲学の実践**: パッチで初めて効く
- **GL thread と Engine の分離**: weld 検出は GL、ModRoute は callAsync
- **UI 置換時の機能退行チェックリスト**: ビュー置換時は旧ビューの操作を全て再マップか明示破棄
- **SDD で controller は実装者を信用しない**: reviewer template の「Do Not Trust the Report」は controller にも当てはまる。SIGSEGV の誤報告を独立テストで救った
- **parallel 配列の初期化は全生成経路で**: ctor/addSlot/removeSlot の全てで一貫して配列を維持。1経路でも漏れると SIGSEGV

## 次にやること（優先度順）
1. **Phase 3-5a の手動確認**（ユーザー環境）: アプリ起動 → Slot が膨らむ/Mod が回る+色振れ/FX が光る+種別色 を確認。`open build/Source/GURAPH_artefacts/Debug/Standalone/GuRaph.app`
2. **最終 whole-branch review**（API limit 回復後）: Task 2-6 の formal reviewer を sonnet agent で走らせる（Task 1 は済）。`scripts/review-package MERGE_BASE HEAD`
3. **Phase 3-5b: 形状分け**（次フェーズ）: モジュール種別メッシュ。色 β（3-5a）と識別完成
4. **Phase 3-5c: スペクトル帯域反応**（FFT）
5. **Phase 3-5d: 分裂・非対称変形**、**3-5e: 信号流の脈動**、**マルチタッチ**（別軸）
6. **SEQ/Voice 分離**（本来モジュラー、Engine 構造の破壊的変更、大規模・要設計 doc）
7. **outputRms クリーンアップ**（任意・別 commit）: processBlock の RMS 計算と atomic を削除。CanvasView デッドコードも
8. **push**（12 commit 積載、タイミングを見て）

## 関連ファイル
- 設計: `docs/superpowers/specs/2026-07-25-phase3-5a-audio-reactive.md`, `docs/superpowers/plans/2026-07-25-phase3-5a-audio-reactive.md`, `docs/plans/2026-07-20-guraph-phase3-sculpt-ui.md`, `docs/plans/2026-07-19-guraph-vision-revision.md`
- コア: `Source/engine/Engine.h`（`slotLevel_`/`modLevel_`/`fxLevel_` atomic 配列、`slotSqBuf_`、`fxTypes_`、`fxTypeForId`、`lvl` private、per-slot/mod/fx RMS 計測 in `process`）, `Source/seq/RhythmSeq.h`
- 計算: `Source/ui/SculptGeometry.h`（`lumpScale`, `modTwist`, `hsvToRgb`, `fxBaseColor` 純粋関数）
- UI: `Source/ui/SculptView.{h,cpp}`（Lump `pulse_`/`twist_`, per-lump `renderOpenGL`, `lumpCentreWorld`, FX 色/Mod 色相, weld 線 `camRot`）, `Source/ui/PaletteView.{h,cpp}`
- ブリッジ: `Source/PluginProcessor.{h,cpp}`（`slotLevel/modLevel/fxLevel/fxType` getter, `loadSampleFile` broadcast, `addSlotModule` 新 slot broadcast, `requestSampleFile`）, `Source/PluginEditor.{h,cpp}`
- テスト: `Source/engine/tests/EngineTests.cpp`（per-slot RMS, modulator level, fx RMS, fxTypeForId）, `Source/ui/tests/SculptGeometryTests.cpp`（lumpScale/modTwist/hsvToRgb/fxBaseColor）, `Source/dsp/tests/SamplerVoiceTests.cpp`
- 進行管理: `.superpowers/sdd/progress.md`（タスク別 commit + 備考）
- README: `README.md`, 参照 repo: `../drum-synth`(GuRove)

## 過去 Phase（概要・詳細は git log と docs/plans/）
- **Phase 1**（main `ef16cfd`）: エンジン + 4op FM + Rhythm SEQ + ノードキャンバス UI
- **Phase 2-A/B/C**: リファクタ / Dejavu エンジン / 8 slot 化 / FX チェイン / AM/Sampler voice / mod matrix / ADSR / 独立 Envelope modulator
- **Phase 3-1〜3-4b/3-fix/3-5a**: SculptView（3D OpenGL）/ 軟体物理 / 動的モジュール管理 / 複数塊 / パレット DnD / id 参照 / 粘土癒着 / VoiceType 別 param / Sampler WAV 退行修正 / per-module 音声リアクティブ
