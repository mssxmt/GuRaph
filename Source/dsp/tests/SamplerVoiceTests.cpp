#include <catch2/catch_test_macros.hpp>
#include <cmath>
#include <vector>
#include "Source/dsp/SamplerVoice.h"
using namespace guraph;

namespace {
constexpr double kPi = 3.14159265358979323846;

std::vector<float> makeSine(int n, double freq, double sr) {
    std::vector<float> buf(n);
    for (int i = 0; i < n; ++i)
        buf[i] = static_cast<float>(std::sin(2.0 * kPi * freq * i / sr));
    return buf;
}
} // namespace

TEST_CASE("SamplerVoice: noteOn plays back the buffer") {
    const auto buf = makeSine(1000, 100.0, 48000.0);
    SamplerVoice v;
    v.prepare(48000.0);
    v.setBuffer(buf.data(), (int)buf.size(), 48000.0);
    v.setParam(SamplerVoice::kAmpDecay, 1.0f);
    v.noteOn(60, 1.0f);
    REQUIRE(v.isActive());
    float peak = 0.0f;
    for (int i = 0; i < 500; ++i) peak = std::max(peak, std::fabs(v.process()));
    REQUIRE(peak > 0.5f);
}

TEST_CASE("SamplerVoice: different notes pick different slices") {
    std::vector<float> buf(1000);
    for (int i = 0; i < 500; ++i) buf[i] = 0.1f;
    for (int i = 500; i < 1000; ++i) buf[i] = 0.9f;
    SamplerVoice v;
    v.prepare(48000.0);
    v.setBuffer(buf.data(), (int)buf.size(), 48000.0);
    v.setNumSlices(2);
    v.setParam(SamplerVoice::kAmpDecay, 1.0f);

    v.noteOn(60, 1.0f);   // 60 % 2 = 0 → quiet slice
    float peak0 = 0.0f;
    for (int i = 0; i < 100; ++i) peak0 = std::max(peak0, std::fabs(v.process()));

    v.noteOn(61, 1.0f);   // 61 % 2 = 1 → loud slice
    float peak1 = 0.0f;
    for (int i = 0; i < 100; ++i) peak1 = std::max(peak1, std::fabs(v.process()));

    REQUIRE(peak1 > peak0 * 3.0f);
}

TEST_CASE("SamplerVoice: reverse reaches a late peak within a short window") {
    // Peak sits near the slice end. Reverse hits it within ~100 samples;
    // forward would need ~900.
    std::vector<float> buf(1000, 0.0f);
    buf[900] = 1.0f;
    SamplerVoice v;
    v.prepare(48000.0);
    v.setBuffer(buf.data(), (int)buf.size(), 48000.0);
    v.setParam(SamplerVoice::kReverse, 1.0f);
    v.setParam(SamplerVoice::kAmpDecay, 1.0f);
    v.noteOn(60, 1.0f);   // root → rate 1.0, single slice
    float peak = 0.0f;
    for (int i = 0; i < 100; ++i) peak = std::max(peak, std::fabs(v.process()));
    REQUIRE(peak > 0.5f);
}

TEST_CASE("SamplerVoice: forward stays silent before a late peak") {
    // Same buffer, forward: 100 samples from the start doesn't reach idx 900.
    std::vector<float> buf(1000, 0.0f);
    buf[900] = 1.0f;
    SamplerVoice v;
    v.prepare(48000.0);
    v.setBuffer(buf.data(), (int)buf.size(), 48000.0);
    v.setParam(SamplerVoice::kReverse, 0.0f);
    v.setParam(SamplerVoice::kAmpDecay, 1.0f);
    v.noteOn(60, 1.0f);
    float peak = 0.0f;
    for (int i = 0; i < 100; ++i) peak = std::max(peak, std::fabs(v.process()));
    REQUIRE(peak < 0.01f);
}

TEST_CASE("SamplerVoice: render is deterministic (a==b)") {
    const auto buf = makeSine(2000, 100.0, 48000.0);
    auto renderOnce = [&]() {
        SamplerVoice v;
        v.prepare(48000.0);
        v.setBuffer(buf.data(), (int)buf.size(), 48000.0);
        v.setParam(SamplerVoice::kAmpDecay, 0.5f);
        v.noteOn(60, 0.8f);
        std::vector<float> out(2000);
        for (auto& s : out) s = v.process();
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("SamplerVoice: out-of-range params are clamped (finite output)") {
    const auto buf = makeSine(500, 100.0, 48000.0);
    SamplerVoice v;
    v.prepare(48000.0);
    v.setBuffer(buf.data(), (int)buf.size(), 48000.0);
    v.setParam(SamplerVoice::kPitchShift, -1.0f);
    v.setParam(SamplerVoice::kReverse, 99.0f);
    v.setParam(SamplerVoice::kAmpDecay, -5.0f);
    v.noteOn(127, 1.0f);
    for (int i = 0; i < 100; ++i) {
        float s = v.process();
        REQUIRE(std::isfinite(s));
    }
}
