#pragma once
#include <algorithm>
#include <cstdint>
#include <cmath>
#include <array>
#include "../core/Event.h"
#include "../core/Transport.h"
#include "../core/Dejavu.h"
namespace guraph {

// Rhythm sequencer node: variable length (polymeter), per-step probability,
// per-step parameter locks. Emits NoteEvents via callback — no fixed grid
// assumption leaks outside this class (design doc §3).
//
// Threading contract: setters (setLength/setStep/setPlock) are NOT
// synchronized and must only be called from the non-realtime thread while
// the transport is stopped, or (from Task 7 onward) via the parameter FIFO
// that hands values to the audio thread safely. process() is audio-thread
// only. Real cross-thread synchronization arrives with Engine integration;
// until then, calling setters concurrently with process() is a data race.
class RhythmSeq {
public:
    static constexpr int kMaxSteps = 64;
    static constexpr double kStepBeats = 0.25;   // 16th note grid (Phase 1)
    static constexpr double kEps = 1e-9;         // grid/boundary floating-point tolerance

    // Owns no RNG: draws go through the shared Dejavu engine (design doc
    // §3.2) so the repetition/variation balance is controllable. `channel`
    // selects which independent Dejavu stream this sequencer consumes.
    explicit RhythmSeq(Dejavu& dejavu, int channel = 0)
        : dejavu_(dejavu), channel_(channel) {}
    // Holds a Dejavu& — a copy would alias another instance's Dejavu (or
    // dangle after the source is destroyed). Non-copyable at the type level
    // so the mistake cannot compile.
    RhythmSeq(const RhythmSeq&)            = delete;
    RhythmSeq& operator=(const RhythmSeq&) = delete;

    void setLength(int n) { length_ = std::clamp(n, 1, kMaxSteps); }
    void setStep(int i, bool active, float prob, int note, float vel, int duration = 0) {
        if (i < 0 || i >= kMaxSteps) return;
        steps_[i].active = active; steps_[i].prob = prob;
        steps_[i].note = note; steps_[i].vel = vel;
        steps_[i].duration = duration;   // C8-2: samples to noteOff (0 = AD one-shot)
    }
    void setPlock(int i, uint32_t paramId, float value) {
        if (i < 0 || i >= kMaxSteps) return;
        auto& st = steps_[i];
        if (st.plockCount < 4) st.plocks[st.plockCount++] = {paramId, value};
    }

    // Phase 3-3b-2b: duplicate just the pattern (steps + length) from another
    // seq. RhythmSeq itself stays non-copyable (Dejavu& member), but the note
    // grid is plain data we can clone. The palette "add slot" gesture uses
    // this to seed a new slot with an audible rhythm.
    // TEMPORARY stopgap: a truly modular system leaves a new voice silent
    // until a SEQ module is patched into it (Phase 3-4 clay-welding). We
    // clone Slot 0's pattern so added slots make sound right away.
    void copyPatternFrom(const RhythmSeq& src) {
        steps_ = src.steps_;
        length_ = src.length_;
    }

    template <typename Emit>
    void process(const BeatRange& r, const Transport& t, Emit emit) {
        // Global grid index k covers positions in half-open [startBeat, endBeat).
        // Half-open avoids double-firing a step that lands exactly on a block
        // boundary: it is excluded from the block where beat == endBeat and
        // included at offset 0 in the next block instead (see Transport
        // handoff notes — beatToSampleOffset can round up to numSamples
        // otherwise). Fix epsilon handling here, not by switching to floor.
        int64_t k = (int64_t)std::ceil(r.startBeat / kStepBeats - kEps);
        for (; k * kStepBeats < r.endBeat - kEps; ++k) {
            const double beat = k * kStepBeats;
            // Defensive belt-and-braces: ceil() above can, for non-grid-aligned
            // startBeat values, round to a k that is one step low due to FP
            // rounding of the eps-adjusted division. Cheap to check, and safer
            // than tightening the eps used for the loop's upper bound (which
            // risks reintroducing the boundary double-fire this eps prevents).
            if (beat < r.startBeat - kEps) continue;
            const auto& st = steps_[static_cast<std::size_t>(k % length_)];
            if (!st.active) continue;
            if (dejavu_.nextFloat(channel_) >= st.prob) continue;
            NoteEvent e;
            e.sampleOffset = t.beatToSampleOffset(r, beat);
            e.note = st.note; e.velocity = st.vel;
            e.duration = st.duration;   // C8-2: noteOff timing
            e.plocks = st.plocks; e.plockCount = st.plockCount;
            emit(e);
        }
    }
private:
    struct Step {
        bool active = false; float prob = 1.0f;
        int note = 36;   // drum-oriented default (kick); intentionally differs from NoteEvent's 60
        float vel = 1.0f;
        int duration = 0;   // C8-2: samples to noteOff (0 = AD one-shot)
        std::array<ParamLock, 4> plocks{}; int plockCount = 0;
    };
    std::array<Step, kMaxSteps> steps_{};
    int length_ = 16;
    Dejavu& dejavu_;
    int channel_;
};
} // namespace guraph
