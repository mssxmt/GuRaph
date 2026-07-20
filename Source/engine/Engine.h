#pragma once
#include <array>
#include <memory>
#include <vector>
#include "../core/Dejavu.h"
#include "../core/Event.h"
#include "../core/Transport.h"
#include "../seq/RhythmSeq.h"
#include "../dsp/FmVoice.h"
#include "../dsp/AmVoice.h"
#include "../dsp/SamplerVoice.h"
#include "../dsp/VoiceBase.h"
#include "../dsp/Modulator.h"
#include "../dsp/Fx.h"
namespace guraph {

// C7: a modulation route. Routes a Modulator's output to a slot's voice param
// (FX-param targets arrive in C7b). amount scales (output - 0.5) bipolar
// around the base param.
struct ModRoute {
    int       sourceId   = 0;
    int       targetSlot = 0;
    uint32_t  paramId    = 0;
    float     amount     = 0.0f;   // -1..1
};

// Engine: sample-accurate wiring of N sequencer slots -> a fixed master
// gain. This is the Phase 2 multi-slot core of the eventual 8-voice
// semimodular graph (design doc §2/§4). Per-block process model:
//   1. transport.advance() yields the block's beat window [startBeat, endBeat)
//   2. each Slot's seq.process() emits NoteEvents into a fixed-size array
//   3. the block is walked sample-by-sample; each Slot applies its events
//      at their sampleOffset (plocks before noteOn, so the hit carries its
//      locked timbre from the first rendered sample) and renders its voice
//   4. active Slots are summed and a single master gain is applied
// FX bus, patching, and the mod matrix arrive in C2/C3/C4 — adding them
// here would be speculative until the slot mix is proven.
//
// C1a (this revision) extracts the Phase 1 single-voice logic into a Slot
// type and runs kNumSlots=1, behaviour-identical to the previous Engine
// (verified by every existing Engine test passing unchanged). C1b raises
// kNumSlots to 8.
//
// Slot is held behind unique_ptr because RhythmSeq owns a Dejavu& (Task A2
// made both non-copyable to rule out dangling references), which makes Slot
// non-copyable/non-movable and so unfit for std::array aggregate init.
// make_unique constructs each Slot in place in the ctor (one-off,
// non-audio-thread allocation); the per-sample pointer deref is negligible
// next to the FM/tanh work each active slot does.
//
// Threading contract: prepare() and the slot accessors are non-RT — call
// from the UI/init thread while stopped, or via the atomic parameter
// channel the PluginProcessor mediates. process() is audio-thread only and
// allocation-free.
class Engine {
public:
    static constexpr int kNumSlots          = 8;     // C1b
    static constexpr int kNumFxSlots        = 1;     // C2a; C2b grows the bus structure
    static constexpr int kMaxEventsPerBlock = 256;
    static constexpr int kCarryOverMax      = 8;     // safety cap; unreachable at Phase 1 grid density
    static constexpr int kMaxRevertedPerEvent = 4;   // matches NoteEvent::plocks capacity
    static constexpr float kMasterGain      = 0.8f;

    enum class FxType { None, Bitcrush, Delay, Comb, RingMod, Stutter };  // C2a+C2b insert-FX catalog (bus wiring in C2c/C3)
    enum class VoiceType { Fm, Am, Sampler };   // C6a/C6b: per-slot voice selector (Granular in C8)
    static constexpr int kMaxVoiceParams = 16;  // >= max voice param count; baseParams is generic across voice types
    static constexpr int kNumMods         = 4;   // C7: LFO/S&H modulators per engine
    static constexpr int kModDejavuChannel = 8;  // C7: Dejavu channels 8..8+kNumMods (Slot 0-7 use 0-7)
    static constexpr int kModUpdateSamples = 48; // C7: ~1ms @ 48k — dirty-tracking interval for setParam

    Engine() : dejavu_{kDefaultSeed} {
        for (int i = 0; i < kNumSlots; ++i)
            slots_[i] = std::make_unique<Slot>(dejavu_, i);
        for (int i = 0; i < kNumMods; ++i)
            modulators_[i] = std::make_unique<Modulator>(dejavu_, kModDejavuChannel + i);
    }

