#pragma once
#include <algorithm>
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
#include <atomic>
#include <cmath>
namespace guraph {

// C7: a modulation route. sourceId / targetSlotId are STABLE module ids (not
// vector indices) — they survive add/remove of other modules (Phase 3-3c).
// amount scales (output - 0.5) bipolar around the base param.
struct ModRoute {
    int      sourceId     = 0;   // modulator id
    int      targetSlotId = 0;   // slot id (Phase 3-3c: was targetSlot = index)
    uint32_t paramId      = 0;
    float    amount       = 0.0f;   // -1..1
};

// Engine: sample-accurate wiring of N sequencer slots -> master gain.
//
// Phase 3-3c: every module (slot/modulator/fx) carries a stable id assigned
// at creation (0, 1, 2, ...). addSlot/addModulator/addFx return that id;
// removeSlot/removeModulator/removeFx take an id. The palette UI and
// ModRoute hold ids, so erasing one module never invalidates references to
// the others (the Phase 3-3a index-drift problem). Index-based accessors
// (seq(i), voice(i), setActive(i)) stay for tests and single-threaded
// setup, where id == index until a remove happens.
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
        for (int i = 0; i < kInitialSlots; ++i) {
            slots_.push_back(std::make_unique<Slot>(dejavu_, i, nextSlotId_++));
            slotSqBuf_.push_back(0.0f);   // Phase 3-5a: parallel to slots_
        }
        for (int i = 0; i < kInitialMods; ++i) {
            modulators_.push_back(std::make_unique<Modulator>(dejavu_, kModDejavuChannel + i));
            modIds_.push_back(nextModId_++);
        }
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

    // ---- Phase 3-3c: dynamic module management by stable id (non-RT; call
    // while stopped). add* return the new module's id; remove* take an id.
    // Indices shift on erase, ids never do.
    int addSlot(VoiceType type = VoiceType::Fm) {
        const int id  = nextSlotId_++;
        const int idx = static_cast<int>(slots_.size());
        slots_.push_back(std::make_unique<Slot>(dejavu_, idx, id));
        slotSqBuf_.push_back(0.0f);
        slots_.back()->setVoiceType(type, sampleRate_);
        return id;
    }
    void removeSlot(int id) {
        const int idx = slotIndexForId(id);
        if (idx >= 0) slots_.erase(slots_.begin() + idx);
    }
    int addModulator() {
        const int id  = nextModId_++;
        const int idx = static_cast<int>(modulators_.size());
        modulators_.push_back(std::make_unique<Modulator>(dejavu_, kModDejavuChannel + idx));
        modIds_.push_back(id);
        if (sampleRate_ > 0.0) modulators_.back()->prepare(sampleRate_);
        return id;
    }
    void removeModulator(int id) {
        const int idx = modIndexForId(id);
        if (idx >= 0) {
            modulators_.erase(modulators_.begin() + idx);
            modIds_.erase(modIds_.begin() + idx);
        }
    }
    int addFx(FxType type) {
        if (type == FxType::None) return -1;
        const int id = nextFxId_++;
        fxChain_.push_back(makeFx(type));
        fxTypes_.push_back(type);                 // Phase 3-5a
        fxIds_.push_back(id);
        if (sampleRate_ > 0.0 && fxChain_.back()) fxChain_.back()->prepare(sampleRate_);
        return id;
    }
    void removeFx(int id) {
        const int idx = fxIndexForId(id);
        if (idx >= 0) {
            fxChain_.erase(fxChain_.begin() + idx);
            fxTypes_.erase(fxTypes_.begin() + idx);   // Phase 3-5a
            fxIds_.erase(fxIds_.begin() + idx);
        }
    }

    // id -> vector index (-1 if not found). Linear; module counts stay small.
    int slotIndexForId(int id) const {
        for (size_t i = 0; i < slots_.size(); ++i)
            if (slots_[i]->id == id) return static_cast<int>(i);
        return -1;
    }
    int modIndexForId(int id) const {
        for (size_t i = 0; i < modIds_.size(); ++i)
            if (modIds_[i] == id) return static_cast<int>(i);
        return -1;
    }
    int fxIndexForId(int id) const {
        for (size_t i = 0; i < fxIds_.size(); ++i)
            if (fxIds_[i] == id) return static_cast<int>(i);
        return -1;
    }

