#include <catch2/catch_test_macros.hpp>
#include <cmath>
#include <algorithm>
#include "Source/dsp/FmVoice.h"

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
TEST_CASE("fmIndex changes timbre") {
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
    guraph::FmVoice v; v.prepare(48000.0);
    v.setParam(guraph::FmVoice::kFmIndex, 0.0f);      // pure carrier for clean zero-crossings
    v.setParam(guraph::FmVoice::kPitchAmt, 1.0f);
    v.setParam(guraph::FmVoice::kPitchDecay, 0.3f);
    v.setParam(guraph::FmVoice::kAmpDecay, 1.0f);     // long amp so signal persists
    v.noteOn(48, 1.0f);
    auto countZeroCrossings = [&](int n) {
        int c = 0; float prev = v.process();
        for (int i = 1; i < n; ++i) { float s = v.process(); if ((s >= 0) != (prev >= 0)) ++c; prev = s; }
        return c;
    };
    int early = countZeroCrossings(4800);   // first 100ms
    for (int i = 0; i < 38400; ++i) v.process();  // skip to ~1s
    int late = countZeroCrossings(4800);    // 100ms window near 1s
    REQUIRE(early > late);
}

// --- Additional coverage: velocity scaling and setParam input validation ---

TEST_CASE("velocity scales output level") {
    auto peakAt = [](float velocity) {
        guraph::FmVoice v; v.prepare(48000.0);
        v.noteOn(60, velocity);
        float peak = 0.0f;
        for (int i = 0; i < 200; ++i) peak = std::max(peak, std::abs(v.process()));
        return peak;
    };
    float peakLow = peakAt(0.3f);
    float peakHigh = peakAt(1.0f);
    REQUIRE(peakLow > 0.0f);
    REQUIRE(peakLow < peakHigh);
}
TEST_CASE("setParam with out-of-range paramId is ignored: no crash") {
    guraph::FmVoice v; v.prepare(48000.0);
    v.setParam(static_cast<uint32_t>(guraph::FmVoice::kNumParams), 0.5f);  // one past valid
    v.setParam(999999u, 0.5f);                                            // far out of range
    v.noteOn(60, 1.0f);
    for (int i = 0; i < 100; ++i) v.process();   // must not crash
    REQUIRE(true);
}
TEST_CASE("setParam clamps out-of-range values instead of using them raw") {
    guraph::FmVoice v; v.prepare(48000.0);
    v.setParam(guraph::FmVoice::kDrive, -5.0f);    // below [0,1] -> clamps to 0
    v.setParam(guraph::FmVoice::kFmIndex, 5.0f);   // above [0,1] -> clamps to 1
    v.noteOn(36, 1.0f);
    for (int i = 0; i < 48000; ++i) REQUIRE(std::abs(v.process()) <= 1.0f);
}
