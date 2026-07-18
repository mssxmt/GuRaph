# GuRaph Phase 1 Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** セミモジュラー・グリッチコアグルーブボックス GuRaph の骨格 — FM シンセ 1 基 + Rhythm シーケンサー(確率/パラメータロック/ポリメーター)+ 最小ノードキャンバス UI で「音が出て踊れる」状態を作る。

**Architecture:** 4 層構成(コア DSP = JUCE 非依存ヘッダオンリー / エンジン = セミモジュラールーティング / 状態 = atomic・lock-free / UI = juce::Component キャンバス)。シーケンサーは「時刻付きイベントを発行するノード」として実装し、ステップグリッドはその一形態とする。全乱数はシード決定性。

**Tech Stack:** JUCE 8.0.13 (FetchContent), C++17, CMake, Catch2 v3.7.1。macOS 14+ / arm64。FORMATS: Standalone + VST3(ビルド検証のみ)。参照実装: `../drum-synth`(GuRove)。

**設計ドキュメント:** `docs/plans/2026-07-18-guraph-design.md`(承認済み)

---

## 全体構成(Phase 1 終了時のファイルツリー)

```
GuRaph/
  CMakeLists.txt
  Source/
    PluginProcessor.h/.cpp      # JUCE AudioProcessor — Engine をホスト
    PluginEditor.h/.cpp         # CanvasView をホスト
    core/                       # JUCE 非依存
      Rng.h                     # xorshift32 決定性乱数
      Event.h                   # NoteEvent + ParamLock
      Transport.h               # BPM・beat/sample 変換・ブロック進行
      tests/ (RngTests.cpp, TransportTests.cpp)
    seq/
      RhythmSeq.h               # Phase1 の主役: 確率 + Pロック + ポリメーター
      tests/ (RhythmSeqTests.cpp)
    dsp/
      AdEnvelope.h              # AD エンベロープ(amp / pitch 兼用)
      FmVoice.h                 # 4op FM + tanh ウェーブシェイパー
      tests/ (AdEnvelopeTests.cpp, FmVoiceTests.cpp)
    engine/
      Engine.h                  # slot(1基) → master、イベントディスパッチ
      tests/ (EngineTests.cpp)
    ui/
      CanvasView.h/.cpp         # ノード + 接続線 + トランスポート描画
  Source/core/tests/CMakeLists.txt  # guraph_tests 実行ファイル(全テスト集約)
```

**規約(全タスク共通):**
- コア/DSP/seq/engine は **ヘッダオンリー・JUCE 非依存**(GuRove 方式)。`#include <cstdint>` 等標準ライブラリのみ。
- 音声スレッドコードでのアロケーション・ロック禁止。固定長配列を使う。
- コードコメントは英語。テスト名は振る舞いを記述(`"emits no event when probability is zero"`)。
- コミットメッセージは Why を書く。Co-Authored-By 禁止(ユーザールール)。

---

### Task 1: プロジェクト骨格(CMake + 空プラグインがビルドできる)

**Files:**
- Create: `CMakeLists.txt`
- Create: `Source/PluginProcessor.h`, `Source/PluginProcessor.cpp`
- Create: `Source/PluginEditor.h`, `Source/PluginEditor.cpp`
- Create: `.gitignore`(`build*/`, `.DS_Store`)

**Step 1: CMakeLists.txt を作成**

GuRove の `../drum-synth/CMakeLists.txt` を参照しつつ最小構成で書く:

```cmake
cmake_minimum_required(VERSION 3.22)
project(GURAPH VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(APPLE)
    set(CMAKE_OSX_ARCHITECTURES "arm64" CACHE STRING "" FORCE)
    set(CMAKE_OSX_DEPLOYMENT_TARGET "14.0" CACHE STRING "" FORCE)
endif()

include(FetchContent)
FetchContent_Declare(JUCE
    GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
    GIT_TAG        8.0.13
    GIT_SHALLOW    TRUE)
FetchContent_MakeAvailable(JUCE)

juce_add_plugin(GURAPH
    PRODUCT_NAME              "GuRaph"
    COMPANY_NAME              "GuRoveAudio"
    BUNDLE_ID                 "com.groveaudio.guraph"
    PLUGIN_MANUFACTURER_CODE  Grve
    PLUGIN_CODE               Grp1
    FORMATS                   Standalone VST3
    IS_SYNTH                  TRUE
    NEEDS_MIDI_INPUT          TRUE
)

target_sources(GURAPH PRIVATE
    Source/PluginProcessor.cpp
    Source/PluginEditor.cpp
    Source/ui/CanvasView.cpp
)
target_include_directories(GURAPH PRIVATE Source)
target_compile_definitions(GURAPH PUBLIC
    JUCE_WEB_BROWSER=0 JUCE_USE_CURL=0 JUCE_VST3_CAN_REPLACE_VST2=0)
target_link_libraries(GURAPH PRIVATE
    juce::juce_audio_utils juce::juce_dsp
    PUBLIC juce::juce_recommended_config_flags juce::juce_recommended_warning_flags)

enable_testing()
add_subdirectory(Source/core/tests)
```

