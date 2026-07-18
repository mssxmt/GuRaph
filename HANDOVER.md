# HANDOVER — GuRaph Phase 1 完了 (2026-07-18)

Phase 1 全 10 タスク完了。作業ブランチ: `feat/phase-1`(repo: `/Users/***/Documents/SoftwareProject/GuRaph`)

## やったこと（Phase 1 全体）

- 設計承認 → `docs/plans/2026-07-18-guraph-design.md`
- 実装計画 → `docs/plans/2026-07-18-guraph-phase1-implementation.md`(全10タスク・TDD)
- **Task 1-10 完了**(各タスク: 実装 → スペックレビュー → 品質レビュー → 承認):
  - Task 1: CMake 骨格(JUCE 8.0.13 / Standalone+VST3 / Catch2 v3.7.1)— `444d8eb`
  - Task 2: `core/Rng.h` xorshift32 決定性乱数 — `ef80a23`
  - Task 3: `core/Event.h` + `core/Transport.h` — `bd9c7e9`
  - Task 4: `seq/RhythmSeq.h` 確率+Pロック+ポリメーター — `6982d8e` + レビュー修正 `d804342`
  - Task 5: `dsp/AdEnvelope.h` — `60b8759`
  - Task 6: `dsp/FmVoice.h` 4op FM+tanh — `b06b056`
  - Task 7: `engine/Engine.h` seq→FmVoice→master 0.8f 結線、sampleOffset `[0,n-1]` クランプ — `e60cf1a`
  - Task 8: PluginProcessor 統合(atomic 通信路、デフォルトパターン、RT セッター方式で M1 回避)— `2b411a2`
  - Task 9: CanvasView ノードキャンバス UI(3 ワイヤーフレーム、RMS 脈動、drive 相対角ドラッグ)— `aeec7fc`
  - Task 10: README + VST3 ビルド検証 + 警告クリーンアップ — `4b59d0b`
- テスト: **39 ケース / 143155 assertions 全パス**
- Standalone / VST3 ビルド成功、Standalone は警告ゼロ

## Phase 1 完了チェックリスト

- [x] guraph_tests 全パス(Rng / Transport / RhythmSeq / AdEnvelope / FmVoice / Engine)
- [x] 同一シードで end-to-end のレンダーがバイト一致(決定性)
- [x] Standalone 起動 → 即グリッチパターンが鳴る → ノード操作で音が変わる（ビルド確認済み、聴覚/視覚はユーザー確認）
- [x] VST3 ターゲットがビルドできる(`build/GURAPH_artefacts/Debug/VST3/GuRaph.vst3`)
- [x] つまみ・スライダーが 1 つも存在しない(grep 0 件)

## 決定事項（Phase 1 全体）

- エンジンはセミモジュラー型(8音源スロット+4FXバス+マスター+modマトリクス)。完全動的グラフは却下。Phase 1 は単一スロット
- シーケンサーはタイプ選択制: Rhythm / Melody / Phrase / Pulse + 共通 Dejavu 基盤(ランダム値32世代保存)。Phase 1 は Rhythm のみ
- UI はノードグラフ+生成的オーガニズム(音反応で変形する多面体)。つまみ・スライダー禁止。Phase 1 は juce::Graphics 2D、OpenGL は Phase 3
- ユーザー指示: スタンドアロン優先。VST3 検証(pluginval 等)は Phase 4 に先送り。CMake の VST3 ターゲット定義は残す
- core/seq/dsp/engine はヘッダオンリー・JUCE 非依存・namespace `guraph`。全セッターは入力クランプ必須
- コミット: 日本語・conventional prefix・**Co-Authored-By 禁止**
- 実行方式: サブエージェント駆動(実装 → スペックレビュー → 品質レビュー)。Task 7-10 はメインスレッド実装 + レビュー2件を並行サブエージェント(Opus)
- **Engine API**: `prepare(sampleRate, blockSize)`(blockSize は `[[maybe_unused]]`)、`loadDefaultPattern()`、RT セッター(`requestPlay`/`setBpm`/`setVoiceParam`)。`seq`/`transport`/`voice` アクセサは setup/test 専用(コメント明記)
- **M1(data race)対応方式**: `engine_` を PluginProcessor で private に封じ、UI は atomic 経由のみ。Engine に RT セッターを追加し processBlock で atomic → RT セッターへ変換。const& 化 + param FIFO は Phase 2
- **CanvasView**: drive は相対角ドラッグ(atan2 境界の 0↔1 不連続を回避)。全パラメータ atomic 経由の直接マッピング。つまみ禁止(design §5)。接続線・FM スケールが outputRms で脈動

## 捨てた選択肢と理由

