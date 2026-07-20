#pragma once
#include <cstdint>
namespace guraph {

// VoiceBase: abstract base for sound sources (design doc §4, vision v2 §3).
// Each voice renders one sample at a time and owns its uint32 paramId space
// (per-voice enum). Held behind unique_ptr in the Engine's Slot so a slot
// can swap between FmVoice / AmVoice / SamplerVoice / ... without rebuilding
// the engine.
//
// Why an abstract base (not std::variant): variant grows a visit branch per
// voice type and blocks third-party extension; the per-sample virtual call
// cost is negligible next to the FM/tanh/sin work each active voice already
// does. Mirrors FxBase's design.
//
// Threading: prepare() and noteOn() are non-RT (engine block-boundary code);
// process() and setParam() are audio-thread only and must be allocation-free.
class VoiceBase {
public:
    virtual ~VoiceBase() = default;
    virtual void prepare(double sampleRate) = 0;
    virtual void noteOn(int note, float velocity) = 0;
    virtual void noteOff() = 0;         // C8-2: begin release (no-op for pure AD voices)
    virtual float process() = 0;        // returns 1 sample
    virtual bool isActive() const = 0;
    virtual void setParam(uint32_t id, float v) = 0;
};

} // namespace guraph
