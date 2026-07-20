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

// Engine: sample-accurate wiring of N sequencer slots -> master gain.
//
// Phase 3-3a: slots/modulators/fxChain are now std::vectors (dynamic add/
// remove via addSlot/removeSlot/addModulator/removeModulator/addFx/removeFx).
// The constructor still pushes the historical initial counts (8 slots, 4
// mods) so every pre-3-3a test keeps passing unchanged — indices 0..7 / 0..3
// are valid out of the box, just as when these were fixed arrays.
//
// Threading: add/remove/mutators are non-RT (make_unique / vector erase);
// call from the UI/init thread while stopped. process() is audio-thread only
// and must not allocate. (C3b will replace the standalone-acceptable setFx
// alloc with a lock-free queue; until then, add/remove while stopped.)
class Engine {
public:
    static constexpr int kMaxEventsPerBlock = 256;
    static constexpr int kCarryOverMax      = 8;
    static constexpr int kMaxRevertedPerEvent = 4;
    static constexpr float kMasterGain      = 0.8f;

    enum class FxType { None, Bitcrush, Delay, Comb, RingMod, Stutter };
    enum class VoiceType { Fm, Am, Sampler };
    static constexpr int kMaxVoiceParams   = 16;
    static constexpr int kModDejavuChannel = 8;
    static constexpr int kModUpdateSamples = 48;

    // Phase 3-3a: initial counts pushed in the ctor (historical fixed sizes).
    static constexpr int kInitialSlots = 8;
    static constexpr int kInitialMods  = 4;

    Engine() : dejavu_{kDefaultSeed} {
        for (int i = 0; i < kInitialSlots; ++i)
            slots_.push_back(std::make_unique<Slot>(dejavu_, i));
        for (int i = 0; i < kInitialMods; ++i)
            modulators_.push_back(std::make_unique<Modulator>(dejavu_, kModDejavuChannel + i));
    }

    Engine(const Engine&)            = delete;
    Engine& operator=(const Engine&) = delete;

    void prepare(double sampleRate, [[maybe_unused]] int blockSize) {
        sampleRate_ = sampleRate;
        transport_.prepare(sampleRate);
        for (auto& s : slots_) s->prepare(sampleRate);
        for (auto& fx : fxChain_) if (fx) fx->prepare(sampleRate);
        for (auto& m : modulators_) m->prepare(sampleRate);
    }

    // One-shot pattern setup: stamps the demo groove onto Slot 0.
    void loadDefaultPattern() {
        if (slots_.empty()) return;
        slots_[0]->loadDefaultPattern();
        slots_[0]->active = true;
        for (size_t i = 1; i < slots_.size(); ++i) slots_[i]->active = false;
    }

    void requestPlay(bool play) { if (play) transport_.play(); else transport_.stop(); }
    void setBpm(double bpm)                  { transport_.setBpm(bpm); }
    void setVoiceParam(uint32_t id, float v) { if (!slots_.empty()) slots_[0]->setVoiceParam(id, v); }

    // ---- Phase 3-3a: dynamic module management (non-RT; call while stopped)
    // Returns the new module's index. removeSlot/Modulator/Fx erase by index,
    // which shifts later indices — callers re-fetch indices after a remove.
    // (Stable ids arrive in Phase 3-3c.)
    int addSlot(VoiceType type = VoiceType::Fm) {
        const int idx = static_cast<int>(slots_.size());
        slots_.push_back(std::make_unique<Slot>(dejavu_, idx));
        slots_.back()->setVoiceType(type, sampleRate_);
        return idx;
    }
    void removeSlot(int slot) {
        if (slot >= 0 && slot < static_cast<int>(slots_.size()))
            slots_.erase(slots_.begin() + slot);
    }
    int addModulator() {
        const int idx = static_cast<int>(modulators_.size());
        modulators_.push_back(std::make_unique<Modulator>(dejavu_, kModDejavuChannel + idx));
        if (sampleRate_ > 0.0) modulators_.back()->prepare(sampleRate_);
        return idx;
    }
    void removeModulator(int i) {
        if (i >= 0 && i < static_cast<int>(modulators_.size()))
            modulators_.erase(modulators_.begin() + i);
    }
    int addFx(FxType type) {
        if (type == FxType::None) return -1;
        const int idx = static_cast<int>(fxChain_.size());
        fxChain_.push_back(makeFx(type));
        if (sampleRate_ > 0.0 && fxChain_.back()) fxChain_.back()->prepare(sampleRate_);
        return idx;
    }
    void removeFx(int slot) {
        if (slot >= 0 && slot < static_cast<int>(fxChain_.size()))
            fxChain_.erase(fxChain_.begin() + slot);
    }