- **完全動的オーディオグラフ**: トポロジ変更の RT 安全性・CPU 管理が重すぎ v1 を殺すため
- **グローバル作曲エンジン単独**: ブラックボックス化。分散シーケンサー先行、メタシーケンサーは Phase 4
- **GuRove 型の純アルゴリズム生成シーケンサー**: 「音楽的でない」とユーザー明言。Tactic 2 型 + Dejavu 採用
- **RhythmSeq のグリッド走査を floor ベースへ変更**: 境界二重発火を再導入。`ceil`+`kEps=1e-9` 半開区間 `[start,end)` 維持
- **FmVoice に kRatio1 追加**: パラメータ予算 7個のため op1 は unison 固定
- **AdEnvelope のレガートリトリガ**: パーカッシブ用途。ハードゼロリスタート(0.5ms 固定アタックがクリック緩衝)
- **Engine の cross-block event carry-over**: sampleOffset が n に丸まりうる問題を `[0,n-1]` クランプで吸収。carry-over は cross-block 状態が必要で Task 7 single-file scope を超えるため Phase 2 へ。1 サンプル早い発火は不聴、ヒットのドロップは致命的所以クランプ優先
- **Engine アクセサの文字通りの const& 化(M1)**: private カプセル化 + RT セッターで等価安全性。テストが非constアクセサを必要とするため Phase 2 据え置き
- **CanvasView のドラッグ絶対マッピング**: drive のみ相対角に変更(不連続回避)。fmIndex/bpm は絶対位置で design 準拠

## ハマりどころ

- **計画書のテスト境界値バグ(再発 Task 7)**: `for (... i += 512) process(out+i, 512)` が 48000 非倍数で配列外書き込み。`std::min(512, total-i)` で修正(Task 4 と同系統)
- **Transport::beatToSampleOffset の +0.5 丸めが RhythmSeq 半開区間 epsilon を打ち消す**: `[startBeat, endBeat-kEps)` で発火しても beat が endBeat に極めて近いと sampleOffset==n になる(BPM140/SR48k/block512 で数値検証)。Engine で `[0,n-1]` クランプ必須。根本修正と blockSize 非依存決定性の完全保証は Phase 2 の carry-over で
- **ARM64 では整数ゼロ除算が trap しない**: setLength(0) の RED は「結果が壊れる」で検証
- **JUCE ビルドの -Wsign-conversion** が RhythmSeq.h:58 の `steps_[k % length_]` で発火(int64→size_type)。`static_cast<std::size_t>` で解消(Task 10)。テストビルド(Catch2 フラグ)では出ないため Task 4 で見逃れた

## 学び

- レビューを2段階(スペック準拠→品質)に分けると、実装者の「仕様からの逸脱の言い訳」と「本物の仕様バグ発見」を区別できる(Task 4/7 で機能)
- セッター入力検証は最初のレビューで指摘される前に入れる規律(Task 5-10 は最初からクランプ済みで指摘ゼロ)
- **レビュー指摘のトリアージ: 「指摘の前提を検証」が重要**。Task 7 スペックレビュー LOW1(plock 順序の直接検証)は「noteOn は phase リセット・setParam は phase 非依存で順序は結果に影響しない」ため検証不可能と判断し対応せず — 鵜呑みにしない
- **clangd の diagnostics は JUCE/Catch2 include path 未解決で false positive**。`std::clamp` 等で「no member」が出る。ビルドで判定
- **絶対マッピングの atan2 は境界不連続を生む**。相対ドラッグ(初期値捕捉 + 差分)で回避(Task 9 M1)

## 次にやること

1. **main マージ判断** — finishing-a-development-branch スキルで選択肢提示。ブランチ全体の最終レビュー後
2. **Standalone の聴覚・視覚確認（ユーザー）**: `open build/GURAPH_artefacts/Debug/Standalone/GuRaph.app` → 140BPM パターン自動再生、ノード操作で音色/BPM 変化、SEQ クリックで停止/再生
3. **Phase 2 以降（累積申し送り）**:
   - Engine アクセサ const& 化 + param FIFO(型レベル data race 防御)
   - Engine cross-block event carry-over(sampleOffset クランプ廃止、blockSize 非依存決定性の完全保証)
   - Engine: 毎ブロック 256 スロット零初期化削減、Idle 時 `voice_.process()` ショートサーキット(envelope は継続で決定性維持)、`prepare()` 再呼び出しの state リセット、256 イベント飽和テスト
   - FmVoice: 毎サンプル `std::pow` 除去、`phase1_` 冗長アキュムレータ削除(8 voice 化前提)
   - plock revert(1 ブロック以内の次ヒットへの値漏れ防止)
   - CanvasView: 計算ロジックの純粋関数化 + テスト、リサイズ対応、ドラッグ中パラメータフィードバック、アイドル時 repaint 最適化
   - mono layout 対応(VST3 で一部ホスト影響)、`acceptsMidi` 整理
   - 8 音源スロット + 4FX バス + mod マトリクス、Dejavu 基盤、他シーケンサー型(Melody/Phrase/Pulse)、APVTS 状態保存

## 関連ファイル

- 設計: `docs/plans/2026-07-18-guraph-design.md`
- 実装計画: `docs/plans/2026-07-18-guraph-phase1-implementation.md`
- 実装済み: `Source/core/{Rng,Event,Transport}.h`, `Source/seq/RhythmSeq.h`, `Source/dsp/{AdEnvelope,FmVoice}.h`, `Source/engine/Engine.h`, `Source/Plugin{Processor,Editor}.{h,cpp}`, `Source/ui/CanvasView.{h,cpp}`
- テスト: `Source/core/tests/`(CMakeLists 集約), `Source/seq/tests/`, `Source/dsp/tests/`, `Source/engine/tests/`
- README: `README.md`
- 参照リポジトリ: `../drum-synth`(GuRove — CMake/テスト/UI 構成の手本)
