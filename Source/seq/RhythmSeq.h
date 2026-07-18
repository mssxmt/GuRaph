#pragma once
#include <cstdint>
#include <cmath>
#include <array>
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
        steps_[i].active = active; steps_[i].prob = prob;
        steps_[i].note = note; steps_[i].vel = vel;
    }
    void setPlock(int i, uint32_t paramId, float value) {
        auto& st = steps_[i];
        if (st.plockCount < 4) st.plocks[st.plockCount++] = {paramId, value};
    }

    template <typename Emit>
    void process(const BeatRange& r, const Transport& t, Emit emit) {
        // Global grid index k covers positions in half-open [startBeat, endBeat).
        // Half-open avoids double-firing a step that lands exactly on a block
        // boundary: it is excluded from the block where beat == endBeat and
        // included at offset 0 in the next block instead (see Transport
        // handoff notes — beatToSampleOffset can round up to numSamples
        // otherwise). Fix epsilon handling here, not by switching to floor.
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
