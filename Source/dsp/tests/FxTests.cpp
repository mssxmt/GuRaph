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

// --- Delay unit tests (C2b) --------------------------------------------------

TEST_CASE("Delay: zero in -> zero out") {
    Delay d; d.prepare(48000.0);
    d.setParam(Delay::kTime, 0.5f);
    d.setParam(Delay::kFeedback, 0.5f);
    d.setParam(Delay::kMix, 1.0f);
    std::vector<float> buf(256, 0.0f);
    d.process(buf.data(), (int)buf.size());
    for (float v : buf) REQUIRE(v == 0.0f);
}

TEST_CASE("Delay: kMix=1 kFeedback=0 emits a 1-sample echo") {
    Delay d; d.prepare(48000.0);
    d.setParam(Delay::kTime, 0.0f);      // delaySamples = 1
    d.setParam(Delay::kFeedback, 0.0f);
    d.setParam(Delay::kMix, 1.0f);
    std::vector<float> buf(8, 0.0f);
    buf[0] = 0.5f;
    d.process(buf.data(), (int)buf.size());
    // writeIdx starts at 0; sample 0 reads buf[(0-1+SIZE)%SIZE] = 0 -> output 0,
    // then writes 0.5 into slot 0. Sample 1 reads slot 0 = 0.5 -> echo.
    // feedback=0 so the echo is not re-circulated (no further copy).
    REQUIRE(buf[0] == 0.0f);
    REQUIRE(buf[1] == 0.5f);
    REQUIRE(buf[2] == 0.0f);
}