    // Each Slot transitively holds a Dejavu& into this object; a copy would
    // dangle. Forced non-copyable at the type level.
    Engine(const Engine&)            = delete;
    Engine& operator=(const Engine&) = delete;

    // blockSize is accepted for API stability (the host reports a block size
    // and will forward it here from prepareToPlay) but unused: the engine
    // renders whatever length process() is handed, and event buffers are
    // fixed-size arrays, not sized off blockSize.
    void prepare(double sampleRate, [[maybe_unused]] int blockSize) {
        sampleRate_ = sampleRate;
        transport_.prepare(sampleRate);
        for (auto& s : slots_) s->prepare(sampleRate);
        for (auto& fx : fxChain_) if (fx) fx->prepare(sampleRate);
        for (auto& m : modulators_) m->prepare(sampleRate);
    }

    // One-shot pattern setup: stamps the Phase 1 demo groove onto Slot 0 —
    // 4-on-the-floor kick + off-beat metallic hits carrying an FM-index
    // plock. Call ONCE from a non-audio thread before audio starts. C1b
    // will route per-slot pattern setup.
    void loadDefaultPattern() {
        slots_[0]->loadDefaultPattern();
        slots_[0]->active = true;
        // Only Slot 0 carries the demo; the rest sit idle until C1b callers
        // (tests for now, UI later) activate them with their own patterns.
        for (int i = 1; i < kNumSlots; ++i) slots_[i]->active = false;
    }

    // RT-safe setters: call from the audio thread (processBlock) with values
    // the host read from its atomics. C1a routes to Slot 0; C1b adds a
    // slotId parameter once the UI drives more than one slot.
    void requestPlay(bool play) {
        if (play) transport_.play(); else transport_.stop();
    }
    void setBpm(double bpm)                  { transport_.setBpm(bpm); }
    void setVoiceParam(uint32_t id, float v) { slots_[0]->setVoiceParam(id, v); }

    // C6a: swap a slot's voice (FmVoice <-> AmVoice <-> ...). Non-RT
    // (make_unique); call from UI/init while stopped, like setFx. Each voice
    // owns its paramId space, so caller re-asserts the params it cares about
    // after swapping (baseParams is not remapped).
    void setVoiceType(int slot, VoiceType type) {
        if (slot < 0 || slot >= kNumSlots) return;
        slots_[slot]->setVoiceType(type, sampleRate_);
    }

    // C6b: load a sample buffer into a SamplerVoice slot. Non-RT (no-op if
    // the slot isn't a SamplerVoice). Caller owns the buffer and must keep it
    // alive while the engine renders — PluginProcessor holds the JUCE
    // AudioBuffer that backs this pointer.
    void setSamplerBuffer(int slot, const float* data, int length, double sampleRate) {
        if (slot < 0 || slot >= kNumSlots) return;
        if (auto* sv = dynamic_cast<SamplerVoice*>(slots_[slot]->voice.get()))
            sv->setBuffer(data, length, sampleRate);
    }
    void setSamplerNumSlices(int slot, int n) {
        if (slot < 0 || slot >= kNumSlots) return;
        if (auto* sv = dynamic_cast<SamplerVoice*>(slots_[slot]->voice.get()))
            sv->setNumSlices(n);
    }

    // C7: mod matrix. addModRoute/clearModRoutes are non-RT (call from UI/init
    // or test setup); modulators_ are advanced every sample in process() and
    // routes are applied on a ~1ms dirty-tracking grid.
    Modulator& modulator(int i)             { return *modulators_[i]; }
    void addModRoute(const ModRoute& r)     { modRoutes_.push_back(r); }
    void clearModRoutes()                   { modRoutes_.clear(); }
    void setDejavuProbability(int channel, float prob) {
        dejavu_.setProbability(channel, prob);
    }

