# Phase 3-5a: 音声リアクティブ変形（per-module）設計

- 日付: 2026-07-25
- ブランチ: `feat/phase-2`
- ステータス: 設計（実装前）
- 前段: Phase 3-4b（粘土癒着パッチ）、Phase 3-fix（Sampler WAV 読み込み退行修正）

## 1. 背景・現状の課題

Phase 3 の彫刻 UI は「触れる→増える→こねる→消せる→接着する」まで完成したが、音声リアクティブ表現は**初期段階**にとどまっている。

**現状:** SculptView は全体で1つの `pulse_`（`SculptView.h:93`）を持ち、PluginProcessor の単一 `outputRms`（マスター RMS）を smoothing して、全 lump の均一スケールに反映している（`SculptView.cpp:144, 372-389`）。つまり「全塊が同時に同じだけ脹らむ」だけ。

**課題:** ユーザーのビジョン（vision-revision §7「音に反応して自発的に脈動・分裂」、design.md「各ノードは音に反応して脈動・変形する幾何学オーガニズム」）に対し、モジュール種別ごとの自律的な振る舞いが表現できていない。モジュラー楽器として「鳴いているモジュールが一目で分かる」べき。

## 2. スコープ

### 含む
- per-module の音声リアクティブ動き（Slot/Modulator/FX で異なる動き）
- Engine での per-slot RMS / per-modulator 値 / per-fx RMS 計測
- 描画層での per-lump `pulse_`/`twist_` と色制御
- FX 種別の微彩色（β）

### 含まない — 後続フェーズ（連続実装予定）

Phase 3-5 は演出強化を複数サブフェーズに分けて**連続実装**する。本 spec（3-5a）の後、以下の順で進める:

- **3-5b: 形状分け** — モジュール種別メッシュ。色 β（3-5a）だけでは識別が弱いため、直後にやる（色と形状で識別完成）
- **3-5c: スペクトル帯域反応** — FFT 解析、低/中/高音で異なる変形（リアクティブの深化）
- **3-5d: 分裂・非対称変形** — ピークで歪む/分裂（グリッチアーティファクトへの架け橋）
- **3-5e: 信号流の脈動** — weld 部が信号強度で脈動（パッチ面の可視化）
- **マルチタッチ**（別軸）— ピンチ/回転/同時ドラッグ、JUCE `MouseInputSource`。入力層拡張で 3-5 系とは独立（タイミング自在）

形状分けを本フェーズから外した理由: 色（β）と形状は「モジュール識別」の両輪だが、同時実装すると spec が膨らみ焦点が拡散する。まず 3-5a で「動き+色」の自律振る舞いを確立し、3-5b で形状を載せて識別を完成させる。

## 3. アーキテクチャ

### 3.1 データ層（Engine）

Engine に固定サイズの `std::atomic<float>` 配列を追加（private）。id が連番（0,1,2,...）なので、id を直接インデックスとして使う。読み出しは境界 guard 付き public getter で提供（カプセル化維持）。

```cpp
// Engine.h
public:
    static constexpr int kHardCap = 512;   // 実用上到達しない; メモリ ~6KB
    float slotLevel(int id) const { return lvl(slotLevel_, id); }
    float modLevel(int id)  const { return lvl(modLevel_,  id); }
    float fxLevel(int id)   const { return lvl(fxLevel_,   id); }
private:
    std::atomic<float> slotLevel_[kHardCap]{};   // per-slot RMS
    std::atomic<float> modLevel_[kHardCap]{};    // modulator lastOutput
    std::atomic<float> fxLevel_[kHardCap]{};     // FX 後 RMS
    // id out of range -> 0.0 (silent pulse); audio still plays.
    float lvl(const std::atomic<float>& a, int id) const {
        return (id >= 0 && id < kHardCap) ? a.load(std::memory_order_relaxed) : 0.0f;
    }
```

- audio thread: `process` 内で `store(relaxed)`。RT-safe（atomic store + 軽量浮動小数点演算、mutex/alloc なし）
- id >= kHardCap のモジュールは音は出るが脈動省略（getter が 0.0 を返す、到達しない想定）

**Why ハードキャップ:** `std::atomic<float>` は copy 不可のため `std::vector<std::atomic<float>>` の動的追加が困難。動的配列（shared_ptr 交換 / double buffer）は RT-safe 実装が複雑で data race の温床になる。固定配列ならサイズ変更が発生せず、audio thread と UI thread の安全な並行アクセスが保証される。512 は実用上絶対に到達しない範囲で「マシンパワーの許す限り（実質上限なし）」を満たす。

### 3.2 計測（`process` 内）

```cpp
void process(float* mono, int n) {
    // 既存ループ内で per-slot 二乗和を累積
    //   slotSqAccum[slotIdx] += sample * sample;
    // ブロック末尾で:
    //   slotLevel_[slotId].store(sqrt(slotSqAccum / n))
    //   modLevel_[modId].store(modulators_[i]->lastOutput())
    // FX: チェイン各段の前後 mono RMS を計算して fxLevel_[fxId]
}
```

- Slot: `renderSample` 出力（`Engine.h:270`）の二乗平均
- Modulator: `lastOutput()`（`Engine.h:290` で既使用）。ブロック末尾で1回サンプリング
- FX: `fx->process(mono, n)`（`:278`）の前後で mono RMS を計算

### 3.3 受け渡し（PluginProcessor）

PluginProcessor は Engine の public getter を委譲するだけ。

```cpp
// PluginProcessor.h
float slotLevel(int id) const { return engine_.slotLevel(id); }
float modLevel(int id)  const { return engine_.modLevel(id); }
float fxLevel(int id)   const { return engine_.fxLevel(id); }
```

