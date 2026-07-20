#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include "VoiceBase.h"
#include "AdEnvelope.h"
namespace guraph {

// AmVoice: 2-oscillator amplitude modulation — carrier * modulator with a
// depth control. Three params:
//   kModRatio (0..1): modulator/carrier frequency ratio (0.5..8x)
//   kDepth (0..1):    0 = pure carrier sine, 1 = full ring modulation
//   kAmpDecay (0..1): amp envelope decay (exponential mapping)
// output = carrier * (1 - depth + depth * mod) * ampEnv * velocity.
// Carrier and modulator are sines (v1 — complex carriers arrive with the
// sampler in C6b). No pitch envelope (unlike FmVoice): AM character comes
// from depth/ratio, not pitch sweeps.
class AmVoice : public VoiceBase {
public:
    enum Param : uint32_t { kModRatio = 0, kDepth = 1, kAmpDecay = 2, kAmpSustain = 3, kAmpRelease = 4 };

    void prepare(double sampleRate) override {
        sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
        ampEnv_.prepare(sampleRate_);
        ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
    }

    void setParam(uint32_t id, float v) override {
        v = std::clamp(v, 0.0f, 1.0f);
        switch (id) {
            case kModRatio: modRatio_ = kRatioMin + v * (kRatioMax - kRatioMin); break;
            case kDepth:    depth_ = v; break;
            case kAmpDecay:
                ampDecaySec_ = kAmpDecayMin * std::pow(kAmpDecayMax / kAmpDecayMin, v);
                ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
                break;
            case kAmpSustain: ampEnv_.setSustainLevel(v); break;
            case kAmpRelease:
                ampReleaseSec_ = kAmpReleaseMin * std::pow(kAmpReleaseMax / kAmpReleaseMin, v);
                ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
                break;
            default: break;
        }
    }

    void noteOn(int note, float velocity) override {
        note = std::clamp(note, 0, 127);
        velocity_ = std::clamp(velocity, 0.0f, 1.0f);
        baseNoteHz_ = 440.0 * std::pow(2.0, (note - 69) / 12.0);
        carPhase_ = modPhase_ = 0.0;
        ampEnv_.trigger();
    }

    // C8-2: release the amp envelope. No-op at default (sustain=0) settings.
    void noteOff() override { ampEnv_.release(); }

    float process() override {
        const float amp = ampEnv_.process();
        const double carInc = kTwoPi * baseNoteHz_ / sampleRate_;
        const double modInc = kTwoPi * baseNoteHz_ * modRatio_ / sampleRate_;

        const float carrier = static_cast<float>(std::sin(carPhase_));
        const float mod     = static_cast<float>(std::sin(modPhase_));
        carPhase_ = wrap(carPhase_ + carInc);
        modPhase_ = wrap(modPhase_ + modInc);

        // depth=0 -> pure carrier; depth=1 -> carrier*mod (ring-mod-ish).
        const float out = carrier * (1.0f - depth_ + depth_ * mod) * amp * velocity_;
        return std::isfinite(out) ? out : 0.0f;
    }

    bool isActive() const override { return ampEnv_.isActive(); }

private:
    static double wrap(double phase) {
        phase = std::fmod(phase, kTwoPi);
        if (phase < 0.0) phase += kTwoPi;
        return phase;
    }

    static constexpr double kTwoPi = 6.283185307179586;
    static constexpr float kFixedAttackSec = 0.0005f;
    static constexpr float kRatioMin = 0.5f, kRatioMax = 8.0f;
    static constexpr float kAmpDecayMin = 0.02f, kAmpDecayMax = 2.0f;
    static constexpr float kAmpReleaseMin = 0.005f, kAmpReleaseMax = 2.0f;

    double sampleRate_ = 48000.0;
    double baseNoteHz_ = 440.0;
    double carPhase_ = 0.0, modPhase_ = 0.0;
    float modRatio_ = 1.0f;
    float depth_ = 0.0f;
    float ampDecaySec_ = kAmpDecayMin;
    float ampReleaseSec_ = kAmpReleaseMin;
    float velocity_ = 1.0f;
    AdEnvelope ampEnv_;
};

} // namespace guraph