    // C2a: insert FX chain. setFx is non-RT (may allocate) — call from the
    // UI/init thread, not processBlock. setFxParam is RT-safe and forwards
    // to the FX's own setter; an out-of-range slot or empty slot is a no-op.
    void setFx(int slot, FxType type) {
        if (slot < 0 || slot >= kNumFxSlots) return;
        switch (type) {
            case FxType::Bitcrush: fxChain_[slot] = std::make_unique<Bitcrush>(); break;
            case FxType::Delay:    fxChain_[slot] = std::make_unique<Delay>();    break;
            case FxType::Comb:     fxChain_[slot] = std::make_unique<Comb>();     break;
            case FxType::RingMod:  fxChain_[slot] = std::make_unique<RingMod>();  break;
            case FxType::Stutter:  fxChain_[slot] = std::make_unique<Stutter>();  break;
            case FxType::None:     fxChain_[slot].reset(); break;
        }
        if (fxChain_[slot] && sampleRate_ > 0.0) fxChain_[slot]->prepare(sampleRate_);
    }
    FxBase* fx(int slot) const { return fxChain_[slot].get(); }
    void setFxParam(int slot, uint32_t id, float v) {
        if (auto* p = fx(slot)) p->setParam(id, v);
    }

    // Setup/test accessors. Single-thread (ctor/test) use only — once the
    // audio callback is running, reach the engine through the RT-safe
    // setters above, or you race process(). C1a: route to Slot 0; C1b will
    // grow a slot-indexed access surface.
    Transport& transport() { return transport_; }
    RhythmSeq& seq()       { return slots_[0]->seq; }
    VoiceBase& voice()     { return *slots_[0]->voice; }
    Dejavu&    dejavu()    { return dejavu_; }

    // C1b: per-slot access surface. Slot 0 stays reachable through the
    // no-argument seq()/voice() above for back-compat with the existing
    // PluginProcessor path; the UI will grow into the indexed surface as
    // more slots come online.
    int  numSlots() const             { return kNumSlots; }
    RhythmSeq& seq(int slot)          { return slots_[slot]->seq; }
    VoiceBase& voice(int slot)        { return *slots_[slot]->voice; }
    bool active(int slot) const       { return slots_[slot]->active; }
    void setActive(int slot, bool a)  { slots_[slot]->active = a; }
    float gain(int slot) const        { return slots_[slot]->gain; }
    void  setGain(int slot, float g)  { slots_[slot]->gain = g; }

    void process(float* mono, int n) {
        if (n <= 0) return;

        // Phase 1: each slot collects its block's events into a fixed
        // buffer. The lambda only writes through eventCount, so a flood of
        // events saturates at kMaxEventsPerBlock instead of allocating.
        const BeatRange range = transport_.advance(n);
        for (auto& s : slots_) s->collectEvents(range, transport_);

        // Phase 2: walk the block, summing every active slot into mono[].
        // IEEE floats make `0.0f + 1.0f * x == x`, so with no FX this is
        // bit-identical to the pre-slot single-voice render (C1a guard,
        // preserved through C2a).
        const double bpm = transport_.bpm();
        for (int i = 0; i < n; ++i) {
            // C7: modulators advance every sample.
            for (auto& m : modulators_) m->process(bpm);
            // Mod matrix applied on a ~1ms dirty-tracking grid so we don't
            // call voice->setParam every sample (heavy: FM/AM/Sampler
            // recompute coeffs on each setParam).
            if (modUpdateCounter_ <= 0) {
                applyModMatrix();
                modUpdateCounter_ = kModUpdateSamples;
            }
            --modUpdateCounter_;

            float sum = 0.0f;
            for (auto& s : slots_) {
                if (!s->active) continue;
                const float sample = s->renderSample(i);
                // C9: drive Envelope modulators from note on/off edges so a
                // single Envelope can shape any param (amp/pitch/FM/cutoff…).
                if (s->consumeNoteOn())  for (auto& m : modulators_) m->trigger();
                if (s->consumeNoteOff()) for (auto& m : modulators_) m->release();
                sum += s->gain * sample;
            }
            mono[i] = sum;
        }

        // Phase 3: insert FX chain (C2a). nullptr slots are bypassed; an
        // all-null chain leaves mono[] untouched so the master pass below
        // matches the C1 single-voice render exactly.
        for (auto& fx : fxChain_) if (fx) fx->process(mono, n);

        // Phase 4: master gain (its own pass so FX see the pre-master sum).
        for (int i = 0; i < n; ++i) mono[i] *= kMasterGain;

        // Phase 5: events whose sampleOffset rounded to/after n carry over
        // to the next block, firing at offset 0 there. Per-slot so slots
        // never share carry state.
        for (auto& s : slots_) s->flushCarryOver();
    }

