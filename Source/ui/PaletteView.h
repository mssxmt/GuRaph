#pragma once
#include <juce_gui_basics/juce_gui_basics.h>
#include <functional>
#include <vector>

class GuRaphAudioProcessor;

// PaletteView: Phase 3-3b-2. A vertical strip of module buttons. Click a
// button to add that module to the canvas (DnD arrives later; click = add
// for now). Buttons: FM/AM/Sampler (slots), LFO/S&H/Env (modulators),
// Bitcrush/Delay/Comb/RingMod/Stutter (FX). Fires onAddModule(kind, sub).
class PaletteView : public juce::Component
{
public:
    struct Item { int kind; int sub; juce::String name; };  // kind: 0=slot,1=mod,2=fx

    explicit PaletteView(GuRaphAudioProcessor& p);
    void paint(juce::Graphics&) override;
    void resized() override;
    void mouseDown(const juce::MouseEvent&) override;

    // kind/sub passed back to the editor so it can call Engine::addSlot/etc.
    std::function<void(int kind, int sub)> onAddModule;

private:
    GuRaphAudioProcessor& processor_;
    std::vector<Item>                    items_;
    std::vector<juce::Rectangle<int>>    buttonRects_;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR(PaletteView)
};
