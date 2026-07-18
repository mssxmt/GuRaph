# HANDOVER — GuRaph Phase 1 (2026-07-18)

次セッションへの引き継ぎ。作業ブランチ: `feat/phase-1`(repo: `/Users/***/Documents/SoftwareProject/GuRaph`)

## 今回やったこと

- 設計承認 → `docs/plans/2026-07-18-guraph-design.md`(全体設計・承認済み)
- 実装計画 → `docs/plans/2026-07-18-guraph-phase1-implementation.md`(全10タスク・TDD)
- **Task 1-7 完了**(各タスク: 実装 → スペックレビュー → 品質レビュー → 承認済み):
  - Task 1: CMake 骨格(JUCE 8.0.13 FetchContent / Standalone+VST3 / Catch2 v3.7.1)— `444d8eb`
  - Task 2: `core/Rng.h` xorshift32 決定性乱数 — `ef80a23`
  - Task 3: `core/Event.h` + `core/Transport.h` — `bd9c7e9`
  - Task 4: `seq/RhythmSeq.h` 確率+Pロック+ポリメーター — `6982d8e` + レビュー修正 `d804342`
  - Task 5: `dsp/AdEnvelope.h` — `60b8759`
  - Task 6: `dsp/FmVoice.h` 4op FM+tanh — `b06b056`
  - Task 7: `engine/Engine.h` seq→FmVoice→master 0.8f 結線、sampleOffset `[0,n-1]` クランプ、end-to-end 決定性 — `e60cf1a`
- テスト: **36 ケース / 136304 assertions 全パス**(`cmake --build build --target guraph_tests -j && ./build/Source/core/tests/guraph_tests`)

## 決定事項

- エンジンはセミモジュラー型(8音源スロット+4FXバス+マスター+modマトリクス)。完全動的グラフは却下
- シーケンサーはタイプ選択制: Rhythm / Melody / Phrase / Pulse + 共通 **Dejavu** 基盤(ランダム値32世代保存、新規⇄過去再呼出しを確率制御)。Phase 1 は Rhythm のみ
- UI はノードグラフ+生成的オーガニズム(音反応で変形する多面体)。つまみ・スライダー禁止。Phase 1 は juce::Graphics 2D、OpenGL は Phase 3
- **ユーザー指示: スタンドアロン優先。VST3 検証(Task 10 の pluginval 等)は Phase 4 に先送り**。CMake の VST3 ターゲット定義は残す
- core/seq/dsp/engine はヘッダオンリー・JUCE 非依存・namespace `guraph`。全セッターは入力クランプ必須
- コミット: 日本語・conventional prefix・**Co-Authored-By 禁止**
- 実行方式: サブエージェント駆動(実装 → スペックレビュー → 品質レビュー)。Task 7 はメインスレッド実装 + レビュー2件を並行サブエージェント(Opus)で効率化
- **Task 7 の Engine API**: `prepare(sampleRate, blockSize)`(blockSize は `[[maybe_unused]]`、Task 8 で意味が付くまで保持)、`transport()/seq()/voice()` は非const参照アクセサ。Phase 1 は Engine 直接構築のテストユースケースのみ。Task 8 で PluginProcessor が audio callback を繋いだら **const& 化 + param FIFO 必須**(下記 M1)

## 捨てた選択肢と理由

- **完全動的オーディオグラフ**: トポロジ変更の RT 安全性・フィードバック処理・CPU 管理が重すぎ v1 を殺すため
- **グローバル作曲エンジン単独**: ブラックボックス化し制御感が下がる。分散シーケンサー先行、メタシーケンサーは Phase 4
- **GuRove 型の純アルゴリズム生成シーケンサー**: 「音楽的でない」とユーザー明言。Tactic 2 型(ステップ毎確率/Pロック)+ 2020 の Dejavu(制御された反復)を採用
- **RhythmSeq のグリッド走査を floor ベースへ変更**: 境界二重発火を再導入するため却下。`ceil`+`kEps=1e-9` 半開区間 `[start,end)` を維持(RhythmSeq.h にコメントあり)
- **FmVoice に kRatio1 追加**: パラメータ7個の予算に無いため op1 は unison 固定(FmVoice.h に why-not コメント)
- **AdEnvelope のレガートリトリガ**: パーカッシブ用途のためハードゼロリスタート採用(クリックは 0.5ms 固定アタックが緩衝)
- **Engine の cross-block event carry-over**: sampleOffset が n に丸まりうる問題(下記ハマりどころ)を Engine 層で `[0,n-1]` クランプで吸収。完全な「次ブロック先頭で発火」carry-over は cross-block 状態(持ち越しキュー)が必要で Task 7 の single-file scope を超えるため Phase 2 へ。1 サンプル早い発火はパーカッシブ用途で不聴、ヒットのドロップは致命的所以クランプを優先(Engine.h に why-not コメント)

