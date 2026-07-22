#include "PluginProcessor.h"
#include "PluginEditor.h"
#include <algorithm>
#include <cmath>

namespace {
// C3a: map the UI's stable FX index (0..5, see CanvasGeometry::kNumFxTypes)
// to the Engine's FxType. Kept in lockstep with the cycle order.
guraph::Engine::FxType toFxType(int i) {
    switch (i) {
        case 1: return guraph::Engine::FxType::Bitcrush;
        case 2: return guraph::Engine::FxType::Delay;
        case 3: return guraph::Engine::FxType::Comb;
        case 4: return guraph::Engine::FxType::RingMod;
        case 5: return guraph::Engine::FxType::Stutter;
        default: return guraph::Engine::FxType::None;
    }
}

// The single param the FX ring drives. Chosen per FX for maximum audible
// effect, so one ring gesture is enough to feel the FX. C3b will grow the
// per-FX param surface (Time/Freq/etc. as independent gestures).
uint32_t representativeParamId(int fxType) {
    switch (fxType) {
        case 1: return guraph::Bitcrush::kBits;
        case 2: return guraph::Delay::kMix;
        case 3: return guraph::Comb::kFeedback;
        case 4: return guraph::RingMod::kDepth;
        case 5: return guraph::Stutter::kInterval;
        default: return 0;
    }
}

// Fixed mid-range values for the non-representative params, so each FX is
// audible at a useful baseline (the ring then sweeps its representative on
// top). Without this, Delay's kMix alone would shift wet level with
// kTime/fb at their defaults (1 sample / 0 — effectively dry).
void applyFixedParams(guraph::FxBase* fx, int fxType) {
    switch (fxType) {
        case 1: fx->setParam(guraph::Bitcrush::kRate, 0.3f); break;
        case 2:
            fx->setParam(guraph::Delay::kTime, 0.3f);
            fx->setParam(guraph::Delay::kFeedback, 0.5f);
            break;
        case 3: fx->setParam(guraph::Comb::kFreq, 0.4f); break;
        case 4: fx->setParam(guraph::RingMod::kFreq, 0.5f); break;
        default: break;  // Stutter: kInterval is the only param; None: nothing
    }
}

// C6b-2: map the UI's voice-type index (0=Fm, 1=Am, 2=Sampler) to the
// Engine's VoiceType. Kept in lockstep with CanvasView's key gesture (f/a/o).
guraph::Engine::VoiceType toVoiceType(int i) {
    switch (i) {
        case 1: return guraph::Engine::VoiceType::Am;
        case 2: return guraph::Engine::VoiceType::Sampler;
        default: return guraph::Engine::VoiceType::Fm;
    }
}

// Phase 3-4b: the param a weld drives, chosen by the target slot's voice
// type so each slot gets its most expressive parameter. Explicit per-weld
// param selection UI is a later phase.
uint32_t representativeModParam(guraph::Engine::VoiceType vt) {
    switch (vt) {
        case guraph::Engine::VoiceType::Am:      return guraph::AmVoice::kDepth;
        case guraph::Engine::VoiceType::Sampler: return guraph::SamplerVoice::kSliceSelect;
        default:                                 return guraph::FmVoice::kFmIndex;
    }
}
} // namespace

//==============================================================================
GuRaphAudioProcessor::GuRaphAudioProcessor()
    : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true))
{
    // Stamp the Phase 1 demo groove before audio starts — single-threaded
    // ctor, so the non-RT-safe loadDefaultPattern is fine here.
    engine_.loadDefaultPattern();
    // C6b-2: WAV/AIFF reader registry for loadSampleFile.
    formatManager_.registerBasicFormats();
}

GuRaphAudioProcessor::~GuRaphAudioProcessor() = default;

