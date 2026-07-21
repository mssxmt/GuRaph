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

int PaletteView::itemAt(juce::Point<int> p) const
{
    for (size_t i = 0; i < buttonRects_.size(); ++i)
        if (buttonRects_[i].contains(p)) return static_cast<int>(i);
    return -1;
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
    // Record the item the press landed on; the drag itself starts in
    // mouseDrag once the mouse moves past a small dead zone. Click-to-add
    // was removed in Phase 3-3b-2b — adding now requires a drag onto the
    // canvas.
    pressedItem_ = itemAt(e.position.toInt());
}

void PaletteView::mouseDrag(const juce::MouseEvent& e)
{
    if (pressedItem_ < 0) return;
    if (e.getDistanceFromDragStart() < 6) return;   // dead zone: ignore tiny moves
    // findParentDragContainerFor walks ancestors for a DragAndDropContainer
    // (the editor). Re-entry is blocked by clearing pressedItem_ below — we
    // only start one drag per press.
    auto* container = juce::DragAndDropContainer::findParentDragContainerFor(this);
    if (container == nullptr) return;
    const auto& item = items_[static_cast<size_t>(pressedItem_)];
    // Pack "kind:sub" — SculptView parses this on drop.
    const juce::String desc = juce::String(item.kind) + ":" + juce::String(item.sub);
    // Snapshot only the pressed button for the drag image. Without this the
    // default drag image (the whole PaletteView) makes the entire list look
    // like it moves with the cursor.
    const auto& btnRect = buttonRects_[static_cast<size_t>(pressedItem_)];
    const juce::Image snapshot = createComponentSnapshot(btnRect, false, 1.0f);
    container->startDragging(desc, this, juce::ScaledImage(snapshot), /*allowCrossWindow*/ true);
    pressedItem_ = -1;   // the DnD system owns the gesture now
}