## ハマりどころ

- **計画書のテスト境界値バグ(再発)**: Task 7 計画テストの `for (... i += 512) e.process(out.data()+i, 512)` は 48000 が 512 の倍数でないため最終ブロックで配列外書き込み。`std::min(512, total-i)` で修正(Task 4 と同系統)。実装者が発見
- **`Transport::beatToSampleOffset` の +0.5 丸めが RhythmSeq の半開区間 epsilon を打ち消す**: `[startBeat, endBeat-kEps)` で発火しても、beat が endBeat に極めて近いと `(beat-startBeat)*sPB+0.5` の int化が n を返す(数値検証で確認: BPM140/SR48k/block512 で sampleOffset==n==512 になりうる)。Engine で `[0,n-1]` クランプが必須。根本修正(Transport の丸め変更 or RhythmSeq での sampleOffset 生成後クランプ)と、blockSize 非依存決定性の完全保証(クランプ発動ケースで 1 サンプルずれ)は Phase 2 の carry-over 実装で
- **ARM64 では整数ゼロ除算が trap しない**(x86 と違い SIGFPE にならない)→ setLength(0) の RED 確認は「範囲外で結果が壊れる」ことで検証した

## 学び

- レビューを2段階(スペック準拠→品質)に分けると、実装者の「仕様からの逸脱の言い訳」と「本物の仕様バグ発見」を区別できる(Task 4/7 で機能)
- セッター入力検証は最初のレビューで指摘される前に入れる規律(Task 5-7 は最初からクランプ済みで指摘ゼロ)
- **レビュー指摘のトリアージ: 「指摘の前提を検証」が重要**。Task 7 スペックレビュー LOW1(plock 順序の直接検証)は「noteOn は phase リセット・setParam は phase 非依存で順序は結果に影響しない」ため検証不可能と判断し対応せず — 鵜呑みにしない
- **clangd の include path diagnostics は false positive の場合あり**。`std::clamp` 等の `<algorithm>` 収録でも「no member」と出ることがある。ビルドで判定する

## 次にやること(優先度順)

1. **Task 8: PluginProcessor 統合** — Engine ホスト、atomic 通信路(play/bpm/RMS/fmIndex/drive)、デフォルトパターン組み込み、**Standalone 起動で即鳴る**ことを手動確認
   - **Task 7 レビュー M1(必須)**: `seq()/transport()/voice()` の非const参照アクセサを audio callback 接続前に **const& 化** し、パラメータ変更は RT-safe な param FIFO(または atomic)へ集約しないと UI/audio スレッド間で data race
   - **Transport の bpm<=0 ガード**(UI から自由入力される前)もここで。sampleOffset クランプの根本修正(Transport/RhythmSeq 層)も候補
2. **Task 9: CanvasView** — 黒背景 + 3 ワイヤーフレームノード(SEQ△/FM六角形/OUT同心円)、RMS 脈動、ドラッグ直接操作。つまみ禁止
3. **Task 10: README** — VST3 検証は Phase 4 送り(ユーザー指示)。README とテスト最終確認のみ
4. 全タスク後: ブランチ全体の最終コードレビュー → main へマージ判断
- 品質レビューからの Phase 2 申し送り(累積):
  - FmVoice の毎サンプル `std::pow` 除去、`phase1_` 冗長アキュムレータ削除(8 voice 化の前提)
  - Engine の毎ブロック `std::array<NoteEvent,256>` 零初期化を eventCount 分に削減
  - Engine の Idle 時 `voice_.process()` ショートサーキット(envelope の `process()` だけは継続して決定性維持)
  - Engine の cross-block event carry-over 実装 → sampleOffset クランプ廃止、blockSize 非依存決定性を完全保証
  - Engine `prepare()` 再呼び出しでの voice 位相・env stage リセット
  - 256 イベント飽和のテスト、blockSize バリエーション決定性テスト

## 関連ファイル

- 設計: `docs/plans/2026-07-18-guraph-design.md`
- 実装計画(Task 8-10 の詳細手順あり): `docs/plans/2026-07-18-guraph-phase1-implementation.md`
- 実装済み: `Source/core/{Rng,Event,Transport}.h`, `Source/seq/RhythmSeq.h`, `Source/dsp/{AdEnvelope,FmVoice}.h`, `Source/engine/Engine.h`
- テスト: `Source/core/tests/`(CMakeLists 集約), `Source/seq/tests/`, `Source/dsp/tests/`, `Source/engine/tests/`
- 骨格: `CMakeLists.txt`, `Source/Plugin{Processor,Editor}.{h,cpp}`, `Source/ui/CanvasView.cpp`(Task 9 でプレースホルダー置換)
- 参照リポジトリ: `../drum-synth`(GuRove — CMake/テスト構成の手本)
