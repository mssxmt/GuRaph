#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include "AdEnvelope.h"
#include "VoiceBase.h"
namespace guraph {

// 4-operator serial FM voice + tanh waveshaper: op3 -> op2 -> op1 -> carrier
// (op0), each stage phase-modulating the one below it. This is the metallic
// percussive core of GuRaph's timbre (Autechre "Gantz Graf" reference).
//
// Why phase modulation (not true frequency modulation, i.e. integrating a
// frequency deviation): PM is algebraically simpler per-sample (no running
// integral to accumulate error in) and perceptually equivalent for the
// short one-shot hits this voice renders — see Chowning's original FM synth
// papers, where the two are used interchangeably for exactly this reason.
//
// Why op1 has no exposed ratio param (only op2/op3 do): the Phase 1 param
// budget is 7 slots (ParamId below). Fixing op1 at unison (ratio 1.0) keeps
// a full 4-op stack while spending the two "interesting" ratio knobs on the
// operators most audibly responsible for inharmonic/metallic content;
// op1 still contributes harmonic thickening via fmIndex-scaled modulation.
//
// Threading contract: setParam() IS called from the audio thread (plocks,
// Task 7) as well as init code — it must stay RT-safe (no allocation, no
// locks, no exceptions). The float writes here are not atomic, but each
// setParam() call touches only its own paramId's state and process() reads
// a self-consistent snapshot once per sample, so torn reads cannot produce
// more than a one-sample-late parameter change — acceptable for control-rate
// synth params. prepare()/noteOn() are effectively non-RT (called from the
// engine's block-boundary code, never mid-block) — see RhythmSeq's contract
// comment for the wider threading model this shares.
class FmVoice : public VoiceBase {
public:
    enum ParamId : uint32_t {
        kFmIndex, kRatio2, kRatio3, kDrive, kAmpDecay, kPitchAmt, kPitchDecay,
        kAmpSustain, kAmpRelease, kNumParams
    };

    void prepare(double sampleRate) override {
        sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
        ampEnv_.prepare(sampleRate_);
        pitchEnv_.prepare(sampleRate_);
        ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
        pitchEnv_.setTimes(kFixedAttackSec, pitchDecaySec_);
    }

    // Unknown paramIds are ignored, not asserted/thrown: plocks (Task 7) may
    // carry ids belonging to other engine slots once the shared uint32
    // paramId space gets offset per-voice, and this must never crash audio.
    void setParam(uint32_t paramId, float value) override {
        value = std::clamp(value, 0.0f, 1.0f);
        switch (paramId) {
            case kFmIndex:
                // Quadratic curve: low end of the knob stays subtle/usable
                // instead of the first 10% already sounding harsh.
                fmIndexRad_ = value * value * kMaxFmIndexRad;
                break;
            case kRatio2: ratio2_ = kRatioMin + value * (kRatioMax - kRatioMin); break;
            case kRatio3: ratio3_ = kRatioMin + value * (kRatioMax - kRatioMin); break;
            case kDrive:  drive_ = value; break;
            case kAmpDecay:
                ampDecaySec_ = kAmpDecayMin * std::pow(kAmpDecayMax / kAmpDecayMin, value);
                ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
                break;
            case kAmpSustain: ampEnv_.setSustainLevel(value); break;
            case kAmpRelease:
                ampReleaseSec_ = kAmpReleaseMin * std::pow(kAmpReleaseMax / kAmpReleaseMin, value);
                ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
                break;
            case kPitchAmt: pitchAmtSemitones_ = value * kMaxPitchSemitones; break;
            case kPitchDecay:
                pitchDecaySec_ = kPitchDecayMin * std::pow(kPitchDecayMax / kPitchDecayMin, value);
                pitchEnv_.setTimes(kFixedAttackSec, pitchDecaySec_);
                break;
            default: break;
        }
    }

    void noteOn(int note, float velocity) override {
        note = std::clamp(note, 0, 127);
        velocity_ = std::clamp(velocity, 0.0f, 1.0f);
        baseNoteHz_ = 440.0 * std::pow(2.0, (note - 69) / 12.0);
        phase0_ = phase2_ = phase3_ = 0.0;
        ampEnv_.trigger();
        pitchEnv_.trigger();
    }

