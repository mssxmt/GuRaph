# Phase 3-5a 音声リアクティブ変形（per-module）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** モジュール種別（Slot/Modulator/FX）ごとに異なる音声リアクティブ動きを SculptView に実装する（Slot=膨張/Mod=捻り/FX=明度+種別色）。

**Architecture:** Engine に固定 `std::atomic<float>` 配列（`kHardCap=512`、id を直接インデックス）を持ち、`process` 内で per-slot RMS / modulator `lastOutput()` / FX 後 RMS を計算して store。PluginProcessor が getter で委譲し、SculptView が `renderOpenGL` で load → per-lump `pulse_`/`twist_` smoothing → scale/回転/色に反映。計算ロジックは SculptGeometry の純粋関数へ分離して単体テスト可能に。

**Tech Stack:** C++17, JUCE 8, OpenGL（`juce::gl`）, Catch2, `std::atomic`

## Global Constraints

- **RT-safe**: `process`/`processBlock` 内で mutex/アロケーションなし。レベル通信は `std::atomic<float>::store/load(relaxed)` のみ。
- **テスト可能層の分離**: JUCE/OpenGL 非依存の計算は `SculptGeometry`/`Engine` の純粋関数に置き、Catch2 で単体テストする。`renderOpenGL` そのものはビルド+手動確認。
- **id ベース参照**: 既存の stable-id 設計を維持。level 配列は id を直接インデックス。
- **`kHardCap = 512`**: 実用上到達しない。id >= kHardCap は getter が 0.0 を返す（音は出る）。
- **コミット規約**: conventional commits（`feat:`/`test:`/`refactor:`）、Co-Authored-By なし。
- **既存 `outputRms`/全体 `pulse_`**: 本計画で廃止（Task 5）。互換のため残す選択肢は取らない（spec §3.4 で廃止決定）。

## File Structure

| ファイル | 役割 | 変更 |
|---|---|---|
| `Source/engine/Engine.h` | DSP コア。level 計測 + atomic 配列 + getter | 改修 |
| `Source/engine/tests/EngineTests.cpp` | Engine 単体テスト | 追記 |
| `Source/PluginProcessor.h` / `.cpp` | audio↔UI ブリッジ。getter 委譲 | 改修 |
| `Source/ui/SculptGeometry.h` | JUCE 非依存の純粋計算関数 | 追記 |
| `Source/ui/tests/SculptGeometryTests.cpp` | 純粋関数の単体テスト | 追記 |
| `Source/ui/SculptView.h` / `.cpp` | 3D 描画。per-lump pulse_/twist_ + renderOpenGL | 改修 |

分解原則: 計測（Engine）・橋渡し（PluginProcessor）・計算（SculptGeometry 純粋関数）・描画（SculptView）を分離。描画層のテスト困難さは純粋関数層で覆う。

---

## Task 1: Engine に per-slot RMS 計測と level 配列

**Files:**
- Modify: `Source/engine/Engine.h`（include, public getter, private メンバ, `process`）
- Test: `Source/engine/tests/EngineTests.cpp`

**Interfaces:**
- Produces: `Engine::kHardCap`（public static constexpr int = 512）
- Produces: `Engine::slotLevel(int id) const -> float`（public、id out-of-range は 0.0）

- [ ] **Step 1: 失敗テストを書く**

`Source/engine/tests/EngineTests.cpp` の末尾（`}` の直前、または既存テスト群の最後）に追加:

```cpp
// --- Phase 3-5a: per-module audio-reactive levels -------------------------

TEST_CASE("Phase 3-5a: per-slot RMS level tracks each slot's loudness") {
    std::vector<float> buf(2000, 0.5f);   // constant-level sample
    Engine e;
    e.prepare(48000.0, 256);
    e.transport().setBpm(140.0);
    e.setVoiceType(0, Engine::VoiceType::Sampler);
    e.addSlot(Engine::VoiceType::Sampler);
    e.setSamplerBufferAll(buf.data(), (int)buf.size(), 48000.0);
    e.setGain(0, 1.0f);    // loud
    e.setGain(1, 0.1f);    // quiet
    e.seq(0).setLength(4); e.seq(0).setStep(0, true, 1.0f, 60, 1.0f);
    e.seq(1).setLength(4); e.seq(1).setStep(0, true, 1.0f, 60, 1.0f);
    e.transport().play();
    std::vector<float> out(4096);
    render(e, out.data(), (int)out.size(), 256);

    const int id0 = e.slotIdAt(0);
    const int id1 = e.slotIdAt(1);
    // Loud slot's measured level exceeds the quiet slot's, and is non-silent.
    REQUIRE(e.slotLevel(id0) > e.slotLevel(id1));
    REQUIRE(e.slotLevel(id0) > 0.0f);
    // Out-of-range ids are safe (return 0, no OOB).
    REQUIRE(e.slotLevel(Engine::kHardCap + 1) == 0.0f);
}
```