**Step 2: 空の Processor/Editor を作成**

`PluginProcessor` は無音を出す最小 `juce::AudioProcessor` 実装。`PluginEditor` は黒背景 + "GuRaph" テキストのみ。`Source/ui/CanvasView.cpp` は空ファイル + ダミー実装で作っておく(Task 9 で本実装)。GuRove の `Source/PluginProcessor.h` の構造(processBlock / prepareToPlay / getStateInformation スタブ)を参考にする。

**Step 3: テスト骨格を作成**

`Source/core/tests/CMakeLists.txt`:

```cmake
cmake_minimum_required(VERSION 3.22)
include(FetchContent)
FetchContent_Declare(Catch2
    GIT_REPOSITORY https://github.com/catchorg/Catch2.git
    GIT_TAG        v3.7.1
    GIT_SHALLOW    TRUE)
FetchContent_MakeAvailable(Catch2)

add_executable(guraph_tests
    RngTests.cpp
)
target_include_directories(guraph_tests PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/../../..)
target_link_libraries(guraph_tests PRIVATE Catch2::Catch2WithMain)
add_test(NAME guraph_tests COMMAND guraph_tests)
```

`RngTests.cpp` は一旦 `TEST_CASE("placeholder") { SUCCEED(); }` を置く。

**Step 4: ビルド確認**

Run: `cmake -B build -DCMAKE_BUILD_TYPE=Debug && cmake --build build --target GURAPH_Standalone guraph_tests -j`
Expected: 両ターゲットがエラーなくビルド完了。`build/GURAPH_artefacts/Debug/Standalone/GuRaph.app` が生成される。

**Step 5: Commit**

```bash
git add -A && git commit -m "chore: JUCE 8 プロジェクト骨格(Standalone+VST3+Catch2)"
```

---

### Task 2: Rng — シード決定性乱数(全ランダム要素の土台)

**Files:**
- Create: `Source/core/Rng.h`
- Modify: `Source/core/tests/RngTests.cpp`(placeholder を置換)

**Step 1: 失敗するテストを書く**

```cpp
#include <catch2/catch_test_macros.hpp>
#include "Source/core/Rng.h"

TEST_CASE("same seed produces identical sequence") {
    guraph::Rng a{42}, b{42};
    for (int i = 0; i < 100; ++i)
        REQUIRE(a.nextFloat() == b.nextFloat());
}
TEST_CASE("nextFloat stays in [0,1)") {
    guraph::Rng r{7};
    for (int i = 0; i < 10000; ++i) {
        float v = r.nextFloat();
        REQUIRE(v >= 0.0f); REQUIRE(v < 1.0f);
    }
}
TEST_CASE("different seeds diverge") {
    guraph::Rng a{1}, b{2};
    REQUIRE(a.nextFloat() != b.nextFloat());
}
```

**Step 2: 失敗確認** — Run: `cmake --build build --target guraph_tests -j && ./build/Source/core/tests/guraph_tests`
Expected: コンパイルエラー(Rng.h 不在)。

**Step 3: 最小実装** — `Source/core/Rng.h`:

```cpp
#pragma once
#include <cstdint>
namespace guraph {
// xorshift32: deterministic, allocation-free, good enough for musical randomness
class Rng {
public:
    explicit Rng(uint32_t seed) : state_(seed != 0 ? seed : 1u) {}
    uint32_t next() {
        state_ ^= state_ << 13; state_ ^= state_ >> 17; state_ ^= state_ << 5;
        return state_;
    }
    float nextFloat() { return static_cast<float>(next() >> 8) / 16777216.0f; }
private:
    uint32_t state_;
};
} // namespace guraph
```

