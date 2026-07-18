#include "PluginProcessor.h"
#include "PluginEditor.h"

//==============================================================================
GuRaphAudioProcessor::GuRaphAudioProcessor()
    : AudioProcessor(BusesProperties().withOutput("Output", juce::AudioChannelSet::stereo(), true))
{
}

GuRaphAudioProcessor::~GuRaphAudioProcessor() = default;

//==============================================================================
void GuRaphAudioProcessor::prepareToPlay(double sampleRate, int samplesPerBlock)
{
    juce::ignoreUnused(sampleRate, samplesPerBlock);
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
    buffer.clear(); // Silent output — DSP engine lands in later Phase 1 tasks.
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
    // No state yet — placeholder for later APVTS-based state (SPEC TBD).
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
