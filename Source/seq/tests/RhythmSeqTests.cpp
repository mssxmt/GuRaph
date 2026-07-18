#include <catch2/catch_test_macros.hpp>
#include <vector>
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
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(4);                        // 4 steps, 1 step = 0.25 beat (16th grid)
    s.setStep(0, /*active*/true, /*prob*/1.0f, /*note*/36, /*vel*/1.0f);
    auto ev = run(s, t, 24000);            // beats [0,1) = steps 0..3
    REQUIRE(ev.size() == 1);
    REQUIRE(ev[0].note == 36);
    REQUIRE(ev[0].sampleOffset == 0);
}
TEST_CASE("probability 0 never fires") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(4);
    s.setStep(0, true, 0.0f, 36, 1.0f);
    REQUIRE(run(s, t, 24000).empty());
}
TEST_CASE("probability 0.5 fires deterministically per seed") {
    auto countFires = [](uint32_t seed) {
        Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
        Dejavu dej{seed}; RhythmSeq s{dej};
        s.setLength(1);
        s.setStep(0, true, 0.5f, 36, 1.0f);
        int n = 0;
        for (int i = 0; i < 64; ++i) n += (int)run(s, t, 12000).size();
        return n;
    };
    REQUIRE(countFires(7) == countFires(7));       // deterministic
    int n = countFires(7);
    // 64 iterations of 12000 samples (0.5 beat) each cross two 16th-note grid
    // steps (kStepBeats == 0.25 is fixed regardless of setLength), and both
    // map to the same step with setLength(1) -> 128 probability draws total,
    // not 64. Bounds are a generous 3-sigma band around the true mean of 64
    // (sigma ~= 5.66), not around a single-draw-per-block mean of 32.
    REQUIRE(n > 40); REQUIRE(n < 90);
}
TEST_CASE("polymeter: length 3 pattern wraps against 4/4 grid") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(3);
    s.setStep(0, true, 1.0f, 36, 1.0f);    // fires on grid steps 0,3,6,...
    auto ev = run(s, t, 48000);            // beats [0,2) = grid steps 0..7 → fires at 0,3,6
    REQUIRE(ev.size() == 3);
}
TEST_CASE("parameter lock is attached to emitted event") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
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
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(4);
    s.setStep(2, true, 1.0f, 36, 1.0f);    // beat 0.5 = sample 12000
    int total = 0;
    for (int i = 0; i < 6; ++i) total += (int)run(s, t, 4000).size();  // 6 blocks of 4000
    REQUIRE(total == 1);
}
// Regression: Transport::beatToSampleOffset rounds and can return numSamples
// (out of block range) when beat lands exactly at a block boundary. RhythmSeq
// must treat [startBeat, endBeat) as half-open so a boundary step fires in the
// following block with sampleOffset 0, never in the current block at
// sampleOffset == numSamples.
TEST_CASE("step landing exactly on block boundary fires once, offset 0 in the following block") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(8);
    s.setStep(4, true, 1.0f, 36, 1.0f);    // grid step 4 = beat 1.0, exactly the block boundary
    auto ev1 = run(s, t, 24000);           // block 1: beats [0,1)
    auto ev2 = run(s, t, 24000);           // block 2: beats [1,2)
    REQUIRE(ev1.empty());
    REQUIRE(ev2.size() == 1);
    REQUIRE(ev2[0].sampleOffset == 0);
}

// --- Review fixes: input validation (C1, C2) ---------------------------

TEST_CASE("setLength(0) is clamped to 1, process does not crash") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(0);
    s.setStep(0, true, 1.0f, 36, 1.0f);
    auto ev = run(s, t, 6000);             // beats [0, 0.25) = single grid step (k=0)
    REQUIRE(ev.size() == 1);
    REQUIRE(ev[0].note == 36);
}
TEST_CASE("setLength(100) is clamped to kMaxSteps, process does not crash") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(100);
    s.setStep(0, true, 1.0f, 41, 1.0f);    // fires whenever k % kMaxSteps == 0
    // beats [0, 33) covers grid steps 0..131 (kStepBeats == 0.25); expect
    // fires at k = 0, 64, 128 -> 3 events, with no OOB read despite the
    // unclamped length (100) exceeding kMaxSteps (64).
    auto ev = run(s, t, 33 * 24000);
    REQUIRE(ev.size() == 3);
    for (auto& e : ev) REQUIRE(e.note == 41);
}
TEST_CASE("setStep with out-of-range index is ignored: no crash, no observable state change") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(4);
    s.setStep(-1, true, 1.0f, 99, 1.0f);                    // negative index
    s.setStep(RhythmSeq::kMaxSteps, true, 1.0f, 99, 1.0f);   // one past valid range
    s.setStep(RhythmSeq::kMaxSteps + 10, true, 1.0f, 99, 1.0f); // far out of range
    auto ev = run(s, t, 48000);            // beats [0,2) = grid steps 0..7, all default-inactive
    for (auto& e : ev) REQUIRE(e.note != 99);
}
TEST_CASE("setPlock with out-of-range index is ignored: no crash, no observable state change") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(4);
    s.setStep(0, true, 1.0f, 36, 1.0f);
    s.setPlock(-1, 999, 1.0f);
    s.setPlock(RhythmSeq::kMaxSteps, 999, 1.0f);
    auto ev = run(s, t, 24000);
    REQUIRE(ev.size() == 1);
    REQUIRE(ev[0].plockCount == 0);        // out-of-range setPlock calls had no effect
}
TEST_CASE("setPlock caps at 4 plocks per step; multiple distinct plocks all attach") {
    Transport t; t.prepare(48000.0); t.setBpm(120.0); t.play();
    Dejavu dej{42}; RhythmSeq s{dej};
    s.setLength(4);
    s.setStep(0, true, 1.0f, 36, 1.0f);
    s.setPlock(0, 1, 0.1f);
    s.setPlock(0, 2, 0.2f);
    s.setPlock(0, 3, 0.3f);
    s.setPlock(0, 4, 0.4f);
    s.setPlock(0, 5, 0.5f);                // 5th call must be dropped (cap at 4)
    auto ev = run(s, t, 24000);
    REQUIRE(ev[0].plockCount == 4);
    REQUIRE(ev[0].plocks[0].paramId == 1);
    REQUIRE(ev[0].plocks[1].paramId == 2);
    REQUIRE(ev[0].plocks[2].paramId == 3);
    REQUIRE(ev[0].plocks[3].paramId == 4);
}
