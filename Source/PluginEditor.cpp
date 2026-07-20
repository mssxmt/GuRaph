#include "PluginEditor.h"
#include "PluginProcessor.h"

//==============================================================================
GuRaphAudioProcessorEditor::GuRaphAudioProcessorEditor(GuRaphAudioProcessor& p)
    : juce::AudioProcessorEditor(p), sculpt_(p), palette_(p), processorRef_(p)
{
    addAndMakeVisible(sculpt_);
    addAndMakeVisible(palette_);

    // Phase 3-3b-2: palette click -> add a module to the Engine + a new clay
    // lump to the canvas. DnD (drag from palette) arrives in 3-3b-2b; for
    // now click = add. Lumps stagger along x so they don't overlap.
    palette_.onAddModule = [this](int kind, int sub) {
        int idx = -1;
        if      (kind == 0) idx = processorRef_.addSlotModule(sub);
        else if (kind == 1) idx = processorRef_.addModulatorModule();
        else if (kind == 2) idx = processorRef_.addFxModule(sub);
        if (idx < 0) return;
        const float x = static_cast<float>(sculpt_.numLumps()) * 2.5f;
        sculpt_.addLump(kind, idx, juce::Vector3D<float>(x, 0.0f, 0.0f));
    };

    setSize(1024, 600);
}

GuRaphAudioProcessorEditor::~GuRaphAudioProcessorEditor() = default;

void GuRaphAudioProcessorEditor::resized()
{
    auto r = getLocalBounds();
    palette_.setBounds(r.removeFromLeft(120));
    sculpt_.setBounds(r);
}