UI thread は**読むだけ**（atomic load は安全）。PluginProcessor.h:92-97 の「engine_ は private、UI→audio は atomic 経由」原則は、**読み方向**は atomic load で安全なので維持（既存 `outputRms` と同じ方向）。

### 3.4 描画層（SculptView）

Lump に per-lump 状態を追加。全体 `pulse_` は廃止し、Slot 用脈動は lump 個別へ移行。

```cpp
// SculptView.h Lump struct
float pulse_ = 0.0f;   // per-lump smoothing 済み活性度
float twist_  = 0.0f;   // per-lump z 回転量（Modulator 用）
```

- `renderOpenGL` で各 lump の `moduleKind`/`moduleId` から対応 level を load、smoothing（`+= (target - cur) * 0.2`）
- 既存 `lumpCentreWorld`（`:144`）の全体 `pulse_` 依存を per-lump `pulse_` へ切替
- 既存 `outputRms`（PluginProcessor）は互換のため残置（当面未使用、将来クリーンアップ）

## 4. 描画マッピング（per-module 動き）

| モジュール | 信号源 | 動き | 計算 |
|---|---|---|---|
| **Slot** (Voice) | `slotLevel` | 膨張・収縮 | `scale = 1.0f + 0.5f * pulse_` |
| **Modulator** | `modLevel` | z 回転 + 色相シフト | `twist_ = (modLevel - 0.5f) * 2.0f * π/4`（±45°）|
| **FX** | `fxLevel` | 明度パルス + 種別色 | 明度 `= 0.5 + 0.5 * fxLevel`、色は §5 |

Modulator の色相シフト: `lastOutput()` は bipolar 0.5 中心（depth=0 で 0.5）。0.5 で基準色、0.0/1.0 で色相が振れる。

## 5. FX 種別色（β 微彩色）

Gantz Graf 美学（白〜灰ワイヤーフレーム）を踏まえ、彩度を抑えめに種別で識別。HSV で表現:

| FX 種別 | 色相 | イメージ |
|---|---|---|
| Bitcrush | 赤橙 | 荒さ・デジタル |
| Delay | 青 | 反響・水 |
| Comb | 緑 | 共鳴 |
| RingMod | 紫 | 金属非和音 |
| Stutter | 黄 | 断続・切断 |
| None | 白灰 | （脈動なし）|

明度は `fxLevel` でパルス。彩度は 0.3〜0.4 程度（控えめ、Gantz Graf 美学維持）。具体値は実装で調整。

## 6. スレッド安全性

- audio thread: `process` 内で `atomic<float>::store(relaxed)` のみ（mutex/lock なし、アロケーションなし）
- UI thread: `renderOpenGL` で `atomic<float>::load(relaxed)` のみ
- 固定配列のため、add/remove によるサイズ変更中の競合は発生しない
- id ベース参照のため、remove で index がずれても level 配列の位置は不変（値は陳腐化するが、UI は単に古い脈動を表示するだけ。次フレームで正しい id の位置へ）

## 7. テスト戦略

### 7.1 Engine 単体（EngineTests）
- **per-slot RMS**: 2 slot で異なる音量（gain 差）→ `slotLevel` の比が概ね gain 比に一致
- **modulator level**: 既知の LFO 周期 → `modLevel` が `lastOutput()` を反映
- **fx RMS**: 音を通した FX → `fxLevel` が非ゼロ
- **ハードキャップ境界**: id 511 まで格納、512 は弾か（到達不能だが配列外参照防止の境界テスト）

### 7.2 描画計算（SculptGeometryTests）
- `pulse_` → scale 変換、`twist_` → 回転行列、色相マッピングを純粋関数化して検証
- renderOpenGL そのものは OpenGL 依存で単体テスト困難、純粋関数層を分離して覆う

## 8. 捨てた選択肢と理由

- **動的配列（shared_ptr 交換 / double buffer）**: RT-safe 実装が複雑、data race の温庫。固定配列で実質十分
- **形状分けの同時実装**: spec 膨張・焦点拡散。動き+色を先に確立（3-5d で形状）
- **スペクトル解析の同時実装**: FFT エンジン追加で大規模化。per-module RMS でまず自律振る舞いを確立（3-5b で拡張）
- **既存 outputRms の即廃止**: 互換性。当面残置し、移行後にクリーンアップ
- **捻りの x/y 軸拡張**: z 軸のみで LFO 周期が視認でき、3D 空間で自然。x/y は (C) 分裂変形と併せて将来

## 9. リスク・未解決

- **`lumpCentreWorld` の per-lump 化**: 現状全体 `pulse_` 依存（`:144`）。per-lump 化で pickLump のヒットテスト精度が変化。要動作確認（脈動中の lump 掴みやすさ）
- **FX 色 buffer 切替**: fxChain_ の None は nullptr。種別→色マップは fxType を UI 側で知る必要。PluginProcessor/FxBase の種別 getter 整備
- **パフォーマンス**: lump 数 × atomic load / フレーム。512 lump でも軽微だが、大量 lump 時の描画負荷は別途計測（OpenGL 描画が支配的想定）

## 10. 完了要件

- [ ] Engine に `slotLevel_`/`modLevel_`/`fxLevel_`（kHardCap=512）と計測ロジック
- [ ] PluginProcessor に level getter
- [ ] SculptView: Lump に `pulse_`/`twist_`、renderOpenGL で per-module 動き、FX 種別色
- [ ] `lumpCentreWorld` の per-lump pulse 化
- [ ] EngineTests に per-slot RMS / modulator level / fx RMS / キャップ境界テスト
- [ ] SculptGeometryTests に scale/twist/色相 純粋関数テスト
- [ ] ビルド＋テスト全パス
- [ ] 手動確認: 鳴いている Slot が膨らむ、Modulator が回る、FX が光る、が一目で区別できる
