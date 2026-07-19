#include <catch2/catch_test_macros.hpp>
#include <algorithm>
#include <cmath>
#include <vector>
#include "Source/dsp/Modulator.h"
#include "Source/core/Dejavu.h"
using namespace guraph;

TEST_CASE("Modulator: LFO sine outputs [0,1], centred at 0.5") {
    Dejavu dj(42);
    Modulator m(dj, 0);
    m.prepare(48000.0);
    m.setType(Modulator::Type::LfoSine);
    m.setSyncMode(Modulator::SyncMode::Free);
    m.setRateHz(1.0f);
    m.setDepth(1.0f);

    float mn = 1.0f, mx = 0.0f, sum = 0.0f;
    const int n = 48000;
    for (int i = 0; i < n; ++i) {
        const float v = m.process(120.0);
        mn = std::min(mn, v);
        mx = std::max(mx, v);
        sum += v;
    }
    REQUIRE(mx > 0.9f);
    REQUIRE(mn < 0.1f);
    REQUIRE(sum / n > 0.45f);
    REQUIRE(sum / n < 0.55f);
}

TEST_CASE("Modulator: depth=0 emits 0.5 (no modulation)") {
    Dejavu dj(42);
    Modulator m(dj, 0);
    m.prepare(48000.0);
    m.setType(Modulator::Type::LfoSine);
    m.setDepth(0.0f);
    for (int i = 0; i < 100; ++i)
        REQUIRE(m.process(120.0) == 0.5f);
}

TEST_CASE("Modulator: S&H holds a value across one period") {
    // 100 Hz @ 48k => 480-sample hold period. The first ~479 outputs after a
    // fresh sample must be identical (staircase), proving the hold.
    Dejavu dj(42);
    Modulator m(dj, 0);
    m.prepare(48000.0);
    m.setType(Modulator::Type::SampleHold);
    m.setSyncMode(Modulator::SyncMode::Free);
    m.setRateHz(100.0f);
    m.setDepth(1.0f);

    // Burn one period so the first dejavu sample is captured, then read the
    // next period — it must be constant within it.
    for (int i = 0; i < 480; ++i) m.process(120.0);
    std::vector<float> buf(479);
    for (auto& v : buf) v = m.process(120.0);
    for (float v : buf) REQUIRE(v == buf[0]);
}

TEST_CASE("Modulator: render is deterministic (a==b)") {
    auto renderOnce = []() {
        Dejavu dj(42);
        Modulator m(dj, 0);
        m.prepare(48000.0);
        m.setType(Modulator::Type::LfoSine);
        m.setRateHz(4.0f);
        m.setDepth(0.8f);
        std::vector<float> out(2000);
        for (auto& v : out) v = m.process(140.0);
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("Modulator: S&H is deterministic (a==b, via Dejavu)") {
    auto renderOnce = []() {
        Dejavu dj(42);
        Modulator m(dj, 0);
        m.prepare(48000.0);
        m.setType(Modulator::Type::SampleHold);
        m.setRateHz(50.0f);
        m.setDepth(1.0f);
        std::vector<float> out(2000);
        for (auto& v : out) v = m.process(120.0);
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}