    // C8-2: release both envelopes. With sustainLevel=0 (FmVoice's default)
    // the envelopes already head to Idle, so this is a no-op until a caller
    // raises sustain; pitchEnv_.release() is harmless for the same reason.
    void noteOff() override { ampEnv_.release(); pitchEnv_.release(); }

    float process() override {
        const float ampLevel = ampEnv_.process();
        // Pitch env is always drained (even when pitchAmtSemitones_ == 0) so
        // its internal stage machine stays consistent with ampEnv's timing.
        const float pitchLevel = pitchEnv_.process();

        // Pitch STARTS high and sweeps DOWN to base as the envelope decays:
        // level runs 0->1 (attack) then 1->0 (decay), so multiplier is
        // largest right after the attack peak and relaxes to 1x at rest.
        const double freqMult = std::pow(2.0, static_cast<double>(pitchLevel * pitchAmtSemitones_) / 12.0);
        const double freq = baseNoteHz_ * freqMult;

        const double inc0 = kTwoPi * freq / sampleRate_;
        // op1 runs at the carrier ratio (unison) — no separate inc1/phase1_.
        // The old phase1_ always equalled phase0_ (inc1 == inc0, same reset
        // in noteOn), so using phase0_ for op1 directly is bit-identical.
        // If op1 ever gains its own ratio param, reintroduce both here.
        const double inc2 = kTwoPi * freq * ratio2_ / sampleRate_;
        const double inc3 = kTwoPi * freq * ratio3_ / sampleRate_;

        const float op3Out = static_cast<float>(std::sin(phase3_));
        phase3_ = wrap(phase3_ + inc3);

        const float op2Out = static_cast<float>(std::sin(phase2_ + fmIndexRad_ * op3Out));
        phase2_ = wrap(phase2_ + inc2);

        const float op1Out = static_cast<float>(std::sin(phase0_ + fmIndexRad_ * op2Out));

        const float carrierOut = static_cast<float>(std::sin(phase0_ + fmIndexRad_ * op1Out));
        phase0_ = wrap(phase0_ + inc0);

        const float raw = carrierOut * ampLevel * velocity_;
        const float shaped = std::tanh(raw * (1.0f + drive_ * 9.0f));
        // Safety net: a single non-finite sample would otherwise propagate
        // through any downstream feedback path (delay/reverb, Task 7+).
        return std::isfinite(shaped) ? shaped : 0.0f;
    }

    bool isActive() const override { return ampEnv_.isActive(); }

private:
    static double wrap(double phase) {
        phase = std::fmod(phase, kTwoPi);
        if (phase < 0.0) phase += kTwoPi;
        return phase;
    }

    static constexpr double kTwoPi = 6.283185307179586;
    static constexpr float kFixedAttackSec = 0.0005f;   // 0.5ms, not user-exposed (both envelopes)
    static constexpr float kMaxFmIndexRad = 10.0f;
    static constexpr float kRatioMin = 0.5f, kRatioMax = 8.0f;
    static constexpr float kAmpDecayMin = 0.02f, kAmpDecayMax = 2.0f;
    static constexpr float kAmpReleaseMin = 0.005f, kAmpReleaseMax = 2.0f;
    static constexpr float kPitchDecayMin = 0.005f, kPitchDecayMax = 0.5f;
    static constexpr float kMaxPitchSemitones = 48.0f;

    double sampleRate_ = 48000.0;
    double baseNoteHz_ = 440.0;
    double phase0_ = 0.0, phase2_ = 0.0, phase3_ = 0.0;

    float fmIndexRad_ = 0.0f;
    float ratio2_ = kRatioMin, ratio3_ = kRatioMin;
    float drive_ = 0.0f;
    float ampDecaySec_ = kAmpDecayMin;
    float ampReleaseSec_ = kAmpReleaseMin;   // C8-3: sustain>0 turns this into a real release stage
    float pitchAmtSemitones_ = 0.0f;
    float pitchDecaySec_ = kPitchDecayMin;
    float velocity_ = 1.0f;

    AdEnvelope ampEnv_, pitchEnv_;
};
} // namespace guraph