- [ ] **Step 2: テストが失敗することを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: FAIL / コンパイルエラー（`slotLevel` / `kHardCap` 未定義）

- [ ] **Step 3: 最小実装**

`Source/engine/Engine.h` の include ブロック（冒頭、既存 `#include` の最後）に追加:

```cpp
#include <atomic>
#include <cmath>
```

`slotVoiceType`（`:236-239` 付近、public API セクション）の直後に public getter を追加:

```cpp
    // Phase 3-5a: per-module audio-reactive level, keyed by stable id. UI
    // thread reads via atomic load. id out of [0,kHardCap) -> 0.0 (silent
    // pulse; audio still plays). kHardCap is large enough that realistic
    // module counts never hit it.
    static constexpr int kHardCap = 512;
    float slotLevel(int id) const { return lvl(slotLevel_, id); }
```

private メンバセクション（`sampleRate_` 宣言の直前、`:442` 付近）に追加:

```cpp
    // Phase 3-5a: per-module reactive levels (audio writes, UI reads).
    std::atomic<float> slotLevel_[kHardCap]{};
    std::vector<float> slotSqBuf_;   // per-slot square-sum accumulator, resized lazily in process
```

private helper（`slotIndexForId` 等の近く、private セクション内）に追加:

```cpp
    // Phase 3-5a: bounds-checked atomic load shared by all level getters.
    float lvl(const std::atomic<float>& a, int id) const {
        return (id >= 0 && id < kHardCap) ? a.load(std::memory_order_relaxed) : 0.0f;
    }
```

`process`（`:252-281`）を以下に**置き換え**（slot ループを index 化し per-slot 二乗累積 + RMS store を追加）:

```cpp
    void process(float* mono, int n) {
        if (n <= 0) return;

        const BeatRange range = transport_.advance(n);
        for (auto& s : slots_) s->collectEvents(range, transport_);

        // Phase 3-5a: zero per-slot square-sum accumulators for this block.
        if (static_cast<int>(slotSqBuf_.size()) < static_cast<int>(slots_.size()))
            slotSqBuf_.assign(slots_.size(), 0.0f);
        else
            std::fill(slotSqBuf_.begin(), slotSqBuf_.begin() + slots_.size(), 0.0f);

        const double bpm = transport_.bpm();
        for (int i = 0; i < n; ++i) {
            for (auto& m : modulators_) m->process(bpm);
            if (modUpdateCounter_ <= 0) {
                applyModMatrix();
                modUpdateCounter_ = kModUpdateSamples;
            }
            --modUpdateCounter_;

            float sum = 0.0f;
            for (size_t si = 0; si < slots_.size(); ++si) {
                auto& s = slots_[si];
                if (!s->active) continue;
                const float sample = s->renderSample(i);
                if (s->consumeNoteOn())  for (auto& m : modulators_) m->trigger();
                if (s->consumeNoteOff()) for (auto& m : modulators_) m->release();
                sum += s->gain * sample;
                slotSqBuf_[si] += sample * sample;   // Phase 3-5a: accumulate
            }
            mono[i] = sum;
        }

        // Phase 3-5a: store per-slot RMS keyed by stable id.
        const float invN = 1.0f / static_cast<float>(n);
        for (size_t si = 0; si < slots_.size(); ++si) {
            const int id = slots_[si]->id;
            if (id >= 0 && id < kHardCap)
                slotLevel_[id].store(std::sqrt(slotSqBuf_[si] * invN),
                                     std::memory_order_relaxed);
        }

        for (auto& fx : fxChain_) if (fx) fx->process(mono, n);
        for (int i = 0; i < n; ++i) mono[i] *= kMasterGain;
        for (auto& s : slots_) s->flushCarryOver();
    }
```

- [ ] **Step 4: テストが通ることを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20 && ./build/Source/core/tests/guraph_tests "Phase 3-5a: per-slot" --reporter compact 2>&1 | tail -5`
Expected: PASS（"All tests passed"）

- [ ] **Step 5: コミット**

```bash
git add Source/engine/Engine.h Source/engine/tests/EngineTests.cpp
git commit -m "feat: Phase 3-5a Engine に per-slot RMS 計測と level 配列を追加"
```

---

## Task 2: Engine に per-modulator / per-fx level 計測

**Files:**
- Modify: `Source/engine/Engine.h`（`modLevel_`/`fxLevel_` 配列 + getter + `process` 計測）
- Test: `Source/engine/tests/EngineTests.cpp`

**Interfaces:**
- Consumes: `Engine::kHardCap`, `Engine::lvl`（Task 1）
- Produces: `Engine::modLevel(int id) const -> float`（modulator の `lastOutput()`、[0,1]）
- Produces: `Engine::fxLevel(int id) const -> float`（FX 後の mono RMS）

- [ ] **Step 1: 失敗テストを書く**

`Source/engine/tests/EngineTests.cpp` の Task 1 テストの直後に追加:

```cpp
TEST_CASE("Phase 3-5a: modulator level reflects lastOutput") {
    Engine e;
    e.prepare(48000.0, 256);
    const int modId = e.addModulator();
    // Drive signal into mono so process runs; level value is the modulator's
    // own lastOutput, not the audio.
    std::vector<float> buf(2000, 0.5f);
    e.setVoiceType(0, Engine::VoiceType::Sampler);
    e.setSamplerBufferAll(buf.data(), (int)buf.size(), 48000.0);
    e.seq(0).setLength(4); e.seq(0).setStep(0, true, 1.0f, 60, 1.0f);
    e.transport().play();
    std::vector<float> out(2048);
    render(e, out.data(), (int)out.size(), 256);
    // lastOutput is in [0,1]; the stored level is in range and finite.
    const float v = e.modLevel(modId);
    REQUIRE(v >= 0.0f);
    REQUIRE(v <= 1.0f);
}

