#pragma once
#include <algorithm>
#include <cmath>
namespace guraph {

// AD envelope: linear Attack, exponential Decay. Shared by amp and pitch
// (Task 6 FmVoice uses two instances). No Sustain/Release — Phase 1 is
// percussive-only, one-shot triggers fit the glitchcore brief.
//
// Threading contract: setTimes()/prepare() are non-RT (call from UI/init
// thread only, or via the future plock FIFO — see RhythmSeq's contract
// comment). trigger() and process() are audio-thread only, allocation-free.
class AdEnvelope {
public:
    void prepare(double sampleRate) {
        sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
        recalc();
    }
    void setTimes(float attackSec, float decaySec) {
        attackSec_ = std::clamp(attackSec, 0.0001f, 1.0f);
        decaySec_  = std::clamp(decaySec, 0.001f, 10.0f);
        recalc();
    }
    // Hard retrigger: restarts from zero rather than the current level.
    // Percussive/glitch material re-fires far more often than it overlaps
    // itself, so a click-free legato retrigger isn't worth the extra state;
    // zero-restart keeps every hit's attack transient identical (important
    // for the metallic FM timbres this drives in FmVoice).
    void trigger() { level_ = 0.0f; sampleCounter_ = 0; stage_ = Stage::Attack; }
    float process() {
        switch (stage_) {
            case Stage::Attack:
                ++sampleCounter_;
                level_ = static_cast<float>(sampleCounter_) / static_cast<float>(attackSamples_);
                if (sampleCounter_ >= attackSamples_) { level_ = 1.0f; stage_ = Stage::Decay; }
                return level_;
            case Stage::Decay:
                level_ *= decayCoef_;
                if (level_ < kInactiveThreshold) { level_ = 0.0f; stage_ = Stage::Idle; }
                return level_;
            case Stage::Idle:
            default:
                return 0.0f;
        }
    }
    bool isActive() const { return stage_ != Stage::Idle; }

private:
    static constexpr float kInactiveThreshold = 1e-3f;  // -60 dB

    void recalc() {
        attackSamples_ = std::max(1, static_cast<int>(sampleRate_ * attackSec_ + 0.5));
        const int decaySamples = std::max(1, static_cast<int>(sampleRate_ * decaySec_ + 0.5));
        // Coefficient such that level_ *= decayCoef_ repeated decaySamples
        // times takes 1.0 down to kInactiveThreshold exactly.
        decayCoef_ = std::exp(std::log(kInactiveThreshold) / static_cast<float>(decaySamples));
    }

    enum class Stage { Idle, Attack, Decay };
    double sampleRate_ = 48000.0;
    float attackSec_ = 0.001f, decaySec_ = 0.1f;
    int attackSamples_ = 48;
    float decayCoef_ = 0.999f;
    Stage stage_ = Stage::Idle;
    int sampleCounter_ = 0;
    float level_ = 0.0f;
};
} // namespace guraph