    // ---- per-slot voice/sample control (index-based, for setup/tests)
    void setVoiceType(int slot, VoiceType type) {
        if (slot < 0 || slot >= static_cast<int>(slots_.size())) return;
        slots_[slot]->setVoiceType(type, sampleRate_);
    }
    void setSamplerBuffer(int slot, const float* data, int length, double sampleRate) {
        if (slot < 0 || slot >= static_cast<int>(slots_.size())) return;
        if (auto* sv = dynamic_cast<SamplerVoice*>(slots_[slot]->voice.get()))
            sv->setBuffer(data, length, sampleRate);
    }
    // Phase 3-fix: hand the same sample buffer to EVERY Sampler slot. A sample
    // loaded once (FileChooser) must be heard on dynamically-added Sampler
    // slots too — the Phase 2 single-slot code only armed Slot 0, so Palette
    // DnD Sampler lumps (added as id >= 1) played silence. RT-safe leaf: just
    // pointer + length + sr copies into each SamplerVoice.
    void setSamplerBufferAll(const float* data, int length, double sampleRate) {
        for (auto& s : slots_)
            if (s->voiceType == VoiceType::Sampler)
                if (auto* sv = dynamic_cast<SamplerVoice*>(s->voice.get()))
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
    // Phase 3-4a: remove the route matching (sourceId, targetSlotId, paramId).
    // Used by clay-welding's unweld gesture. Id-based, so it survives removes.
    void removeModRoute(int sourceId, int targetSlotId, uint32_t paramId) {
        modRoutes_.erase(
            std::remove_if(modRoutes_.begin(), modRoutes_.end(),
                [&](const ModRoute& r) {
                    return r.sourceId == sourceId
                        && r.targetSlotId == targetSlotId
                        && r.paramId == paramId;
                }),
            modRoutes_.end());
    }
    void clearModRoutes()                   { modRoutes_.clear(); }
    // Phase 3-4b: remove all routes between a (modulator, slot) pair,
    // regardless of param. Used by unweld, which doesn't track the param.
    void removeModRouteByPair(int sourceId, int targetSlotId) {
        modRoutes_.erase(
            std::remove_if(modRoutes_.begin(), modRoutes_.end(),
                [&](const ModRoute& r) {
                    return r.sourceId == sourceId && r.targetSlotId == targetSlotId;
                }),
            modRoutes_.end());
    }
    void setDejavuProbability(int channel, float prob) {
        dejavu_.setProbability(channel, prob);
    }

    // ---- insert FX chain. setFx is index-based (Phase 3-3a); None resets
    // that slot to bypass (nullptr). It does NOT participate in the id system
    // (fxIds_[slot] stays -1) — UI removes only addFx-created FX via id.
    void setFx(int slot, FxType type) {
        if (slot < 0) return;
        if (slot >= static_cast<int>(fxChain_.size())) {
            fxChain_.resize(slot + 1);
            fxIds_.resize(slot + 1, -1);
            fxTypes_.resize(slot + 1, FxType::None);   // Phase 3-5a: keep parallel (setFx path too)
        }
        fxChain_[slot] = makeFx(type);
        fxTypes_[slot] = type;                         // Phase 3-5a: record for fxTypeForId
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
    // Phase 3-3c: stable id of the slot at a given index (test/setup only).
    int slotIdAt(int slot) const     { return slots_[slot]->id; }
    // Phase 3-4b: the slot's current voice type, for choosing a mod target.
    VoiceType slotVoiceType(int slot) const {
        if (slot < 0 || slot >= static_cast<int>(slots_.size())) return VoiceType::Fm;
        return slots_[slot]->voiceType;
    }

    // Phase 3-5a: per-module audio-reactive level, keyed by stable id. UI
    // thread reads via atomic load. id out of [0,kHardCap) -> 0.0 (silent
    // pulse; audio still plays). kHardCap is large enough that realistic
    // module counts never hit it.
    static constexpr int kHardCap = 512;
    float slotLevel(int id) const { return lvl(slotLevel_, id); }
    float modLevel(int id) const { return lvl(modLevel_, id); }
    float fxLevel(int id)  const { return lvl(fxLevel_, id); }
    // Phase 3-5a: the FxType an addFx-created FX was added with, by id.
    // setFx (index-based, Phase 3-3a) FX are id-less and return None here —
    // they are not represented as UI lumps.
    FxType fxTypeForId(int id) const {
        for (size_t i = 0; i < fxIds_.size(); ++i)
            if (fxIds_[i] == id && i < fxTypes_.size()) return fxTypes_[i];
        return FxType::None;
    }

    void process(float* mono, int n) {
        if (n <= 0) return;

        const BeatRange range = transport_.advance(n);
        for (auto& s : slots_) s->collectEvents(range, transport_);

        // Phase 3-5a: zero per-slot square-sum accumulators for this block.
        // slotSqBuf_ is kept parallel to slots_ by addSlot, so fill never allocates.
        std::fill(slotSqBuf_.begin(), slotSqBuf_.begin() + slots_.size(), 0.0f);

        const double bpm = transport_.bpm();
        for (int i = 0; i < n; ++i) {
            for (auto& m : modulators_) m->process(bpm);
            if (modUpdateCounter_ <= 0) {
                applyModMatrix();
                modUpdateCounter_ = kModUpdateSamples;
            }
            --modUpdateCounter_;

            float sum = 0.0f;
            for (size_t si = 0; si < slots_.size(); ++si) {
                auto& s = slots_[si];
                if (!s->active) continue;
                const float sample = s->renderSample(i);
                if (s->consumeNoteOn())  for (auto& m : modulators_) m->trigger();
                if (s->consumeNoteOff()) for (auto& m : modulators_) m->release();
                const float g = s->gain * sample;
                sum += g;
                slotSqBuf_[si] += g * g;   // Phase 3-5a: accumulate
            }
            mono[i] = sum;
        }

        // Phase 3-5a: invN shared by per-FX and per-slot RMS stores.
        const float invN = 1.0f / static_cast<float>(n);

        // Phase 3-5a: per-FX post-stage RMS. fxChain_ processes mono in place;
        // measure the level after each stage. setFx-created slots (fxIds_ == -1)
        // still process but skip the store, preserving C2a determinism. The
        // sq > 0 guard holds the last non-silent reading so a meter doesn't
        // drop to zero between hits (mirrors the per-slot silence-hold).
        for (size_t fi = 0; fi < fxChain_.size(); ++fi) {
            if (!fxChain_[fi]) continue;
            fxChain_[fi]->process(mono, n);
            const int id = (fi < fxIds_.size()) ? fxIds_[fi] : -1;
            if (id >= 0 && id < kHardCap) {
                float sq = 0.0f;
                for (int i = 0; i < n; ++i) sq += mono[i] * mono[i];
                if (sq > 0.0f)
                    fxLevel_[id].store(std::sqrt(sq * invN),
                                       std::memory_order_relaxed);
            }
        }
        for (int i = 0; i < n; ++i) mono[i] *= kMasterGain;
        for (auto& s : slots_) s->flushCarryOver();

        // Phase 3-5a: store per-slot RMS keyed by stable id.
        for (size_t si = 0; si < slots_.size(); ++si) {
            const int id = slots_[si]->id;
            if (id >= 0 && id < kHardCap && slotSqBuf_[si] > 0.0f)
                slotLevel_[id].store(std::sqrt(slotSqBuf_[si] * invN),
                                     std::memory_order_relaxed);
        }

        // Phase 3-5a: sample each modulator's current output value.
        for (size_t mi = 0; mi < modulators_.size(); ++mi) {
            const int id = modIds_[mi];
            if (id >= 0 && id < kHardCap)
                modLevel_[id].store(modulators_[mi]->lastOutput(),
                                    std::memory_order_relaxed);
        }
    }

    // C7: apply each route's modulator output to its target slot's voice param.
    // Phase 3-3c: source/target resolve through stable ids, so routes survive
    // removal of unrelated modules.
    void applyModMatrix() {
        for (const auto& r : modRoutes_) {
            const int srcIdx = modIndexForId(r.sourceId);
            if (srcIdx < 0) continue;
            const float modOut = modulators_[srcIdx]->lastOutput();
            const bool  uni    = modulators_[srcIdx]->isUnipolar();
            const float delta  = uni ? (r.amount * modOut)
                                     : (r.amount * (modOut - 0.5f) * 2.0f);
            const int tgtIdx = slotIndexForId(r.targetSlotId);
            if (tgtIdx < 0) continue;
            const auto& slot = slots_[tgtIdx];
            if (r.paramId < kMaxVoiceParams) {
                const float base = slot->baseParams[r.paramId];
                const float effective = std::clamp(base + delta, 0.0f, 1.0f);
                slot->voice->setParam(r.paramId, effective);
            }
        }
    }

private:
    // Phase 3-5a: bounds-checked atomic load for level getters.
    float lvl(const std::atomic<float>* arr, int id) const {
        return (id >= 0 && id < kHardCap) ? arr[id].load(std::memory_order_relaxed) : 0.0f;
    }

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
        explicit Slot(Dejavu& d, int channel, int id)
            : seq(d, channel), voice(std::make_unique<FmVoice>()), id(id) {}

        void prepare(double sampleRate) { voice->prepare(sampleRate); }

        void setVoiceType(VoiceType type, double sampleRate) {
            voiceType = type;   // Phase 3-4b: remember for mod-target selection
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
        const int id;             // Phase 3-3c: stable id (survives erase)
        VoiceType voiceType = VoiceType::Fm;   // Phase 3-4b: mod-target selection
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

    // Phase 3-3c: stable ids. Slot stores its own id; Modulator/Fx are
    // tracked here in parallel (external classes without id fields).
    int nextSlotId_ = 0;
    int nextModId_  = 0;
    int nextFxId_   = 0;
    std::vector<int> modIds_;
    std::vector<int> fxIds_;
    std::vector<FxType> fxTypes_;   // Phase 3-5a: parallel to fxChain_ (addFx records here)

    // Phase 3-5a: per-module reactive levels (audio writes, UI reads).
    std::atomic<float> slotLevel_[kHardCap]{};
    std::atomic<float> modLevel_[kHardCap]{};   // modulator lastOutput()
    std::atomic<float> fxLevel_[kHardCap]{};    // post-FX mono RMS
    std::vector<float> slotSqBuf_;   // per-slot square-sum accumulator, kept parallel by addSlot

    double sampleRate_ = 0.0;
    int    modUpdateCounter_ = 0;
};

} // namespace guraph