TEST_CASE("Phase 3-5a: fx level is non-zero when signal passes through") {
    Engine e;
    e.prepare(48000.0, 256);
    std::vector<float> buf(2000, 0.5f);
    e.setVoiceType(0, Engine::VoiceType::Sampler);
    e.setSamplerBufferAll(buf.data(), (int)buf.size(), 48000.0);
    e.seq(0).setLength(4); e.seq(0).setStep(0, true, 1.0f, 60, 1.0f);
    const int fxId = e.addFx(Engine::FxType::Bitcrush);
    e.transport().play();
    std::vector<float> out(4096);
    render(e, out.data(), (int)out.size(), 256);
    REQUIRE(e.fxLevel(fxId) > 0.0f);
}
```

- [ ] **Step 2: テストが失敗することを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: FAIL / コンパイルエラー（`modLevel` / `fxLevel` 未定義）

- [ ] **Step 3: 最小実装**

`Source/engine/Engine.h` の public getter（Task 1 の `slotLevel` の直後）に追加:

```cpp
    float modLevel(int id) const { return lvl(modLevel_, id); }
    float fxLevel(int id)  const { return lvl(fxLevel_, id); }
```

private メンバ（Task 1 の `slotLevel_` の直後）に追加:

```cpp
    std::atomic<float> modLevel_[kHardCap]{};   // modulator lastOutput()
    std::atomic<float> fxLevel_[kHardCap]{};    // post-FX mono RMS
```

`process` 内、Task 1 で追加した per-slot RMS store ループの**直後**（`for (auto& fx : fxChain_)` の前）に modulator store を追加:

```cpp
        // Phase 3-5a: sample each modulator's current output value.
        for (size_t mi = 0; mi < modulators_.size(); ++mi) {
            const int id = modIds_[mi];
            if (id >= 0 && id < kHardCap)
                modLevel_[id].store(modulators_[mi]->lastOutput(),
                                    std::memory_order_relaxed);
        }
```

同じく `process` 内、`for (auto& fx : fxChain_) if (fx) fx->process(mono, n);`（Task 1 置換後のコード内）を以下に**置き換え**（per-FX 後 RMS を計測しつつ処理）:

```cpp
        // Phase 3-5a: per-FX post-stage RMS. fxChain_ processes mono in place;
        // measure the level after each stage.
        for (size_t fi = 0; fi < fxChain_.size(); ++fi) {
            if (!fxChain_[fi]) continue;
            fxChain_[fi]->process(mono, n);
            const int id = (fi < fxIds_.size()) ? fxIds_[fi] : -1;
            if (id >= 0 && id < kHardCap) {
                float sq = 0.0f;
                for (int i = 0; i < n; ++i) sq += mono[i] * mono[i];
                fxLevel_[id].store(std::sqrt(sq * invN), std::memory_order_relaxed);
            }
        }
```

※ `invN` は Task 1 で定義済み（per-slot RMS store ループの直前）。同じスコープで参照可能。

- [ ] **Step 4: テストが通ることを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20 && ./build/Source/core/tests/guraph_tests "Phase 3-5a" --reporter compact 2>&1 | tail -5`
Expected: PASS

- [ ] **Step 5: コミット**

```bash
git add Source/engine/Engine.h Source/engine/tests/EngineTests.cpp
git commit -m "feat: Phase 3-5a Engine に modulator/FX level 計測を追加"
```

---

## Task 3: PluginProcessor getter 委譲 + FX 種別 getter

**Files:**
- Modify: `Source/engine/Engine.h`（`fxTypes_` 追加、`addFx` で記録、`fxTypeForId` getter）
- Modify: `Source/PluginProcessor.h`（getter 4つ）
- Test: `Source/engine/tests/EngineTests.cpp`

**Interfaces:**
- Consumes: `Engine::slotLevel/modLevel/fxLevel`（Task 1/2）
- Produces: `PluginProcessor::slotLevel/modLevel/fxLevel/fxType`（SculptView が Task 5/6 で使用）

