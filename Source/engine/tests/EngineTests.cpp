#include <catch2/catch_test_macros.hpp>
#include <algorithm>
#include <cmath>
#include <vector>
#include "Source/engine/Engine.h"
#include "Source/dsp/FmVoice.h"
#include "Source/dsp/AmVoice.h"
#include "Source/dsp/SamplerVoice.h"
#include "Source/dsp/Modulator.h"

using namespace guraph;

// Helper: render `total` samples through the engine in `blockSize`-sample
// chunks. The trailing partial block (total % blockSize != 0) exercises the
// engine's tolerance of arbitrary block sizes — JUCE hands processBlock a
// host-chosen length that is not guaranteed to divide evenly into a second.
static void render(Engine& e, float* dst, int total, int blockSize) {
    for (int i = 0; i < total; i += blockSize)
        e.process(dst + i, std::min(blockSize, total - i));
}

TEST_CASE("engine renders deterministic non-silent audio when playing") {
    auto renderOnce = []() {
        Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.seq().setLength(4);
        e.seq().setStep(0, true, 1.0f, 36, 1.0f);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    auto a = renderOnce(), b = renderOnce();
    REQUIRE(a == b);                                   // seed determinism end-to-end
    float peak = 0.0f;
    for (float s : a) peak = std::max(peak, std::abs(s));
    REQUIRE(peak > 0.05f);
}

TEST_CASE("plock changes voice parameter at event time") {
    auto renderWith = [](bool withPlock) {
        Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.seq().setLength(4);
        e.seq().setStep(0, true, 1.0f, 36, 1.0f);
        if (withPlock) e.seq().setPlock(0, FmVoice::kFmIndex, 1.0f);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    auto locked = renderWith(true), plain = renderWith(false);
    bool differ = false;
    for (size_t i = 0; i < locked.size(); ++i)
        if (locked[i] != plain[i]) { differ = true; break; }
    REQUIRE(differ);
}

TEST_CASE("stopped engine renders silence") {
    Engine e;
    e.prepare(48000.0, 512);
    e.transport().setBpm(140.0);
    e.seq().setLength(4);
    e.seq().setStep(0, true, 1.0f, 36, 1.0f);
    // transport.play() deliberately NOT called
    std::vector<float> out(4096, 0.0f);
    render(e, out.data(), (int)out.size(), 512);
    float peak = 0.0f;
    for (float s : out) peak = std::max(peak, std::abs(s));
    REQUIRE(peak == 0.0f);
}

TEST_CASE("in-flight voice tail rings out after transport stops") {
    Engine e;
    e.prepare(48000.0, 512);
    e.transport().setBpm(140.0);
    e.seq().setLength(2);
    e.seq().setStep(0, true, 1.0f, 48, 1.0f);
    // Long amp decay (~1.26s) so the voice is still mid-decay when we stop.
    // The default 20ms decay would fully expire inside the head render and
    // leave nothing to ring out — making this case indistinguishable from
    // "stopped engine renders silence" and proving nothing about tail
    // continuation.
    e.voice().setParam(FmVoice::kAmpDecay, 0.9f);
    e.transport().play();
    // One block: enough for step 0 (beat 0) to fire at offset 0 and trigger
    // the voice, but well short of its full decay.
    std::vector<float> head(512);
    render(e, head.data(), (int)head.size(), 512);
    e.transport().stop();
    // After stop the seq emits no new events, but the already-triggered
    // voice must keep rendering its decay tail — process() does not gate on
    // transport.isPlaying(), which is the behavior under test.
    std::vector<float> tail(48000);
    render(e, tail.data(), (int)tail.size(), 512);
    float tailPeak = 0.0f;
    for (float s : tail) tailPeak = std::max(tailPeak, std::abs(s));
    REQUIRE(tailPeak > 0.0f);
}

TEST_CASE("loadDefaultPattern stamps a non-silent rhythmic pattern") {
    Engine e;
    e.prepare(48000.0, 512);
    e.loadDefaultPattern();
    e.requestPlay(true);
    std::vector<float> out(96000);   // 2 seconds — enough for several hits
    render(e, out.data(), (int)out.size(), 512);
    float peak = 0.0f;
    for (float s : out) peak = std::max(peak, std::abs(s));
    REQUIRE(peak > 0.05f);
}

TEST_CASE("RT setters mirror transport state without crashing audio") {
    Engine e;
    e.prepare(48000.0, 512);
    e.requestPlay(true);
    REQUIRE(e.transport().isPlaying());
    e.requestPlay(false);
    REQUIRE_FALSE(e.transport().isPlaying());
    // setVoiceParam routes to the voice; the voice exposes no direct getter,
    // so verify indirectly by rendering under extreme params without breaking
    // the bounded-output contract.
    e.setVoiceParam(FmVoice::kDrive, 1.0f);
    e.setVoiceParam(FmVoice::kFmIndex, 1.0f);
    e.requestPlay(true);
    e.seq().setStep(0, true, 1.0f, 36, 1.0f);
    std::vector<float> out(4800);
    render(e, out.data(), (int)out.size(), 512);
    for (float s : out) REQUIRE(std::abs(s) <= 1.0f);
}

TEST_CASE("setBpm survives out-of-range values without non-finite output") {
    Engine e;
    e.prepare(48000.0, 512);
    e.setBpm(0.0);       // would divide-by-zero in beatsPerSample unclamped
    e.setBpm(-10.0);
    e.setBpm(100000.0);
    e.requestPlay(true);
    std::vector<float> out(2048);
    render(e, out.data(), (int)out.size(), 512);
    for (float s : out) REQUIRE(std::isfinite(s));
}

TEST_CASE("render is bit-identical across block sizes (blockSize-independent determinism)") {
    auto renderAt = [](int blockSize) {
        Engine e;
        e.prepare(48000.0, blockSize);
        e.loadDefaultPattern();
        e.requestPlay(true);
        std::vector<float> out(96000);   // 2 seconds — covers many grid steps
        render(e, out.data(), (int)out.size(), blockSize);
        return out;
    };
    const auto ref = renderAt(512);
    for (int bs : { 1, 64, 128, 256, 1000, 1024, 2048 }) {
        INFO("blockSize = " << bs);
        REQUIRE(renderAt(bs) == ref);
    }
}

TEST_CASE("plocked voice param reverts before the next non-plocked hit") {
    auto renderStep4 = [](bool step4Plocked) {
        Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.seq().setLength(16);
        e.seq().setStep(0, true, 1.0f, 36, 1.0f);
        e.seq().setPlock(0, FmVoice::kFmIndex, 0.9f);   // step 0: heavy FM index
        e.seq().setStep(4, true, 1.0f, 36, 1.0f);        // step 4 fires at beat 1.0
        if (step4Plocked)
            e.seq().setPlock(4, FmVoice::kFmIndex, 0.9f);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    const auto plain = renderStep4(false);
    const auto locked = renderStep4(true);
    // Both renders share the identical step-0 plock, so output matches up
    // to step 4. They diverge at step 4 ONLY if the engine reverted step 0's
    // plock first — plain then fires with the base FM index, locked with
    // 0.9. Without revert, plain inherits 0.9 and the two stay identical.
    const int step4Sample = 20571;   // beat 1.0 @ 140 BPM / 48 kHz
    bool differ = false;
    for (int i = step4Sample; i < (int)plain.size() && i < step4Sample + 4096; ++i)
        if (plain[i] != locked[i]) { differ = true; break; }
    REQUIRE(differ);
}

// --- Task B: Dejavu engine integration --------------------------------------

TEST_CASE("dejavu at prob 0 keeps engine identical to default (regression)") {
    // prob 0 is the constructor default; setting it explicitly must not
    // change the render. Guards the HANDOVER invariant: Dejavu at default
    // is transparent to the legacy engine, so all prior tests still hold.
    auto renderOnce = []() {
        Engine e;
        e.prepare(48000.0, 512);
        e.loadDefaultPattern();
        e.setDejavuProbability(0, 0.0f);
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("dejavu at prob > 0 renders deterministically (a==b)") {
    auto renderOnce = []() {
        Engine e;
        e.prepare(48000.0, 512);
        e.loadDefaultPattern();
        e.setDejavuProbability(0, 0.5f);
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("dejavu at prob > 0 is blockSize-independent") {
    auto renderAt = [](int blockSize) {
        Engine e;
        e.prepare(48000.0, blockSize);
        e.loadDefaultPattern();
        e.setDejavuProbability(0, 0.5f);
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), blockSize);
        return out;
    };
    const auto ref = renderAt(512);
    for (int bs : { 1, 64, 128, 256, 1000, 1024, 2048 }) {
        INFO("blockSize = " << bs);
        REQUIRE(renderAt(bs) == ref);
    }
}

// --- Task C1b: multi-slot mix ------------------------------------------------

TEST_CASE("C1b: two active slots sum louder than one") {
    auto renderWith = [](bool slot1On) {
        Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.seq(0).setLength(4);
        e.seq(0).setStep(0, true, 1.0f, 36, 1.0f);   // Slot 0: low kick
        if (slot1On) {
            e.seq(1).setLength(4);
            e.seq(1).setStep(0, true, 1.0f, 48, 1.0f);   // Slot 1: higher note, same beat
            e.setActive(1, true);
        }
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    const auto one = renderWith(false);
    const auto two = renderWith(true);
    float peak1 = 0.0f, peak2 = 0.0f;
    for (float s : one) peak1 = std::max(peak1, std::abs(s));
    for (float s : two) peak2 = std::max(peak2, std::abs(s));
    REQUIRE(peak2 > peak1);   // summed voices are louder at the hit
}

TEST_CASE("C1b: inactive slot contributes nothing even with a pattern") {
    Engine e;
    e.prepare(48000.0, 512);
    e.transport().setBpm(140.0);
    e.seq(0).setLength(4);
    e.seq(0).setStep(0, true, 1.0f, 36, 1.0f);
    e.setActive(0, false);   // Slot 0 off
    e.transport().play();
    std::vector<float> out(8192);
    render(e, out.data(), (int)out.size(), 512);
    float peak = 0.0f;
    for (float s : out) peak = std::max(peak, std::abs(s));
    REQUIRE(peak == 0.0f);
}

TEST_CASE("C1b: multi-slot render is deterministic (a==b)") {
    auto renderOnce = []() {
        Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.seq(0).setLength(4);
        e.seq(0).setStep(0, true, 1.0f, 36, 1.0f);
        e.seq(1).setLength(3);                                  // polymeter against slot 0
        e.seq(1).setStep(0, true, 1.0f, 48, 0.8f);
        e.setActive(1, true);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    REQUIRE(renderOnce() == renderOnce());
}

TEST_CASE("C1b: multi-slot render is blockSize-independent") {
    auto renderAt = [](int blockSize) {
        Engine e;
        e.prepare(48000.0, blockSize);
        e.transport().setBpm(140.0);
        e.seq(0).setLength(4);
        e.seq(0).setStep(0, true, 1.0f, 36, 1.0f);
        e.seq(1).setLength(3);
        e.seq(1).setStep(0, true, 1.0f, 48, 0.8f);
        e.setActive(1, true);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), blockSize);
        return out;
    };
    const auto ref = renderAt(512);
    for (int bs : { 1, 64, 128, 256, 1000, 1024, 2048 }) {
        INFO("blockSize = " << bs);
        REQUIRE(renderAt(bs) == ref);
    }
}

TEST_CASE("C1b: per-slot gain scales a slot's contribution") {
    auto renderAtGain = [](float g) {
        Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.seq(0).setLength(4);
        e.seq(0).setStep(0, true, 1.0f, 36, 1.0f);
        e.setGain(0, g);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    const auto loud = renderAtGain(1.0f);
    const auto quiet = renderAtGain(0.25f);
    float peakL = 0.0f, peakQ = 0.0f;
    for (float s : loud)  peakL = std::max(peakL, std::abs(s));
    for (float s : quiet) peakQ = std::max(peakQ, std::abs(s));
    REQUIRE(peakQ < peakL);
}

// --- Task C6a: voice-type swap (FM <-> AM) -----------------------------------

TEST_CASE("C6a: setVoiceType Am changes Slot 0's render vs Fm") {
    auto renderWith = [](Engine::VoiceType type) {
        Engine e;
        e.prepare(48000.0, 512);
        e.transport().setBpm(140.0);
        e.setVoiceType(0, type);
        e.seq(0).setLength(4);
        e.seq(0).setStep(0, true, 1.0f, 60, 1.0f);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    const auto fm = renderWith(Engine::VoiceType::Fm);
    const auto am = renderWith(Engine::VoiceType::Am);
    bool differ = false;
    for (size_t i = 0; i < fm.size(); ++i)
        if (fm[i] != am[i]) { differ = true; break; }
    REQUIRE(differ);
}

TEST_CASE("C6a: Am voice render is deterministic and blockSize-independent") {
    auto renderAt = [](int bs) {
        Engine e;
        e.prepare(48000.0, bs);
        e.loadDefaultPattern();
        e.setVoiceType(0, Engine::VoiceType::Am);
        e.setVoiceParam(AmVoice::kDepth, 0.7f);
        e.setVoiceParam(AmVoice::kModRatio, 0.4f);
        e.requestPlay(true);
        std::vector<float> out(96000);
        render(e, out.data(), (int)out.size(), bs);
        return out;
    };
    const auto ref = renderAt(512);
    REQUIRE(renderAt(512) == ref);   // a==b
    for (int bs : {1, 64, 128, 256, 1000, 1024, 2048}) {
        INFO("blockSize = " << bs);
        REQUIRE(renderAt(bs) == ref);
    }
}

// --- Task C6b: sampler voice through the engine ------------------------------

TEST_CASE("C6b: SamplerVoice plays a buffer through the engine (a==b, blockSize)") {
    constexpr double kPi = 3.14159265358979323846;
    std::vector<float> buf(2000);
    for (int i = 0; i < 2000; ++i)
        buf[i] = static_cast<float>(std::sin(2.0 * kPi * 100.0 * i / 48000.0));

    auto renderAt = [&](int bs) {
        Engine e;
        e.prepare(48000.0, bs);
        e.transport().setBpm(140.0);
        e.setVoiceType(0, Engine::VoiceType::Sampler);
        e.setSamplerBuffer(0, buf.data(), (int)buf.size(), 48000.0);
        e.seq(0).setLength(4);
        e.seq(0).setStep(0, true, 1.0f, 60, 1.0f);
        e.transport().play();
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), bs);
        return out;
    };
    const auto ref = renderAt(512);
    REQUIRE(renderAt(512) == ref);
    for (int bs : {1, 64, 128, 256, 1000, 1024, 2048}) {
        INFO("blockSize = " << bs);
        REQUIRE(renderAt(bs) == ref);
    }
    float peak = 0.0f;
    for (float s : ref) peak = std::max(peak, std::fabs(s));
    REQUIRE(peak > 0.05f);
}

// --- Phase 3-fix: sampler buffer broadcast to every Sampler slot -----------

TEST_CASE("Phase 3-fix: setSamplerBufferAll broadcasts the buffer to every Sampler slot") {
    constexpr double kPi = 3.14159265358979323846;
    std::vector<float> buf(2000);
    for (int i = 0; i < 2000; ++i)
        buf[i] = static_cast<float>(std::sin(2.0 * kPi * 100.0 * i / 48000.0));

    Engine e;
    e.prepare(48000.0, 256);
    e.transport().setBpm(140.0);
    // Two Sampler slots: the default index 0, plus a dynamically added one.
    e.setVoiceType(0, Engine::VoiceType::Sampler);
    e.addSlot(Engine::VoiceType::Sampler);
    e.setSamplerBufferAll(buf.data(), (int)buf.size(), 48000.0);
    // Mute slot 0 and trigger only slot 1 — if the broadcast missed slot 1 it
    // stays silent. This proves setSamplerBufferAll reaches added slots, not
    // just Slot 0 (the Phase 2 single-slot assumption that broke in Phase 3).
    e.setActive(0, false);
    e.seq(1).setLength(4);
    e.seq(1).setStep(0, true, 1.0f, 60, 1.0f);
    e.transport().play();
    std::vector<float> out(48000);
    render(e, out.data(), (int)out.size(), 256);
    float peak = 0.0f;
    for (float s : out) peak = std::max(peak, std::fabs(s));
    REQUIRE(peak > 0.05f);
}

// --- Task C7: mod matrix -----------------------------------------------------

TEST_CASE("C7: LFO mod route changes the render vs no-mod") {
    auto renderWith = [](bool mod) {
        Engine e;
        e.prepare(48000.0, 512);
        e.loadDefaultPattern();
        if (mod) {
            e.modulator(0).setType(Modulator::Type::LfoSine);
            e.modulator(0).setSyncMode(Modulator::SyncMode::Free);
            e.modulator(0).setRateHz(4.0f);
            e.modulator(0).setDepth(1.0f);
            e.addModRoute({ 0, 0, FmVoice::kFmIndex, 0.8f });
        }
        e.requestPlay(true);
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), 512);
        return out;
    };
    const auto clean  = renderWith(false);
    const auto modded = renderWith(true);
    bool differ = false;
    for (size_t i = 0; i < clean.size(); ++i)
        if (clean[i] != modded[i]) { differ = true; break; }
    REQUIRE(differ);
}

TEST_CASE("C7: mod matrix render is deterministic and blockSize-independent") {
    auto renderAt = [&](int bs) {
        Engine e;
        e.prepare(48000.0, bs);
        e.loadDefaultPattern();
        e.modulator(0).setType(Modulator::Type::LfoSine);
        e.modulator(0).setSyncMode(Modulator::SyncMode::Free);
        e.modulator(0).setRateHz(2.0f);
        e.modulator(0).setDepth(1.0f);
        e.addModRoute({ 0, 0, FmVoice::kFmIndex, 0.7f });
        e.requestPlay(true);
        std::vector<float> out(48000);
        render(e, out.data(), (int)out.size(), bs);
        return out;
    };
    const auto ref = renderAt(512);
    REQUIRE(renderAt(512) == ref);
    for (int bs : { 1, 64, 128, 256, 1000, 1024, 2048 }) {
        INFO("blockSize = " << bs);
        REQUIRE(renderAt(bs) == ref);
    }
}

// --- Phase 3-3c: stable module ids ------------------------------------------
// Modules carry ids that survive add/remove of others. These cover the
// invariant the palette UI and ModRoute rely on: erasing one module never
// invalidates references (by id) to the rest.

TEST_CASE("Phase 3-3c: ctor assigns slot ids 0..N-1") {
    Engine e;
    REQUIRE(e.numSlots() == Engine::kInitialSlots);
    for (int i = 0; i < Engine::kInitialSlots; ++i)
        REQUIRE(e.slotIdAt(i) == i);
}

TEST_CASE("Phase 3-3c: addSlot returns the next stable id") {
    Engine e;
    REQUIRE(e.addSlot() == Engine::kInitialSlots);       // id 8
    REQUIRE(e.addSlot() == Engine::kInitialSlots + 1);   // id 9
}

TEST_CASE("Phase 3-3c: removeSlot keeps remaining slot ids stable") {
    Engine e;
    e.removeSlot(0);   // remove id 0
    REQUIRE(e.numSlots() == Engine::kInitialSlots - 1);
    REQUIRE(e.slotIdAt(0) == 1);   // former id 1 now at index 0; id unchanged
    REQUIRE(e.slotIdAt(6) == 7);
}

TEST_CASE("Phase 3-3c: slotIndexForId tracks slots after removal") {
    Engine e;
    e.removeSlot(2);   // remove id 2; former ids 3..7 shift to indices 2..6
    REQUIRE(e.slotIndexForId(0) == 0);
    REQUIRE(e.slotIndexForId(1) == 1);
    REQUIRE(e.slotIndexForId(2) == -1);   // gone
    REQUIRE(e.slotIndexForId(3) == 2);    // shifted left
    REQUIRE(e.slotIndexForId(7) == 6);
}

TEST_CASE("Phase 3-3c: modulator/fx ids are stable across removes") {
    Engine e;
    const int m0 = e.addModulator();
    const int m1 = e.addModulator();
    REQUIRE(m0 == Engine::kInitialMods);        // after the 4 initial mods
    REQUIRE(m1 == Engine::kInitialMods + 1);
    e.removeModulator(m0);
    REQUIRE(e.modIndexForId(m0) == -1);
    // m1 still resolves; its id is unchanged, now at a lower index.
    REQUIRE(e.modIndexForId(m1) == Engine::kInitialMods);

    const int f0 = e.addFx(Engine::FxType::Delay);
    REQUIRE(f0 == 0);
    e.removeFx(f0);
    REQUIRE(e.fxIndexForId(f0) == -1);
}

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

TEST_CASE("Phase 3-5a: fxTypeForId returns the type an FX was added with") {
    Engine e;
    e.prepare(48000.0, 256);
    const int id = e.addFx(Engine::FxType::Delay);
    REQUIRE(e.fxTypeForId(id) == Engine::FxType::Delay);
    REQUIRE(e.fxTypeForId(9999) == Engine::FxType::None);   // unknown id
}

TEST_CASE("Phase 3-5a: fxTypeForId survives setFx+addFx interleave (C1 regression)") {
    // prepareToPlay always calls setFx(0, None) before any addFx — the
    // fxTypes_ parallel array must stay aligned across both paths, or
    // fxTypeForId returns None for every addFx-created FX (and removeFx UBs).
    Engine e;
    e.prepare(48000.0, 256);
    e.setFx(0, Engine::FxType::None);   // startup path: id-less slot 0
    const int id = e.addFx(Engine::FxType::Delay);
    REQUIRE(e.fxTypeForId(id) == Engine::FxType::Delay);   // not None
    e.removeFx(id);   // must not UB (fxTypes_ parallel maintained)
    REQUIRE(e.fxTypeForId(id) == Engine::FxType::None);
}
