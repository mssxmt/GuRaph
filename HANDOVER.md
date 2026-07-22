# HANDOVER — GuRaph Phase 3-fix 完了 (2026-07-23)

ブランチ: `feat/phase-2`（直近5 commit 未 push）。repo: `/Users/***/Documents/SoftwareProject/GuRaph`

## 現状
彫刻 UI（Phase 3）が「**触れる → 増える → こねる → 消せる → 接着する**」まで完成し、Sampler WAV 読み込み退行（Phase 3-3 で発生）を修正。Sampler lump を追加 → WAV 選択 → 発音、まで復旧。

## 今回やったこと
- **Phase 3-fix** `afdcf11`: Sampler WAV 読み込み退行の修正
  - 退行①（起動経路消滅）: Phase 3-1 の CanvasView→SculptView 置換で `o` キー FileChooser が Editor から外れデッドコード化。SculptView 側に WAV 読込 UI がなかった
  - 退行②（Slot 0 固定）: `loadSampleFile`/`setSamplerBuffer(0,...)` が旧 1-slot 設計。Palette DnD の Sampler lump（id>=1）にバッファ届かず無音
  - 修正: `PluginEditor::requestSampleFile()` に FileChooser 移植（Sampler 追加時 + lump ダブルクリック）、`Engine::setSamplerBufferAll` で全 Sampler slot へ broadcast
  - テスト: **134 ケース / 183321 assertions 全パス**

## 直近の Phase 3 作業（参考）
- **Phase 3-3b-2b** `3819937`: パレット DnD + 複数塊ヒットテスト + 画面外ドラッグ削除 + 音的接続（暫定）
- **Phase 3-3c** `9f12e11`: id ベース参照（削除でインデックスずれ解消）
- **Phase 3-4a** `429fb45`: 粘土癒着パッチ（Mod lump を Slot lump に接着 → ModRoute）
- **Phase 3-4b** `137384c`: 接着 target を VoiceType 別代表 param へ（FM→kFmIndex, AM→kDepth, Sampler→kSliceSelect）

## 決定事項
- **モジュラー原則**: SEQ/Voice は本来独立モジュール+パッチ接続。現状 Slot（SEQ+Voice 一体型）は暫定。モジュールは**パッチされて初めて効く**（addModulatorModule の仮接続は廃止済み）
- **id ベース参照**: `add*` が id 返す、`remove*` は id、`ModRoute`/`lumps_` は id 参照。index API（`seq(i)`/`setActive(i)` 等）は維持（既存テスト互換、id == index は削除前）
- **core/ring 分離**: lump の中心（投影半径 60%）= 移動、外周 = 変形。core マーカー（黄色の点）で視覚化
- **接着 target**: VoiceType 自動マッピング（ユーザー明示選択 UI は将来）。ヒステリシス（kWeld=1.2 < kUnweld=2.0）でチャタリング防止
- **GL→message スレッド**: `MessageManager::callAsync` で Engine 操作を deferred
- **Sampler サンプルは全 slot broadcast**: 1ファイル = 全 Sampler slot 共有。lump 毎の個別サンプルは将来 Phase

## 捨てた選択肢と理由
- **param 選択 UI（ポップアップ等）**: 3D 空間で不自然。まず VoiceType 自動マッピングで様子見
- **SEQ/Voice 分離を Phase 3-4 で一気に**: Engine 構造の破壊的変更、リスク大。別 Phase（3-4c/3-6）に切り出し
- **lump 移動を修飾キー（Shift+ドラッグ）**: core/ring 分離の方が粘土メタファーに合う
- **物理的接着（バネ融合）**: 複雑。まず論理的接着（距離判定 + ModRoute）で
- **完全動的グラフ（Max/MSP 的）**: 設計 doc §2 で却下維持。セミモジュラー（固定スロット内）
- **Sampler lump 毎の個別 sampleBuffer（map 化）**: 今回は broadcast で最小修正。個別保持は Phase 3-6 以降
- **CanvasView の o キー FileChooser 削除**: 参照実装として有用、削除リスク回避で残置（Editor からは外れているのでデッドコード）