    // C7: apply each route's modulator output to its target slot's voice
    // param. Called on the ~1ms dirty-tracking grid from process(). FX-param
    // targets arrive in C7b.
    void applyModMatrix() {
        for (const auto& r : modRoutes_) {
            if (r.sourceId < 0 || r.sourceId >= kNumMods) continue;
            const float modOut = modulators_[r.sourceId]->lastOutput();
            const bool  uni    = modulators_[r.sourceId]->isUnipolar();
            // Unipolar (S&H, Envelope): amount*out added to base (0 = no change).
            // Bipolar (LFO): amount*(out-0.5)*2 swings around base.
            const float delta  = uni ? (r.amount * modOut)
                                     : (r.amount * (modOut - 0.5f) * 2.0f);
            if (r.targetSlot >= 0 && r.targetSlot < kNumSlots) {
                const auto& slot = slots_[r.targetSlot];
                if (r.paramId < kMaxVoiceParams) {
                    const float base = slot->baseParams[r.paramId];
                    const float effective = std::clamp(base + delta, 0.0f, 1.0f);
                    slot->voice->setParam(r.paramId, effective);
                }
            }
        }
    }

private:
    static constexpr uint32_t kDefaultSeed = 42u;

    // One sound source slot: a sequencer + voice + the carry/plock-revert
    // state the Phase 1 single-voice Engine used to own directly. Lifted
    // verbatim into here so C1b can multiply it without touching the logic.
    struct Slot {
        explicit Slot(Dejavu& d, int channel)
            : seq(d, channel), voice(std::make_unique<FmVoice>()) {}

        void prepare(double sampleRate) { voice->prepare(sampleRate); }

        // C6a: swap the voice. Non-RT (make_unique); engine passes its
        // current sampleRate so a late swap still gets prepared.
        void setVoiceType(VoiceType type, double sampleRate) {
            switch (type) {
                case VoiceType::Fm: voice = std::make_unique<FmVoice>(); break;
                case VoiceType::Am: voice = std::make_unique<AmVoice>(); break;
                case VoiceType::Sampler: voice = std::make_unique<SamplerVoice>(); break;
            }
            if (sampleRate > 0.0) voice->prepare(sampleRate);
        }

        void loadDefaultPattern() {
            seq.setLength(16);
            for (int s : {0, 4, 8, 12})
                seq.setStep(s, true, 1.0f, 36, 1.0f);            // kick
            for (int s : {2, 7, 10}) {
                seq.setStep(s, true, 0.6f, 60, 0.8f);            // metallic hit
                seq.setPlock(s, FmVoice::kFmIndex, 0.8f);
            }
        }

        // Keep baseParams in sync so plock revert can restore it.
        void setVoiceParam(uint32_t id, float v) {
            voice->setParam(id, v);
            if (id < kMaxVoiceParams) baseParams[id] = v;
        }

        void collectEvents(const BeatRange& r, const Transport& t) {
            eventCount = 0;
            cursor = 0;
            seq.process(r, t, [&](const NoteEvent& e) {
                if (eventCount < kMaxEventsPerBlock) events[eventCount++] = e;
                // No clamp: beatToSampleOffset's +0.5 rounding can push a
                // step sitting just inside [startBeat, endBeat) up to n;
                // flushCarryOver moves such an event to offset 0 of the
                // next block instead of firing one sample early.
            });
        }

