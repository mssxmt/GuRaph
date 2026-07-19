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
} // namespace

//==============================================================================
GuRaphAudioProcessor::GuRaphAudioProcessor()
    : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true))
{
    // Stamp the Phase 1 demo groove before audio starts — single-threaded
    // ctor, so the non-RT-safe loadDefaultPattern is fine here.
    engine_.loadDefaultPattern();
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
}

void GuRaphAudioProcessor::releaseResources()
{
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