**Step 4: パス確認** — 同コマンド。Expected: All tests passed。

**Step 5: Commit** — `git commit -m "feat: シード決定性 xorshift32 乱数(Dejavu・確率トリガーの土台)"`

---

### Task 3: Event + Transport — 時刻付きイベントモデルとクロック

**Files:**
- Create: `Source/core/Event.h`, `Source/core/Transport.h`
- Create: `Source/core/tests/TransportTests.cpp`(guraph_tests に追加)

**Step 1: 失敗するテストを書く**

```cpp
#include <catch2/catch_test_macros.hpp>
#include <catch2/catch_approx.hpp>
#include "Source/core/Transport.h"
using Catch::Approx;

TEST_CASE("advance converts block samples to beat range at 120bpm/48kHz") {
    guraph::Transport t;
    t.prepare(48000.0);
    t.setBpm(120.0);       // 1 beat = 0.5s = 24000 samples
    t.play();
    auto r = t.advance(24000);
    REQUIRE(r.startBeat == Approx(0.0));
    REQUIRE(r.endBeat   == Approx(1.0));
    r = t.advance(12000);
    REQUIRE(r.startBeat == Approx(1.0));
    REQUIRE(r.endBeat   == Approx(1.5));
}
TEST_CASE("beatToSampleOffset maps beat inside block to sample position") {
    guraph::Transport t;
    t.prepare(48000.0); t.setBpm(120.0); t.play();
    auto r = t.advance(24000);            // block covers beats [0,1)
    REQUIRE(t.beatToSampleOffset(r, 0.5) == 12000);
}
TEST_CASE("does not advance while stopped") {
    guraph::Transport t;
    t.prepare(48000.0); t.setBpm(120.0);
    auto r = t.advance(24000);
    REQUIRE(r.endBeat == Approx(0.0));
}
```

**Step 2: 失敗確認** — コンパイルエラー。

**Step 3: 最小実装**

`Source/core/Event.h`:

```cpp
#pragma once
#include <cstdint>
#include <array>
namespace guraph {
struct ParamLock { uint32_t paramId = 0; float value = 0.0f; };

// One sequencer-emitted note. Fixed-size plock array keeps it RT-safe.
struct NoteEvent {
    int   sampleOffset = 0;   // position within current block
    int   note         = 60;  // MIDI note number
    float velocity     = 1.0f;
    std::array<ParamLock, 4> plocks{};
    int   plockCount   = 0;
};
} // namespace guraph
```

`Source/core/Transport.h`:

```cpp
#pragma once
namespace guraph {
struct BeatRange { double startBeat = 0.0, endBeat = 0.0; };

class Transport {
public:
    void prepare(double sampleRate) { sampleRate_ = sampleRate; positionBeats_ = 0.0; }
    void setBpm(double bpm) { bpm_ = bpm; }
    double bpm() const { return bpm_; }
    void play() { playing_ = true; }
    void stop() { playing_ = false; positionBeats_ = 0.0; }
    bool isPlaying() const { return playing_; }

    BeatRange advance(int numSamples) {
        BeatRange r{positionBeats_, positionBeats_};
        if (!playing_) return r;
        const double beatsPerSample = bpm_ / 60.0 / sampleRate_;
        r.endBeat = positionBeats_ + beatsPerSample * numSamples;
        positionBeats_ = r.endBeat;
        return r;
    }
    int beatToSampleOffset(const BeatRange& r, double beat) const {
        const double samplesPerBeat = sampleRate_ * 60.0 / bpm_;
        return static_cast<int>((beat - r.startBeat) * samplesPerBeat + 0.5);
    }
private:
    double sampleRate_ = 48000.0, bpm_ = 120.0, positionBeats_ = 0.0;
    bool playing_ = false;
};
} // namespace guraph
```

**Step 4: パス確認、Step 5: Commit** — `git commit -m "feat: 時刻付きイベントモデルと Transport(ステップグリッド非依存の時間基盤)"`

---

### Task 4: RhythmSeq — 確率 + パラメータロック + ポリメーター

Phase 1 の音楽性の核。テストを厚めに書く。

**Files:**
- Create: `Source/seq/RhythmSeq.h`
- Create: `Source/seq/tests/RhythmSeqTests.cpp`(guraph_tests に追加)

