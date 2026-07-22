#pragma once

#include <juce_audio_processors/juce_audio_processors.h>
#include <juce_gui_basics/juce_gui_basics.h>
#include <memory>
#include "ui/SculptView.h"
#include "ui/PaletteView.h"

class GuRaphAudioProcessor;

//==============================================================================
// GuRaphAudioProcessorEditor - main window.
//
// Phase 3: hosts SculptView (3D canvas) + PaletteView (module buttons).
// Phase 3-3b-2b: also a DragAndDropContainer so PaletteView can start drags
// that land on SculptView (drop = add module + lump; off-canvas drag on a
// lump = remove).
//==============================================================================
class GuRaphAudioProcessorEditor : public juce::AudioProcessorEditor,
                                   public juce::DragAndDropContainer
{
public:
    explicit GuRaphAudioProcessorEditor(GuRaphAudioProcessor&);
    ~GuRaphAudioProcessorEditor() override;

    void resized() override;

private:
    // Phase 3-fix: open the sample FileChooser. Shared by the Sampler-lump
    // double-click gesture and by dropping a Sampler from the palette. Held
    // alive across the async callback (JUCE 8 launchAsync has no modal loop).
    void requestSampleFile();

    SculptView  sculpt_;
    PaletteView palette_;
    GuRaphAudioProcessor& processorRef_;
    std::shared_ptr<juce::FileChooser> fileChooser_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(GuRaphAudioProcessorEditor)
};