## ハマりどころ
- **JUCE 8 API**: `findParentDragContainerFor`（`findDragContainerFor` でない）、`isAlreadyDragging` は private（`pressedItem_=-1` でリエントラ防止）
- **pickLump が orbit 後にずれる**: SculptGeometry は回転無視の簡易。pickLump 側で rot+scale を畳み込み（`lumpCentreWorld`）
- **ドラッグ画像が PaletteView 全体に**: `createComponentSnapshot` でボタン領域のみ
- **glPointSize**: シェーダー変更なしで動作（GL_POINTS 描画、core マーカー）
- **tail -40 でビルドエラーが見えない**: warnings に埋もれる。`grep -v warning:` で抽出
- **LSP が JUCE/Catch2 の include path を解決せず大量の誤エラー**: `file not found`/`undeclared identifier` が出ても実ビルド（`cmake --build`）で確認。LSP の診断は無視してよい

## 学び
- **破壊的変更の回帰テスト張り直しを設計で回避**: id 0 開始で削除なしテストは id == index を維持（ModRoute `{0,0,...}` 等）
- **モジュラー哲学の実践**: パッチで初めて効く。addModulatorModule 仮接続を廃止し、接着で ModRoute
- **GL thread と Engine の分離**: weld 検出は GL thread、ModRoute 操作は callAsync で message thread
- **UI 置換時の機能退行チェックリスト**: CanvasView→SculptView 置換で FileChooser を握りつぶした。ビュー置換時は旧ビューのユーザ操作（キー/クリック）を全て新ビューに再マップするか明示的に破棄判定すること

## 次にやること（優先度順）
1. 🔴 **Phase 3-5**: マルチタッチ / 音声リアクティブ変形（pulse_ 拡張）/ グリッチアーティファクト
2. **SEQ/Voice 分離**（本来モジュラー、Engine 構造の破壊的変更、大規模・要設計 doc）
3. **音の中身**: C8b グラニュラー / C10 フィルター / 動的パッチ（VoiceBase/FxBase 追加、独立）
4. **param 明示選択 UI**（3-4b 続き、3D 空間で自然な操作を要検討）
5. **Sampler lump 毎の個別サンプル**（3-6 以降、broadcast → map 化）
6. **push**（5 commit 積載、タイミングを見て）

## 関連ファイル
- 設計: `docs/plans/2026-07-20-guraph-phase3-3-palette-dnd.md`, `docs/plans/2026-07-20-guraph-phase3-sculpt-ui.md`, `docs/plans/2026-07-19-guraph-vision-revision.md`
- コア: `Source/engine/Engine.h`（id, `slotVoiceType`, `removeModRouteByPair`, **`setSamplerBufferAll`**）, `Source/seq/RhythmSeq.h`（`copyPatternFrom`）
- UI: `Source/ui/SculptView.{h,cpp}`（DnD target, lump 移動, 接着判定, core マーカー, weld 線, **`Lump.voiceSub`, `mouseDoubleClick`, `onRequestLoadSample`**）, `Source/ui/SculptGeometry.h`（pure 3D 変換）, `Source/ui/PaletteView.{h,cpp}`（DnD ソース）
- ブリッジ: `Source/PluginProcessor.{h,cpp}`（add/remove + `addModRouteForModule` + **`loadSampleFile` broadcast**, **`addSlotModule` 新 slot broadcast**）, `Source/PluginEditor.{h,cpp}`（`DragAndDropContainer` + onWeld/onUnweld + **`requestSampleFile`, `fileChooser_`, `onRequestLoadSample`**）
- テスト: `Source/ui/tests/SculptGeometryTests.cpp`, `Source/engine/tests/EngineTests.cpp`（id 安定性, **`setSamplerBufferAll` broadcast**）, `Source/dsp/tests/SamplerVoiceTests.cpp`
- README: `README.md`, 参照 repo: `../drum-synth`(GuRove)

## 過去 Phase（概要・詳細は git log と docs/plans/）
- **Phase 1**（main `ef16cfd`）: エンジン + 4op FM + Rhythm SEQ + ノードキャンバス UI
- **Phase 2-A/B/C**: リファクタ（sampleOffset carry-over, plock revert, phase1_ 削除, idle shortcut）/ Dejavu エンジン / 8 slot 化 / FX チェイン / AM/Sampler voice / mod matrix / ADSR / 独立 Envelope modulator
- **Phase 3-1/2/3a/3b-1/3b-2/3-3b-2b/3-3c/3-4a/3-4b/3-fix**: SculptView（3D OpenGL） / 軟体物理（質点-バネ） / 動的モジュール管理（vector 化） / 複数塊 / パレット DnD / id 参照 / 粘土癒着 / VoiceType 別 param / Sampler WAV 退行修正
