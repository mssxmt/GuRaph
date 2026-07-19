#pragma once
#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>
namespace guraph {

// FxBase: abstract base for insert effects (design doc §4). Each effect
// processes a mono block in place and owns its uint32 paramId space
// (per-FX enum). Held behind unique_ptr in the Engine's FX chain so a slot
// can be empty (nullptr = bypass) or swapped without recompiling.
//
// Why an abstract base (not std::variant): variant grows a visit branch per
// FX and blocks third-party extension; the per-sample virtual call cost
// (one per chain link) is negligible next to the FM/tanh work each active
// slot already does.
//
// Threading: prepare() is non-RT; process() and setParam() are audio-
// thread only and must be allocation-free. In-place mono keeps the memory
// footprint flat until C2b's bus structure demands separate buffers.
class FxBase {
public:
    virtual ~FxBase() = default;
    virtual void prepare(double sampleRate) = 0;
    virtual void process(float* io, int n) = 0;
    virtual void setParam(uint32_t id, float v) = 0;
};

// Bitcrush: sample-rate decimation + bit-depth reduction — the Gantz Graf
// metallic-glitch core. Two params:
//   kBits (0..1): 1..16 bits. Low = harsh 1-bit sizzle, high = transparent.
//   kRate (0..1): 1..33 sample hold interval. 1 = no decimation, 33 ~= 1.5kHz @ 48k.
// Mid-tread quantizer (symmetric about zero, no DC offset) plus a [-1,1]
// hard clamp so extreme settings never feed downstream stages a value that
// could blow up a feedback path (delay/reverb in C2b).
class Bitcrush : public FxBase {
public:
    enum Param : uint32_t { kBits = 0, kRate = 1 };

    void prepare(double /*sampleRate*/) override {
        holdCounter_ = 0;
        held_ = 0.0f;
    }

    void setParam(uint32_t id, float v) override {
        v = std::clamp(v, 0.0f, 1.0f);
        switch (id) {
            case kBits: bits_    = 1 + static_cast<int>(v * 15.0f); break;  // 1..16
            case kRate: rateDiv_ = 1 + static_cast<int>(v * 32.0f); break;  // 1..33
            default: break;
        }
    }

    void process(float* io, int n) override {
        const int   levels = (1 << bits_);                  // 2,4,...,65536
        const float q      = 2.0f / static_cast<float>(levels);
        for (int i = 0; i < n; ++i) {
            // Count-down sample-and-hold: when the counter hits zero we
            // capture the current input and reload rateDiv_. Starting at
            // zero means the very first sample of the stream is captured
            // (no leading-silence window before the first hold boundary).
            if (holdCounter_ <= 0) { held_ = io[i]; holdCounter_ = rateDiv_; }
            --holdCounter_;
            const float v = std::round(held_ / q) * q;
            io[i] = std::clamp(v, -1.0f, 1.0f);
        }
    }

private:
    int   bits_        = 16;
    int   rateDiv_     = 1;
    int   holdCounter_ = 0;
    float held_        = 0.0f;
};

// Delay: feedback delay line — the spatial-texture layer. Three params:
//   kTime (0..1):     1..12000 samples (≈0.02ms..250ms @48kHz)
//   kFeedback (0..1): 0..0.95
//   kMix (0..1):      wet amount 0..1
// read/write indices walk a ring buffer; the wet path is the delayed read,
// and the output is clamped so a hot input cannot run away through feedback.
// Mix is Delay-only (the other C2b FX replace the signal rather than layer):
// a dry parallel needs the C2c bus structure.
class Delay : public FxBase {
public:
    enum Param : uint32_t { kTime = 0, kFeedback = 1, kMix = 2 };

    void prepare(double /*sampleRate*/) override {
        buf_.fill(0.0f);
        writeIdx_ = 0;
    }

    void setParam(uint32_t id, float v) override {
        v = std::clamp(v, 0.0f, 1.0f);
        switch (id) {
            case kTime:     delaySamples_ = 1 + static_cast<int>(v * 11999.0f); break;  // 1..12000
            case kFeedback: feedback_     = v * 0.95f; break;
            case kMix:      mix_          = v; break;
            default: break;
        }
    }

    void process(float* io, int n) override {
        const int D = delaySamples_;
        for (int i = 0; i < n; ++i) {
            const int   readIdx = (writeIdx_ - D + kBufSize) % kBufSize;
            const float read    = buf_[readIdx];
            const float in      = io[i];
            buf_[writeIdx_] = in + read * feedback_;
            io[i] = std::clamp(in * (1.0f - mix_) + read * mix_, -1.0f, 1.0f);
            writeIdx_ = (writeIdx_ + 1) % kBufSize;
        }
    }

private:
    static constexpr int kBufSize = 12000;  // == max delaySamples @ 48k
    std::array<float, kBufSize> buf_{};
    int   writeIdx_      = 0;
    int   delaySamples_  = 1;
    float feedback_      = 0.0f;
    float mix_           = 0.0f;
};

// Comb: IIR comb resonator — a short feedback delay tuned to a pitch,
// producing metallic resonant peaks (the Gantz Graf clang core). Two params:
//   kFreq (0..1):     50..4000 Hz resonant frequency
//   kFeedback (0..1): 0..0.99 (resonance amount)
// y[n] = clamp(x[n] + fb * y[n-D], -1, 1); D = round(sampleRate / freq).
// IIR (not FIR): the feedback IS the resonant ring — an FIR comb reads only
// input history and rings too weakly for the metallic character.
class Comb : public FxBase {
public:
    enum Param : uint32_t { kFreq = 0, kFeedback = 1 };

