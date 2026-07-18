#pragma once
#include <algorithm>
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

} // namespace guraph
