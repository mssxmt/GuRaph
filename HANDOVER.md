# HANDOVER — GuRaph Phase 3-4b 完了 (2026-07-23)

ブランチ: `feat/phase-2`（直近4 commit 未 push）。repo: `/Users/***/Documents/SoftwareProject/GuRaph`

## 現状
彫刻 UI（Phase 3）が「**触れる → 増える → こねる → 消せる → 接着する**」まで完成。前回セッションで Phase 3-3b-2b / 3-3c / 3-4a / 3-4b を完了。

## 今回やったこと
- **Phase 3-3b-2b** `3819937`: パレット DnD + 複数塊ヒットテスト + 画面外ドラッグ削除 + 音的接続（暫定）
- **Phase 3-3c** `9f12e11`: id ベース参照（削除でインデックスずれ解消）
- **Phase 3-4a** `429fb45`: 粘土癒着パッチ（Mod lump を Slot lump に接着 → ModRoute）
- **Phase 3-4b** `137384c`: 接着 target を VoiceType 別代表 param へ（FM→kFmIndex, AM→kDepth, Sampler→kSliceSelect）
- テスト: **133 ケース / 183320 assertions 全パス**
- メモリ: `[[guraph-modular-philosophy]]` 保存（SEQ/Voice は独立モジュール+パッチ接続が本来）

## 決定事項
- **モジュラー原則**: SEQ/Voice は本来独立モジュール+パッチ接続。現状 Slot（SEQ+Voice 一体型）は暫定。モジュールは**パッチされて初めて効く**（addModulatorModule の仮接続は廃止済み）
- **id ベース参照**: `add*` が id 返す、`remove*` は id、`ModRoute`/`lumps_` は id 参照。index API（`seq(i)`/`setActive(i)` 等）は維持（既存テスト互換、id == index は削除前）
- **core/ring 分離**: lump の中心（投影半径 60%）= 移動、外周 = 変形。core マーカー（黄色の点）で視覚化
- **接着 target**: VoiceType 自動マッピング（ユーザー明示選択 UI は将来）。ヒステリシス（kWeld=1.2 < kUnweld=2.0）でチャタリング防止
- **GL→message スレッド**: `MessageManager::callAsync` で Engine 操作を deferred

## 捨てた選択肢と理由
- **param 選択 UI（ポップアップ等）**: 3D 空間で不自然。まず VoiceType 自動マッピングで様子見
- **SEQ/Voice 分離を Phase 3-4 で一気に**: Engine 構造の破壊的変更、リスク大。別 Phase（3-4c/3-6）に切り出し
- **lump 移動を修飾キー（Shift+ドラッグ）**: core/ring 分離の方が粘土メタファーに合う
- **物理的接着（バネ融合）**: 複雑。まず論理的接着（距離判定 + ModRoute）で
- **完全動的グラフ（Max/MSP 的）**: 設計 doc §2 で却下維持。セミモジュラー（固定スロット内）

## ハマりどころ
- **JUCE 8 API**: `findParentDragContainerFor`（`findDragContainerFor` でない）、`isAlreadyDragging` は private（`pressedItem_=-1` でリエントラ防止）
- **pickLump が orbit 後にずれる**: SculptGeometry は回転無視の簡易。pickLump 側で rot+scale を畳み込み（`lumpCentreWorld`）
- **ドラッグ画像が PaletteView 全体に**: `createComponentSnapshot` でボタン領域のみ
- **glPointSize**: シェーダー変更なしで動作（GL_POINTS 描画、core マーカー）
- **tail -40 でビルドエラーが見えない**: warnings に埋もれる。`grep -v warning:` で抽出

## 学び
- **破壊的変更の回帰テスト張り直しを設計で回避**: id 0 開始で削除なしテストは id == index を維持（ModRoute `{0,0,...}` 等）
- **モジュラー哲学の実践**: パッチで初めて効く。addModulatorModule 仮接続を廃止し、接着で ModRoute
- **GL thread と Engine の分離**: weld 検出は GL thread、ModRoute 操作は callAsync で message thread

## 次にやること（優先度順）
1. 🔴 **Sampler WAV 読み込み退行の修正（最優先バグ）**: Phase 3-1 で SculptView が CanvasView を置換した際、`o` キーの FileChooser が消滅。Phase 3-3b-2/2b で Sampler 追加を DnD 化したが WAV 読み込みを**再実装していない**。現在 Sampler lump を追加してもバッファ空で無音。→ Sampler lump 追加時に FileChooser 起動、または lump ダブルクリック等で
2. **Phase 3-5**: マルチタッチ / 音声リアクティブ変形（pulse_ 拡張）/ グリッチアーティファクト
3. **SEQ/Voice 分離**（本来モジュラー、Engine 構造の破壊的変更、大規模・要設計 doc）
4. **音の中身**: C8b グラニュラー / C10 フィルター / 動的パッチ（VoiceBase/FxBase 追加、独立）
5. **param 明示選択 UI**（3-4b 続き、3D 空間で自然な操作を要検討）
6. **push**（4 commit 積載、タイミングを見て）

## 関連ファイル
- 設計: `docs/plans/2026-07-20-guraph-phase3-3-palette-dnd.md`, `docs/plans/2026-07-20-guraph-phase3-sculpt-ui.md`, `docs/plans/2026-07-19-guraph-vision-revision.md`
- コア: `Source/engine/Engine.h`（id, `slotVoiceType`, `removeModRouteByPair`）, `Source/seq/RhythmSeq.h`（`copyPatternFrom`）
- UI: `Source/ui/SculptView.{h,cpp}`（DnD target, lump 移動, 接着判定, core マーカー, weld 線）, `Source/ui/SculptGeometry.h`（pure 3D 変換）, `Source/ui/PaletteView.{h,cpp}`（DnD ソース）
- ブリッジ: `Source/PluginProcessor.{h,cpp}`（add/remove + `addModRouteForModule`）, `Source/PluginEditor.{h,cpp}`（`DragAndDropContainer` + onWeld/onUnweld）
- テスト: `Source/ui/tests/SculptGeometryTests.cpp`, `Source/engine/tests/EngineTests.cpp`（id 安定性）
- README: `README.md`, 参照 repo: `../drum-synth`(GuRove)

## 過去 Phase（概要・詳細は git log と docs/plans/）
- **Phase 1**（main `ef16cfd`）: エンジン + 4op FM + Rhythm SEQ + ノードキャンバス UI
- **Phase 2-A/B/C**: リファクタ（sampleOffset carry-over, plock revert, phase1_ 削除, idle shortcut）/ Dejavu エンジン / 8 slot 化 / FX チェイン / AM/Sampler voice / mod matrix / ADSR / 独立 Envelope modulator
- **Phase 3-1/2/3a/3b-1/3b-2**: SculptView（3D OpenGL） / 軟体物理（質点-バネ） / 動的モジュール管理（vector 化） / 複数塊 / パレット クリック追加
