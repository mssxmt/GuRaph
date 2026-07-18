# HANDOVER — GuRaph Phase 2 進行中 (2026-07-18)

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

## 次にやること（優先度順）

1. **B: Dejavu エンジン（Phase 2 の核心）** — 32 世代リングバッファで「新規ランダム ⇄ 過去再呼出し」を確率制御。全シーケンサー型の基盤（設計 doc §3.2）。brainstorming + 詳細設計から着手。**Rng を Dejavu 内部に移設する際、乱数消費順序が変わると既存の決定性テストが壊れるため、回帰テストを張り直す**
2. **A2: Engine const& 化 + param FIFO** — C（8スロット）の直前。現状は private カプセル化で data race 回避済み、C で複数スロットが並列に触れる前に型レベル強化
3. **A6: CanvasView 改善** — 純粋関数化 + テスト、ドラッグ中フィードバック、リサイズ、アイドル最適化
4. **C: 8スロット + パッチング + mod マトリクス** — セミモジュラー本体。最大規模
5. その他 Phase 2 項目（設計 doc §7）: Melody/Pulse シーケンサー、FX バス、サンプラー/グラニュラー、グループ化ランダマイザー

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
- **Engine API（Phase 2-A 更新）**: `prepare(sampleRate, blockSize)`、`loadDefaultPattern()`、RT セッター（requestPlay/setBpm/setVoiceParam）、cross-block carry-over キュー、plock revert（baseParams_ + reverted_）。seq/transport/voice アクセサは setup/test 専用（const& 化は A2/C で）
- **M1(data race)**: engine_ を private に封じ UI を atomic 経由のみ。const& 化 + param FIFO は A2 で

## ハマりどころ（Phase 2）

- **A3 の std::pow 最適化は見送り**: 近似で音質が変わる（IEEE 丸め誤差）。a==b・blockSize 非依存は保つが Phase 1 の音とは変わる。テーブル化 + 音質評価を C の CPU 実測後に慎重に
- **A4 の Idle ショートサーキット**: 既存テスト（a==b、blockSize 非依存）で決定性への影響なしを確認してから採用。phase 停止は次 noteOn でリセットされるため無害

## 学び（Phase 2）

- **リファクタ（振る舞い不变）の TDD**: 「既存テスト PASS を維持」で検証。RED→GREEN ではなく、PASS を保ちつつ内部改善。blockSize 非依存テスト（A1）は「現状でも PASS だが暫定対処を廃止して完全保証」もこの範疇
- **最適化は「音質不変」を厳密に守る**: 近似で音が変わるなら見送り、別案（テーブル化 + 評価）で慎重に。phase1_ 削除（A3）のように「数学的に同値」なら確実
- **レビュー指摘の前提を検証**: Phase 1 に引き続き。A3 で「std::pow 除去」を見送った判断も、音質影響を検証した結果

## 関連ファイル

- 設計: `docs/plans/2026-07-18-guraph-design.md`（§3 シーケンサー、§4 エンジン、§7 フェーズ計画）
- Phase 1 実装計画: `docs/plans/2026-07-18-guraph-phase1-implementation.md`
- 実装済み（Phase 1 + Phase 2-A）: `Source/core/{Rng,Event,Transport}.h`, `Source/seq/RhythmSeq.h`, `Source/dsp/{AdEnvelope,FmVoice}.h`, `Source/engine/Engine.h`, `Source/Plugin{Processor,Editor}.{h,cpp}`, `Source/ui/CanvasView.{h,cpp}`
- テスト: `Source/core/tests/`(CMakeLists 集約), `Source/seq/tests/`, `Source/dsp/tests/`, `Source/engine/tests/`
- README: `README.md`
- 参照リポジトリ: `../drum-synth`(GuRove)