        float renderSample(int i) {
            // C9: reset edge flags; Engine reads them right after this call.
            noteOnFired_ = false;
            noteOffFired_ = false;
            // C8-2: count down a pending noteOff from a previous note first,
            // so it lands before today's noteOn (if any) at the same offset.
            // duration=0 left this at -1 (or 0 which the guard skips), so AD
            // one-shots never trigger a noteOff.
            if (noteOffSamplesLeft_ > 0 && --noteOffSamplesLeft_ == 0) {
                voice->noteOff();
                noteOffSamplesLeft_ = -1;
                noteOffFired_ = true;
            }
            // Apply events carried over from the previous block at the very
            // first sample of this one — they conceptually fire at offset 0
            // here. A separate queue (not events[]) because their beat
            // belonged to a prior BeatRange.
            if (i == 0 && carryCount > 0) {
                for (int c = 0; c < carryCount; ++c) applyEvent(carry[c]);
                carryCount = 0;
                noteOnFired_ = true;
            }
            // seq.process emits in ascending beat order, so events[] is
            // non-decreasing in sampleOffset and a single cursor suffices.
            while (cursor < eventCount && events[cursor].sampleOffset == i) {
                applyEvent(events[cursor++]);
                noteOnFired_ = true;
            }
            // Skip the FM/tanh cost when idle — output is 0 either way, and
            // not calling process() keeps phase frozen until next noteOn.
            return voice->isActive() ? voice->process() : 0.0f;
        }

        // C9: edge signals for the mod matrix — Engine triggers/releases
        // Envelope modulators off these. Consumed immediately after
        // renderSample in the Engine loop.
        bool consumeNoteOn()  { const bool f = noteOnFired_;  noteOnFired_  = false; return f; }
        bool consumeNoteOff() { const bool f = noteOffFired_; noteOffFired_ = false; return f; }

        void flushCarryOver() {
            while (cursor < eventCount && carryCount < kCarryOverMax)
                carry[carryCount++] = events[cursor++];
        }

        void applyEvent(const NoteEvent& e) {
            // Revert params plocked by the previous hit back to base, so a
            // non-plocked hit doesn't inherit the prior hit's locked timbre
            // (Task A5; Phase 1 Task 8 review LOW-2).
            for (int i = 0; i < revertedCount; ++i) {
                const uint32_t id = reverted[i];
                if (id < kMaxVoiceParams) voice->setParam(id, baseParams[id]);
            }
            revertedCount = 0;
            // Apply this hit's plocks before noteOn so the first sample
            // already reflects the locked timbre.
            for (int i = 0; i < e.plockCount; ++i) {
                const uint32_t id = e.plocks[i].paramId;
                voice->setParam(id, e.plocks[i].value);
                if (revertedCount < kMaxRevertedPerEvent && id < kMaxVoiceParams)
                    reverted[revertedCount++] = id;
            }
            voice->noteOn(e.note, e.velocity);
            // C8-2: arm a noteOff after `duration` samples. duration=0 means
            // no noteOff (pre-C8 AD behaviour). The counter is decremented in
            // renderSample and survives block boundaries (member state).
            noteOffSamplesLeft_ = e.duration;
        }

        RhythmSeq seq;
        std::unique_ptr<VoiceBase> voice;   // C6a: swapped via setVoiceType
        float gain   = 1.0f;
        bool  active = true;

        std::array<NoteEvent, kMaxEventsPerBlock> events{};
        int eventCount = 0;
        int cursor = 0;
        std::array<NoteEvent, kCarryOverMax> carry{};
        int carryCount = 0;

        int noteOffSamplesLeft_ = -1;   // C8-2: samples until noteOff; -1 = none pending
        bool noteOnFired_  = false;     // C9: edge signal to Engine (Envelope trigger)
        bool noteOffFired_ = false;     // C9: edge signal to Engine (Envelope release)

        std::array<float, kMaxVoiceParams> baseParams{};
        std::array<uint32_t, kMaxRevertedPerEvent> reverted{};
        int revertedCount = 0;
    };

    Dejavu    dejavu_;      // declared before slots_ — slots reference it
    Transport transport_;
    std::array<std::unique_ptr<Slot>, kNumSlots> slots_{};

    double sampleRate_ = 0.0;   // retained for late Fx construction (C2a)
    std::array<std::unique_ptr<FxBase>, kNumFxSlots> fxChain_{};

    // C7: mod matrix state.
    std::array<std::unique_ptr<Modulator>, kNumMods> modulators_{};
    std::vector<ModRoute> modRoutes_;
    int modUpdateCounter_ = 0;
};

} // namespace guraph
