#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include "../core/Dejavu.h"
#include "AdEnvelope.h"
namespace guraph {

// Modulator: generic control-rate source for the mod matrix (C7/C9). Three
// families:
// - LFO (sine/tri/saw/square): continuous, periodic, bipolar. Free = hz, or
//   TempoSync to a beat division (syncDiv = 1 whole, 4 quarter, 16 16th...).
// - Sample&Hold: captures a new value once per period from a Dejavu channel
//   (reproducible), unipolar [0,1].
// - Envelope (C9): an ADSR driven by trigger()/release() from noteOn/noteOff,
//   unipolar [0,1]. Independent of any voice's built-in amp env — route it to
//   pitch/FM-index/filter cutoff/etc. for Max/MSP-style modulation.
//
// LFO output is bipolar around 0.5 (depth=0 -> 0.5, no modulation); S&H and
// Envelope are unipolar [0,1] (depth scales the top). applyModMatrix uses
// isUnipolar() to add `amount*out` (unipolar) vs `amount*(out-0.5)*2` (bipolar)
// so both families hit their target range correctly.
//
// process() takes the current bpm so TempoSync needs no back-reference into
// Transport, keeping Modulator testable in isolation.
//
// Threading: setters are non-RT (UI/init); trigger()/release()/process() are
// audio-thread only.
class Modulator {
public:
    enum class Type     { LfoSine, LfoTri, LfoSaw, LfoSquare, SampleHold, Envelope };
    enum class SyncMode { Free, TempoSync };

    explicit Modulator(Dejavu& dejavu, int channel = 0)
        : dejavu_(dejavu), channel_(channel) {}

    void setType(Type t)         { type_ = t; }
    void setSyncMode(SyncMode s) { sync_ = s; }
    void setRateHz(float hz)     { rateHz_ = std::max(0.0001f, hz); }
    void setSyncDivision(int d)  { syncDiv_ = std::max(1, d); }
    void setDepth(float d)       { depth_ = std::clamp(d, 0.0f, 1.0f); }

    // C9: ADSR for Type::Envelope. Independent of voice built-in envs.
    void setEnvAdsr(float attackSec, float decaySec, float sustainLevel, float releaseSec) {
        env_.setAdsrTimes(attackSec, decaySec, releaseSec);
        env_.setSustainLevel(sustainLevel);
    }

    void prepare(double sampleRate) {
        sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
        phase_ = 0.0;
        held_ = 0.5f;
        samplesSinceHold_ = 0;
        lastOutput_ = 0.5f;
        env_.prepare(sampleRate);
    }

    // C9: noteOn/noteOff drive an Envelope modulator. No-op for other types.
    void trigger() { if (type_ == Type::Envelope) env_.trigger(); }
    void release() { if (type_ == Type::Envelope) env_.release(); }

    // Unipolar sources add `amount*out` to the base (so 0 = no change);
    // bipolar sources swing `amount*(out-0.5)*2` around it.
    bool isUnipolar() const {
        return type_ == Type::SampleHold || type_ == Type::Envelope;
    }

    // Advance one sample and return the modulator output in [0,1].
    float process(double bpm) {
        if (type_ == Type::Envelope) {
            const float raw = env_.process();   // [0,1]
            lastOutput_ = raw * depth_;
            return lastOutput_;
        }

        const double inc = phaseIncrement(bpm);
        phase_ += inc;
        if (phase_ >= 1.0) phase_ -= std::floor(phase_);   // wrap [0,1)

        float raw = 0.0f;
        switch (type_) {
            case Type::LfoSine:
                raw = 0.5f + 0.5f * static_cast<float>(std::sin(phase_ * kTwoPi));
                break;
            case Type::LfoTri:
                raw = 1.0f - 2.0f * std::fabs(static_cast<float>(phase_) - 0.5f);
                break;
            case Type::LfoSaw:
                raw = static_cast<float>(phase_);
                break;
            case Type::LfoSquare:
                raw = (phase_ < 0.5) ? 1.0f : 0.0f;
                break;
            case Type::SampleHold: {
                ++samplesSinceHold_;
                const int periodSamples = std::max(1, static_cast<int>(
                    periodSeconds(bpm) * sampleRate_));
                if (samplesSinceHold_ >= periodSamples) {
                    held_ = static_cast<float>(dejavu_.nextFloat(channel_));
                    samplesSinceHold_ = 0;
                }
                raw = held_;
                break;
            }
            case Type::Envelope:
                break;  // handled above
        }
        // LFO is bipolar: depth=0 -> 0.5 (no modulation), depth=1 -> raw.
        // (S&H reaches here too but isUnipolar() governs how it's applied.)
        lastOutput_ = 0.5f + depth_ * (raw - 0.5f);
        return lastOutput_;
    }

    float lastOutput() const { return lastOutput_; }

private:
    double phaseIncrement(double bpm) const {
        const double period = periodSeconds(bpm);
        return (period > 0.0) ? 1.0 / (period * sampleRate_) : 0.0;
    }
    double periodSeconds(double bpm) const {
        if (sync_ == SyncMode::TempoSync) {
            const double beatSec = (bpm > 0.0) ? 60.0 / bpm : 0.5;
            return beatSec * 4.0 / static_cast<double>(syncDiv_);  // syncDiv=4 -> 1 beat
        }
        return (rateHz_ > 0.0f) ? 1.0 / static_cast<double>(rateHz_) : 1.0;
    }

    static constexpr double kTwoPi = 6.283185307179586;

    Dejavu& dejavu_;
    int     channel_;
    double  sampleRate_ = 48000.0;
    double  phase_ = 0.0;
    Type     type_ = Type::LfoSine;
    SyncMode sync_ = SyncMode::Free;
    float rateHz_ = 1.0f;
    int   syncDiv_ = 4;
    float depth_ = 1.0f;
    float held_ = 0.5f;
    int   samplesSinceHold_ = 0;
    float lastOutput_ = 0.5f;

    AdEnvelope env_;   // C9: Type::Envelope
};

} // namespace guraph
