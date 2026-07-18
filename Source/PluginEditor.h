#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>

//==============================================================================
// Forward declaration
class GuRaphAudioProcessor;

//==============================================================================
// GuRaphAudioProcessorEditor - main window (PluginEditor).
//
// Task 1: minimal placeholder (black background, "GuRaph" label).
// The node-canvas UI (Source/ui/CanvasView) lands in Task 9.
//==============================================================================
class GuRaphAudioProcessorEditor : public juce::AudioProcessorEditor
{
public:
    explicit GuRaphAudioProcessorEditor(GuRaphAudioProcessor&);
    ~GuRaphAudioProcessorEditor() override;

    //==========================================================================
    void paint(juce::Graphics& g) override;
    void resized() override;

private:
    GuRaphAudioProcessor& processorRef;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(GuRaphAudioProcessorEditor)
};