- [ ] **Step 1: 失敗テストを書く**

`Source/engine/tests/EngineTests.cpp` に追加:

```cpp
TEST_CASE("Phase 3-5a: fxTypeForId returns the type an FX was added with") {
    Engine e;
    e.prepare(48000.0, 256);
    const int id = e.addFx(Engine::FxType::Delay);
    REQUIRE(e.fxTypeForId(id) == Engine::FxType::Delay);
    REQUIRE(e.fxTypeForId(9999) == Engine::FxType::None);   // unknown id
}
```

- [ ] **Step 2: テストが失敗することを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: FAIL / コンパイルエラー（`fxTypeForId` 未定義）

- [ ] **Step 3: 最小実装**

`Source/engine/Engine.h` の public getter（`fxLevel` の直後）に追加:

```cpp
    // Phase 3-5a: the FxType an addFx-created FX was added with, by id.
    // setFx (index-based, Phase 3-3a) FX are id-less and return None here —
    // they are not represented as UI lumps.
    FxType fxTypeForId(int id) const {
        for (size_t i = 0; i < fxIds_.size(); ++i)
            if (fxIds_[i] == id && i < fxTypes_.size()) return fxTypes_[i];
        return FxType::None;
    }
```

private メンバ（`fxIds_` の直後、`:440` 付近）に追加:

```cpp
    std::vector<FxType> fxTypes_;   // Phase 3-5a: parallel to fxChain_ (addFx records here)
```

`addFx`（`:120-127`）の `fxChain_.push_back(makeFx(type));` の直後に `fxTypes_.push_back(type);` を追加。完成形:

```cpp
    int addFx(FxType type) {
        if (type == FxType::None) return -1;
        const int id = nextFxId_++;
        fxChain_.push_back(makeFx(type));
        fxTypes_.push_back(type);                 // Phase 3-5a
        fxIds_.push_back(id);
        if (sampleRate_ > 0.0 && fxChain_.back()) fxChain_.back()->prepare(sampleRate_);
        return id;
    }
```

`removeFx`（`:128-`）で `fxChain_`/`fxIds_` を erase している箇所と同じ index で `fxTypes_` も erase する。`removeFx` を以下に**置き換え**:

```cpp
    void removeFx(int id) {
        const int idx = fxIndexForId(id);
        if (idx >= 0) {
            fxChain_.erase(fxChain_.begin() + idx);
            fxTypes_.erase(fxTypes_.begin() + idx);   // Phase 3-5a
            fxIds_.erase(fxIds_.begin() + idx);
        }
    }
```

`Source/PluginProcessor.h` の public API（`loadSampleFile` 宣言の近く、`:70` 付近）に getter を追加:

```cpp
    // Phase 3-5a: per-module reactive levels + FX type, for SculptView. Read-
    // only atomic loads (UI thread). Delegates to Engine.
    float            slotLevel(int id) const { return engine_.slotLevel(id); }
    float            modLevel(int id)  const { return engine_.modLevel(id); }
    float            fxLevel(int id)   const { return engine_.fxLevel(id); }
    guraph::Engine::FxType fxType(int id) const { return engine_.fxTypeForId(id); }
```

- [ ] **Step 4: テストが通ることを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20 && ./build/Source/core/tests/guraph_tests "Phase 3-5a" --reporter compact 2>&1 | tail -5`
Expected: PASS

- [ ] **Step 5: コミット**

```bash
git add Source/engine/Engine.h Source/engine/tests/EngineTests.cpp Source/PluginProcessor.h
git commit -m "feat: Phase 3-5a PluginProcessor に level/FX type getter を委譲"
```

---

## Task 4: SculptGeometry に純粋計算関数

**Files:**
- Modify: `Source/ui/SculptGeometry.h`（純粋関数追加）
- Test: `Source/ui/tests/SculptGeometryTests.cpp`

**Interfaces:**
- Produces: `guraph::sculpt::lumpScale(float pulse) -> float`
- Produces: `guraph::sculpt::modTwist(float level) -> float`（rad、±π/4）
- Produces: `guraph::sculpt::hsvToRgb(float h, float s, float v) -> Vec3`（rgb 各 [0,1]）
- Produces: `guraph::sculpt::fxBaseColor(int type0to4) -> Vec3`（type: 0=Bitcrush…4=Stutter）

- [ ] **Step 1: 失敗テストを書く**

`Source/ui/tests/SculptGeometryTests.cpp` の末尾に追加（include は既存の `#include "Source/ui/SculptGeometry.h"` を想定; 未確認なら確認して追記）:

