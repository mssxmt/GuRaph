#include "PluginEditor.h"
#include "PluginProcessor.h"

//==============================================================================
GuRaphAudioProcessorEditor::GuRaphAudioProcessorEditor(GuRaphAudioProcessor& p)
    : juce::AudioProcessorEditor(p), sculpt_(p), palette_(p), processorRef_(p)
{
    addAndMakeVisible(sculpt_);
    addAndMakeVisible(palette_);

    // Phase 3-3b-2b: palette drag -> SculptView drop -> add Engine module +
    // clay lump at the drop offset. addSlotModule/addModulatorModule/
    // addFxModule seed an audible baseline (TEMPORARY wiring; see
    // PluginProcessor.cpp).
    sculpt_.onDropAddModule = [this](int kind, int sub, juce::Vector3D<float> offset) {
        int idx = -1;
        if      (kind == 0) idx = processorRef_.addSlotModule(sub);
        else if (kind == 1) idx = processorRef_.addModulatorModule();
        else if (kind == 2) idx = processorRef_.addFxModule(sub);
        if (idx < 0) return;
        sculpt_.addLump(kind, idx, offset);
    };

    // Phase 3-3b-2b: lump dragged off-canvas -> remove its Engine module.
    // Index drift after removal is accepted until Phase 3-3c id-based refs.
    sculpt_.onRemoveLump = [this](int kind, int engineIdx) {
        if      (kind == 0) processorRef_.removeSlotModule(engineIdx);
        else if (kind == 1) processorRef_.removeModulatorModule(engineIdx);
        else if (kind == 2) processorRef_.removeFxModule(engineIdx);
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
