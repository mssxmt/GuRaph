#pragma once
#include <algorithm>
#include <cmath>
#include <cstdint>
#include "VoiceBase.h"
#include "AdEnvelope.h"
namespace guraph {

// SamplerVoice: plays a borrowed mono sample buffer with slice selection,
// pitch, and reverse. Three params:
//   kPitchShift (0..1): pitch shift in semitones (-12..+12, 0.5 = no shift)
//   kReverse (0..1):    >=0.5 plays the slice backwards
//   kAmpDecay (0..1):   amp envelope decay (exponential mapping)
//
// The buffer is a borrowed const float* (caller owns it — PluginProcessor
// keeps the JUCE AudioBuffer alive). Slices divide the buffer evenly;
// note%n picks the slice (sequencer drives slice choice via note number).
// S&H-driven slice selection arrives in C7 (kSliceSelect param + mod matrix).
//
// Playback is one-shot: reaching the slice end stops the read head and the
// amp envelope's decay takes over (if it hasn't already). Loop/juggle is a
// C7 modulation concern. Linear interpolation keeps it cheap; aliasing at
// high pitch is acceptable for the lo-fi break-splicing aesthetic (D6).
class SamplerVoice : public VoiceBase {
public:
    enum Param : uint32_t { kPitchShift = 0, kReverse = 1, kAmpDecay = 2, kSliceSelect = 3, kAmpSustain = 4, kAmpRelease = 5 };

    // Borrow the sample buffer. Caller must keep `data` alive while this
    // voice renders. originalSampleRate is the buffer's source rate (for
    // pitch mapping when the engine rate differs).
    void setBuffer(const float* data, int length, double originalSampleRate) {
        buffer_ = data;
        length_ = length > 0 ? length : 0;
        originalSr_ = originalSampleRate > 0.0 ? originalSampleRate : 48000.0;
    }

    void setNumSlices(int n) { numSlices_ = n > 0 ? n : 1; }

    void prepare(double sampleRate) override {
        sampleRate_ = sampleRate > 0.0 ? sampleRate : 48000.0;
        ampEnv_.prepare(sampleRate_);
        ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
        pos_ = 0.0;
        playing_ = false;
        sliceSelect_ = -1.0f;   // defer to note%n until mod (C7) fills it
    }

    void setParam(uint32_t id, float v) override {
        v = std::clamp(v, 0.0f, 1.0f);
        switch (id) {
            case kPitchShift: pitchShiftSemitones_ = (v - 0.5f) * 24.0f; break;  // -12..+12
            case kReverse:    reverse_ = v >= 0.5f; break;
            case kAmpDecay:
                ampDecaySec_ = kAmpDecayMin * std::pow(kAmpDecayMax / kAmpDecayMin, v);
                ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
                break;
            case kAmpSustain: ampEnv_.setSustainLevel(v); break;
            case kAmpRelease:
                ampReleaseSec_ = kAmpReleaseMin * std::pow(kAmpReleaseMax / kAmpReleaseMin, v);
                ampEnv_.setAdsrTimes(kFixedAttackSec, ampDecaySec_, ampReleaseSec_);
                break;
            case kSliceSelect: sliceSelect_ = v; break;   // 0..1 -> slice index
            default: break;
        }
    }

    void noteOn(int note, float velocity) override {
        velocity_ = std::clamp(velocity, 0.0f, 1.0f);
        if (!buffer_ || length_ <= 0) { playing_ = false; return; }

        // Slice selection: kSliceSelect param (0..1, set by S&H mod in C7)
        // wins if it has been set (>= 0); otherwise note % numSlices.
        const int slice = (sliceSelect_ >= 0.0f)
            ? std::clamp(static_cast<int>(sliceSelect_ * numSlices_), 0, numSlices_ - 1)
            : (((note % numSlices_) + numSlices_) % numSlices_);
        const int sliceLen = length_ / numSlices_;
        sliceStart_ = slice * sliceLen;
        sliceEnd_ = (slice + 1) * sliceLen;
        if (sliceEnd_ > length_) sliceEnd_ = length_;
        if (sliceStart_ >= sliceEnd_) sliceStart_ = sliceEnd_ - 1;

        // Pitch: note (root=60) + kPitchShift -> playback rate, scaled by
        // originalSr/sampleRate so a buffer recorded at a different rate
        // still plays at the intended pitch.
        const double semitones = static_cast<double>(note - 60) + pitchShiftSemitones_;
        rate_ = std::pow(2.0, semitones / 12.0) * (originalSr_ / sampleRate_);

        // Start position + direction.
        pos_ = reverse_ ? static_cast<double>(sliceEnd_ - 1)
                        : static_cast<double>(sliceStart_);
        dir_ = reverse_ ? -1.0 : 1.0;
        playing_ = true;
        ampEnv_.trigger();
    }

    // C8-2: release the amp envelope; the read head keeps its position so a
    // subsequent noteOn resumes naturally. No-op at default (sustain=0).
    void noteOff() override { ampEnv_.release(); }

    float process() override {
        if (!playing_ || !buffer_ || length_ <= 0) return 0.0f;
        const float amp = ampEnv_.process();
        if (amp <= 0.0f) { playing_ = false; return 0.0f; }

        // Linear-interpolated read.
        const int   i0   = static_cast<int>(pos_);
        const float frac = static_cast<float>(pos_ - static_cast<double>(i0));
        const int   i1   = i0 + (dir_ > 0.0 ? 1 : -1);
        const float s0   = (i0 >= 0 && i0 < length_) ? buffer_[i0] : 0.0f;
        const float s1   = (i1 >= 0 && i1 < length_) ? buffer_[i1] : 0.0f;
        const float sample = s0 + (s1 - s0) * frac;

        // Advance; clamp at slice boundary (one-shot, no loop).
        pos_ += dir_ * rate_;
        if (dir_ > 0.0 && pos_ >= static_cast<double>(sliceEnd_)) {
            pos_ = static_cast<double>(sliceEnd_ - 1);
            playing_ = false;   // reached end; ampEnv tail no longer fed
        } else if (dir_ < 0.0 && pos_ < static_cast<double>(sliceStart_)) {
            pos_ = static_cast<double>(sliceStart_);
            playing_ = false;
        }

        const float out = sample * amp * velocity_;
        return std::isfinite(out) ? out : 0.0f;
    }

    // isActive ties to both the read head and the envelope: once the slice
    // ends (playing_ = false) the Engine stops calling process, so the tail
    // is whatever decay remained up to that sample.
    bool isActive() const override { return playing_ && ampEnv_.isActive(); }

private:
    static constexpr float kFixedAttackSec = 0.0005f;
    static constexpr float kAmpDecayMin = 0.02f, kAmpDecayMax = 4.0f;
    static constexpr float kAmpReleaseMin = 0.005f, kAmpReleaseMax = 2.0f;

    const float* buffer_ = nullptr;
    int length_ = 0;
    double originalSr_ = 48000.0;
    int numSlices_ = 1;

    double sampleRate_ = 48000.0;
    double pos_ = 0.0;
    double rate_ = 1.0;
    double dir_ = 1.0;
    int sliceStart_ = 0;
    int sliceEnd_ = 0;
    bool playing_ = false;

    float pitchShiftSemitones_ = 0.0f;
    bool reverse_ = false;
    float ampDecaySec_ = kAmpDecayMin;
    float ampReleaseSec_ = kAmpReleaseMin;
    float velocity_ = 1.0f;
    float sliceSelect_ = -1.0f;   // C7: S&H-driven slice; -1 defers to note%n
    AdEnvelope ampEnv_;
};

} // namespace guraph