**Step 1: 失敗するテストを書く**

```cpp
#include <catch2/catch_test_macros.hpp>
#include "Source/seq/RhythmSeq.h"
#include "Source/core/Transport.h"
using namespace guraph;

// Helper: run one beat range through the sequencer, collect events
static std::vector<NoteEvent> run(RhythmSeq& s, Transport& t, int numSamples) {
    std::vector<NoteEvent> out;
    auto r = t.advance(numSamples);
    s.process(r, t, [&](const NoteEvent& e) { out.push_back(e); });
    return out;
}

TEST_CASE("active step with probability 1 always fires at correct offset") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    RhythmSeq s{42};
    s.setLength(4);                        // 4 steps, default 1 step = 1/16 beat grid = 0.25 beat
    s.setStep(0, /*active*/true, /*prob*/1.0f, /*note*/36, /*vel*/1.0f);
    auto ev = run(s, t, 24000);            // beats [0,1) = steps 0..3
    REQUIRE(ev.size() == 1);
    REQUIRE(ev[0].note == 36);
    REQUIRE(ev[0].sampleOffset == 0);
}
TEST_CASE("probability 0 never fires") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    RhythmSeq s{42};
    s.setLength(4);
    s.setStep(0, true, 0.0f, 36, 1.0f);
    REQUIRE(run(s, t, 24000).empty());
}
TEST_CASE("probability 0.5 fires deterministically per seed") {
    auto countFires = [](uint32_t seed) {
        Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
        RhythmSeq s{seed};
        s.setLength(1);
        s.setStep(0, true, 0.5f, 36, 1.0f);
        int n = 0;
        for (int i = 0; i < 64; ++i) n += (int)run(s, t, 12000).size();
        return n;
    };
    REQUIRE(countFires(7) == countFires(7));       // deterministic
    int n = countFires(7);
    REQUIRE(n > 10); REQUIRE(n < 54);              // statistically ~32
}
TEST_CASE("polymeter: length 3 pattern wraps against 4/4 grid") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    RhythmSeq s{42};
    s.setLength(3);
    s.setStep(0, true, 1.0f, 36, 1.0f);    // fires on steps 0,3,6,9... of the timeline
    auto ev = run(s, t, 48000);            // beats [0,2) = 8 grid steps → pattern steps 0..7 → fires at 0,3,6
    REQUIRE(ev.size() == 3);
}
TEST_CASE("parameter lock is attached to emitted event") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    RhythmSeq s{42};
    s.setLength(4);
    s.setStep(0, true, 1.0f, 36, 1.0f);
    s.setPlock(0, /*paramId*/101, /*value*/0.75f);
    auto ev = run(s, t, 24000);
    REQUIRE(ev[0].plockCount == 1);
    REQUIRE(ev[0].plocks[0].paramId == 101);
    REQUIRE(ev[0].plocks[0].value == 0.75f);
}
TEST_CASE("event spanning multiple blocks fires exactly once") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    RhythmSeq s{42};
    s.setLength(4);
    s.setStep(2, true, 1.0f, 36, 1.0f);    // beat 0.5 = sample 12000
    int total = 0;
    for (int i = 0; i < 6; ++i) total += (int)run(s, t, 4000).size();  // 6 blocks of 4000
    REQUIRE(total == 1);
}
```

**Step 2: 失敗確認。**

**Step 3: 最小実装** — `Source/seq/RhythmSeq.h`:

