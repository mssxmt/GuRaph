#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <vector>

class GuRaphAudioProcessor;

// PaletteView: Phase 3-3b-2b. A vertical strip of module buttons. Drag a
// button onto the canvas to add that module (click-to-add was removed in
// favour of DnD). Buttons: FM/AM/Sampler (slots), LFO/S&H/Env (modulators),
// Bitcrush/Delay/Comb/RingMod/Stutter (FX). The drag description packs
// "kind:sub" so SculptView (the drop target) can route it to the Engine.
// The DragAndDropContainer itself lives on the editor; this view just
// starts the drag via findDragContainerFor(this).
class PaletteView : public juce::Component
{
public:
    struct Item { int kind; int sub; juce::String name; };  // kind: 0=slot,1=mod,2=fx

    explicit PaletteView(GuRaphAudioProcessor& p);
    void paint(juce::Graphics&) override;
    void resized() override;
    void mouseDown(const juce::MouseEvent&) override;
    void mouseDrag(const juce::MouseEvent&) override;

private:
    int itemAt(juce::Point<int> p) const;

    GuRaphAudioProcessor& processor_;
    std::vector<Item>                    items_;
    std::vector<juce::Rectangle<int>>    buttonRects_;
    int pressedItem_ = -1;   // item index a press started on; -1 = none

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(PaletteView)
};
