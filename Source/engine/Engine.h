#pragma once
#include <array>
#include "../core/Dejavu.h"
#include "../core/Event.h"
#include "../core/Transport.h"
#include "../seq/RhythmSeq.h"
#include "../dsp/FmVoice.h"
namespace guraph {

// Engine: sample-accurate wiring of one RhythmSeq -> one FmVoice -> a fixed
// master gain. This is the Phase 1 "single slot" of the eventual 8-voice
// semimodular graph (design doc §4). Per-block process model:
//   1. transport.advance() yields the block's beat window [startBeat, endBeat)
//   2. seq.process() emits NoteEvents into a fixed-size array — the emit
//      callback only copies into the buffer, so no allocation reaches the
//      audio thread
//   3. the block is walked sample-by-sample; at each event's sampleOffset
//      the engine applies that event's parameter locks (voice.setParam) and
//      THEN calls noteOn, so the hit carries its locked timbre from the very
//      first rendered sample
//   4. a single master gain (0.8f) — no FX bus, no mixing in Phase 1
//
// Why a single voice (monophonic): the RhythmSeq emits percussive one-shots
// that rarely overlap within their decay tail, and retriggering the same
// voice gives every hit an identical attack transient (see AdEnvelope's
// hard-retrigger rationale). Polyphony arrives with the 8-slot graph in
// Phase 2 — adding it here would just be undone when slots land.
//
// Threading contract: prepare() and the seq()/transport() accessors are
// non-RT — call from the UI/init thread while stopped, or (from Task 8)
// via the atomic parameter channel the PluginProcessor mediates. process()
// is audio-thread only and allocation-free. See RhythmSeq's and FmVoice's
// contract comments for the wider model this slots into.
class Engine {
public:
    static constexpr int kMaxEventsPerBlock = 256;
    static constexpr float kMasterGain = 0.8f;

    Engine() : dejavu_(kDefaultSeed), seq_(dejavu_, 0) {}
    // seq_ holds a Dejavu& into this same object, so a copy would leave the
    // new seq_ referencing the source's dejavu_ and dangle once the source
    // dies. Move is not meaningful for a referential graph either. Forced
    // non-copyable here rather than left implicit so the invariant reads at
    // the type level (Task B introduced the Dejavu& dependency; A2 closes it).
    Engine(const Engine&)            = delete;
    Engine& operator=(const Engine&) = delete;

    // blockSize is accepted for API stability (the host reports a block size
    // and will forward it here from Task 8's prepareToPlay) but unused in
    // Phase 1: the engine renders whatever length process() is handed, and
    // the event buffer is a fixed 256-slot array, not sized off blockSize.
    // Kept in the signature so adding block-aware logic later needs no
    // second API change at every call site.
    void prepare(double sampleRate, [[maybe_unused]] int blockSize) {
        transport_.prepare(sampleRate);
        voice_.prepare(sampleRate);
    }

    // One-shot pattern setup (Task 8): stamps the Phase 1 demo groove —
    // 4-on-the-floor kick + off-beat metallic hits carrying an FM-index
    // plock. Call ONCE from a non-audio thread before audio starts (the
    // PluginProcessor ctor does this). Not RT-safe: it mutates seq_ state
    // with no synchronization.
    void loadDefaultPattern() {
        seq_.setLength(16);
        for (int s : {0, 4, 8, 12})
            seq_.setStep(s, true, 1.0f, 36, 1.0f);            // kick
        for (int s : {2, 7, 10}) {
            seq_.setStep(s, true, 0.6f, 60, 0.8f);            // metallic hit
            seq_.setPlock(s, FmVoice::kFmIndex, 0.8f);
        }
    }

    // RT-safe setters (Task 8): call from the audio thread (processBlock)
    // with values the host read from its atomics. The Engine itself owns no
    // atomics — keeping it JUCE-free — so the PluginProcessor mediates the
    // cross-thread handoff and calls these at the block boundary. Each
    // routes to one already-RT-safe leaf (Transport/FmVoice).
    void requestPlay(bool play) {
        if (play) transport_.play(); else transport_.stop();
    }
    void setBpm(double bpm)                  { transport_.setBpm(bpm); }
    void setVoiceParam(uint32_t id, float v) {
        voice_.setParam(id, v);
        if (id < FmVoice::kNumParams) baseParams_[id] = v;   // remember base for plock revert
    }

    // Dejavu per-channel probability (Task B). RT-safe: clamping is done
    // inside Dejavu::setProbability. The PluginProcessor will mediate the
    // UI->audio handoff (atomic) the same way it does for setVoiceParam;
    // for now this is exercised from the RT path and tests.
    void setDejavuProbability(int channel, float prob) {
        dejavu_.setProbability(channel, prob);
    }

    // Setup/test accessors. Single-thread (ctor/test) use only — once the
    // audio callback is running, reach the engine through the RT-safe
    // setters above rather than these, or you race process(). These stay
    // non-const deliberately: full const& + param FIFO is a Phase 2 concern,
    // and unit tests need to mutate seq_/voice_ off the audio thread.
    Transport& transport() { return transport_; }
    RhythmSeq& seq()       { return seq_; }
    FmVoice&   voice()     { return voice_; }
    Dejavu&    dejavu()    { return dejavu_; }