//==============================================================================
void GuRaphAudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock)
{
    engine_.prepare(sampleRate, samplesPerBlock);
    // Size the mono work buffer to the host's promised block size. If a host
    // ever hands processBlock more than this, we clamp rather than allocate.
    monoBuffer_.assign(static_cast<size_t>(std::max(1, samplesPerBlock)), 0.0f);

    // Apply the current UI parameter snapshot so the engine starts in the
    // state the (soon-to-be-created) editor will display.
    engine_.requestPlay(playRequest.load(std::memory_order_relaxed));
    engine_.setBpm(static_cast<double>(bpmValue.load(std::memory_order_relaxed)));
    engine_.setVoiceParam(guraph::FmVoice::kFmIndex, fmIndexValue.load(std::memory_order_relaxed));
    engine_.setVoiceParam(guraph::FmVoice::kDrive,   driveValue.load(std::memory_order_relaxed));
    engine_.setDejavuProbability(0, dejavuProbValue.load(std::memory_order_relaxed));

    // C3a: install the UI's current FX and stamp fixed + representative params.
    {
        const int t = fxTypeValue.load(std::memory_order_relaxed);
        engine_.setFx(0, toFxType(t));
        if (auto* fx = engine_.fx(0)) {
            applyFixedParams(fx, t);
            fx->setParam(representativeParamId(t), fxParamValue.load(std::memory_order_relaxed));
        }
        lastFxType_ = t;
        lastFxParam_ = fxParamValue.load(std::memory_order_relaxed);
    }

    // C6b-2: apply voice-type snapshot (Fm/Am/Sampler) + buffer if Sampler.
    {
        const int vt = voiceTypeValue.load(std::memory_order_relaxed);
        engine_.setVoiceType(0, toVoiceType(vt));
        if (vt == 2 && sampleLoaded_) {
            engine_.setSamplerBuffer(0, sampleBuffer_.getReadPointer(0),
                                     sampleBuffer_.getNumSamples(), sampleOriginalSr_);
        }
        lastVoiceType_ = vt;
    }
}

void GuRaphAudioProcessor::releaseResources()
{
}

// C6b-2: decode an audio file to mono float and hold it in sampleBuffer_.
// The SamplerVoice borrows this pointer, so the buffer must outlive the
// voice (it does — sampleBuffer_ is a member). Non-RT: file I/O + decode.
bool GuRaphAudioProcessor::loadSampleFile(const juce::File& file)
{
    auto reader = std::unique_ptr<juce::AudioFormatReader>(
        formatManager_.createReaderFor(file));
    if (!reader) return false;

    const int numChannels = reader->numChannels;
    const int numSamples  = static_cast<int>(reader->lengthInSamples);
    if (numChannels <= 0 || numSamples <= 0) return false;

    juce::AudioBuffer<float> tmp(numChannels, numSamples);
    reader->read(&tmp, 0, numSamples, 0, true, true);

    // Mix down to mono (averaging) — the engine is mono until Phase 2 bus
    // structure lands. Future: keep stereo and let the bus layer handle it.
    sampleBuffer_.setSize(1, numSamples);
    const float scale = 1.0f / static_cast<float>(numChannels);
    for (int i = 0; i < numSamples; ++i) {
        float sum = 0.0f;
        for (int ch = 0; ch < numChannels; ++ch) sum += tmp.getSample(ch, i);
        sampleBuffer_.setSample(0, i, sum * scale);
    }
    sampleOriginalSr_ = reader->sampleRate > 0.0 ? reader->sampleRate : 48000.0;
    sampleLoaded_ = true;
    // Phase 3-fix: re-arm every Sampler slot, not just Slot 0. A load mid-
    // session must reach dynamically-added Sampler lumps (Palette DnD) too.
    engine_.setSamplerBufferAll(sampleBuffer_.getReadPointer(0),
                                sampleBuffer_.getNumSamples(), sampleOriginalSr_);
    return true;
}

// Phase 3-3b-2b: palette DnD add/remove. Each add seeds an audible baseline
// so the user hears the new module immediately; a truly modular system would
// leave it silent until patched (Phase 3-4 clay-welding). These wiring
// choices are TEMPORARY stopgaps, called out per-method.
int GuRaphAudioProcessor::addSlotModule(int voiceSub)
{
    const int id = engine_.addSlot(guraph::Engine::VoiceType{ voiceSub });
    if (id < 0) return id;
    // Phase 3-3c: addSlot returns a stable id; the index-based setters below
    // need the slot's current vector index, so resolve id -> index.
    const int idx = engine_.slotIndexForId(id);
    // TEMPORARY: clone Slot 0's rhythm so the new voice makes sound. Truly
    // modular: the voice is silent until a SEQ is patched in (Phase 3-4).
    if (idx >= 0 && engine_.numSlots() > 0)
        engine_.seq(idx).copyPatternFrom(engine_.seq(0));
    if (idx >= 0) {
        engine_.setActive(idx, true);
        engine_.setGain(idx, 0.5f);   // leave headroom alongside Slot 0
    }
    // Phase 3-fix: a freshly-added Sampler slot must inherit the loaded sample
    // now, otherwise it stays silent until the next FileChooser load.
    if (idx >= 0 && voiceSub == 2 && sampleLoaded_)
        engine_.setSamplerBuffer(idx, sampleBuffer_.getReadPointer(0),
                                 sampleBuffer_.getNumSamples(), sampleOriginalSr_);
    return id;
}

