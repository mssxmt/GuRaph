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
        int id = -1;
        if      (kind == 0) id = processorRef_.addSlotModule(sub);
        else if (kind == 1) id = processorRef_.addModulatorModule();
        else if (kind == 2) id = processorRef_.addFxModule(sub);
        if (id < 0) return;
        sculpt_.addLump(kind, id, offset);   // Phase 3-3c: id is stable across removes
    };

    // Phase 3-3c: lump dragged off-canvas -> remove its Engine module by the
    // stable id the lump holds. No index drift: other lumps' ids stay valid.
    sculpt_.onRemoveLump = [this](int kind, int moduleId) {
        if      (kind == 0) processorRef_.removeSlotModule(moduleId);
        else if (kind == 1) processorRef_.removeModulatorModule(moduleId);
        else if (kind == 2) processorRef_.removeFxModule(moduleId);
    };

    // Phase 3-4a: clay-welding. A Mod lump dragged onto a Slot lump welds ->
    // Engine gains a ModRoute (Mod -> Slot FM index). Dragged apart, the
    // route is severed. TEMPORARY target (FM index); param selection UI later.
    sculpt_.onWeld = [this](int modId, int slotId) {
        processorRef_.addModRouteForModule(modId, slotId);
    };
    sculpt_.onUnweld = [this](int modId, int slotId) {
        processorRef_.removeModRouteForModule(modId, slotId);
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
