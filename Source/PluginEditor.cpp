#include "PluginEditor.h"
#include "PluginProcessor.h"

//==============================================================================
GuRaphAudioProcessorEditor::GuRaphAudioProcessorEditor(GuRaphAudioProcessor& p)
    : juce::AudioProcessorEditor(p), processorRef(p)
{
    setSize(900, 600);
}

GuRaphAudioProcessorEditor::~GuRaphAudioProcessorEditor() = default;

void GuRaphAudioProcessorEditor::paint(juce::Graphics& g)
{
    g.fillAll(juce::Colours::black);

    g.setColour(juce::Colours::white);
    g.setFont(juce::FontOptions(24.0f));
    g.drawText("GuRaph", getLocalBounds(), juce::Justification::centred);
}

void GuRaphAudioProcessorEditor::resized()
{
}