```cpp
#pragma once
#include <cstdint>
#include <cmath>
#include "../core/Event.h"
#include "../core/Transport.h"
#include "../core/Rng.h"
namespace guraph {

// Rhythm sequencer node: variable length (polymeter), per-step probability,
// per-step parameter locks. Emits NoteEvents via callback — no fixed grid
// assumption leaks outside this class (design doc §3).
class RhythmSeq {
public:
    static constexpr int kMaxSteps = 64;
    static constexpr double kStepBeats = 0.25;   // 16th note grid (Phase 1)

    explicit RhythmSeq(uint32_t seed) : rng_(seed) {}

    void setLength(int n) { length_ = n; }
    void setStep(int i, bool active, float prob, int note, float vel) {
        steps_[i] = {active, prob, note, vel, steps_[i].plocks, steps_[i].plockCount};
    }
    void setPlock(int i, uint32_t paramId, float value) {
        auto& st = steps_[i];
        if (st.plockCount < 4) st.plocks[st.plockCount++] = {paramId, value};
    }

    template <typename Emit>
    void process(const BeatRange& r, const Transport& t, Emit emit) {
        // Global step index k covers grid positions in [start, end)
        long k = (long)std::ceil(r.startBeat / kStepBeats - 1e-9);
        for (; k * kStepBeats < r.endBeat - 1e-9; ++k) {
            const double beat = k * kStepBeats;
            if (beat < r.startBeat - 1e-9) continue;
            const auto& st = steps_[k % length_];
            if (!st.active) continue;
            if (rng_.nextFloat() >= st.prob) continue;
            NoteEvent e;
            e.sampleOffset = t.beatToSampleOffset(r, beat);
            e.note = st.note; e.velocity = st.vel;
            e.plocks = st.plocks; e.plockCount = st.plockCount;
            emit(e);
        }
    }
private:
    struct Step {
        bool active = false; float prob = 1.0f; int note = 36; float vel = 1.0f;
        std::array<ParamLock, 4> plocks{}; int plockCount = 0;
    };
    std::array<Step, kMaxSteps> steps_{};
    int length_ = 16;
    Rng rng_;
};
} // namespace guraph
```

注意: 「境界を跨ぐイベントの二重発火」テストが落ちたら `ceil` の epsilon 処理を疑う(Why not `floor`: ブロック開始がちょうどステップ境界のとき前ブロックで発火済みのステップを再発火させないため)。確率の乱数消費はステップ発火判定ごとに 1 回で固定 — 決定性テストの前提。

**Step 4: パス確認、Step 5: Commit** — `git commit -m "feat: RhythmSeq — 確率・Pロック・ポリメーター(Tactic 2 型の音楽的ステップ基盤)"`

---

### Task 5: AdEnvelope — AD エンベロープ

**Files:**
- Create: `Source/dsp/AdEnvelope.h`
- Create: `Source/dsp/tests/AdEnvelopeTests.cpp`

**Step 1: テスト** — attack 中に上昇し 1.0 到達、decay で指数減衰、`isActive()` が減衰完了で false、`trigger()` で再スタート、をそれぞれ検証(GuRove の `AhdcEnvelopeTests.cpp` のスタイルを参考に、sample 単位で `process()` を回して値域を assert)。

**Step 2: 失敗確認。**

**Step 3: 実装** — `prepare(sampleRate)`, `setTimes(attackSec, decaySec)`, `trigger()`, `float process()`(1 サンプル)、attack は線形、decay は指数(`level *= decayCoef`、-60dB で inactive)。約 40 行。

**Step 4: パス確認、Step 5: Commit** — `git commit -m "feat: AD エンベロープ(amp/pitch 共用)"`

---

### Task 6: FmVoice — 4op FM + ウェーブシェイパー

Gantz Graf 的金属打撃音色の核。

**Files:**
- Create: `Source/dsp/FmVoice.h`
- Create: `Source/dsp/tests/FmVoiceTests.cpp`

**Step 1: 失敗するテストを書く**

```cpp
TEST_CASE("noteOn produces non-silent output that eventually decays to silence") {
    guraph::FmVoice v;
    v.prepare(48000.0);
    v.noteOn(60, 1.0f);
    float peak = 0.0f;
    for (int i = 0; i < 4800; ++i) peak = std::max(peak, std::abs(v.process()));
    REQUIRE(peak > 0.1f);
    for (int i = 0; i < 480000 && v.isActive(); ++i) v.process();
    REQUIRE_FALSE(v.isActive());
}
TEST_CASE("output is bounded even at extreme drive") {
    guraph::FmVoice v;
    v.prepare(48000.0);
    v.setParam(guraph::FmVoice::kDrive, 1.0f);
    v.setParam(guraph::FmVoice::kFmIndex, 1.0f);
    v.noteOn(36, 1.0f);
    for (int i = 0; i < 48000; ++i) REQUIRE(std::abs(v.process()) <= 1.0f);
}
TEST_CASE("setParam via normalized id changes timbre (spectral difference)") {
    // Render 2 buffers with different fmIndex, assert they differ
    auto render = [](float idx) {
        guraph::FmVoice v; v.prepare(48000.0);
        v.setParam(guraph::FmVoice::kFmIndex, idx);
        v.noteOn(60, 1.0f);
        double sum = 0; for (int i = 0; i < 4800; ++i) sum += std::abs(v.process());
        return sum;
    };
    REQUIRE(render(0.0f) != render(0.9f));
}
TEST_CASE("pitch envelope sweeps frequency downward when enabled") {
    // Zero-crossing count in first 100ms should exceed count in last 100ms of a 1s render
    // (implementation detail left to executor: count sign changes)
}
```