    void process(float* mono, int n) {
        if (n <= 0) return;

        // Collect this block's events into a fixed buffer. The lambda
        // captures by reference and only writes through eventCount, so a
        // flood of events saturates at kMaxEventsPerBlock instead of
        // allocating — remaining hits in an over-dense block are dropped,
        // which is musically preferable to an audio-thread allocation.
        std::array<NoteEvent, kMaxEventsPerBlock> events{};
        int eventCount = 0;
        const BeatRange range = transport_.advance(n);
        seq_.process(range, transport_, [&](const NoteEvent& e) {
            if (eventCount < kMaxEventsPerBlock) events[eventCount++] = e;
            // No clamp: beatToSampleOffset's +0.5 rounding can push a step
            // sitting just inside [startBeat, endBeat) up to sampleOffset n
            // (the rounding beats RhythmSeq's epsilon guard at the block
            // edge — see Transport handoff notes). Such an event belongs at
            // offset 0 of the NEXT block; carrying it over instead of
            // firing one sample early keeps the render bit-identical across
            // host block sizes.
        });

        // Walk the block. seq.process emits in ascending beat order, so
        // events[] is non-decreasing in sampleOffset and a single cursor
        // suffices — no per-block sort. Same-offset events all apply before
        // sample i is rendered.
        int cursor = 0;
        for (int i = 0; i < n; ++i) {
            // Apply events carried over from the previous block at the very
            // first sample of this one — they conceptually fire at offset 0
            // here. A separate queue (not the in-block events[]) because
            // their beat belonged to a prior BeatRange.
            if (i == 0 && carryCount_ > 0) {
                for (int c = 0; c < carryCount_; ++c) applyEvent(carry_[c]);
                carryCount_ = 0;
            }
            while (cursor < eventCount && events[cursor].sampleOffset == i)
                applyEvent(events[cursor++]);
            // Skip the FM/tanh cost when the voice is idle — output is 0
            // either way (amp envelope Idle), and not calling process()
            // keeps phase frozen until the next noteOn resets it. Critical
            // for the 8-voice target where most voices sit idle at once.
            mono[i] = voice_.isActive() ? kMasterGain * voice_.process() : 0.0f;
        }
        // Events whose sampleOffset landed at/after n carry over to the
        // next block. The cap is a safety net only — Phase 1's grid
        // density (1 step per ~5142 samples @140 BPM) cannot approach it.
        while (cursor < eventCount && carryCount_ < kCarryOverMax)
            carry_[carryCount_++] = events[cursor++];
    }

private:
    void applyEvent(const NoteEvent& e) {
        // Revert params plocked by the previous hit back to their base
        // values, so a non-plocked hit doesn't inherit the prior hit's
        // locked timbre. Without this, a plocked step's FM-index would
        // bleed into the next hit until the next setVoiceParam call —
        // musically wrong, and exactly the bleed Phase 1 carried as a
        // known limitation (HANDOVER Task 8 review LOW-2).
        for (int i = 0; i < revertedCount_; ++i) {
            const uint32_t id = reverted_[i];
            if (id < FmVoice::kNumParams) voice_.setParam(id, baseParams_[id]);
        }
        revertedCount_ = 0;
        // Apply this hit's plocks, remembering which params to revert next.
        // Plocks before noteOn so the hit's first sample already reflects
        // the locked timbre (design intent — no audible "settle").
        for (int i = 0; i < e.plockCount; ++i) {
            const uint32_t id = e.plocks[i].paramId;
            voice_.setParam(id, e.plocks[i].value);
            if (revertedCount_ < kMaxRevertedPerEvent && id < FmVoice::kNumParams)
                reverted_[revertedCount_++] = id;
        }
        voice_.noteOn(e.note, e.velocity);
    }

    static constexpr uint32_t kDefaultSeed = 42u;
    static constexpr int kCarryOverMax = 8;          // safety cap; unreachable at Phase 1 grid density
    static constexpr int kMaxRevertedPerEvent = 4;   // matches NoteEvent::plocks capacity

    Dejavu    dejavu_;      // declared before seq_ — seq_ holds a reference to it
    Transport transport_;
    RhythmSeq seq_;
    FmVoice   voice_;

    // Events that straddled the previous block boundary (sampleOffset >= n
    // after rounding) and must fire at offset 0 of the next process() call.
    std::array<NoteEvent, kCarryOverMax> carry_{};
    int carryCount_ = 0;

    // Plock revert: the base value of each voice param (kept in sync by
    // setVoiceParam) and the paramIds plocked by the most recent hit, to
    // restore at the next applyEvent.
    std::array<float, FmVoice::kNumParams> baseParams_{};
    std::array<uint32_t, kMaxRevertedPerEvent> reverted_{};
    int revertedCount_ = 0;
};

} // namespace guraph
