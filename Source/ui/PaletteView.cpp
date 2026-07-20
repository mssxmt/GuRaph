#include "PaletteView.h"

PaletteView::PaletteView(GuRaphAudioProcessor& p) : processor_(p)
{
    items_ = {
        { 0, 0, "FM" },       { 0, 1, "AM" },       { 0, 2, "Sampler" },
        { 1, 0, "LFO" },      { 1, 1, "S&H" },      { 1, 2, "Env" },
        { 2, 0, "Bitcrush" }, { 2, 1, "Delay" },    { 2, 2, "Comb" },
        { 2, 3, "RingMod" },  { 2, 4, "Stutter" },
    };
}

void PaletteView::paint(juce::Graphics& g)
{
    g.fillAll(juce::Colour(0xff141414));
    g.setFont(13.0f);
    for (size_t i = 0; i < items_.size() && i < buttonRects_.size(); ++i)
    {
        const auto& r = buttonRects_[i];
        g.setColour(juce::Colour(0xff2a2a2a));
        g.fillRect(r);
        g.setColour(juce::Colour(0xff3c3c3c));
        g.drawRect(r);
        g.setColour(juce::Colours::white);
        g.drawText(items_[i].name, r.reduced(4, 0), juce::Justification::centredLeft);
    }
}

void PaletteView::resized()
{
    buttonRects_.clear();
    buttonRects_.reserve(items_.size());
    const int h = 26;
    const int m = 4;
    for (size_t i = 0; i < items_.size(); ++i)
        buttonRects_.push_back(juce::Rectangle<int>(m, m + static_cast<int>(i) * (h + m),
                                                    getWidth() - 2 * m, h));
}

void PaletteView::mouseDown(const juce::MouseEvent& e)
{
    const auto p = e.position.toInt();
    for (size_t i = 0; i < buttonRects_.size(); ++i)
    {
        if (buttonRects_[i].contains(p))
        {
            if (onAddModule) onAddModule(items_[i].kind, items_[i].sub);
            return;
        }
    }
}