```cpp
TEST_CASE("Phase 3-5a: lumpScale maps pulse to scale") {
    using namespace guraph::sculpt;
    REQUIRE(lumpScale(0.0f) == 1.0f);
    REQUIRE(lumpScale(1.0f) == Approx(1.5f).epsilon(0.001f));
}

TEST_CASE("Phase 3-5a: modTwist maps bipolar level to +-pi/4") {
    using namespace guraph::sculpt;
    constexpr float kPi = 3.14159265358979323846f;
    REQUIRE(modTwist(0.5f) == Approx(0.0f).epsilon(0.001f));
    REQUIRE(modTwist(1.0f) == Approx(kPi * 0.25f).epsilon(0.001f));
    REQUIRE(modTwist(0.0f) == Approx(-kPi * 0.25f).epsilon(0.001f));
}

TEST_CASE("Phase 3-5a: hsvToRgb converts red and green") {
    using namespace guraph::sculpt;
    const Vec3 red  = hsvToRgb(0.0f, 1.0f, 1.0f);
    REQUIRE(red.x == Approx(1.0f).epsilon(0.001f));
    REQUIRE(red.y == Approx(0.0f).epsilon(0.001f));
    const Vec3 green = hsvToRgb(1.0f / 3.0f, 1.0f, 1.0f);
    REQUIRE(green.y == Approx(1.0f).epsilon(0.001f));
}

TEST_CASE("Phase 3-5a: fxBaseColor is distinct per type") {
    using namespace guraph::sculpt;
    const Vec3 a = fxBaseColor(0);   // Bitcrush
    const Vec3 b = fxBaseColor(1);   // Delay
    REQUIRE(std::fabs(a.x - b.x) + std::fabs(a.y - b.y) + std::fabs(a.z - b.z)
            > 0.01f);
}
```

※ `Approx` を使う場合、`#include <catch2/catch_approx.hpp>` または既存テストが `catch_test_macros.hpp` 経由で使えるか確認。既存 `SculptGeometryTests.cpp` の冒頭 include を読み、未対応なら `#include <catch2/catch_approx.hpp>` を追記するステップを Step 3 に含める。

- [ ] **Step 2: テストが失敗することを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20`
Expected: FAIL / コンパイルエラー（`lumpScale` 等未定義）

- [ ] **Step 3: 最小実装**

`Source/ui/tests/SculptGeometryTests.cpp` の冒頭 include ブロックに、未対応なら追加:

```cpp
#include <catch2/catch_approx.hpp>
```

`Source/ui/SculptGeometry.h` の `} // namespace guraph::sculpt`（`:79`）の直前、`pickNearestLump` の後に純粋関数を追加:

```cpp
// Phase 3-5a: pure reactive mappings (audio level -> visual param). Kept
// here (JUCE-free) so the math is unit-tested; SculptView's renderOpenGL
// just applies the returned values to its matrices/uniforms.

// Lump scale from a smoothed pulse in [0,1]. Max +50% at full pulse.
inline float lumpScale(float pulse) {
    return 1.0f + 0.5f * pulse;
}

// Z-axis twist (radians) from a modulator level in [0,1] (bipolar 0.5 centre).
// Range: +-pi/4 so the LFO period reads as a gentle rotation.
inline float modTwist(float level) {
    constexpr float kPi = 3.14159265358979323846f;
    return (level - 0.5f) * 2.0f * (kPi * 0.25f);
}

// HSV (h in [0,1) wraps, s/v in [0,1]) to RGB. Standard algorithm; pure.
inline Vec3 hsvToRgb(float h, float s, float v) {
    h = h - std::floor(h);   // wrap
    const float c = v * s;
    const float x = c * (1.0f - std::fabs(std::fmod(h * 6.0f, 2.0f) - 1.0f));
    const float m = v - c;
    float r = 0, g = 0, b = 0;
    if      (h < 1.0f / 6.0f) { r = c; g = x; }
    else if (h < 2.0f / 6.0f) { r = x; g = c; }
    else if (h < 3.0f / 6.0f) { g = c; b = x; }
    else if (h < 4.0f / 6.0f) { g = x; b = c; }
    else if (h < 5.0f / 6.0f) { r = x; b = c; }
    else                      { r = c; b = x; }
    return { r + m, g + m, b + m };
}

// Phase 3-5a FX base colour by type index (0=Bitcrush,1=Delay,2=Comb,
// 3=RingMod,4=Stutter). Low saturation (~0.35) to honour the Gantz Graf
// white/grey aesthetic; SculptView modulates value by fxLevel. Returns
// the fully-converted RGB.
inline Vec3 fxBaseColor(int type0to4) {
    // Hue table (h in turns): red-orange, blue, green, purple, yellow.
    constexpr float kHues[5] = { 0.04f, 0.60f, 0.33f, 0.78f, 0.14f };
    const int i = (type0to4 >= 0 && type0to4 < 5) ? type0to4 : 0;
    return hsvToRgb(kHues[i], 0.35f, 1.0f);
}
```

- [ ] **Step 4: テストが通ることを確認**