    void prepare(double sampleRate) override {
        sampleRate_ = sampleRate;
        buf_.fill(0.0f);
        writeIdx_ = 0;
        recomputeD();
    }

    void setParam(uint32_t id, float v) override {
        v = std::clamp(v, 0.0f, 1.0f);
        switch (id) {
            case kFreq:     freq_ = 50.0f + v * 3950.0f; recomputeD(); break;  // 50..4000 Hz
            case kFeedback: feedback_ = v * 0.99f; break;
            default: break;
        }
    }

    void process(float* io, int n) override {
        const int D = delaySamples_;
        for (int i = 0; i < n; ++i) {
            const int   readIdx = (writeIdx_ - D + kBufSize) % kBufSize;
            const float read    = buf_[readIdx];
            const float out     = std::clamp(io[i] + read * feedback_, -1.0f, 1.0f);
            buf_[writeIdx_] = out;
            io[i] = out;
            writeIdx_ = (writeIdx_ + 1) % kBufSize;
        }
    }

private:
    static constexpr int kBufSize = 2048;  // >= 48000/50 = 960 (lowest freq @ 96k)
    void recomputeD() {
        if (sampleRate_ <= 0.0 || freq_ <= 0.0f) { delaySamples_ = 1; return; }
        const int d = static_cast<int>(std::round(sampleRate_ / static_cast<double>(freq_)));
        delaySamples_ = std::clamp(d, 1, kBufSize - 1);
    }
    std::array<float, kBufSize> buf_{};
    int    writeIdx_      = 0;
    int    delaySamples_  = 1;
    float  freq_          = 220.0f;
    float  feedback_      = 0.0f;
    double sampleRate_    = 0.0;
};

// RingMod: input × sine carrier — non-harmonic metallic glitch. Two params:
//   kFreq (0..1):  1..2000 Hz carrier
//   kDepth (0..1): 0..1 (0 = bit-identical dry, 1 = full ring mod)
// Carrier is a single sine (complex carriers / wavefolds arrive post-C3).
class RingMod : public FxBase {
public:
    enum Param : uint32_t { kFreq = 0, kDepth = 1 };

    void prepare(double sampleRate) override {
        sampleRate_ = sampleRate;
        phase_ = 0.0;
        recomputeInc();
    }

    void setParam(uint32_t id, float v) override {
        v = std::clamp(v, 0.0f, 1.0f);
        switch (id) {
            case kFreq:  freq_ = 1.0f + v * 1999.0f; recomputeInc(); break;  // 1..2000 Hz
            case kDepth: depth_ = v; break;
            default: break;
        }
    }

    void process(float* io, int n) override {
        const float d       = depth_;
        const float dryGain = 1.0f - d;
        for (int i = 0; i < n; ++i) {
            const float osc = static_cast<float>(std::sin(phase_));
            phase_ += phaseInc_;
            if (phase_ >= kTwoPi) phase_ -= kTwoPi;
            io[i] = std::clamp(io[i] * (dryGain + d * osc), -1.0f, 1.0f);
        }
    }

private:
    void recomputeInc() {
        if (sampleRate_ <= 0.0) { phaseInc_ = 0.0; return; }
        phaseInc_ = kTwoPi * static_cast<double>(freq_) / sampleRate_;
    }
    static constexpr double kTwoPi = 6.28318530717958647693;
    double sampleRate_ = 0.0;
    double phase_      = 0.0;
    double phaseInc_   = 0.0;
    float  freq_       = 100.0f;
    float  depth_      = 0.0f;
};

// Stutter: alternating buffer repeat — capture L samples, replay them for the
// next L, then capture again. One param:
//   kInterval (0..1): 32..1024 samples (repeat window L)
// Fixed-period alternation (probability-driven stutter is a C3/C4 modulation
// concern) so determinism + blockSize independence hold like the other FX.
// Capture windows pass input through dry; repeat windows overwrite output
// with the captured buffer.
class Stutter : public FxBase {
public:
    enum Param : uint32_t { kInterval = 0 };

    void prepare(double /*sampleRate*/) override {
        buf_.fill(0.0f);
        pos_ = 0;
        capturing_ = true;
    }

    void setParam(uint32_t id, float v) override {
        v = std::clamp(v, 0.0f, 1.0f);
        switch (id) {
            case kInterval: interval_ = 32 + static_cast<int>(v * 992.0f); break;  // 32..1024
            default: break;
        }
    }

    void process(float* io, int n) override {
        const int L = interval_;
        for (int i = 0; i < n; ++i) {
            if (capturing_) {
                buf_[pos_] = io[i];  // dry pass-through; capture for next window
            } else {
                io[i] = buf_[pos_];  // replay the captured window
            }
            ++pos_;
            if (pos_ >= L) { pos_ = 0; capturing_ = !capturing_; }
        }
    }

private:
    static constexpr int kBufSize = 1024;  // == max interval; pos ∈ [0, L-1] ⊆ [0, 1023]
    std::array<float, kBufSize> buf_{};
    int  pos_       = 0;
    int  interval_  = 32;
    bool capturing_ = true;
};

} // namespace guraph
