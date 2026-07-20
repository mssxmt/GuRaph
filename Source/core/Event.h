#pragma once
#include <cstdint>
#include <array>
namespace guraph {
struct ParamLock { uint32_t paramId = 0; float value = 0.0f; };

// One sequencer-emitted note. Fixed-size plock array keeps it RT-safe.
struct NoteEvent {
    int   sampleOffset = 0;   // position within current block
    int   note         = 60;  // MIDI note number
    float velocity     = 1.0f;
    int   duration     = 0;   // C8-2: samples from noteOn to noteOff. 0 = no noteOff (AD one-shot, pre-C8 behaviour)
    std::array<ParamLock, 4> plocks{};
    int   plockCount   = 0;
};
} // namespace guraph