Run: `cmake --build build --target guraph_tests -j 2>&1 | grep -vE "warning:|In file included|note:" | tail -20 && ./build/Source/core/tests/guraph_tests "Phase 3-5a" --reporter compact 2>&1 | tail -5`
Expected: PASS

- [ ] **Step 5: コミット**

```bash
git add Source/ui/SculptGeometry.h Source/ui/tests/SculptGeometryTests.cpp
git commit -m "feat: Phase 3-5a SculptGeometry に reactive 純粋計算関数を追加"
```

---

## Task 5: SculptView を per-lump pulse_/twist_ 化（Slot 膨張 / Mod 捻り）

**Files:**
- Modify: `Source/ui/SculptView.h`（`Lump` に `pulse_`/`twist_`、全体 `pulse_` 廃止）
- Modify: `Source/ui/SculptView.cpp`（`renderOpenGL`, `lumpCentreWorld`）
- Test: ビルド確認（描画層は純粋関数で覆えないため、Task 4 が計算を担保）

**Interfaces:**
- Consumes: `PluginProcessor::slotLevel/modLevel`（Task 3）、`guraph::sculpt::lumpScale/modTwist`（Task 4）

- [ ] **Step 1: Lump に per-lump 状態を追加**

`Source/ui/SculptView.h` の `Lump` 構造体（`voiceSub` の直後、Task 3-fix で追加した行の後）に追加:

```cpp
        // Phase 3-5a: per-lump smoothed reactive state (scale/twist). Driven
        // from the module's Engine level each render frame.
        float pulse_ = 0.0f;
        float twist_ = 0.0f;
```

※ 既存の全体 `float pulse_ = 0.0f;` メンバ（SculptView private）は**ここでは削除しない**。Step 3 で `lumpCentreWorld`/`renderOpenGL` の `pulse_` 参照を per-lump 化した後に削除する（先に削除すると、未置換の参照がコンパイルエラーになるため）。

- [ ] **Step 2: lumpCentreWorld を per-lump pulse_ 化**

`Source/ui/SculptView.cpp` の `lumpCentreWorld`（`:137-149`）の `const float s = 1.0f * (1.0f + 0.5f * pulse_);` を、その lump の pulse を使うように**置き換え**:

```cpp
guraph::sculpt::Vec3 SculptView::lumpCentreWorld(int lumpIndex) const
{
    // Match the renderer's rotation*scale so the centre tracks the lump on
    // screen as the camera orbits/pulses. (mat is column-major.)
    const auto rot = juce::Matrix3D<float>::rotation(
        juce::Vector3D<float>(cameraPitch_, cameraYaw_, 0.0f));
    const auto& m = rot.mat;
    const float s = guraph::sculpt::lumpScale(lumps_[lumpIndex].pulse_);   // Phase 3-5a: per-lump
    const auto& off = lumps_[lumpIndex].offset;
    return { s * (m[0]*off.x + m[4]*off.y + m[8]*off.z),
             s * (m[1]*off.x + m[5]*off.y + m[9]*off.z),
             0.0f };
}
```

- [ ] **Step 3: renderOpenGL を per-lump 化**

`Source/ui/SculptView.cpp` の `renderOpenGL`（`:369-452`）を以下に**置き換え**。要点: ① 先頭の全体 `pulse_` smoothing を削除、② ループ外の全体 `scale`/`rot` を廃止し per-lump で構築、③ 各 lump で level を load し smoothing、④ MVP に per-lump scale と z 回転を乗せる。色は本タスクでは Slot=白/Mod=白ベース（FX 色と Mod 色相は Task 6）。