    // ---- per-slot voice/sample control
    void setVoiceType(int slot, VoiceType type) {
        if (slot < 0 || slot >= static_cast<int>(slots_.size())) return;
        slots_[slot]->setVoiceType(type, sampleRate_);
    }
    void setSamplerBuffer(int slot, const float* data, int length, double sampleRate) {
        if (slot < 0 || slot >= static_cast<int>(slots_.size())) return;
        if (auto* sv = dynamic_cast<SamplerVoice*>(slots_[slot]->voice.get()))
            sv->setBuffer(data, length, sampleRate);
    }
    void setSamplerNumSlices(int slot, int n) {
        if (slot < 0 || slot >= static_cast<int>(slots_.size())) return;
        if (auto* sv = dynamic_cast<SamplerVoice*>(slots_[slot]->voice.get()))
            sv->setNumSlices(n);
    }

    // ---- mod matrix
    Modulator& modulator(int i)             { return *modulators_[i]; }
    void addModRoute(const ModRoute& r)     { modRoutes_.push_back(r); }
    void clearModRoutes()                   { modRoutes_.clear(); }
    void setDejavuProbability(int channel, float prob) {
        dejavu_.setProbability(channel, prob);
    }

    // ---- insert FX chain. setFx grows the vector if the slot is past the end
    // (Phase 3-3a); None resets that slot to bypass (nullptr).
    void setFx(int slot, FxType type) {
        if (slot < 0) return;
        if (slot >= static_cast<int>(fxChain_.size())) fxChain_.resize(slot + 1);
        fxChain_[slot] = makeFx(type);
        if (fxChain_[slot] && sampleRate_ > 0.0) fxChain_[slot]->prepare(sampleRate_);
    }
    FxBase* fx(int slot) const {
        return (slot >= 0 && slot < static_cast<int>(fxChain_.size())) ? fxChain_[slot].get() : nullptr;
    }
    void setFxParam(int slot, uint32_t id, float v) {
        if (auto* p = fx(slot)) p->setParam(id, v);
    }

    // ---- setup/test accessors (single-thread: ctor/test)
    Transport& transport() { return transport_; }
    RhythmSeq& seq()       { return slots_[0]->seq; }
    VoiceBase& voice()     { return *slots_[0]->voice; }
    Dejavu&    dejavu()    { return dejavu_; }

    int        numSlots() const      { return static_cast<int>(slots_.size()); }
    int        numModulators() const { return static_cast<int>(modulators_.size()); }
    int        numFx() const         { return static_cast<int>(fxChain_.size()); }
    RhythmSeq& seq(int slot)         { return slots_[slot]->seq; }
    VoiceBase& voice(int slot)       { return *slots_[slot]->voice; }
    bool active(int slot) const      { return slots_[slot]->active; }
    void setActive(int slot, bool a) { slots_[slot]->active = a; }
    float gain(int slot) const       { return slots_[slot]->gain; }
    void  setGain(int slot, float g) { slots_[slot]->gain = g; }

    void process(float* mono, int n) {
        if (n <= 0) return;

        const BeatRange range = transport_.advance(n);
        for (auto& s : slots_) s->collectEvents(range, transport_);

        const double bpm = transport_.bpm();
        for (int i = 0; i < n; ++i) {
            for (auto& m : modulators_) m->process(bpm);
            if (modUpdateCounter_ <= 0) {
                applyModMatrix();
                modUpdateCounter_ = kModUpdateSamples;
            }
            --modUpdateCounter_;

            float sum = 0.0f;
            for (auto& s : slots_) {
                if (!s->active) continue;
                const float sample = s->renderSample(i);
                if (s->consumeNoteOn())  for (auto& m : modulators_) m->trigger();
                if (s->consumeNoteOff()) for (auto& m : modulators_) m->release();
                sum += s->gain * sample;
            }
            mono[i] = sum;
        }

        for (auto& fx : fxChain_) if (fx) fx->process(mono, n);
        for (int i = 0; i < n; ++i) mono[i] *= kMasterGain;
        for (auto& s : slots_) s->flushCarryOver();
    }

