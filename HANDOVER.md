# HANDOVER — GuRaph Phase 1 (2026-07-18)

次セッションへの引き継ぎ。作業ブランチ: `feat/phase-1`(repo: `/Users/***/Documents/SoftwareProject/GuRaph`)

## 今回やったこと

- 設計承認 → `docs/plans/2026-07-18-guraph-design.md`(全体設計・承認済み)
- 実装計画 → `docs/plans/2026-07-18-guraph-phase1-implementation.md`(全10タスク・TDD)
- **Task 1-6 完了**(各タスク: 実装 → スペックレビュー → 品質レビュー → 承認済み):
  - Task 1: CMake 骨格(JUCE 8.0.13 FetchContent / Standalone+VST3 / Catch2 v3.7.1)— `444d8eb`
  - Task 2: `core/Rng.h` xorshift32 決定性乱数 — `ef80a23`
  - Task 3: `core/Event.h` + `core/Transport.h` — `bd9c7e9`
  - Task 4: `seq/RhythmSeq.h` 確率+Pロック+ポリメーター — `6982d8e` + レビュー修正 `d804342`
  - Task 5: `dsp/AdEnvelope.h` — `60b8759`
  - Task 6: `dsp/FmVoice.h` 4op FM+tanh — `b06b056`
- テスト: **32 ケース / 136299 assertions 全パス**(`cmake --build build --target guraph_tests -j && ./build/Source/core/tests/guraph_tests`)

## 決定事項

- エンジンはセミモジュラー型(8音源スロット+4FXバス+マスター+modマトリクス)。完全動的グラフは却下
- シーケンサーはタイプ選択制: Rhythm / Melody / Phrase / Pulse + 共通 **Dejavu** 基盤(ランダム値32世代保存、新規⇄過去再呼出しを確率制御)。Phase 1 は Rhythm のみ
- UI はノードグラフ+生成的オーガニズム(音反応で変形する多面体)。つまみ・スライダー禁止。Phase 1 は juce::Graphics 2D、OpenGL は Phase 3
- **ユーザー指示: スタンドアロン優先。VST3 検証(Task 10 の pluginval 等)は Phase 4 に先送り**。CMake の VST3 ターゲット定義は残す
- core/seq/dsp/engine はヘッダオンリー・JUCE 非依存・namespace `guraph`。全セッターは入力クランプ必須
- コミット: 日本語・conventional prefix・**Co-Authored-By 禁止**
- 実行方式: サブエージェント駆動(実装 Sonnet → スペックレビュー → 品質レビュー)

## 捨てた選択肢と理由

- **完全動的オーディオグラフ**: トポロジ変更の RT 安全性・フィードバック処理・CPU 管理が重すぎ v1 を殺すため
- **グローバル作曲エンジン単独**: ブラックボックス化し制御感が下がる。分散シーケンサー先行、メタシーケンサーは Phase 4
- **GuRove 型の純アルゴリズム生成シーケンサー**: 「音楽的でない」とユーザー明言。Tactic 2 型(ステップ毎確率/Pロック)+ 2020 の Dejavu(制御された反復)を採用
- **RhythmSeq のグリッド走査を floor ベースへ変更**: 境界二重発火を再導入するため却下。`ceil`+`kEps=1e-9` 半開区間 `[start,end)` を維持(RhythmSeq.h にコメントあり)
- **FmVoice に kRatio1 追加**: パラメータ7個の予算に無いため op1 は unison 固定(FmVoice.h に why-not コメント)
- **AdEnvelope のレガートリトリガ**: パーカッシブ用途のためハードゼロリスタート採用(クリックは 0.5ms 固定アタックが緩衝)

## ハマりどころ

- **計画書のテスト境界値バグ**: 実装計画 Task 4 の「probability 0.5」テストの期待値(n<54, 平均~32)は誤り。length=1 パターンは 12000 サンプルブロックあたり 2 グリッドステップ踏む → 128 draw / 平均 64。実装者が発見しレビュアーが独立検証済み。テストは n>40 && n<90 に修正済み
- **`Transport::beatToSampleOffset` はブロック終端 beat に対し numSamples(範囲外)を返しうる**。RhythmSeq 側の半開区間で回避済みだが、**Task 7 で Engine が直接使う場合は同じ罠に注意**(クランプ or 半開区間の徹底)
- ARM64 では整数ゼロ除算が trap しない(x86 と違い SIGFPE にならない)→ setLength(0) の RED 確認は「範囲外で結果が壊れる」ことで検証した

## 学び

- レビューを2段階(スペック準拠→品質)に分けると、実装者の「仕様からの逸脱の言い訳」と「本物の仕様バグ発見」を区別できる(Task 4 で機能した)
- セッター入力検証は最初のレビューで指摘される前に入れる規律にした(Task 5-6 は最初からクランプ済みで指摘ゼロ)

## 次にやること(優先度順)

1. **Task 7: Engine**(`Source/engine/Engine.h` + tests)— seq→FmVoice→master 0.8f ゲインの結線。イベント収集は固定長 `std::array<NoteEvent,256>`、sampleOffset でブロック分割レンダー、plock は `voice.setParam()` 適用後に noteOn。end-to-end 決定性テスト(同一シードでバイト一致)必須。**beatToSampleOffset の範囲外罠に注意(上記)**
2. **Task 8: PluginProcessor 統合** — Engine ホスト、atomic 通信路(play/bpm/RMS)、デフォルトパターン組み込み、**Standalone 起動で即鳴る**ことを手動確認
3. **Task 9: CanvasView** — 黒背景 + 3 ワイヤーフレームノード(SEQ△/FM六角形/OUT同心円)、RMS 脈動、ドラッグ直接操作。つまみ禁止
4. **Task 10: README** — VST3 検証は Phase 4 送り(ユーザー指示)。README とテスト最終確認のみ
5. 全タスク後: ブランチ全体の最終コードレビュー → main へマージ判断
- 品質レビューからの Phase 2 申し送り: FmVoice の毎サンプル `std::pow` 除去、`phase1_` 冗長アキュムレータ削除(8 voice 化の前提)、Transport の bpm<=0 ガード(Task 8 で UI から bpm が来る前に)

## 関連ファイル

- 設計: `docs/plans/2026-07-18-guraph-design.md`
- 実装計画(Task 7-10 の詳細手順あり): `docs/plans/2026-07-18-guraph-phase1-implementation.md`
- 実装済み: `Source/core/{Rng,Event,Transport}.h`, `Source/seq/RhythmSeq.h`, `Source/dsp/{AdEnvelope,FmVoice}.h`
- テスト: `Source/core/tests/`(CMakeLists 集約), `Source/seq/tests/`, `Source/dsp/tests/`
- 骨格: `CMakeLists.txt`, `Source/Plugin{Processor,Editor}.{h,cpp}`, `Source/ui/CanvasView.cpp`(Task 9 でプレースホルダー置換)
- 参照リポジトリ: `../drum-synth`(GuRove — CMake/テスト構成の手本)