int GuRaphAudioProcessor::addModulatorModule()
{
    const int id = engine_.addModulator();
    // Phase 3-4a: no auto-route. The modulator is silent until the user
    // welds it to a slot (onWeld) — modular principle: a module affects
    // sound only when patched.
    return id;
}

int GuRaphAudioProcessor::addFxModule(int fxSub)
{
    // Palette convention: 0=Bitcrush..4=Stutter (None excluded). +1 maps to
    // the Engine FxType enum (None=0).
    const int id = engine_.addFx(guraph::Engine::FxType{ fxSub + 1 });
    if (id < 0) return id;
    const int idx = engine_.fxIndexForId(id);
    if (auto* fx = engine_.fx(idx)) {
        applyFixedParams(fx, fxSub + 1);
        fx->setParam(representativeParamId(fxSub + 1), 0.5f);  // audible baseline
    }
    return id;
}

void GuRaphAudioProcessor::removeSlotModule(int id)      { engine_.removeSlot(id); }
void GuRaphAudioProcessor::removeModulatorModule(int id) { engine_.removeModulator(id); }
void GuRaphAudioProcessor::removeFxModule(int id)        { engine_.removeFx(id); }

void GuRaphAudioProcessor::addModRouteForModule(int modId, int slotId)
{
    const int slotIdx = engine_.slotIndexForId(slotId);
    if (slotIdx < 0) return;
    // Phase 3-4b: target the slot's representative param by voice type, so a
    // weld on an AM slot drives depth, on a Sampler drives slice select, on
    // FM drives FM index. (Explicit per-weld param-pick UI is a later phase.)
    const uint32_t param = representativeModParam(engine_.slotVoiceType(slotIdx));
    engine_.addModRoute({ modId, slotId, param, 0.5f });
}
void GuRaphAudioProcessor::removeModRouteForModule(int modId, int slotId)
{
    engine_.removeModRouteByPair(modId, slotId);
}

bool GuRaphAudioProcessor::isBusesLayoutSupported(const BusesLayout& layouts) const
{
    return layouts.getMainOutputChannelSet() == juce::AudioChannelSet::stereo();
}