**Step 2: 失敗確認。**

**Step 3: 実装** — `Source/dsp/FmVoice.h`:

- 4 オペレータ直列スタック(op3→op2→op1→carrier)。各 op: `ratio`(0.5〜8)、出力は `std::sin` 位相変調。
- パラメータは正規化 [0,1] float + `enum ParamId { kFmIndex, kRatio2, kRatio3, kDrive, kAmpDecay, kPitchAmt, kPitchDecay, kNumParams }` — **ParamId は Pロックの paramId と共通の uint32 空間**(engine 層で slot オフセットを付ける)。
- amp: AdEnvelope(attack 0.5ms 固定、decay 可変)。pitch: AdEnvelope 出力 × pitchAmt を semitone 加算。
- 出力段: `std::tanh(x * (1 + drive * 9)) `。
- `noteOn(note, vel)` で位相リセット + エンベロープトリガー。
- 約 120 行。GuRove `Source/dsp/FmModulator.h` / `SynthVoice.h` の位相蓄積イディオムを参考にする。

**Step 4: パス確認、Step 5: Commit** — `git commit -m "feat: 4op FM ボイス + tanh シェイパー(金属的打撃音色の核)"`

---

### Task 7: Engine — シーケンサー → ボイス → マスターの結線

**Files:**
- Create: `Source/engine/Engine.h`
- Create: `Source/engine/tests/EngineTests.cpp`

**Step 1: 失敗するテストを書く**

```cpp
TEST_CASE("engine renders deterministic non-silent audio when playing") {
    auto render = []() {
        guraph::Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.seq().setLength(4);
        e.seq().setStep(0, true, 1.0f, 36, 1.0f);
        e.transport().play();
        std::vector<float> out(48000);
        for (int i = 0; i < (int)out.size(); i += 512)
            e.process(out.data() + i, 512);
        return out;
    };
    auto a = render(), b = render();
    REQUIRE(a == b);                                       // seed determinism end-to-end
    float peak = 0; for (float s : a) peak = std::max(peak, std::abs(s));
    REQUIRE(peak > 0.05f);
}
TEST_CASE("plock changes voice parameter at event time") {
    // Two renders: one with plock on kFmIndex, one without → outputs differ after the step fires
}
TEST_CASE("stopped engine renders silence") { /* peak == 0 */ }
```

**Step 2: 失敗確認。**

**Step 3: 実装** — `Source/engine/Engine.h`:

- 保持: `Transport`, `RhythmSeq`(seed 42 固定でコンストラクト、後で外部化), `FmVoice`, 固定長イベントバッファ `std::array<NoteEvent, 256>`。
- `process(float* mono, int n)`: transport.advance → seq.process でイベント収集(コールバックは配列書き込み、アロケーションなし)→ sampleOffset でブロックを分割しながら `FmVoice::process()` を回し、イベント時点で plock 適用(`voice.setParam(plock.paramId, value)`)→ `noteOn`。マスターは `0.8f` ゲインのみ(Phase 1)。
- ステレオ化は PluginProcessor 側で mono → L/R コピー(Phase 1)。

**Step 4: パス確認、Step 5: Commit** — `git commit -m "feat: Engine — seq/voice/transport のサンプル正確な結線"`

---

### Task 8: PluginProcessor 統合 — Standalone で音が出る

**Files:**
- Modify: `Source/PluginProcessor.h/.cpp`

**Step 1: 実装**

- `PluginProcessor` が `Engine` を保持。`prepareToPlay` → `engine.prepare`。`processBlock` → mono レンダー + 全チャンネルコピー。
- UI スレッドとの通信: `std::atomic<bool> playRequest`, `std::atomic<float> bpmValue`, 出力 RMS を `std::atomic<float> outputRms` に書く(UI の脈動用)。processBlock 冒頭で atomic を読んで transport に反映。
- デフォルトパターンをコンストラクタで組む: kick(step 0,4,8,12 / prob 1.0)+ 金属音(step 2,7,10 / prob 0.6、fmIndex の plock 付き)— 起動即「鳴る」状態にする。

