#pragma once

#include <atomic>
#include <vector>
#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_audio_formats/juce_audio_formats.h>
#include "engine/Engine.h"
#include "dsp/FmVoice.h"

//==============================================================================
// GuRaph - glitchcore groovebox (semi-modular synth, node-canvas UI).
//
// Hosts the Engine (RhythmSeq -> FmVoice -> master gain) and bridges the UI
// and audio threads with a small set of std::atomic channels. No APVTS in
// Phase 1 — the canvas UI drives raw atomics directly (design doc §5).
//==============================================================================
class GuRaphAudioProcessor : public juce::AudioProcessor
{
public:
    GuRaphAudioProcessor();
    ~GuRaphAudioProcessor() override;

    //==========================================================================
    void prepareToPlay(double sampleRate, int samplesPerBlock) override;
    void releaseResources() override;
    bool isBusesLayoutSupported(const BusesLayout& layouts) const override;
    void processBlock(juce::AudioBuffer<float>&, juce::MidiBuffer&) override;

    //==========================================================================
    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override;

    //==========================================================================
    const juce::String getName() const override;
    bool acceptsMidi() const override;
    bool producesMidi() const override;
    bool isMidiEffect() const override;
    double getTailLengthSeconds() const override;

    //==========================================================================
    int getNumPrograms() override;
    int getCurrentProgram() override;
    void setCurrentProgram(int index) override;
    const juce::String getProgramName(int index) override;
    void changeProgramName(int index, const juce::String& newName) override;

    //==========================================================================
    void getStateInformation(juce::MemoryBlock& destData) override;
    void setStateInformation(const void* data, int sizeInBytes) override;

    //==========================================================================
    // UI <-> audio parameter channel (lock-free). The canvas UI writes from
    // the message thread; processBlock reads and forwards to the engine's
    // RT-safe setters at each block boundary. outputRms flows the other way
    // and drives the canvas's pulse animation.
    std::atomic<bool>  playRequest  { true  };  // auto-play on launch (Phase 1 brief)
    std::atomic<float> bpmValue     { 140.0f };
    std::atomic<float> fmIndexValue    { 0.5f };
    std::atomic<float> driveValue      { 0.0f };
    std::atomic<float> dejavuProbValue { 0.0f };   // Task B: Dejavu channel-0 probability (SEQ ring gesture)
    std::atomic<int>   fxTypeValue  { 0 };     // C3a: 0=None,1=Bitcrush,2=Delay,3=Comb,4=RingMod,5=Stutter (FX core click cycle)
    std::atomic<float> fxParamValue { 0.5f };  // C3a: representative param (FX ring drag)
    std::atomic<int>   voiceTypeValue { 0 };   // C6b-2: 0=Fm, 1=Am, 2=Sampler (key gesture o/f/a)
    std::atomic<float> outputRms       { 0.0f };

    // C6b-2: load a WAV/AIFF/etc into Slot 0's SamplerVoice. Non-RT (file I/O
    // + decode); call from the message thread (FileChooser). Returns true on
    // success. The decoded mono buffer is held in sampleBuffer_ so the
    // SamplerVoice's borrowed pointer stays valid.
    bool loadSampleFile(const juce::File& file);

    // Phase 3-5a: per-module reactive levels + FX type, for SculptView. Read-
    // only atomic loads (UI thread). Delegates to Engine.
    float            slotLevel(int id) const { return engine_.slotLevel(id); }
    float            modLevel(int id)  const { return engine_.modLevel(id); }
    float            fxLevel(int id)   const { return engine_.fxLevel(id); }
    guraph::Engine::FxType fxType(int id) const { return engine_.fxTypeForId(id); }

    // Phase 3-3b-2b: dynamic module add/remove (palette DnD). add* return the
    // new module's Engine id (stable across removes, Phase 3-3c), or -1 on
    // failure. Non-RT (make_unique / erase + pattern copy / route add); call
    // from the message thread while stopped. TEMPORARY wiring (see .cpp): add
    // seeds an audible baseline (cloned rhythm / mod route / fixed FX params).
    // A truly modular system would leave new modules silent until patched
    // (Phase 3-4 clay-welding).
    int  addSlotModule(int voiceSub);
    int  addModulatorModule();
    int  addFxModule(int fxSub);
    void removeSlotModule(int id);
    void removeModulatorModule(int id);
    void removeFxModule(int id);
    // Phase 3-4a: clay-welding patch. Weld a modulator to a slot's FM index
    // (onWeld), or sever it (onUnweld). Non-RT (modRoutes_ vector mutation);
    // call from the message thread. Param selection UI arrives later.
    void addModRouteForModule(int modId, int slotId);
    void removeModRouteForModule(int modId, int slotId);

private:
    // engine_ stays private on purpose: reaching into Transport/Seq/Voice
    // from the UI thread while audio runs is a data race. All UI -> audio
    // influence flows through the atomics above into the engine's RT
    // setters inside processBlock. Exposing Engine& publicly would
    // reintroduce the race HANDOVER Task 8 M1 warns about; grow a proper
    // param FIFO in Phase 2 if more direct access is ever needed.
    guraph::Engine engine_;
    // Reused across blocks; resized once in prepareToPlay (never in
    // processBlock) so no allocation touches the audio thread.
    std::vector<float> monoBuffer_;

    // C3a: detect FX type/param changes between blocks. C3a routes setFx
    // through processBlock (Standalone-acceptable alloc); C3b will replace
    // this with a lock-free queue + message-thread handoff.
    int   lastFxType_  = 0;
    float lastFxParam_ = -1.0f;   // sentinel: never matches a real [0,1] value -> forces first apply

    // C6b-2: voice-type swap via processBlock (same standalone-acceptable
    // pattern as FX), plus the decoded sample buffer that backs a SamplerVoice.
    int lastVoiceType_ = 0;
    juce::AudioBuffer<float> sampleBuffer_;
    juce::AudioFormatManager formatManager_;
    double sampleOriginalSr_ = 48000.0;
    bool sampleLoaded_ = false;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(GuRaphAudioProcessor)
};
