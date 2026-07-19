#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include "../core/Dejavu.h"
namespace guraph {

// Modulator: generic control-rate source for the mod matrix (C7). Two
// families:
// - LFO (sine/tri/saw/square): continuous, periodic. Free = hz, or
//   TempoSync to a beat division (syncDiv = 1 whole, 4 quarter, 16 16th...).
// - Sample&Hold: captures a new value once per period; the value is drawn
//   from a Dejavu channel so the repetition/variation balance is controllable
//   AND the render stays seed-deterministic (Task B foundation).
//
// Output is normalized to [0,1] with 0.5 as the centre: depth=0 emits 0.5
// (no modulation), depth=1 emits the full swing. A mod route then adds
// `amount * (output - 0.5)` to the base param — bipolar around the base.
//
// process() takes the current bpm so TempoSync needs no back-reference into
// Transport, keeping Modulator testable in isolation.
//
// Threading: setters are non-RT (UI/init); process() is audio-thread only.
class Modulator {
public:
    enum class Type     { LfoSine, LfoTri, LfoSaw, LfoSquare, SampleHold };
    enum class SyncMode { Free, TempoSync };

    explicit Modulator(Dejavu& dejavu, int channel = 0)
        : dejavu_(dejavu), channel_(channel) {}

    void setType(Type t)         { type_ = t; }
    void setSyncMode(SyncMode s) { sync_ = s; }
    void setRateHz(float hz)     { rateHz_ = std::max(0.0001f, hz); }
    void setSyncDivision(int d)  { syncDiv_ = std::max(1, d); }
    void setDepth(float d)       { depth_ = std::clamp(d, 0.0f, 1.0f); }

    void prepare(double sampleRate) {
        sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
        phase_ = 0.0;
        held_ = 0.5f;
        samplesSinceHold_ = 0;
        lastOutput_ = 0.5f;
    }

    // Advance one sample and return the modulator output in [0,1].
    // bpm drives TempoSync; ignored in Free mode.
    float process(double bpm) {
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
        }
        // depth: 0 -> 0.5 (no modulation), 1 -> raw.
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
};

} // namespace guraph