TEST_CASE("Delay: out-of-range params are clamped (no crash)") {
    Delay d; d.prepare(48000.0);
    d.setParam(Delay::kTime, -1.0f);
    d.setParam(Delay::kFeedback, 5.0f);
    d.setParam(Delay::kMix, -3.0f);
    std::vector<float> in{0.5f, -0.5f};
    d.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

TEST_CASE("Delay: output in [-1,1] for hot input + feedback") {
    Delay d; d.prepare(48000.0);
    d.setParam(Delay::kTime, 0.0f);
    d.setParam(Delay::kFeedback, 1.0f);  // -> 0.95
    d.setParam(Delay::kMix, 1.0f);
    std::vector<float> in(2048, 0.99f);
    d.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

// --- Comb unit tests (C2b) ---------------------------------------------------

TEST_CASE("Comb: zero in -> zero out") {
    Comb c; c.prepare(48000.0);
    c.setParam(Comb::kFreq, 0.5f);
    c.setParam(Comb::kFeedback, 0.9f);
    std::vector<float> buf(256, 0.0f);
    c.process(buf.data(), (int)buf.size());
    for (float v : buf) REQUIRE(v == 0.0f);
}

TEST_CASE("Comb: out-of-range params are clamped (no crash)") {
    Comb c; c.prepare(48000.0);
    c.setParam(Comb::kFreq, -1.0f);
    c.setParam(Comb::kFeedback, 5.0f);
    std::vector<float> in{0.5f, -0.5f};
    c.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

TEST_CASE("Comb: output in [-1,1] for hot input + high feedback") {
    Comb c; c.prepare(48000.0);
    c.setParam(Comb::kFreq, 0.3f);
    c.setParam(Comb::kFeedback, 1.0f);  // -> 0.99
    std::vector<float> in(4096, 0.95f);
    c.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

// --- RingMod unit tests (C2b) ------------------------------------------------

TEST_CASE("RingMod: depth=0 is bit-identical to input (dry)") {
    RingMod r; r.prepare(48000.0);
    r.setParam(RingMod::kFreq, 0.5f);
    r.setParam(RingMod::kDepth, 0.0f);
    std::vector<float> in{-0.7f, 0.3f, 0.9f, -0.1f};
    std::vector<float> ref = in;
    r.process(in.data(), (int)in.size());
    REQUIRE(in == ref);
}

TEST_CASE("RingMod: zero in -> zero out") {
    RingMod r; r.prepare(48000.0);
    r.setParam(RingMod::kDepth, 1.0f);
    std::vector<float> buf(64, 0.0f);
    r.process(buf.data(), (int)buf.size());
    for (float v : buf) REQUIRE(v == 0.0f);
}

TEST_CASE("RingMod: out-of-range params are clamped (no crash)") {
    RingMod r; r.prepare(48000.0);
    r.setParam(RingMod::kFreq, -1.0f);
    r.setParam(RingMod::kDepth, 5.0f);
    std::vector<float> in{0.5f, -0.5f};
    r.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

TEST_CASE("RingMod: output in [-1,1] for full-depth hot input") {
    RingMod r; r.prepare(48000.0);
    r.setParam(RingMod::kFreq, 0.5f);
    r.setParam(RingMod::kDepth, 1.0f);
    std::vector<float> in(512, 0.95f);
    r.process(in.data(), (int)in.size());
    for (float v : in) { REQUIRE(v >= -1.0f); REQUIRE(v <= 1.0f); }
}

// --- Stutter unit tests (C2b) ------------------------------------------------

TEST_CASE("Stutter: capture phase is dry, repeat phase replays") {
    Stutter s; s.prepare(48000.0);
    s.setParam(Stutter::kInterval, 0.0f);  // L = 32
    std::vector<float> buf(64);
    for (int i = 0; i < 64; ++i) buf[i] = static_cast<float>(i);
    s.process(buf.data(), (int)buf.size());
    for (int i = 0; i < 32; ++i)
        REQUIRE(buf[i] == static_cast<float>(i));       // capture: dry pass-through
    for (int i = 32; i < 64; ++i)
        REQUIRE(buf[i] == static_cast<float>(i - 32));  // repeat: captured buffer
}

TEST_CASE("Stutter: zero in -> zero out") {
    Stutter s; s.prepare(48000.0);
    s.setParam(Stutter::kInterval, 0.5f);
    std::vector<float> buf(512, 0.0f);
    s.process(buf.data(), (int)buf.size());
    for (float v : buf) REQUIRE(v == 0.0f);
}

TEST_CASE("Stutter: out-of-range params are clamped (no crash)") {
    Stutter s; s.prepare(48000.0);
    s.setParam(Stutter::kInterval, -1.0f);  // -> 32
    std::vector<float> in(64, 0.3f);
    s.process(in.data(), (int)in.size());
    // First window is capture (dry); interval=32 so first sample passes through.
    REQUIRE(in[0] == 0.3f);
}

// --- Engine FX integration (C2b) --------------------------------------------

template <typename Setup>
static std::vector<float> renderWithFx(Engine::FxType type, Setup setup,
                                       int total, int blockSize) {
    Engine e;
    e.prepare(48000.0, blockSize);
    e.loadDefaultPattern();
    e.setFx(0, type);
    setup(e);
    e.requestPlay(true);
    std::vector<float> out(total);
    render(e, out.data(), total, blockSize);
    return out;
}

TEST_CASE("C2b: Delay render is deterministic and blockSize-independent") {
    auto setup = [](Engine& e) {
        e.setFxParam(0, Delay::kTime, 0.3f);
        e.setFxParam(0, Delay::kFeedback, 0.4f);
        e.setFxParam(0, Delay::kMix, 0.5f);
    };
    auto at = [&](int bs) { return renderWithFx(Engine::FxType::Delay, setup, 96000, bs); };
    const auto ref = at(512);
    REQUIRE(at(512) == ref);  // a==b
    for (int bs : {1, 64, 128, 256, 1000, 1024, 2048}) {
        INFO("blockSize = " << bs);
        REQUIRE(at(bs) == ref);
    }
}

TEST_CASE("C2b: Comb render is deterministic and blockSize-independent") {
    auto setup = [](Engine& e) {
        e.setFxParam(0, Comb::kFreq, 0.4f);
        e.setFxParam(0, Comb::kFeedback, 0.7f);
    };
    auto at = [&](int bs) { return renderWithFx(Engine::FxType::Comb, setup, 96000, bs); };
    const auto ref = at(512);
    REQUIRE(at(512) == ref);  // a==b
    for (int bs : {1, 64, 128, 256, 1000, 1024, 2048}) {
        INFO("blockSize = " << bs);
        REQUIRE(at(bs) == ref);
    }
}

TEST_CASE("C2b: RingMod render is deterministic and blockSize-independent") {
    auto setup = [](Engine& e) {
        e.setFxParam(0, RingMod::kFreq, 0.5f);
        e.setFxParam(0, RingMod::kDepth, 0.8f);
    };
    auto at = [&](int bs) { return renderWithFx(Engine::FxType::RingMod, setup, 96000, bs); };
    const auto ref = at(512);
    REQUIRE(at(512) == ref);  // a==b
    for (int bs : {1, 64, 128, 256, 1000, 1024, 2048}) {
        INFO("blockSize = " << bs);
        REQUIRE(at(bs) == ref);
    }
}

TEST_CASE("C2b: Stutter render is deterministic and blockSize-independent") {
    auto setup = [](Engine& e) {
        e.setFxParam(0, Stutter::kInterval, 0.5f);
    };
    auto at = [&](int bs) { return renderWithFx(Engine::FxType::Stutter, setup, 96000, bs); };
    const auto ref = at(512);
    REQUIRE(at(512) == ref);  // a==b
    for (int bs : {1, 64, 128, 256, 1000, 1024, 2048}) {
        INFO("blockSize = " << bs);
        REQUIRE(at(bs) == ref);
    }
}

TEST_CASE("C2b: each insert FX changes the render vs clean") {
    auto renderClean = []() {
        Engine e; e.prepare(48000.0, 512); e.loadDefaultPattern(); e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), 96000, 512);
        return out;
    };
    const auto clean = renderClean();

    auto checkDiff = [&](Engine::FxType type, auto setup) {
        auto out = renderWithFx(type, setup, 96000, 512);
        bool differ = false;
        for (size_t i = 0; i < clean.size(); ++i)
            if (clean[i] != out[i]) { differ = true; break; }
        REQUIRE(differ);
    };
    checkDiff(Engine::FxType::Delay, [](Engine& e){
        e.setFxParam(0, Delay::kTime, 0.3f);
        e.setFxParam(0, Delay::kFeedback, 0.4f);
        e.setFxParam(0, Delay::kMix, 0.6f);
    });
    checkDiff(Engine::FxType::Comb, [](Engine& e){
        e.setFxParam(0, Comb::kFreq, 0.4f);
        e.setFxParam(0, Comb::kFeedback, 0.7f);
    });
    checkDiff(Engine::FxType::RingMod, [](Engine& e){
        e.setFxParam(0, RingMod::kFreq, 0.5f);
        e.setFxParam(0, RingMod::kDepth, 0.8f);
    });
    checkDiff(Engine::FxType::Stutter, [](Engine& e){
        e.setFxParam(0, Stutter::kInterval, 0.5f);
    });
}
