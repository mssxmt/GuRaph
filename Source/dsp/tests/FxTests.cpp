#include <catch2/catch_test_macros.hpp>
#include <algorithm>
#include <cmath>
#include <vector>
#include "Source/dsp/Fx.h"
#include "Source/dsp/FmVoice.h"
#include "Source/engine/Engine.h"
using namespace guraph;

// --- Bitcrush unit tests -----------------------------------------------------

TEST_CASE("Bitcrush: 1-bit quantizes to {-1,0,1} per sample (no decimation)") {
    Bitcrush bc;
    bc.prepare(48000.0);
    bc.setParam(Bitcrush::kBits, 0.0f);   // 1 bit -> q = 1
    bc.setParam(Bitcrush::kRate, 0.0f);   // rateDiv = 1, hold every sample
    std::vector<float> in{ -0.9f, -0.4f, 0.4f, 0.9f };
    bc.process(in.data(), (int)in.size());
    REQUIRE(in[0] == -1.0f);
    REQUIRE(in[1] ==  0.0f);
    REQUIRE(in[2] ==  0.0f);
    REQUIRE(in[3] ==  1.0f);
}

TEST_CASE("Bitcrush: zero in -> zero out") {
    Bitcrush bc;
    bc.prepare(48000.0);
    bc.setParam(Bitcrush::kBits, 0.0f);
    bc.setParam(Bitcrush::kRate, 0.5f);
    std::vector<float> buf(64, 0.0f);
    bc.process(buf.data(), (int)buf.size());
    for (float v : buf) REQUIRE(v == 0.0f);
}

TEST_CASE("Bitcrush: rate div holds the first captured sample across the interval") {
    Bitcrush bc;
    bc.prepare(48000.0);
    bc.setParam(Bitcrush::kBits, 0.0f);   // 1 bit -> {-1,0,1}
    bc.setParam(Bitcrush::kRate, 1.0f);   // 33-sample hold
    // All -0.4 (-> 0 quantized) except the very first sample +0.9 (-> +1).
    std::vector<float> buf(40, -0.4f);
    buf[0] = 0.9f;
    bc.process(buf.data(), (int)buf.size());
    // The first 33 outputs (indices 0..32) must reflect the held +0.9 -> +1;
    // at index 33 a new hold boundary captures -0.4 -> 0.
    REQUIRE(buf[0]  == 1.0f);
    REQUIRE(buf[1]  == 1.0f);
    REQUIRE(buf[32] == 1.0f);
    REQUIRE(buf[33] == 0.0f);
}

TEST_CASE("Bitcrush: out-of-range params are clamped (no crash)") {
    Bitcrush bc;
    bc.prepare(48000.0);
    bc.setParam(Bitcrush::kBits, -5.0f);   // -> 0 -> 1 bit
    bc.setParam(Bitcrush::kRate, 99.0f);   // -> 1 -> max hold
    std::vector<float> in{ 0.5f, -0.5f };
    bc.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

TEST_CASE("Bitcrush: output stays in [-1,1] for hot input") {
    Bitcrush bc;
    bc.prepare(48000.0);
    bc.setParam(Bitcrush::kBits, 0.0f);
    bc.setParam(Bitcrush::kRate, 0.0f);
    std::vector<float> in{ -5.0f, -2.0f, 2.0f, 5.0f };
    bc.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

TEST_CASE("Bitcrush: high bit depth is near-transparent (16 bit)") {
    Bitcrush bc;
    bc.prepare(48000.0);
    bc.setParam(Bitcrush::kBits, 1.0f);   // 16 bit
    bc.setParam(Bitcrush::kRate, 0.0f);   // no hold
    // 16-bit quantum ~= 3e-5; a full-scale sine-ish sample should come back
    // within a few quantization steps, not crushed to {-1,0,1}.
    std::vector<float> in{ 0.3f, -0.7f, 0.55f };
    std::vector<float> ref = in;
    bc.process(in.data(), (int)in.size());
    for (size_t i = 0; i < in.size(); ++i)
        REQUIRE(std::fabs(in[i] - ref[i]) < 1e-3f);
}

// --- Engine FX integration (C2a) ---------------------------------------------

static void render(Engine& e, float* dst, int total, int blockSize) {
    for (int i = 0; i < total; i += blockSize)
        e.process(dst + i, std::min(blockSize, total - i));
}

TEST_CASE("C2a: no FX renders deterministically (a==b, regression)") {
    auto renderOnce = []() {
        Engine e;
        e.prepare(48000.0, 512);
        e.loadDefaultPattern();
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("C2a: Bitcrush in the chain changes the render") {
    auto renderWith = [](bool fxOn) {
        Engine e;
        e.prepare(48000.0, 512);
        e.loadDefaultPattern();
        if (fxOn) {
            e.setFx(0, Engine::FxType::Bitcrush);
            e.setFxParam(0, Bitcrush::kBits, 0.1f);   // coarse
            e.setFxParam(0, Bitcrush::kRate, 0.3f);
        }
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    const auto clean   = renderWith(false);
    const auto crushed = renderWith(true);
    bool differ = false;
    for (size_t i = 0; i < clean.size(); ++i)
        if (clean[i] != crushed[i]) { differ = true; break; }
    REQUIRE(differ);
}

TEST_CASE("C2a: Bitcrush render is deterministic (a==b)") {
    auto renderOnce = []() {
        Engine e;
        e.prepare(48000.0, 512);
        e.loadDefaultPattern();
        e.setFx(0, Engine::FxType::Bitcrush);
        e.setFxParam(0, Bitcrush::kBits, 0.2f);
        e.setFxParam(0, Bitcrush::kRate, 0.4f);
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("C2a: Bitcrush render is blockSize-independent") {
    auto renderAt = [](int blockSize) {
        Engine e;
        e.prepare(48000.0, blockSize);
        e.loadDefaultPattern();
        e.setFx(0, Engine::FxType::Bitcrush);
        e.setFxParam(0, Bitcrush::kBits, 0.2f);
        e.setFxParam(0, Bitcrush::kRate, 0.4f);
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), blockSize);
        return out;
    };
    const auto ref = renderAt(512);
    for (int bs : {1, 64, 128, 256, 1000, 1024, 2048}) {
        INFO("blockSize = " << bs);
        REQUIRE(renderAt(bs) == ref);
    }
}

TEST_CASE("C2a: setFx None removes the effect (back to clean)") {
    Engine e;
    e.prepare(48000.0, 512);
    e.loadDefaultPattern();
    e.setFx(0, Engine::FxType::Bitcrush);
    e.setFx(0, Engine::FxType::None);
    REQUIRE(e.fx(0) == nullptr);
}
