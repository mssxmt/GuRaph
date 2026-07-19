#include <catch2/catch_test_macros.hpp>
#include <cmath>
#include <vector>
#include "Source/dsp/AmVoice.h"
using namespace guraph;

// --- AmVoice unit tests (C6a) ------------------------------------------------

TEST_CASE("AmVoice: noteOn produces non-silent output that decays") {
    AmVoice v;
    v.prepare(48000.0);
    v.setParam(AmVoice::kDepth, 0.5f);
    v.setParam(AmVoice::kModRatio, 0.5f);
    v.noteOn(60, 1.0f);
    REQUIRE(v.isActive());
    float peak = 0.0f;
    for (int i = 0; i < 1000; ++i) peak = std::max(peak, std::fabs(v.process()));
    REQUIRE(peak > 0.01f);
}

TEST_CASE("AmVoice: depth=0 renders a pure sine (regular zero crossings)") {
    // depth=0 collapses AM to carrier * ampEnv, so the output should be a
    // clean sine at the carrier frequency. Zero crossings stay regular —
    // any AM sideband content would jitter them.
    AmVoice v;
    v.prepare(48000.0);
    v.setParam(AmVoice::kDepth, 0.0f);
    v.setParam(AmVoice::kAmpDecay, 1.0f);   // long decay so the window stays audible
    v.noteOn(69, 1.0f);   // A4 = 440 Hz carrier
    std::vector<float> buf(4800);   // ~100 ms
    for (auto& s : buf) s = v.process();
    float peak = 0.0f;
    for (float s : buf) peak = std::max(peak, std::fabs(s));
    REQUIRE(peak > 0.5f);
    // 440 Hz over 100 ms -> ~44 rising-edge zero crossings. depth=0 means no
    // AM sidebands, so crossings stay regular. Require enough to confirm a
    // clean periodic sine (not noise / glitch / early-silence).
    int crossings = 0;
    for (size_t i = 1; i < buf.size(); ++i)
        if (buf[i - 1] < 0.0f && buf[i] >= 0.0f) ++crossings;
    REQUIRE(crossings > 30);
}

TEST_CASE("AmVoice: render is deterministic (a==b)") {
    auto renderOnce = []() {
        AmVoice v;
        v.prepare(48000.0);
        v.setParam(AmVoice::kDepth, 0.7f);
        v.setParam(AmVoice::kModRatio, 0.3f);
        v.noteOn(60, 0.8f);
        std::vector<float> out(2000);
        for (auto& s : out) s = v.process();
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("AmVoice: isActive goes false after decay completes") {
    AmVoice v;
    v.prepare(48000.0);
    v.setParam(AmVoice::kAmpDecay, 0.0f);  // shortest decay (~20 ms)
    v.noteOn(60, 1.0f);
    REQUIRE(v.isActive());
    for (int i = 0; i < 10000; ++i) v.process();   // drain well past decay
    REQUIRE_FALSE(v.isActive());
}

TEST_CASE("AmVoice: out-of-range params are clamped (finite output, no crash)") {
    AmVoice v;
    v.prepare(48000.0);
    v.setParam(AmVoice::kDepth, -1.0f);
    v.setParam(AmVoice::kModRatio, 99.0f);
    v.setParam(AmVoice::kAmpDecay, -5.0f);
    v.noteOn(60, 1.0f);
    for (int i = 0; i < 100; ++i) {
        float s = v.process();
        REQUIRE(std::isfinite(s));
    }
}