    // C7: apply each route's modulator output to its target slot's voice param.
    void applyModMatrix() {
        for (const auto& r : modRoutes_) {
            if (r.sourceId < 0 || r.sourceId >= static_cast<int>(modulators_.size())) continue;
            const float modOut = modulators_[r.sourceId]->lastOutput();
            const bool  uni    = modulators_[r.sourceId]->isUnipolar();
            const float delta  = uni ? (r.amount * modOut)
                                     : (r.amount * (modOut - 0.5f) * 2.0f);
            if (r.targetSlot >= 0 && r.targetSlot < static_cast<int>(slots_.size())) {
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

    static std::unique_ptr<FxBase> makeFx(FxType type) {
        switch (type) {
            case FxType::Bitcrush: return std::make_unique<Bitcrush>();
            case FxType::Delay:    return std::make_unique<Delay>();
            case FxType::Comb:     return std::make_unique<Comb>();
            case FxType::RingMod:  return std::make_unique<RingMod>();
            case FxType::Stutter:  return std::make_unique<Stutter>();
            default:               return nullptr;
        }
    }

    // One sound source slot: a sequencer + voice + carry/plock-revert state.
    struct Slot {
        explicit Slot(Dejavu& d, int channel)
            : seq(d, channel), voice(std::make_unique<FmVoice>()) {}

        void prepare(double sampleRate) { voice->prepare(sampleRate); }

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

        void setVoiceParam(uint32_t id, float v) {
            voice->setParam(id, v);
            if (id < kMaxVoiceParams) baseParams[id] = v;
        }

        void collectEvents(const BeatRange& r, const Transport& t) {
            eventCount = 0;
            cursor = 0;
            seq.process(r, t, [&](const NoteEvent& e) {
                if (eventCount < kMaxEventsPerBlock) events[eventCount++] = e;
            });
        }

        float renderSample(int i) {
            noteOnFired_ = false;
            noteOffFired_ = false;
            if (noteOffSamplesLeft_ > 0 && --noteOffSamplesLeft_ == 0) {
                voice->noteOff();
                noteOffSamplesLeft_ = -1;
                noteOffFired_ = true;
            }
            if (i == 0 && carryCount > 0) {
                for (int c = 0; c < carryCount; ++c) applyEvent(carry[c]);
                carryCount = 0;
                noteOnFired_ = true;
            }
            while (cursor < eventCount && events[cursor].sampleOffset == i) {
                applyEvent(events[cursor++]);
                noteOnFired_ = true;
            }
            return voice->isActive() ? voice->process() : 0.0f;
        }

        bool consumeNoteOn()  { const bool f = noteOnFired_;  noteOnFired_  = false; return f; }
        bool consumeNoteOff() { const bool f = noteOffFired_; noteOffFired_ = false; return f; }

        void flushCarryOver() {
            while (cursor < eventCount && carryCount < kCarryOverMax)
                carry[carryCount++] = events[cursor++];
        }

        void applyEvent(const NoteEvent& e) {
            for (int i = 0; i < revertedCount; ++i) {
                const uint32_t id = reverted[i];
                if (id < kMaxVoiceParams) voice->setParam(id, baseParams[id]);
            }
            revertedCount = 0;
            for (int i = 0; i < e.plockCount; ++i) {
                const uint32_t id = e.plocks[i].paramId;
                voice->setParam(id, e.plocks[i].value);
                if (revertedCount < kMaxRevertedPerEvent && id < kMaxVoiceParams)
                    reverted[revertedCount++] = id;
            }
            voice->noteOn(e.note, e.velocity);
            noteOffSamplesLeft_ = e.duration;
        }

        RhythmSeq seq;
        std::unique_ptr<VoiceBase> voice;
        float gain   = 1.0f;
        bool  active = true;

        std::array<NoteEvent, kMaxEventsPerBlock> events{};
        int eventCount = 0;
        int cursor = 0;
        std::array<NoteEvent, kCarryOverMax> carry{};
        int carryCount = 0;

        int noteOffSamplesLeft_ = -1;
        bool noteOnFired_  = false;
        bool noteOffFired_ = false;

        std::array<float, kMaxVoiceParams> baseParams{};
        std::array<uint32_t, kMaxRevertedPerEvent> reverted{};
        int revertedCount = 0;
    };

    Dejavu    dejavu_;      // declared before slots_ — slots reference it
    Transport transport_;

    // Phase 3-3a: dynamic module containers (were fixed std::array).
    std::vector<std::unique_ptr<Slot>>      slots_;
    std::vector<std::unique_ptr<FxBase>>    fxChain_;
    std::vector<std::unique_ptr<Modulator>> modulators_;
    std::vector<ModRoute> modRoutes_;

    double sampleRate_ = 0.0;
    int    modUpdateCounter_ = 0;
};

} // namespace guraph