```cpp
void SculptView::renderOpenGL()
{
    using namespace juce::gl;
    const int w = getWidth(), h = getHeight();
    glViewport(0, 0, w, h);
    glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
    glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);

    if (!shader_ || lumps_.empty()) return;

    const float aspect = (h > 0) ? static_cast<float>(w) / static_cast<float>(h) : 1.0f;
    const float fov = guraph::sculpt::kFov, nearP = 0.1f, farP = 100.0f;
    const float t = nearP * std::tan(fov * 0.5f);
    const float r = t * aspect;
    const auto proj = juce::Matrix3D<float>::fromFrustum(-r, r, -t, t, nearP, farP);
    auto baseView = juce::Matrix3D<float>();
    baseView.mat[14] = -guraph::sculpt::kViewDist;
    const auto camRot = juce::Matrix3D<float>::rotation(
                            juce::Vector3D<float>(cameraPitch_, cameraYaw_, 0.0f));

    shader_->use();

    for (int li = 0; li < static_cast<int>(lumps_.size()); ++li)
    {
        auto& lump = lumps_[li];
        physicsStep(lump, 0.016f, li);

        // Phase 3-5a: read this module's level and smooth into pulse_/twist_.
        // Slot -> pulse (scale), Modulator -> twist (z rotation). FX handled
        // in Task 6 (colour + brightness); here it just pulses like a slot.
        float target = 0.0f;
        if      (lump.moduleKind == 0) target = processor_.slotLevel(lump.moduleId);
        else if (lump.moduleKind == 1) target = processor_.modLevel(lump.moduleId);
        else if (lump.moduleKind == 2) target = processor_.fxLevel(lump.moduleId);
        lump.pulse_ += (std::min(1.0f, target) - lump.pulse_) * 0.2f;
        if (lump.moduleKind == 1) {
            const float mt = processor_.modLevel(lump.moduleId);
            const float want = guraph::sculpt::modTwist(mt);
            lump.twist_ += (want - lump.twist_) * 0.2f;
        }

        float verts[12 * 3];
        for (int i = 0; i < 12; ++i)
        {
            verts[i * 3]     = lump.masses[i].pos.x;
            verts[i * 3 + 1] = lump.masses[i].pos.y;
            verts[i * 3 + 2] = lump.masses[i].pos.z;
        }
        glBindBuffer(GL_ARRAY_BUFFER, vbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(verts), verts);

        // Phase 3-5a: per-lump scale (pulse) + z rotation (twist).
        const float s = guraph::sculpt::lumpScale(lump.pulse_);
        auto scale = juce::Matrix3D<float>();
        scale.mat[0] = s; scale.mat[5] = s; scale.mat[10] = s;
        const auto twist = juce::Matrix3D<float>::rotation(
                               juce::Vector3D<float>(0.0f, 0.0f, lump.twist_));

        auto modelTrans = juce::Matrix3D<float>();
        modelTrans.mat[12] = lump.offset.x;
        modelTrans.mat[13] = lump.offset.y;
        modelTrans.mat[14] = lump.offset.z + 0.0f;
        const auto mvp = proj * baseView * camRot * scale * twist * modelTrans;

        glUniformMatrix4fv(locMVP_, 1, GL_FALSE, mvp.mat);
        if (li == draggedLump_ && removeOnRelease_)
            glUniform3f(locColor_, 1.0f, 0.3f, 0.3f);   // tearing off
        else
            glUniform3f(locColor_, 1.0f, 1.0f, 1.0f);   // Task 6 overrides FX/Mod colour

        glEnableVertexAttribArray(locPos_);
        glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
        glDrawElements(GL_LINES, static_cast<GLsizei>(kIcoEdges.size()),
                       GL_UNSIGNED_INT, nullptr);
        glDisableVertexAttribArray(locPos_);

        // Phase 3-4a: core marker (yellow dot at lump centre).
        const float origin[3] = { 0.0f, 0.0f, 0.0f };
        glBindBuffer(GL_ARRAY_BUFFER, vbo_);
        glBufferSubData(GL_ARRAY_BUFFER, 0, sizeof(origin), origin);
        auto coreTrans = juce::Matrix3D<float>();
        coreTrans.mat[12] = lump.offset.x;
        coreTrans.mat[13] = lump.offset.y;
        coreTrans.mat[14] = lump.offset.z;
        const auto coreMvp = proj * baseView * camRot * coreTrans;
        glUniformMatrix4fv(locMVP_, 1, GL_FALSE, coreMvp.mat);
        glUniform3f(locColor_, 1.0f, 1.0f, 0.0f);
        glEnableVertexAttribArray(locPos_);
        glVertexAttribPointer(locPos_, 3, GL_FLOAT, GL_FALSE, 0, nullptr);
        glPointSize(10.0f);
        glDrawArrays(GL_POINTS, 0, 1);
        glDisableVertexAttribArray(locPos_);
    }

    // Phase 3-4a: weld detection (unchanged) — omitted here for brevity; the
    // existing weld loop at the tail of renderOpenGL stays as-is.
    // [実装者: 既存の weld 検出ループ（:454- 以下）はそのまま残すこと]
}
```

※ 実装者への注意: 上記は weld 検出ループ（元 `:454-` 以降、`for (int i = ... moduleKind != 1 ...`）を含まない簡略表示。**既存の weld ループは削除せずそのまま残す**。`renderOpenGL` の置換は「先頭の pulse smoothing 〜 core marker ループ終端」まで。weld ループ以降は変更なし。

Step 1 で延期した全体 `pulse_` メンバをここで削除: `Source/ui/SculptView.h` の private メンバ `float pulse_ = 0.0f;`（カメラ/マウス状態の近く）を**削除**（これで `pulse_` を参照するのは Lump の per-lump 版のみになり、コンパイルが通る）。

- [ ] **Step 4: ビルド確認（Standalone）**

Run: `cmake --build build --target GURAPH_Standalone -j 2>&1 | grep -vE "warning:|In file included|note:|^\s*[~^]|deprecated" | tail -25`
Expected: `[100%] Built target GURAPH_Standalone`（SculptView.cpp のコンパイル + 全体 `pulse_` 削除後のリンク成功）