void GuRaphAudioProcessor::processBlock(juce::AudioBuffer<float>& buffer, juce::MidiBuffer& midiMessages)
{
    juce::ignoreUnused(midiMessages);
    juce::ScopedNoDenormals noDenormals;

    // Drain the UI -> audio parameter channel at the block boundary, then
    // render. Each setter routes to an already-RT-safe leaf (Transport /
    // FmVoice), so no locks or allocations reach this thread.
    engine_.requestPlay(playRequest.load(std::memory_order_relaxed));
    engine_.setBpm(static_cast<double>(bpmValue.load(std::memory_order_relaxed)));
    engine_.setVoiceParam(guraph::FmVoice::kFmIndex, fmIndexValue.load(std::memory_order_relaxed));
    engine_.setVoiceParam(guraph::FmVoice::kDrive,   driveValue.load(std::memory_order_relaxed));
    engine_.setDejavuProbability(0, dejavuProbValue.load(std::memory_order_relaxed));

    // C3a: FX type (rare; setFx may allocate — acceptable in Standalone; C3b
    // will route via a lock-free queue from the message thread). The
    // representative param is continuous and RT-safe.
    {
        const int t = fxTypeValue.load(std::memory_order_relaxed);
        if (t != lastFxType_) {
            engine_.setFx(0, toFxType(t));
            if (auto* fx = engine_.fx(0)) {
                applyFixedParams(fx, t);
                fx->setParam(representativeParamId(t), fxParamValue.load(std::memory_order_relaxed));
            }
            lastFxType_ = t;
            lastFxParam_ = fxParamValue.load(std::memory_order_relaxed);
        } else {
            const float pv = fxParamValue.load(std::memory_order_relaxed);
            if (pv != lastFxParam_) {
                if (auto* fx = engine_.fx(0)) fx->setParam(representativeParamId(t), pv);
                lastFxParam_ = pv;
            }
        }
    }

    // C6b-2: voice-type swap (rare; setVoiceType may allocate — Standalone-
    // acceptable; C3b will route via lock-free queue). Sampler also needs
    // the buffer pointer; we hand it over on every Sampler activation
    // (cheap — just a pointer + length + sampleRate).
    {
        const int vt = voiceTypeValue.load(std::memory_order_relaxed);
        if (vt != lastVoiceType_) {
            engine_.setVoiceType(0, toVoiceType(vt));
            if (vt == 2 && sampleLoaded_) {
                engine_.setSamplerBuffer(0, sampleBuffer_.getReadPointer(0),
                                         sampleBuffer_.getNumSamples(), sampleOriginalSr_);
            }
            lastVoiceType_ = vt;
        }
    }

    const int numSamples  = buffer.getNumSamples();
    const int numChannels = buffer.getNumChannels();
    // Clamp to the prepared mono buffer; render only what fits, zero the
    // rest. Allocation in processBlock is forbidden, so we never resize here.
    const int n = std::min(numSamples, static_cast<int>(monoBuffer_.size()));
    if (n <= 0)
    {
        buffer.clear();
        return;
    }

    engine_.process(monoBuffer_.data(), n);

    // Mono -> all output channels (stereo in Phase 1). Master gain is already
    // baked into the engine output (0.8f), so this is a straight copy.
    float sumSq = 0.0f;
    for (int ch = 0; ch < numChannels; ++ch)
    {
        auto* dst = buffer.getWritePointer(ch);
        for (int i = 0; i < n; ++i) dst[i] = monoBuffer_[i];
        for (int i = n; i < numSamples; ++i) dst[i] = 0.0f;
        if (ch == 0)
            for (int i = 0; i < n; ++i) sumSq += monoBuffer_[i] * monoBuffer_[i];
    }

    // Publish RMS for the canvas pulse (channel-0 energy).
    const float rms = std::sqrt(sumSq / static_cast<float>(n));
    outputRms.store(rms, std::memory_order_relaxed);
}

//==============================================================================
juce::AudioProcessorEditor* GuRaphAudioProcessor::createEditor()
{
    return new GuRaphAudioProcessorEditor(*this);
}

bool GuRaphAudioProcessor::hasEditor() const
{
    return true;
}

//==============================================================================
const juce::String GuRaphAudioProcessor::getName() const
{
    return JucePlugin_Name;
}

bool GuRaphAudioProcessor::acceptsMidi() const
{
    return true;
}

bool GuRaphAudioProcessor::producesMidi() const
{
    return false;
}

bool GuRaphAudioProcessor::isMidiEffect() const
{
    return false;
}

double GuRaphAudioProcessor::getTailLengthSeconds() const
{
    return 0.0;
}

//==============================================================================
int GuRaphAudioProcessor::getNumPrograms()
{
    return 1;
}

int GuRaphAudioProcessor::getCurrentProgram()
{
    return 0;
}

void GuRaphAudioProcessor::setCurrentProgram(int index)
{
    juce::ignoreUnused(index);
}

const juce::String GuRaphAudioProcessor::getProgramName(int index)
{
    juce::ignoreUnused(index);
    return {};
}

void GuRaphAudioProcessor::changeProgramName(int index, const juce::String& newName)
{
    juce::ignoreUnused(index, newName);
}

//==============================================================================
void GuRaphAudioProcessor::getStateInformation(juce::MemoryBlock& destData)
{
    // No saved state in Phase 1 — APVTS-backed persistence is a later phase.
    juce::ignoreUnused(destData);
}

void GuRaphAudioProcessor::setStateInformation(const void* data, int sizeInBytes)
{
    juce::ignoreUnused(data, sizeInBytes);
}

//==============================================================================
// This creates new instances of the plugin.
juce::AudioProcessor* JUCE_CALLTYPE createPluginFilter()
{
    return new GuRaphAudioProcessor();
}
