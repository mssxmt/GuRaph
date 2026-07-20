#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>
#include "ui/SculptView.h"
#include "ui/PaletteView.h"

class GuRaphAudioProcessor;

//==============================================================================
// GuRaphAudioProcessorEditor - main window.
//
// Phase 3: hosts SculptView (3D canvas) + PaletteView (module buttons).
//==============================================================================
class GuRaphAudioProcessorEditor : public juce::AudioProcessorEditor
{
public:
    explicit GuRaphAudioProcessorEditor(GuRaphAudioProcessor&);
    ~GuRaphAudioProcessorEditor() override;

    void resized() override;

private:
    SculptView  sculpt_;
    PaletteView palette_;
    GuRaphAudioProcessor& processorRef_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(GuRaphAudioProcessorEditor)
};