- [ ] **Step 5: 全テスト再実行**

Run: `./build/Source/core/tests/guraph_tests --reporter compact 2>&1 | tail -3`
Expected: "All tests passed"（regression なきこと）

- [ ] **Step 6: コミット**

```bash
git add Source/ui/SculptView.h Source/ui/SculptView.cpp
git commit -m "feat: Phase 3-5a SculptView を per-lump pulse/twist 化（Slot 膨張・Mod 捻り）"
```

---

## Task 6: FX 明度パルス + 種別色、Modulator 色相シフト

**Files:**
- Modify: `Source/ui/SculptView.cpp`（`renderOpenGL` の color 計算を SculptGeometry 純粋関数経由に）
- Test: ビルド確認 + 手動

**Interfaces:**
- Consumes: `ProcessorProcessor::fxLevel/fxType/modLevel`（Task 3）、`guraph::sculpt::fxBaseColor/hsvToRgb`（Task 4）

- [ ] **Step 1: renderOpenGL の color 分岐を実装**

`Source/ui/SculptView.cpp` の Task 5 で書いた `renderOpenGL` 内、color 設定箇所:

```cpp
        if (li == draggedLump_ && removeOnRelease_)
            glUniform3f(locColor_, 1.0f, 0.3f, 0.3f);   // tearing off
        else
            glUniform3f(locColor_, 1.0f, 1.0f, 1.0f);
```

を以下に**置き換え**（tearing 以外は per-module 色: FX=種別色×明度パルス、Modulator=色相シフト、Slot=白）:

```cpp
        if (li == draggedLump_ && removeOnRelease_) {
            glUniform3f(locColor_, 1.0f, 0.3f, 0.3f);   // tearing off
        } else {
            // Phase 3-5a: per-module colour. FX = base colour modulated by
            // brightness pulse; Modulator = hue shifts with its level;
            // Slot = neutral white.
            guraph::sculpt::Vec3 col{ 1.0f, 1.0f, 1.0f };
            if (lump.moduleKind == 2) {   // FX
                const auto t = processor_.fxType(lump.moduleId);
                const int idx = static_cast<int>(t) - 1;   // Bitcrush=1..Stutter=5 -> 0..4
                col = guraph::sculpt::fxBaseColor(idx);
                const float b = 0.5f + 0.5f * lump.pulse_;   // brightness pulse
                col.x *= b; col.y *= b; col.z *= b;
            } else if (lump.moduleKind == 1) {   // Modulator
                const float lvl = processor_.modLevel(lump.moduleId);
                // Hue from level (0.5 -> neutral, sweeps as LFO moves).
                col = guraph::sculpt::hsvToRgb(lvl, 0.4f, 1.0f);
            }
            glUniform3f(locColor_, col.x, col.y, col.z);
        }
```

- [ ] **Step 2: ビルド確認**

Run: `cmake --build build --target GURAPH_Standalone -j 2>&1 | grep -vE "warning:|In file included|note:|^\s*[~^]|deprecated" | tail -25`
Expected: `[100%] Built target GURAPH_Standalone`

- [ ] **Step 3: 全テスト再実行**

Run: `./build/Source/core/tests/guraph_tests --reporter compact 2>&1 | tail -3`
Expected: "All tests passed"

- [ ] **Step 4: コミット**

```bash
git add Source/ui/SculptView.cpp
git commit -m "feat: Phase 3-5a FX 種別色+明度パルス・Modulator 色相シフトを追加"
```

- [ ] **Step 5: 手動確認（ユーザー環境）**

アプリ起動: `open build/Source/GURAPH_artefacts/Debug/Standalone/GuRaph.app`
確認項目:
- 鳴いている Slot lump が膨らむ（音量に追従）
- Modulator lump が回る（LFO 周期で z 回転）+ 色が振れる
- FX lump が明るさ脈動 + 種別で色が違う（Bitcrush=赤橙、Delay=青、Comb=緑、RingMod=紫、Stutter=黄）
- 停止中の lump は動かない（level=0）

---

## 完了後のクリーンアップ（任意・別 commit）

- `PluginProcessor` の `outputRms` が未使用になった場合、`processBlock` の RMS 計算と atomic を削除（spec §3.4 で当面残置としたが、3-5a 移行後にクリーンアップ可）。`CanvasView` の `outputRms` 読みは CanvasView 自体がデッドコード（Phase 3-fix）なので影響なし。

---

## テスト・検証まとめ

- 単体テスト（Catch2）: per-slot RMS、modulator level、fx RMS、fxTypeForId、lumpScale、modTwist、hsvToRgb、fxBaseColor
- ビルド: `guraph_tests` + `GURAPH_Standalone`
- 手動: 上記 Task 6 Step 5 の確認項目

全タスク完了後、HANDOVER.md を Phase 3-5a 完了時点に更新し、次（3-5b 形状分け）へ。
