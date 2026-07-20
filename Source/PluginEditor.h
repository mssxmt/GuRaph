#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>
#include "ui/SculptView.h"

//==============================================================================
// GuRaphAudioProcessorEditor - main window (PluginEditor).
//
// Thin host for CanvasView (Task 9). All painting and interaction live in
// CanvasView; this class just sizes it to fill the window.
//==============================================================================
class GuRaphAudioProcessorEditor : public juce::AudioProcessorEditor
{
public:
    explicit GuRaphAudioProcessorEditor(GuRaphAudioProcessor&);
    ~GuRaphAudioProcessorEditor() override;

    //==========================================================================
    void resized() override;

private:
    // No processorRef: SculptView holds the processor reference it needs.
    // The editor reaches the processor through JUCE's base class if ever
    // required, keeping this class a pure layout shell.
    SculptView sculpt_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(GuRaphAudioProcessorEditor)
};