**Step 2: ビルド + 手動確認**

Run: `cmake --build build --target GURAPH_Standalone -j && open build/GURAPH_artefacts/Debug/Standalone/GuRaph.app`
Expected: 起動して 140BPM のグリッチパターンが自動再生される(Phase 1 は起動時自動再生で可)。

**Step 3: 全テスト回帰確認** — `./build/Source/core/tests/guraph_tests`
Expected: All tests passed。

**Step 4: Commit** — `git commit -m "feat: Standalone 起動で即鳴る統合(atomic 経由の UI 通信路も敷設)"`

---

### Task 9: CanvasView — 最小ノードキャンバス UI

**Files:**
- Create: `Source/ui/CanvasView.h`, `Source/ui/CanvasView.cpp`(Task 1 のダミーを置換)
- Modify: `Source/PluginEditor.h/.cpp`

**Step 1: 実装**

Phase 1 の UI 仕様(設計 §5 の最小形。OpenGL は Phase 3 — ここでは `juce::Graphics` 2D):

- **黒背景**(#000000)。ウィンドウ 900×600。
- **3 ノードを固定配置**: `SEQ`(左、回転する三角形ワイヤーフレーム)→ `FM`(中央、不規則六角形ワイヤーフレーム)→ `OUT`(右、同心円)。白〜灰 1px 線。つまみ・スライダーなし。
- **接続線**: ノード間を直線で結び、`outputRms` atomic を読んで線の輝度と FM ノードのスケールを脈動させる(`juce::Timer` 60fps + `repaint()`)。
- **操作**(Phase 1 最小限):
  - FM ノード内側を縦ドラッグ → fmIndex(atomic 経由で engine へ)
  - FM ノード外周を回転ドラッグ → drive
  - SEQ ノードをクリック → play/stop トグル
  - OUT ノード縦ドラッグ → BPM(60〜200)
- パラメータ変更は `std::atomic<float>` 群(Task 8 で敷設済みのパターンを拡張)。processBlock で読む。

**Step 2: ビルド + 手動確認**

Run: `cmake --build build --target GURAPH_Standalone -j && open ...`
Expected: 黒画面に 3 つのワイヤーフレームノード。音に同期して FM ノードが脈動。ドラッグで音色が変わり、SEQ クリックで停止/再生。

**Step 3: スクリーンショット確認** — 起動した app のスクリーンショットを撮り、黒背景 + ワイヤーフレームの美学が最低限成立しているか目視確認。

**Step 4: Commit** — `git commit -m "feat: ノードキャンバス最小 UI(音反応脈動 + 直接操作、つまみ排除)"`

---

### Task 10: VST3 ビルド検証 + 仕上げ

**Step 1:** `cmake --build build --target GURAPH_VST3 -j` — Expected: ビルド成功。
**Step 2:** 全テスト最終確認 + `pluginval` があれば `pluginval --strictness-level 5 <vst3 path>`(なければ skip、Phase 4 で導入)。
**Step 3:** `README.md` 作成(コンセプト 3 行 + ビルド/テストコマンド。GuRove README の構成を踏襲)。
**Step 4:** Commit — `git commit -m "chore: VST3 ビルド検証と README"`

---

## 検証チェックリスト(Phase 1 完了条件)

- [ ] `guraph_tests` 全パス(Rng / Transport / RhythmSeq / AdEnvelope / FmVoice / Engine)
- [ ] 同一シードで end-to-end のレンダーがバイト一致(決定性)
- [ ] Standalone 起動 → 即グリッチパターンが鳴る → ノード操作で音が変わる
- [ ] VST3 ターゲットがビルドできる
- [ ] つまみ・スライダーが 1 つも存在しない

## Phase 2 への引き継ぎメモ

- `RhythmSeq::kStepBeats` 固定(1/16)は Pulse シーケンサー導入時に駆動源注入へ置換
- Rng は Dejavu エンジン(世代リングバッファ)の内部に移設予定 — 乱数消費順序を変えるとゴールデンテストが壊れるため、Dejavu 導入時に回帰テストを張り直す
- ParamId 空間は slot 拡張時に `(slotIndex << 16) | paramId` へ
