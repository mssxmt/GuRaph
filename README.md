# GuRaph

セミモジュラー・グリッチコアグルーブボックス。ノードキャンバス UI と、確率とパラメータロックで駆動するリズムシーケンサー、4 オペレータ FM で鳴る金属的打撃音色を組み合わせた、生成と直接操作を両立するグルーブボックス。

## 特長

- **ノードキャンバス UI** — 黒背景に 3 つのワイヤーフレームノード（SEQ / FM / OUT）。つまみ・スライダーは一切なく、ノードを直接ドラッグして操作。音に反応して FM ノードが脈動する
- **確率 + パラメータロック + ポリメーターのリズムシーケンサー** — ステップごとの発火確率、パラメータロック（P ロック）、長さ可変のポリメーターで、単純なループから逸脱したグルーブを生成
- **4 オペレータ FM + tanh シェイパー** — Gantz Graf 的な金属打撃音色。ピッチエンベロープで周波数がスイープする短いワンショットヒット
- **完全シード決定性** — 同一シードでバイト一致するエンドツーエンドのレンダリング。生成結果は再現可能

## ターゲット環境

- macOS 14+ / Apple Silicon (Standalone)
- 開発: JUCE 8.0.13 / C++17 / CMake / Catch2 v3.7.1

## ビルド

```bash
# 初回 configure（JUCE 8 と Catch2 を FetchContent で取得）
cmake -B build -DCMAKE_BUILD_TYPE=Debug

# Standalone アプリ
cmake --build build --target GURAPH_Standalone -j

# 成果物
# build/GURAPH_artefacts/Debug/Standalone/GuRaph.app
```

起動するとデフォルトパターン（4-on-the-floor キック + オフビートの金属ヒット）が 140 BPM で自動再生されます。

## テスト

コア / シーケンサー / DSP / エンジンは JUCE 非依存のヘッダオンリー実装で、Catch2 でユニットテストをカバーしています。

```bash
cmake --build build --target guraph_tests -j
./build/Source/core/tests/guraph_tests
```

## 操作

| ジェスチャ | パラメータ |
|-----------|-----------|
| SEQ ノードをクリック | 再生 / 停止 |
| FM ノード内側を縦ドラッグ | FM インデックス（音色の輝き） |
| FM ノード外周を回転ドラッグ | ドライブ（歪み） |
| OUT ノードを縦ドラッグ | BPM（60〜200） |

## プロジェクト構成

```
Source/
├── PluginProcessor.cpp   AudioProcessor — Engine ホスト・atomic 通信路
├── PluginEditor.cpp      CanvasView のレイアウトシェル
├── core/                 JUCE 非依存（Rng, Event, Transport）
├── seq/                  リズムシーケンサー（RhythmSeq — 確率 / Pロック / ポリメーター）
├── dsp/                  DSP（AdEnvelope, FmVoice — 4op FM + tanh）
├── engine/               Engine — seq → voice → master のサンプル正確な結線
└── ui/                   CanvasView — ノードキャンバス UI
docs/plans/               設計・実装計画
```

## ドキュメント

- `docs/plans/2026-07-18-guraph-design.md` — 全体設計（承認済み）
- `docs/plans/2026-07-18-guraph-phase1-implementation.md` — Phase 1 実装計画（10 タスク・TDD）
- `HANDOVER.md` — セッション引き継ぎノート
