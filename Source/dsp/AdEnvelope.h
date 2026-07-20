#pragma once
#include <algorithm>
#include <cmath>
namespace guraph {

// AD(SR) envelope: linear Attack, exponential Decay to a sustain level, then
// exponential Release. Sustain+Release arrived in C8 (Phase 2) — Phase 1 used
// only AD (percussive one-shots). sustainLevel=0 (the default) collapses
// Decay straight to Idle, bit-identical to the pre-C8 AD behaviour, so all
// existing voices (FmVoice/AmVoice/SamplerVoice) keep working unchanged.
// Sustain>0 + release() gives held/gated notes (C8-2 wires noteOff -> release).
//
// Threading contract: setTimes/setAdsrTimes/setSustainLevel/prepare are
// non-RT (call from UI/init thread only). trigger()/release()/process() are
// audio-thread only, allocation-free.
class AdEnvelope {
public:
    void prepare(double sampleRate) {
        sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
        recalc();
    }
    // AD shorthand: sustain=0, short release. Bit-identical to pre-C8 AD for
    // existing voices (Decay runs straight to Idle because sustain is 0).
    void setTimes(float attackSec, float decaySec) {
        attackSec_   = std::clamp(attackSec, 0.0001f, 1.0f);
        decaySec_    = std::clamp(decaySec,  0.001f,  10.0f);
        releaseSec_  = 0.001f;
        sustainLevel_ = 0.0f;
        recalc();
    }
    void setAdsrTimes(float attackSec, float decaySec, float releaseSec) {
        attackSec_  = std::clamp(attackSec,  0.0001f, 1.0f);
        decaySec_   = std::clamp(decaySec,   0.001f,  10.0f);
        releaseSec_ = std::clamp(releaseSec, 0.001f,  10.0f);
        recalc();
    }
    void setSustainLevel(float level) {
        sustainLevel_ = std::clamp(level, 0.0f, 1.0f);
    }
    // Hard retrigger: restart from zero rather than the current level.
    // Percussive/glitch material re-fires far more often than it overlaps
    // itself, so a click-free legato retrigger isn't worth the extra state;
    // zero-restart keeps every hit's attack transient identical (important
    // for the metallic FM timbres this drives in FmVoice).
    void trigger() { level_ = 0.0f; sampleCounter_ = 0; stage_ = Stage::Attack; }
    // Begin release from the current level. Only meaningful from Sustain; in
    // other stages it's a no-op (the envelope reaches Idle on its own).
    void release() {
        if (stage_ == Stage::Sustain) { sampleCounter_ = 0; stage_ = Stage::Release; }
    }
    float process() {
        switch (stage_) {
            case Stage::Attack:
                ++sampleCounter_;
                level_ = static_cast<float>(sampleCounter_) / static_cast<float>(attackSamples_);
                if (sampleCounter_ >= attackSamples_) {
                    level_ = 1.0f; sampleCounter_ = 0; stage_ = Stage::Decay;
                }
                return level_;
            case Stage::Decay:
                level_ *= decayCoef_;
                if (sustainLevel_ > 0.0f) {
                    if (level_ <= sustainLevel_) { level_ = sustainLevel_; stage_ = Stage::Sustain; }
                } else if (level_ < kInactiveThreshold) {
                    level_ = 0.0f; stage_ = Stage::Idle;
                }
                return level_;
            case Stage::Sustain:
                return sustainLevel_;
            case Stage::Release:
                level_ *= releaseCoef_;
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
        const int releaseSamples = std::max(1, static_cast<int>(sampleRate_ * releaseSec_ + 0.5));
        releaseCoef_ = std::exp(std::log(kInactiveThreshold) / static_cast<float>(releaseSamples));
    }

    enum class Stage { Idle, Attack, Decay, Sustain, Release };
    double sampleRate_ = 48000.0;
    float attackSec_ = 0.001f, decaySec_ = 0.1f, releaseSec_ = 0.001f;
    float sustainLevel_ = 0.0f;
    int attackSamples_ = 48;
    float decayCoef_ = 0.999f;
    float releaseCoef_ = 0.999f;
    Stage stage_ = Stage::Idle;
    int sampleCounter_ = 0;
    float level_ = 0.0f;
};

} // namespace guraph
